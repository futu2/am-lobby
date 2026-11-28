using AmLobby.Platform;

namespace AmLobby.Bridge;

/// <summary>
/// The <c>/desktop/v2/*</c> surface the web UI talks to.
///
/// This is platform-neutral: it validates input and delegates to
/// <see cref="IPlatform"/> for anything that touches Steam.
/// </summary>
public sealed class SteamBridge(IPlatform platform)
{
    public static string Version => BuildInfo.Version;

    public object Diagnose()
    {
        var probe = platform.Probe();
        var libraries = platform.Libraries(probe.User);
        var dota = platform.Dota(libraries);
        var workshop = platform.Workshop(libraries);

        return new
        {
            platform = platform.Name,
            detected = probe.Detected,
            detail = probe.Detail,
            steamId = probe.User?.SteamId ?? "",
            nickname = probe.User?.Nickname ?? "",
            steamPlatform = probe.User?.Platform ?? "",
            executable = probe.User?.Executable ?? "",
            libraries,
            libraryCount = libraries.Count,
            dota = dota == null ? null : new { installDir = dota.InstallDir, library = dota.Library },
            dotaRunning = platform.IsDotaRunning(),
            workshop = workshop?.ManifestPath ?? "",
            workshopItems = workshop?.Items.Count ?? 0,
        };
    }

    /// <summary>
    /// The payload <c>steam-manifest.js</c> validates. It requires
    /// <c>protocol == 2</c>, a dotted <c>version</c>, and <c>installed</c> as
    /// <c>[id, manifest]</c> string pairs.
    /// </summary>
    public object Snapshot()
    {
        var user = platform.Probe().User;
        var libraries = platform.Libraries(user);
        var workshop = platform.Workshop(libraries);
        var dotaInstalled = platform.Dota(libraries) != null;

        return new
        {
            protocol = 2,
            workshopDownload = true,
            serverConnect = true,
            dota2Startup = true,
            version = Version,
            architecture = Environment.Is64BitProcess ? "x64" : "x86",
            windowsArchitecture = Environment.Is64BitOperatingSystem ? "x64" : "x86",
            path = workshop?.ManifestPath ?? "",
            steamId = user?.SteamId ?? "",
            nickname = user?.Nickname ?? "",
            platform = user?.Platform ?? "",
            dota2Stopped = !platform.IsDotaRunning(),
            installed = (workshop?.Items ?? new Dictionary<string, string>())
                .Select(kv => new[] { kv.Key, kv.Value })
                .ToArray(),
            dotaInstalled,
            host = platform.Name,
        };
    }

    /// <summary>HTTP status codes mirror the original client's contract.</summary>
    public int StartDota()
    {
        var user = platform.Probe().User;
        if (user == null) return 409;
        if (platform.Dota(platform.Libraries(user)) == null) return 412;
        return platform.StartDota(user) ? 202 : 502;
    }

    public async Task<int> ConnectAsync(string? address)
    {
        if (!AddressRules.IsValidServerAddress(address)) return 400;

        var user = platform.Probe().User;
        if (user == null) return 409;

        await Task.Delay(TimeSpan.FromSeconds(1));
        return platform.Connect(user, address!) ? 204 : 502;
    }

    public int OpenWorkshop(string? id)
    {
        if (!AddressRules.IsNumericId(id) || !ulong.TryParse(id, out var itemId)) return 404;
        if (platform.Probe().User == null) return 409;
        return platform.OpenWorkshop(itemId) ? 204 : 502;
    }

    public (int Status, object Body) Download(string? id, string? method, string? manifest)
    {
        if (!AddressRules.IsNumericId(id) || id!.StartsWith('0'))
            return (404, new { });

        var user = platform.Probe().User;
        if (user == null)
            return (409, new { });

        if (method == "GET")
            return (200, StatusBody(platform.WorkshopStatus(user, id)));

        if (!AddressRules.IsNumericId(manifest))
            return (400, new { });

        if (!platform.StartWorkshopDownload(user, id))
            return (429, new { });

        return (202, StatusBody(platform.WorkshopStatus(user, id)));
    }

    private static object StatusBody(WorkshopResult result) => result.State switch
    {
        WorkshopState.Running => new { state = "running" },
        WorkshopState.Finished => new { state = "finished" },
        WorkshopState.Failed => new { state = "failed", code = result.Code },
        _ => new { state = "idle" },
    };
}

/// <summary>Assembly version, used by the UI footer and the update endpoint.</summary>
public static class BuildInfo
{
    public static string Version { get; } =
        typeof(BuildInfo).Assembly.GetName().Version?.ToString(3) ?? "1.0.0";
}
