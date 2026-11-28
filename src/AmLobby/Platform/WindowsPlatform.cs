using System.Diagnostics;
using System.Runtime.Versioning;
using System.Text.RegularExpressions;
using AmLobby.Platform;
using Microsoft.Win32;

namespace AmLobby.Platform.Windows;

/// <summary>
/// Windows Steam client integration, preserving the original client's behaviour:
/// find the client through <c>HKCU\Software\Valve\Steam\ActiveProcess</c>, resolve
/// the process image to learn the install directory, and map <c>ActiveUser</c>
/// (a 32-bit account id) back to a SteamID64.
///
/// Steam is a 32-bit-era client and writes to the registry view of the process
/// that launched it, so every read is done through both views.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class WindowsPlatform : IPlatform
{
    private const string SteamKey = @"Software\Valve\Steam";
    private const string ActiveProcessKey = @"Software\Valve\Steam\ActiveProcess";

    public string Name => "windows";

    private string? _deviceId;

    public IReadOnlyList<string> Roots()
    {
        var roots = new List<string>();

        var steamPath = ReadString(SteamKey, "SteamPath");
        if (!string.IsNullOrEmpty(steamPath))
        {
            var normalized = SteamLayout.Normalize(steamPath.Replace('/', '\\'));
            if (normalized != null && Directory.Exists(normalized)) roots.Add(normalized);
        }

        // Steam announces its install root through these; useful when the registry
        // value is stale or the client was moved.
        foreach (var candidate in new[]
                 {
                     ReadString(@"Software\Valve\Steam", "InstallPath"),
                     Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                         "Steam"),
                 })
        {
            var normalized = SteamLayout.Normalize(candidate);
            if (normalized != null && Directory.Exists(normalized) &&
                !roots.Contains(normalized, StringComparer.OrdinalIgnoreCase))
            {
                roots.Add(normalized);
            }
        }

        return roots;
    }

    public SteamProbe Probe()
    {
        var activeUser = ReadDword(ActiveProcessKey, "ActiveUser");
        var pid = ReadDword(ActiveProcessKey, "pid");

        if (pid == 0)
        {
            return new SteamProbe(false, null, activeUser == 0
                ? "未检测到 Steam 客户端：注册表没有 ActiveProcess 记录，请先启动并登录 Steam 或蒸汽平台。"
                : "Steam 客户端进程已退出，请重新打开客户端。");
        }

        var image = ProcessImage((int)pid);
        if (image == null)
        {
            return new SteamProbe(false, null,
                $"无法读取 Steam 进程（PID {pid}）的路径，可能已被关闭或权限不足。");
        }

        var fileName = Path.GetFileName(image);
        var isChina = fileName.Equals("steamchina.exe", StringComparison.OrdinalIgnoreCase);
        if (!isChina && !fileName.Equals("steam.exe", StringComparison.OrdinalIgnoreCase))
        {
            return new SteamProbe(false, null, "本机运行的不是 Steam 客户端：" + fileName);
        }

        if (activeUser == 0)
        {
            return new SteamProbe(false, null,
                "Steam 客户端已启动，但还没有账号登录。请登录 Steam 或蒸汽平台后再试。");
        }

        var installDir = Path.GetDirectoryName(image) ?? "";
        var steamId = SteamLayout.ToSteamId64(activeUser);
        var nickname = ReadLoginUser(Path.Combine(installDir, "config", "loginusers.vdf"), steamId) ?? "";

        // Re-read to detect a mid-probe account switch (the original did this too).
        if (ReadDword(ActiveProcessKey, "ActiveUser") != activeUser ||
            ReadDword(ActiveProcessKey, "pid") != pid)
        {
            return new SteamProbe(false, null, "识别过程中 Steam 账号发生了变化，请稍后重新检测。");
        }

        var platform = isChina ? "steam-china" : "steam";
        var user = new SteamUser(steamId, nickname, image, platform);
        var product = isChina ? "蒸汽平台" : "Steam";
        var shown = nickname.Length > 0 ? nickname : "（未读取到昵称）";
        return new SteamProbe(true, user, $"已识别 {product} · {shown} · {steamId}");
    }

    private static string? ProcessImage(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            return process.MainModule?.FileName;
        }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
        catch (System.ComponentModel.Win32Exception) { return null; }
    }

    /// <summary>
    /// Read <c>PersonaName</c> for a SteamID64 out of loginusers.vdf.
    /// The market name is what the original client displayed.
    /// </summary>
    private static string? ReadLoginUser(string path, string steamId)
    {
        var users = VdfNode.ParseFile(path)?.Node("users");
        var entry = users?.Node(steamId);
        if (entry == null) return null;

        var persona = entry.String("PersonaName");
        if (!string.IsNullOrEmpty(persona)) return persona;

        // PersonaName may be stored as a hex-encoded UTF-8 blob by some clients.
        var raw = entry.String("PersonaName");
        if (raw is { Length: > 0 } && raw.All(Uri.IsHexDigit))
        {
            try
            {
                var bytes = Convert.FromHexString(raw);
                return System.Text.Encoding.UTF8.GetString(bytes);
            }
            catch (FormatException) { }
        }
        return entry.String("AccountName");
    }

    public IReadOnlyList<string> Libraries(SteamUser? user)
    {
        var roots = new List<string>(Roots());
        var all = new List<string>(roots);

        // Also consider the directory the running client lives in.
        if (user?.Executable is { Length: > 0 } exe)
        {
            var clientDir = Path.GetDirectoryName(exe);
            var normalized = SteamLayout.Normalize(clientDir);
            if (normalized != null && Directory.Exists(normalized) &&
                !all.Contains(normalized, StringComparer.OrdinalIgnoreCase))
            {
                all.Add(normalized);
            }
        }

        foreach (var root in all.ToList())
            SteamLayout.AddLibrariesFrom(root, all);

        // Also honour the explicit LibraryFolders registry list (older clients).
        foreach (var key in new[] { @"Software\Valve\Steam\LibraryFolders" })
        {
            foreach (var path in ReadStringValues(key))
            {
                var normalized = SteamLayout.Normalize(path);
                if (normalized != null && Directory.Exists(normalized) &&
                    !all.Contains(normalized, StringComparer.OrdinalIgnoreCase))
                {
                    all.Add(normalized);
                }
            }
        }

        return all;
    }

    public DotaInstall? Dota(IReadOnlyList<string> libraries) =>
        SteamLayout.FindDota(libraries);

    public bool IsDotaRunning() => SteamLayout.IsProcessRunning("dota2");

    public WorkshopInfo? Workshop(IReadOnlyList<string> libraries) =>
        SteamLayout.FindWorkshop(libraries);

    public bool StartDota(SteamUser user) =>
        IsDotaRunning() || OpenProtocol(user, "rungameid/" + SteamLayout.DotaAppId);

    public bool Connect(SteamUser user, string address) =>
        OpenProtocol(user, "connect/" + address);

    public bool OpenWorkshop(ulong id) =>
        OpenUrl($"https://steamcommunity.com/sharedfiles/filedetails/?id={id}");

    /// <summary>
    /// Windows downloads Workshop items by P/Invoking SteamAPI_InitFlat from the
    /// game's steam_api64.dll. That requires an authenticated client session and a
    /// GUI process, so we spawn the same executable with a worker switch (exactly as
    /// the original did) and let it run headlessly.
    /// </summary>
    public bool StartWorkshopDownload(SteamUser user, string id)
    {
        var processPath = Environment.ProcessPath;
        if (string.IsNullOrEmpty(processPath)) return false;

        try
        {
            var psi = new ProcessStartInfo(processPath)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            foreach (var arg in new[] { "--update-map", id, user.SteamId, "" })
                psi.ArgumentList.Add(arg);

            var process = Process.Start(psi);
            if (process == null) return false;

            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            _download = new DownloadHandle(process, id, user.SteamId);
            return true;
        }
        catch (System.ComponentModel.Win32Exception) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private sealed record DownloadHandle(Process Process, string Id, string SteamId);

    private DownloadHandle? _download;

    public WorkshopResult WorkshopStatus(SteamUser user, string id)
    {
        var handle = _download;
        if (handle == null || handle.Id != id || handle.SteamId != user.SteamId)
            return new WorkshopResult(WorkshopState.Idle);

        try
        {
            if (!handle.Process.HasExited)
                return new WorkshopResult(WorkshopState.Running);

            return handle.Process.ExitCode == 0
                ? new WorkshopResult(WorkshopState.Finished)
                : new WorkshopResult(WorkshopState.Failed, handle.Process.ExitCode);
        }
        catch (InvalidOperationException)
        {
            return new WorkshopResult(WorkshopState.Failed, 5);
        }
    }

    private bool OpenProtocol(SteamUser user, string suffix)
    {
        var scheme = user.Platform == "steam-china" ? "steamchina://" : "steam://";
        var url = scheme + suffix;

        // Prefer handing the URL to the client executable: this works even when the
        // steam:// handler is not registered (portable installs, other users).
        if (!string.IsNullOrWhiteSpace(user.Executable))
        {
            try
            {
                using var p = Process.Start(new ProcessStartInfo(user.Executable)
                {
                    Arguments = url,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = Path.GetDirectoryName(user.Executable) ?? "",
                });
                if (p != null) return true;
            }
            catch (System.ComponentModel.Win32Exception) { }
            catch (InvalidOperationException) { }
        }

        return OpenUrl(url);
    }

    public bool OpenUrl(string url)
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            return p != null;
        }
        catch (System.ComponentModel.Win32Exception) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    public (string Id, string Name) DeviceIdentity()
    {
        if (_deviceId != null) return (_deviceId, DeviceName());

        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JuhunGames",
            "AmLobby");
        var file = Path.Combine(dir, "device.id");

        try
        {
            if (File.Exists(file))
            {
                var existing = File.ReadAllText(file).Trim();
                if (existing.Length >= 16)
                {
                    _deviceId = existing;
                    return (_deviceId, DeviceName());
                }
            }

            Directory.CreateDirectory(dir);
            var id = Convert.ToHexString(
                System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
            File.WriteAllText(file, id);
            _deviceId = id;
            return (id, DeviceName());
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        _deviceId = Guid.NewGuid().ToString("N");
        return (_deviceId, DeviceName());
    }

    private static string DeviceName() =>
        Environment.MachineName is { Length: > 0 } n ? n : "windows";

    // ---- registry helpers, reading both views ----

    private static IEnumerable<RegistryKey> Views()
    {
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            RegistryKey? baseKey = null;
            try
            {
                baseKey = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, view);
            }
            catch (PlatformNotSupportedException) { }

            if (baseKey != null) yield return baseKey;
        }
    }

    private static uint ReadDword(string subKey, string name)
    {
        foreach (var baseKey in Views())
        {
            using (baseKey)
            {
                using var key = baseKey.OpenSubKey(subKey, writable: false);
                if (key?.GetValue(name) is int i) return unchecked((uint)i);
                if (key?.GetValue(name) is uint u) return u;
            }
        }
        return 0;
    }

    private static string? ReadString(string subKey, string name)
    {
        foreach (var baseKey in Views())
        {
            using (baseKey)
            {
                using var key = baseKey.OpenSubKey(subKey, writable: false);
                if (key?.GetValue(name) is string s && s.Length > 0) return s;
            }
        }
        return null;
    }

    private static IEnumerable<string> ReadStringValues(string subKey)
    {
        foreach (var baseKey in Views())
        {
            using (baseKey)
            {
                using var key = baseKey.OpenSubKey(subKey, writable: false);
                if (key == null) continue;
                foreach (var name in key.GetValueNames())
                {
                    if (key.GetValue(name) is string s && s.Length > 0) yield return s;
                }
            }
        }
    }
}
