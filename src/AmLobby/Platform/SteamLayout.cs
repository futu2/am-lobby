using System.Diagnostics;

namespace AmLobby.Platform;

/// <summary>
/// Steam layout logic that is identical on both platforms.
///
/// The Windows registry and the Linux config files are just two ways to answer
/// "where is Steam and who is logged in"; everything after that — library lists,
/// app manifests, Workshop manifests, the Dota install probe — is shared.
/// </summary>
public static class SteamLayout
{
    public const string DotaAppId = "570";
    public const ulong SteamId64Base = 76561197960265728UL;

    /// <summary>SteamID64 -> 32-bit account id (what Windows stores in ActiveUser).</summary>
    public static string? AccountIdOf(string? steamId64)
    {
        if (!ulong.TryParse(steamId64, out var id64) || id64 < SteamId64Base) return null;
        return (id64 - SteamId64Base).ToString();
    }

    /// <summary>32-bit account id -> SteamID64.</summary>
    public static string ToSteamId64(ulong accountId) => (SteamId64Base + accountId).ToString();

    /// <summary>
    /// Read <c>libraryfolders.vdf</c> next to a root to discover every library.
    /// Both the modern (<c>"path" "/x"</c>) and legacy (<c>"1" "/x"</c>) formats occur.
    /// </summary>
    public static void AddLibrariesFrom(string steamRoot, ICollection<string> into)
    {
        var file = Path.Combine(steamRoot, "steamapps", "libraryfolders.vdf");
        var parsed = VdfNode.ParseFile(file);
        if (parsed == null) return;

        // The file is wrapped: "libraryfolders" { "0" { "path" ... } }.
        var root = parsed.Node("libraryfolders") ?? parsed;

        foreach (var (_, child) in root.Nodes)
        {
            var path = child.String("path");
            if (!string.IsNullOrEmpty(path)) Add(path);
        }

        // Legacy layout: numeric keys mapping straight to a path string.
        foreach (var (key, value) in root.Values)
        {
            if (value is string s && key.All(char.IsAsciiDigit)) Add(s);
        }

        void Add(string lib)
        {
            var full = Normalize(lib);
            if (full != null &&
                !into.Contains(full, StringComparer.Ordinal))
            {
                into.Add(full);
            }
        }
    }

    public static string? Normalize(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        try
        {
            return Path.GetFullPath(path)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }
        catch (ArgumentException) { return null; }
        catch (NotSupportedException) { return null; }
        catch (PathTooLongException) { return null; }
    }

    public static DotaInstall? FindDota(IReadOnlyList<string> libraries)
    {
        foreach (var lib in libraries)
        {
            var steamapps = Path.Combine(lib, "steamapps");
            var manifest = VdfNode.ParseFile(Path.Combine(steamapps, $"appmanifest_{DotaAppId}.acf"));
            var installDir = manifest?.Node("AppState")?.String("installdir");
            if (string.IsNullOrWhiteSpace(installDir)) continue;

            // Refuse anything that could escape the library.
            if (installDir.Contains('/') || installDir.Contains('\\') ||
                installDir.Contains(':') || installDir is "." or "..")
                continue;

            var gameDir = Path.Combine(steamapps, "common", installDir, "game");
            if (Directory.Exists(gameDir))
                return new DotaInstall(installDir, lib);
        }
        return null;
    }

    /// <summary>Newest <c>appworkshop_570.acf</c> across libraries, with its items.</summary>
    public static WorkshopInfo? FindWorkshop(IReadOnlyList<string> libraries)
    {
        WorkshopInfo? best = null;
        var bestTime = DateTime.MinValue;

        foreach (var lib in libraries)
        {
            var path = Path.Combine(lib, "steamapps", "workshop", $"appworkshop_{DotaAppId}.acf");
            if (!File.Exists(path)) continue;

            var root = VdfNode.ParseFile(path)?.Node("AppWorkshop");
            if (root?.String("appid") != DotaAppId) continue;

            var items = new Dictionary<string, string>(StringComparer.Ordinal);
            var installed = root.Node("WorkshopItemsInstalled");
            if (installed != null)
            {
                foreach (var (id, child) in installed.Nodes)
                {
                    if (!AddressRules.IsNumericId(id)) continue;
                    var manifest = child.String("manifest");
                    if (manifest is { Length: > 0 } && AddressRules.IsNumericId(manifest))
                        items[id] = manifest;
                }
            }

            // Newer Steam clients also record the newest known manifest per item.
            // It is the server-independent answer to "what version should we run?".
            var latest = new Dictionary<string, string>(StringComparer.Ordinal);
            var details = root.Node("WorkshopItemDetails");
            if (details != null)
            {
                foreach (var (id, child) in details.Nodes)
                {
                    if (!AddressRules.IsNumericId(id)) continue;
                    var manifest = child.String("latest_manifest")
                                   ?? child.String("manifest");
                    if (manifest is { Length: > 0 } && AddressRules.IsNumericId(manifest))
                        latest[id] = manifest;
                }
            }

            var written = File.GetLastWriteTimeUtc(path);
            if (written >= bestTime)
            {
                bestTime = written;
                best = new WorkshopInfo(path, items, latest);
            }
        }
        return best;
    }

    public static bool IsProcessRunning(string name)
    {
        try
        {
            return Process.GetProcessesByName(name).Length > 0;
        }
        catch (InvalidOperationException) { return false; }
        catch (PlatformNotSupportedException) { return false; }
    }
}
