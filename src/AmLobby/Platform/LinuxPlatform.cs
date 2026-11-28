using System.Diagnostics;
using AmLobby.Platform;

namespace AmLobby.Platform.Linux;

/// <summary>
/// Linux Steam client integration.
///
/// Windows reads <c>HKCU\Software\Valve\Steam\ActiveProcess</c> and the process
/// image path. Linux has none of that; the equivalents are:
///   running client : <c>registry.vdf</c> → SteamPID, verified through /proc
///   active account : <c>registry.vdf</c> → AutoLoginUser, matched to loginusers.vdf
///   fallback       : newest ~/.local/share/Steam/userdata/&lt;accountid&gt;/
///
/// Note: <c>loginusers.vdf</c> on Linux has no <c>MostRecent</c> field (that is a
/// Windows-client field), so AutoLoginUser is the primary signal.
/// </summary>
public sealed class LinuxPlatform : IPlatform
{
    public string Name => "linux";

    private string? _deviceId;

    public IEnumerable<string> Roots()
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var candidates = new[]
        {
            Environment.GetEnvironmentVariable("STEAM_ROOT"),
            Path.Combine(home, ".local", "share", "Steam"),
            Path.Combine(home, ".steam", "steam"),
            Path.Combine(home, ".steam", "root"),
            Path.Combine(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
        };

        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var candidate in candidates)
        {
            var resolved = Resolve(candidate);
            if (resolved == null) continue;
            if (IsFlatpakShim(resolved)) continue;
            if (!Directory.Exists(resolved)) continue;
            if (seen.Add(resolved)) yield return resolved;
        }
    }

    /// <summary>~/.steam/steam is a symlink farm; flatpak ships a bare shim.</summary>
    private static string? Resolve(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        try
        {
            var target = new FileInfo(path).ResolveLinkTarget(true);
            var resolved = target?.FullName
                           ?? (Directory.Exists(path) ? Path.GetFullPath(path) : null);
            return resolved is null ? null : SteamLayout.Normalize(resolved);
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static bool IsFlatpakShim(string path) =>
        path.Contains(Path.Combine(".var", "app", "com.valvesoftware.Steam"))
        && !Directory.Exists(Path.Combine(path, "steamapps"));

    public SteamProbe Probe()
    {
        var root = Roots().FirstOrDefault();
        if (root == null)
            return new SteamProbe(false, null,
                "未检测到 Steam 客户端：找不到 Steam 安装目录，请先启动并登录 Steam。");

        var pid = RunningPid(root);
        if (pid == null)
            return new SteamProbe(false, null,
                "未检测到 Steam 客户端：没有正在运行的 Steam 进程，请先启动并登录 Steam。");

        var exe = ProcessPath(pid.Value) ?? "steam";
        var account = ActiveAccount(root);
        if (account == null)
            return new SteamProbe(false, null,
                "Steam 客户端已启动，但还没有账号登录。请登录 Steam 后再试。");

        var (steamId, persona) = account.Value;
        var shown = persona.Length > 0 ? persona : "（未读取到昵称）";
        return new SteamProbe(true,
            new SteamUser(steamId, persona, exe, "steam"),
            $"已识别 Steam · {shown} · {steamId}");
    }

    private static int? RunningPid(string root)
    {
        var fromRegistry = ReadSteamPid(root);
        if (fromRegistry is { } r && IsSteamPid(r)) return r;

        try
        {
            foreach (var p in Process.GetProcessesByName("steam"))
            {
                try { return p.Id; } catch (InvalidOperationException) { }
            }
        }
        catch (InvalidOperationException) { }
        return null;
    }

    private static bool IsSteamPid(int pid)
    {
        try
        {
            return Process.GetProcessById(pid).ProcessName
                .Equals("steam", StringComparison.OrdinalIgnoreCase);
        }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static int? ReadSteamPid(string root)
    {
        var nodes = RegistryVdf(root);
        var raw = nodes?.String("SteamPID");
        return int.TryParse(raw, out var pid) && pid > 0 ? pid : null;
    }

    /// <summary>The HKCU\Software\Valve\Steam block inside ~/.steam/registry.vdf.</summary>
    private static VdfNode? RegistryVdf(string root)
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var candidates = new[]
        {
            Path.Combine(home, ".steam", "registry.vdf"),
            Path.Combine(root, "registry.vdf"),
        };

        foreach (var path in candidates)
        {
            var rootNode = VdfNode.ParseFile(path);
            var steam = rootNode?.Node("Registry")?.Node("HKCU")
                                 ?.Node("Software")?.Node("Valve")?.Node("Steam");
            if (steam != null) return steam;
        }
        return null;
    }

    private static string? ProcessPath(int pid)
    {
        try
        {
            var link = new FileInfo($"/proc/{pid}/exe").ResolveLinkTarget(true);
            if (link != null) return link.FullName;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        try
        {
            var argv0 = File.ReadAllText($"/proc/{pid}/cmdline")
                .Split('\0', StringSplitOptions.RemoveEmptyEntries)
                .FirstOrDefault();
            if (!string.IsNullOrEmpty(argv0)) return argv0;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        return null;
    }

    private (string SteamId, string Persona)? ActiveAccount(string root)
    {
        var users = ReadLoginUsers(root);
        if (users.Count == 0) return null;

        var autoLogin = RegistryVdf(root)?.String("AutoLoginUser");
        if (!string.IsNullOrEmpty(autoLogin))
        {
            var hit = users.FirstOrDefault(u =>
                u.AccountName.Equals(autoLogin, StringComparison.OrdinalIgnoreCase));
            if (hit != null) return (hit.SteamId, hit.PersonaName);
        }

        var newest = NewestUserdataAccountId(root);
        if (newest != null)
        {
            var hit = users.FirstOrDefault(u =>
                SteamLayout.AccountIdOf(u.SteamId) == newest);
            if (hit != null) return (hit.SteamId, hit.PersonaName);
        }

        return (users[0].SteamId, users[0].PersonaName);
    }

    private sealed record LoginUser(string SteamId, string AccountName, string PersonaName);

    private static List<LoginUser> ReadLoginUsers(string root)
    {
        var users = VdfNode.ParseFile(Path.Combine(root, "config", "loginusers.vdf"))?.Node("users");
        if (users == null) return [];

        var list = new List<LoginUser>();
        foreach (var (steamId, child) in users.Nodes)
        {
            if (steamId.Length != 17 || !steamId.All(char.IsAsciiDigit)) continue;
            var account = child.String("AccountName") ?? "";
            var persona = child.String("PersonaName") ?? "";
            list.Add(new LoginUser(steamId, account, persona.Length > 0 ? persona : account));
        }
        return list;
    }

    private static string? NewestUserdataAccountId(string root)
    {
        var dir = Path.Combine(root, "userdata");
        if (!Directory.Exists(dir)) return null;
        try
        {
            return Directory.GetDirectories(dir)
                .Select(d => (Name: Path.GetFileName(d), Time: Directory.GetLastWriteTimeUtc(d)))
                .Where(x => x.Name.Length > 0 && x.Name.All(char.IsAsciiDigit) && x.Name != "0")
                .OrderByDescending(x => x.Time)
                .Select(x => x.Name)
                .FirstOrDefault();
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    public IReadOnlyList<string> Libraries(SteamUser? user)
    {
        var result = new List<string>();
        foreach (var root in Roots())
        {
            if (!result.Contains(root, StringComparer.Ordinal)) result.Add(root);
            SteamLayout.AddLibrariesFrom(root, result);
        }
        return result;
    }

    public DotaInstall? Dota(IReadOnlyList<string> libraries) =>
        SteamLayout.FindDota(libraries);

    public bool IsDotaRunning() => SteamLayout.IsProcessRunning("dota2");

    public WorkshopInfo? Workshop(IReadOnlyList<string> libraries) =>
        SteamLayout.FindWorkshop(libraries);

    public bool StartDota(SteamUser user) =>
        IsDotaRunning() || OpenUrl("steam://rungameid/" + SteamLayout.DotaAppId);

    public bool Connect(SteamUser user, string address) =>
        OpenUrl($"steam://connect/{address}");

    public bool OpenWorkshop(ulong id) =>
        OpenUrl($"https://steamcommunity.com/sharedfiles/filedetails/?id={id}");

    public bool StartWorkshopDownload(SteamUser user, string id)
    {
        var steamcmd = SteamCmdLocator.Find();
        if (steamcmd == null) return false;

        try
        {
            var psi = new ProcessStartInfo(steamcmd)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            foreach (var arg in new[]
                     {
                         "+login", "anonymous",
                         "+workshop_download_item", SteamLayout.DotaAppId, id,
                         "+quit",
                     })
            {
                psi.ArgumentList.Add(arg);
            }

            var process = Process.Start(psi);
            if (process == null) return false;

            // Drain the pipes, or steamcmd blocks on a full buffer.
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

    public bool OpenUrl(string url)
    {
        try
        {
            var psi = new ProcessStartInfo("xdg-open")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            psi.ArgumentList.Add(url);
            using var p = Process.Start(psi);
            return p != null;
        }
        catch (System.ComponentModel.Win32Exception) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    public (string Id, string Name) DeviceIdentity()
    {
        if (_deviceId != null) return (_deviceId, DeviceName());

        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var dataHome = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        var dir = Path.Combine(
            string.IsNullOrEmpty(dataHome) ? Path.Combine(home, ".local", "share") : dataHome,
            "am-lobby");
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
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);

            _deviceId = id;
            return (id, DeviceName());
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        _deviceId = Guid.NewGuid().ToString("N");
        return (_deviceId, DeviceName());
    }

    private static string DeviceName()
    {
        try
        {
            var host = File.Exists("/etc/hostname")
                ? File.ReadAllText("/etc/hostname").Trim()
                : Environment.MachineName;
            return host.Length > 0 ? host : "linux";
        }
        catch (IOException) { return "linux"; }
    }
}

/// <summary>Finds steamcmd on PATH or in the usual places.</summary>
public static class SteamCmdLocator
{
    private static string? _cached;
    private static bool _searched;

    public static string? Find()
    {
        if (_searched) return _cached;
        _searched = true;
        _cached = Search();
        return _cached;
    }

    private static string? Search()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "")
                 .Split(':', StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(dir, "steamcmd");
            if (File.Exists(candidate)) return candidate;
        }

        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        foreach (var candidate in new[]
                 {
                     Path.Combine(home, ".local", "share", "Steam", "steamcmd", "steamcmd.sh"),
                     Path.Combine(home, ".steam", "steam", "steamcmd", "steamcmd.sh"),
                     "/usr/bin/steamcmd",
                     "/usr/games/steamcmd",
                 })
        {
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }
}
