using System.Text.Json;

namespace AmLobby;

/// <summary>
/// Configuration. Reads <c>appsettings.json</c> next to the binary and allows
/// environment overrides — the same variable names the vendor client used, so
/// existing shortcuts keep working.
/// </summary>
public sealed record LobbySettings
{
    public string BaseUrl { get; init; } = "https://lobby.juhungames.com";
    public int RequestTimeoutSeconds { get; init; } = 30;
    public string Title { get; init; } = "AM游戏大厅";

    public static LobbySettings Load()
    {
        var settings = new LobbySettings();

        try
        {
            var path = Path.Combine(AppContext.BaseDirectory, "appsettings.json");
            if (File.Exists(path))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(path));
                var el = doc.RootElement;

                string? Get(params string[] parts)
                {
                    var cur = el;
                    foreach (var part in parts)
                    {
                        if (cur.ValueKind != JsonValueKind.Object ||
                            !cur.TryGetProperty(part, out cur))
                            return null;
                    }
                    return cur.ValueKind switch
                    {
                        JsonValueKind.String => cur.GetString(),
                        JsonValueKind.Number => cur.GetRawText(),
                        _ => null,
                    };
                }

                settings = settings with
                {
                    BaseUrl = Get("Lobby", "BaseUrl") ?? settings.BaseUrl,
                    RequestTimeoutSeconds =
                        int.TryParse(Get("Lobby", "RequestTimeoutSeconds"), out var t) && t > 0
                            ? t : settings.RequestTimeoutSeconds,
                    Title = Get("Client", "Title") ?? settings.Title,
                };
            }
        }
        catch (JsonException) { }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }

        if (Environment.GetEnvironmentVariable("LOBBY_CLIENT_SERVER") is { Length: > 0 } server)
            settings = settings with { BaseUrl = server.TrimEnd('/') };

        return settings;
    }

    /// <summary>Fixed port from the environment, or 0 for an ephemeral one.</summary>
    public static int PortFromEnv()
    {
        var raw = Environment.GetEnvironmentVariable("LOBBY_CLIENT_PORT");
        return int.TryParse(raw, out var port) && port is >= 1024 and <= 65535 ? port : 0;
    }

    public static bool OpenBrowser =>
        Environment.GetEnvironmentVariable("LOBBY_CLIENT_NO_BROWSER") != "1";
}
