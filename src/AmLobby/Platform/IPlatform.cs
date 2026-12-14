namespace AmLobby.Platform;

public sealed record SteamUser(string SteamId, string Nickname, string Executable, string Platform);

public sealed record SteamProbe(bool Detected, SteamUser? User, string Detail);

public sealed record DotaInstall(string InstallDir, string Library);

public sealed record WorkshopInfo(
    string ManifestPath,
    Dictionary<string, string> Items,
    Dictionary<string, string> Latest)
{
    /// <summary>
    /// The manifest the lobby expects for this Workshop id, derived locally.
    ///
    /// Steam writes <c>WorkshopItemDetails[&lt;id&gt;].latest_manifest</c> — the newest
    /// manifest it knows about — alongside the installed one. That lets us decide
    /// "is this map current?" without asking the lobby backend, which since the
    /// 2.1.x client release returns <c>{"manifest":null}</c> for every game.
    /// </summary>
    public string? Expected(string workshopId) =>
        Latest.GetValueOrDefault(workshopId) ?? Items.GetValueOrDefault(workshopId);

    /// <summary>The manifest actually installed on disk, or null.</summary>
    public string? Installed(string workshopId) => Items.GetValueOrDefault(workshopId);
}

/// <summary>
/// Everything that differs between Windows and Linux.
///
/// The applications' *logic* (the local web server, the lobby API proxy, the web UI)
/// is identical on both; only three things are platform-specific:
///   1. how you find the local Steam account and libraries,
///   2. how you ask the Steam client to launch/join a game,
///   3. how you download Workshop items.
/// </summary>
public interface IPlatform
{
    /// <summary>"linux" or "windows" — surfaced in diagnostics and in the bridge payload.</summary>
    string Name { get; }

    /// <summary>Locate the running Steam client and the logged-in account.</summary>
    SteamProbe Probe();

    /// <summary>All Steam library roots (the install root plus any extra drives).</summary>
    IReadOnlyList<string> Libraries(SteamUser? user);

    /// <summary>The Dota 2 install inside any library, or null.</summary>
    DotaInstall? Dota(IReadOnlyList<string> libraries);

    bool IsDotaRunning();

    WorkshopInfo? Workshop(IReadOnlyList<string> libraries);

    /// <summary>Ask Steam to start Dota 2.</summary>
    bool StartDota(SteamUser user);

    /// <summary>Ask Steam to connect to a game-server address.</summary>
    bool Connect(SteamUser user, string address);

    /// <summary>Open a Workshop item page in the browser.</summary>
    bool OpenWorkshop(ulong id);

    /// <summary>
    /// Download a Workshop item. Returns immediately; progress is polled through
    /// <see cref="WorkshopStatus"/>.
    /// </summary>
    bool StartWorkshopDownload(SteamUser user, string id);

    /// <summary>Poll a Workshop download started by <see cref="StartWorkshopDownload"/>.</summary>
    WorkshopResult WorkshopStatus(SteamUser user, string id);

    /// <summary>Open a URL in the user's default browser.</summary>
    bool OpenUrl(string url);

    /// <summary>A stable per-machine device identity, persisted locally.</summary>
    (string Id, string Name) DeviceIdentity();
}

public enum WorkshopState { Idle, Running, Finished, Failed }

public readonly record struct WorkshopResult(WorkshopState State, int Code = 0);

/// <summary>Address validation shared by both platforms (and by the tests).</summary>
public static class AddressRules
{
    public static bool IsValidServerAddress(string? address)
    {
        if (string.IsNullOrEmpty(address) || address.Length > 260) return false;
        if (!System.Text.RegularExpressions.Regex.IsMatch(
                address, @"\A[A-Za-z0-9][A-Za-z0-9.\-]{0,252}:[0-9]{1,5}\z"))
            return false;

        var colon = address.LastIndexOf(':');
        if (!int.TryParse(address[(colon + 1)..], out var port)) return false;
        if (port is <= 0 or > 65535) return false;

        return !address.StartsWith("0.0.0.0:", StringComparison.Ordinal);
    }

    public static bool IsNumericId(string? value) =>
        value is { Length: > 0 and <= 20 } && value.All(char.IsAsciiDigit);
}
