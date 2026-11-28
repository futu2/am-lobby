namespace AmLobby.Bridge;

/// <summary>
/// The vendor client shipped a self-updater that downloaded a manifest, verified it,
/// swapped files on disk and relaunched. This build deliberately does not: on Linux
/// the package manager owns updates, and on Windows the GitHub release is the
/// update unit. The endpoints still exist so the page's update banner stays quiet,
/// and they report the running version as the latest one.
/// </summary>
public sealed class UpdateService
{
    public object Snapshot() => new
    {
        current = BuildInfo.Version,
        latest = (string?)null,
        forced = false,
        checking = false,
        ready = false,
        error = "",
        managed = true,
    };

    public object Check() => Snapshot();

    public object Open() => new { opened = false };
}
