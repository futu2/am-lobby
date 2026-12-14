using System.Diagnostics;
using System.Text;
using AmLobby.Bridge;
using AmLobby.Platform;

namespace AmLobby.Wine;

/// <summary>
/// Runs the vendor's official Avalonia client on Linux through Wine.
///
/// Why this exists: from 2.1.9 the client is a native Avalonia app — no WebView2,
/// no wwwroot — so there is no web UI left to reuse and reimplementing the whole
/// UI would be pointless. The good news is that Avalonia + Skia runs fine under
/// Wine; the *only* thing Wine cannot provide is a Steam client.
///
/// So this launcher manufactures the minimum a Windows Steam install would show:
///
///   * <c>C:\Steam\steam.exe</c> — a long-lived process whose image name is what
///     the client's registry probe expects (it resolves ActiveProcess\pid to an
///     image path and checks the file name).
///   * <c>HKCU\Software\Valve\Steam\ActiveProcess</c> — ActiveUser (the account
///     id) and pid, taken from the *real* Linux Steam account.
///   * <c>C:\Steam\config\loginusers.vdf</c> — so the persona name resolves.
///   * A <c>steam://</c> handler under <c>HKLM\Software\Classes</c> that records
///     the URL instead of running anything.
///
/// ...and then forwards every recorded URL to the native Linux Steam, so joining
/// a room or starting Dota 2 does exactly what it would on Windows.
/// </summary>
public sealed class WineLauncher(IPlatform platform)
{
    private const string ClientManifestUrl =
        "https://assets.juhungames.com/LobbyClientAvalonia/latest.json";

    /// <summary>The URL the fake Steam records, relative to the prefix.</summary>
    private const string UrlSink = @"C:\am-lobby\urls.txt";

    public async Task<int> RunAsync(CancellationToken ct)
    {
        if (!OperatingSystem.IsLinux())
        {
            Console.Error.WriteLine("--wine 只能在 Linux 上使用。");
            return 2;
        }

        var wine = FindWine();
        if (wine == null)
        {
            Console.Error.WriteLine("找不到 wine。请先安装（例如 NixOS: nix-shell -p wineWow64Packages.stable）。");
            return 2;
        }

        var probe = platform.Probe();
        if (probe.User == null)
        {
            Console.Error.WriteLine($"未检测到 Steam：{probe.Detail}");
            return 2;
        }

        Console.WriteLine($"原生 Steam：{probe.Detail}");

        var dataDir = DataDir();
        var prefix = Path.Combine(dataDir, "wineprefix");
        var clientDir = Path.Combine(dataDir, "client");
        var cacheDir = Path.Combine(dataDir, "cache");
        Directory.CreateDirectory(dataDir);

        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        http.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", $"am-lobby/{BuildInfo.Version}");

        var installer = new ClientInstaller(http);
        ClientManifest manifest;
        try
        {
            manifest = await installer.GetManifestAsync(ClientManifestUrl, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidDataException)
        {
            Console.Error.WriteLine($"无法读取更新清单：{ex.Message}");
            return 1;
        }

        Console.WriteLine($"官方客户端：{manifest.Version}");
        try
        {
            await installer.EnsureAsync(manifest, clientDir, cacheDir, Console.WriteLine, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or InvalidDataException
                                       or TaskCanceledException)
        {
            Console.Error.WriteLine($"准备客户端失败：{ex.Message}");
            return 1;
        }

        await EnsurePrefixAsync(wine, prefix, ct);

        var resident = await PrepareFakeSteamAsync(wine, prefix, probe.User, ct);
        if (resident == null) return 1;

        try
        {
            RegisterProtocolAsync(wine, prefix, ct);

            using var watcher = StartUrlWatcher(prefix);
            Console.WriteLine("正在启动 AM游戏大厅…");

            var exit = await RunClientAsync(wine, prefix, clientDir, ct);
            Console.WriteLine($"客户端已退出（{exit}）。");
            return exit;
        }
        finally
        {
            StopResident(wine, prefix);
        }
    }

    // ---- paths ----

    private static string DataDir()
    {
        var xdg = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.Combine(
            !string.IsNullOrEmpty(xdg) ? xdg : Path.Combine(home, ".local", "share"),
            "am-lobby");
    }

    private static string? FindWine()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "")
                 .Split(':', StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(dir, "wine");
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    private static string PrefixDriveC(string prefix) =>
        Path.Combine(prefix, "drive_c");

    // ---- wine plumbing ----

    private static async Task EnsurePrefixAsync(string wine, string prefix, CancellationToken ct)
    {
        if (File.Exists(Path.Combine(prefix, "system.reg"))) return;

        Console.WriteLine("初始化 Wine 前缀（首次运行会稍慢）…");
        Directory.CreateDirectory(prefix);

        // mscoree/mshtml off keeps wineboot from blocking on the Mono/Gecko prompts.
        await RunAsync(wine, ["wineboot", "--init"], prefix, warnOnly: true, ct: ct);
    }

    private sealed record Resident(Process Process, int WindowsPid);

    private async Task<Resident?> PrepareFakeSteamAsync(string wine, string prefix, SteamUser user,
        CancellationToken ct)
    {
        var driveC = PrefixDriveC(prefix);
        var steamDir = Path.Combine(driveC, "Steam");
        var configDir = Path.Combine(steamDir, "config");
        Directory.CreateDirectory(configDir);
        Directory.CreateDirectory(Path.Combine(steamDir, "steamapps"));
        Directory.CreateDirectory(Path.Combine(driveC, "am-lobby"));

        // A cheap long-lived process is all the client needs: it only inspects the
        // image *name*. `timeout` blocks without burning CPU.
        var steamExe = Path.Combine(steamDir, "steam.exe");
        var timeoutExe = Path.Combine(driveC, "windows", "system32", "timeout.exe");
        if (!File.Exists(timeoutExe))
        {
            Console.Error.WriteLine("Wine 前缀里缺少 timeout.exe，无法创建 Steam 占位进程。");
            return null;
        }
        File.Copy(timeoutExe, steamExe, overwrite: true);

        WriteLoginUsers(Path.Combine(configDir, "loginusers.vdf"), user);

        var process = StartDetached(wine, [@"C:\Steam\steam.exe", "/t", "999999"], prefix);
        if (process == null)
        {
            Console.Error.WriteLine("无法启动 Steam 占位进程。");
            return null;
        }

        var pid = await FindWindowsPidAsync(wine, prefix, "steam.exe", ct);
        if (pid == null)
        {
            Console.Error.WriteLine("Steam 占位进程没有出现在 Wine 进程列表里。");
            return null;
        }

        var accountId = SteamLayout.AccountIdOf(user.SteamId);
        if (accountId == null)
        {
            Console.Error.WriteLine($"SteamID 无效：{user.SteamId}");
            return null;
        }

        SetRegistry(wine, prefix, @"HKCU\Software\Valve\Steam\ActiveProcess", "ActiveUser",
            accountId, isDword: true);
        SetRegistry(wine, prefix, @"HKCU\Software\Valve\Steam\ActiveProcess", "pid",
            pid.Value.ToString(), isDword: true);
        SetRegistry(wine, prefix, @"HKCU\Software\Valve\Steam", "SteamPath", @"C:\Steam");
        SetRegistry(wine, prefix, @"HKCU\Software\Valve\Steam", "SteamExe", @"C:\Steam\steam.exe");

        Console.WriteLine($"已模拟 Steam：{user.Nickname} · {user.SteamId}（占位进程 PID {pid}）");
        return new Resident(process, pid.Value);
    }

    /// <summary>
    /// The client must find <c>MostRecent</c>/PersonaName here, exactly as it would
    /// on Windows; this is generated from the native Linux account.
    /// </summary>
    private static void WriteLoginUsers(string path, SteamUser user)
    {
        var persona = user.Nickname.Replace("\\", "\\\\").Replace("\"", "\\\"");
        var sb = new StringBuilder();
        sb.AppendLine("\"users\"");
        sb.AppendLine("{");
        sb.AppendLine($"\t\"{user.SteamId}\"");
        sb.AppendLine("\t{");
        sb.AppendLine($"\t\t\"AccountName\"\t\t\"steam_{user.SteamId}\"");
        sb.AppendLine($"\t\t\"PersonaName\"\t\t\"{persona}\"");
        sb.AppendLine("\t\t\"RememberPassword\"\t\t\"1\"");
        sb.AppendLine("\t\t\"MostRecent\"\t\t\"1\"");
        sb.AppendLine($"\t\t\"Timestamp\"\t\t\"{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}\"");
        sb.AppendLine("\t}");
        sb.AppendLine("}");
        File.WriteAllText(path, sb.ToString().Replace("\n", "\r\n"));
    }

    /// <summary>
    /// Register <c>steam://</c> under HKLM (Wine's ShellExecute only dispatches
    /// machine-wide handlers) so a link is appended to a file we watch.
    /// The client detects an existing registration and leaves it alone.
    /// </summary>
    private void RegisterProtocolAsync(string wine, string prefix, CancellationToken ct)
    {
        var sink = Path.Combine(PrefixDriveC(prefix), "am-lobby", "urls.txt");
        if (File.Exists(sink)) File.Delete(sink);

        var command = $@"C:\windows\system32\cmd.exe /c echo %1 >> {UrlSink}";
        var reg = $"""
            Windows Registry Editor Version 5.00

            [HKEY_LOCAL_MACHINE\Software\Classes\steam]
            @="URL:steam Protocol"
            "URL Protocol"=""

            [HKEY_LOCAL_MACHINE\Software\Classes\steam\shell\open\command]
            @="{command.Replace("\\", "\\\\")}"
            """;

        var regPath = Path.Combine(Path.GetTempPath(), $"am-lobby-steam-{Guid.NewGuid():N}.reg");
        File.WriteAllText(regPath, reg.Replace("\n", "\r\n"), Encoding.Unicode);

        try
        {
            RunAsync(wine, ["regedit", "/S", ToWindowsPath(regPath)], prefix, warnOnly: true, ct: ct)
                .GetAwaiter().GetResult();
        }
        finally
        {
            try { File.Delete(regPath); } catch (IOException) { }
        }
    }

    private sealed class UrlWatcher : IDisposable
    {
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _loop;

        public UrlWatcher(Func<CancellationToken, Task> loop) => _loop = loop(_cts.Token);

        public void Dispose()
        {
            _cts.Cancel();
            try { _loop.Wait(TimeSpan.FromSeconds(2)); }
            catch (AggregateException) { }
            _cts.Dispose();
        }
    }

    /// <summary>
    /// Watch the file the fake protocol handler appends to and hand each URL to the
    /// native Steam client. Simple polling is enough and avoids inotify plumbing.
    /// </summary>
    private UrlWatcher StartUrlWatcher(string prefix)
    {
        var sink = Path.Combine(PrefixDriveC(prefix), "am-lobby", "urls.txt");

        return new UrlWatcher(async ct =>
        {
            var seen = 0L;
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    if (File.Exists(sink))
                    {
                        var length = new FileInfo(sink).Length;
                        if (length != seen)
                        {
                            seen = length;
                            foreach (var line in File.ReadAllLines(sink))
                            {
                                var url = line.Trim();
                                if (url.StartsWith("steam://", StringComparison.OrdinalIgnoreCase) ||
                                    url.StartsWith("steamchina://", StringComparison.OrdinalIgnoreCase))
                                {
                                    Console.WriteLine($"→ 交给原生 Steam：{url}");
                                    platform.OpenUrl(url);
                                }
                            }
                        }
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }

                try { await Task.Delay(300, ct); }
                catch (OperationCanceledException) { return; }
            }
        });
    }

    private async Task<int> RunClientAsync(string wine, string prefix, string clientDir,
        CancellationToken ct)
    {
        var exe = Path.Combine(clientDir, "LobbyClient.exe");
        var psi = new ProcessStartInfo(wine)
        {
            WorkingDirectory = clientDir,
            UseShellExecute = false,
        };
        // Wine maps the current directory; pass the client by its Unix path.
        psi.ArgumentList.Add(exe);
        foreach (var (key, value) in ClientEnvironment(prefix)) psi.Environment[key] = value;

        using var process = Process.Start(psi);
        if (process == null) return 1;

        await process.WaitForExitAsync(ct);
        return process.ExitCode;
    }

    private static IEnumerable<(string, string)> ClientEnvironment(string prefix) =>
    [
        // Wine leaves these unset, and a few Win32 code paths (notably
        // ShellExecute) expand %windir%; set them so those paths behave.
        ("windir", @"C:\windows"),
        ("SystemRoot", @"C:\windows"),
        ("WINEPREFIX", prefix),
        // Avalonia falls back to its software renderer; the GL driver under Wine is
        // frequently the one thing that misbehaves, so leave that choice to Skia.
        ("LIBGL_ALWAYS_SOFTWARE", "1"),
    ];

    private void StopResident(string wine, string prefix)
    {
        RunAsync(wine, ["cmd", "/c", "taskkill", "/IM", "steam.exe", "/F"], prefix,
            warnOnly: true, ct: CancellationToken.None).GetAwaiter().GetResult();
    }

    // ---- helpers ----

    private static void SetRegistry(string wine, string prefix, string key, string name,
        string value, bool isDword = false)
    {
        var args = new List<string> { "reg", "add", key, "/v", name };
        if (isDword)
        {
            args.AddRange(["/t", "REG_DWORD", "/d", value]);
        }
        else
        {
            args.AddRange(["/d", value]);
        }
        args.AddRange(["/f"]);

        RunAsync(wine, args, prefix, warnOnly: true, ct: CancellationToken.None)
            .GetAwaiter().GetResult();
    }

    private static async Task<int?> FindWindowsPidAsync(string wine, string prefix, string imageName,
        CancellationToken ct)
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            var output = await CaptureAsync(wine, ["tasklist"], prefix, ct);
            foreach (var line in output.Split('\n'))
            {
                var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length >= 2 &&
                    parts[0].Equals(imageName, StringComparison.OrdinalIgnoreCase) &&
                    int.TryParse(parts[1], out var pid))
                {
                    return pid;
                }
            }
            await Task.Delay(250, ct);
        }
        return null;
    }

    private static string ToWindowsPath(string unixPath) => @"Z:" + unixPath.Replace('/', '\\');

    private static Process? StartDetached(string exe, IEnumerable<string> args, string prefix)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        psi.Environment["WINEPREFIX"] = prefix;
        try { return Process.Start(psi); }
        catch (System.ComponentModel.Win32Exception) { return null; }
    }

    private static async Task<int> RunAsync(string exe, IReadOnlyList<string> args, string prefix,
        bool warnOnly = false, CancellationToken ct = default)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        psi.Environment["WINEPREFIX"] = prefix;
        psi.Environment["windir"] = @"C:\windows";
        psi.Environment["SystemRoot"] = @"C:\windows";

        try
        {
            using var process = Process.Start(psi);
            if (process == null) return 1;
            var stderr = await process.StandardError.ReadToEndAsync(ct);
            await process.StandardOutput.ReadToEndAsync(ct);
            await process.WaitForExitAsync(ct);
            if (warnOnly && stderr.Length > 0)
                Console.Error.WriteLine(stderr.Trim());
            return process.ExitCode;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            if (!warnOnly) Console.Error.WriteLine(ex.Message);
            return 1;
        }
    }

    private static async Task<string> CaptureAsync(string exe, IReadOnlyList<string> args,
        string prefix, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        psi.Environment["WINEPREFIX"] = prefix;

        try
        {
            using var process = Process.Start(psi);
            if (process == null) return "";
            var output = await process.StandardOutput.ReadToEndAsync(ct);
            await process.WaitForExitAsync(ct);
            return output;
        }
        catch (System.ComponentModel.Win32Exception) { return ""; }
    }
}
