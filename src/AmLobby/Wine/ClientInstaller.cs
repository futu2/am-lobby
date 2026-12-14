using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

namespace AmLobby.Wine;

/// <summary>What the vendor's update manifest advertises.</summary>
public sealed record ClientManifest(string Version, string Url, string Sha256, long Size, string Notes);

/// <summary>
/// Fetches and unpacks the official Avalonia client.
///
/// Since 2.1.9 the client is a native (NativeAOT) Avalonia application and the
/// web UI is gone, so there is nothing for this project to reimplement. What we
/// do instead is run the *vendor's own* client and supply the one thing Wine
/// cannot: a working Steam.
///
/// The vendor publishes a Windows setup .exe (an SFX whose payload is an embedded
/// ZIP) plus a manifest with its sha256. The per-file mirror (filesBase) is
/// unreliable — it answers 424 MirrorFailed — so the installer is the source of
/// truth and its payload is extracted here.
/// </summary>
public sealed class ClientInstaller(HttpClient http)
{
    private static readonly byte[] ZipLocal = "PK\x03\x04"u8.ToArray();
    private static readonly byte[] ZipEocd = "PK\x05\x06"u8.ToArray();

    public async Task<ClientManifest> GetManifestAsync(string manifestUrl, CancellationToken ct)
    {
        var json = await http.GetStringAsync(manifestUrl, ct);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        string? Get(string name) =>
            root.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
                ? el.GetString()
                : null;

        var url = Get("url") ?? throw new InvalidDataException("更新清单缺少 url。");
        var version = Get("version") ?? throw new InvalidDataException("更新清单缺少 version。");
        var sha = Get("sha256") ?? "";
        long size = root.TryGetProperty("size", out var s) && s.TryGetInt64(out var n) ? n : 0;

        return new ClientManifest(version, url, sha, size, Get("notes") ?? "");
    }

    /// <summary>Install (or reuse) the client under <paramref name="targetDir"/>.</summary>
    public async Task<bool> EnsureAsync(ClientManifest manifest, string targetDir,
        string cacheDir, Action<string> log, CancellationToken ct)
    {
        var marker = Path.Combine(targetDir, ".installed-version");
        if (File.Exists(marker) && File.ReadAllText(marker).Trim() == manifest.Version &&
            File.Exists(Path.Combine(targetDir, "LobbyClient.exe")))
        {
            log($"客户端 {manifest.Version} 已就绪。");
            return true;
        }

        Directory.CreateDirectory(cacheDir);
        var installerPath = Path.Combine(cacheDir, $"LobbySetup-Avalonia-{manifest.Version}.exe");

        if (!File.Exists(installerPath) || !Verify(installerPath, manifest.Sha256))
        {
            if (File.Exists(installerPath)) File.Delete(installerPath);
            log($"下载客户端 {manifest.Version}（{manifest.Size / 1_000_000.0:F1} MB）…");
            await DownloadAsync(manifest.Url, installerPath, ct);
        }

        if (!Verify(installerPath, manifest.Sha256) && manifest.Sha256.Length > 0)
            throw new InvalidDataException("客户端安装包校验失败（sha256 不匹配）。");

        log("解包客户端…");
        Directory.CreateDirectory(targetDir);
        var count = ExtractInstaller(installerPath, targetDir);
        log($"已解包 {count} 个文件。");
        File.WriteAllText(marker, manifest.Version);
        return true;
    }

    private async Task DownloadAsync(string url, string path, CancellationToken ct)
    {
        using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
        response.EnsureSuccessStatusCode();
        await using var source = await response.Content.ReadAsStreamAsync(ct);
        await using var target = File.Create(path);
        await source.CopyToAsync(target, ct);
    }

    private static bool Verify(string path, string expected)
    {
        if (string.IsNullOrWhiteSpace(expected)) return true;
        try
        {
            using var stream = File.OpenRead(path);
            var actual = Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
            return actual.Equals(expected, StringComparison.OrdinalIgnoreCase);
        }
        catch (IOException) { return false; }
    }

    /// <summary>
    /// Pull the payload ZIP out of the SFX.
    ///
    /// The installer is a native stub with a real ZIP appended (plus a second,
    /// smaller ZIP of Avalonia resources elsewhere), so the reliable way in is to
    /// find the local header whose first entry is <c>appsettings.json</c>, then
    /// locate the EOCD that agrees with it, and hand that exact slice to
    /// <see cref="ZipArchive"/>.
    /// </summary>
    public static int ExtractInstaller(string installerPath, string targetDir)
    {
        var data = File.ReadAllBytes(installerPath);
        var slice = LocatePayloadZip(data)
                    ?? throw new InvalidDataException("安装包里找不到客户端载荷（ZIP）。");

        using var archive = new ZipArchive(new MemoryStream(slice), ZipArchiveMode.Read);
        var count = 0;
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name)) continue; // directory entry

            // Flat layout: the payload's names carry no directories, and refusing
            // separators keeps a hostile archive from escaping targetDir.
            var name = entry.Name;
            if (name.Contains('/') || name.Contains('\\') || name.Contains("..")) continue;

            var destination = Path.Combine(targetDir, name);
            entry.ExtractToFile(destination, overwrite: true);
            count++;
        }
        return count;
    }

    /// <summary>Slice of <paramref name="data"/> that forms the payload ZIP, or null.</summary>
    public static byte[]? LocatePayloadZip(byte[] data)
    {
        var name = "appsettings.json"u8.ToArray();

        for (var i = 0; i + 30 < data.Length; i++)
        {
            if (data[i] != 'P' || data[i + 1] != 'K' || data[i + 2] != 3 || data[i + 3] != 4)
                continue;

            // Local header: 30 bytes, then this entry's file name.
            var nameLength = data[i + 26] | (data[i + 27] << 8);
            if (nameLength != name.Length) continue;
            if (i + 30 + nameLength > data.Length) continue;
            if (!data.AsSpan(i + 30, nameLength).SequenceEqual(name)) continue;

            var zipStart = i;
            var found = FindEndRecord(data, zipStart);
            if (found is not var (e, concat)) continue;

            var slice = new byte[e - zipStart];
            Array.Copy(data, zipStart, slice, 0, slice.Length);

            // SFX stubs make the central directory's offsets point 22-ish bytes
            // before the first local header. python's zipfile compensates for that
            // automatically; .NET's ZipArchive does not, so pad the front with the
            // recorded offset and every local/CD offset lines up again.
            if (concat <= 0) return slice;

            var padded = new byte[concat + slice.Length];
            Array.Copy(slice, 0, padded, concat, slice.Length);
            return padded;
        }
        return null;
    }

    /// <summary>
    /// Find the EOCD that describes a ZIP whose first local header is at
    /// <paramref name="zipStart"/>. Returns the end offset and the SFX "concat"
    /// padding (end - cdSize - cdOffset - zipStart).
    /// </summary>
    private static (int End, int Concat)? FindEndRecord(byte[] data, int zipStart)
    {
        for (var p = data.Length - 22; p >= zipStart; p--)
        {
            if (data[p] != 'P' || data[p + 1] != 'K' || data[p + 2] != 5 || data[p + 3] != 6)
                continue;

            var commentLength = data[p + 20] | (data[p + 21] << 8);
            var end = p + 22 + commentLength;
            if (end > data.Length) continue;

            var cdSize = BitConverter.ToInt32(data, p + 12);
            var cdOffset = BitConverter.ToInt32(data, p + 16);
            if (cdSize < 0 || cdOffset < 0) continue;

            // Offsets inside a ZIP are relative to the archive start, and the padding
            // is measured to the EOCD's *start* (not past its own 22-byte record).
            var concat = (p - zipStart) - cdSize - cdOffset;
            // A little padding either way is normal for SFX archives; a wild value
            // means this EOCD belongs to a different archive embedded in the file.
            if (concat is >= 0 and < 4096) return (end, concat);
        }
        return null;
    }
}
