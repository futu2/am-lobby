using System.Net;
using System.Text.Json;
using AmLobby.Platform;

namespace AmLobby.Bridge;

public sealed record SessionState(bool Ok, string? Error, bool NoSteam = false);

/// <summary>
/// Logs in to the lobby backend.
///
/// The protocol is unchanged from the vendor client: POST /api/desktop/session with
/// the local Steam identity, and the server returns a bearer token. Everything else
/// is forwarded with <c>Authorization: Bearer &lt;token&gt;</c>.
/// </summary>
public sealed class LobbySession(IPlatform platform, LobbySettings settings) : IDisposable
{
    private readonly HttpClient _http = new(new HttpClientHandler
    {
        UseCookies = false,
        AllowAutoRedirect = false,
        AutomaticDecompression = DecompressionMethods.All,
    })
    {
        BaseAddress = new Uri(settings.BaseUrl),
        Timeout = TimeSpan.FromSeconds(settings.RequestTimeoutSeconds),
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private HttpClient? _client;
    private string? _token;
    private string? _steamId;

    private HttpClient Http => _client ??= _http;

    public string BaseUrl => settings.BaseUrl;
    public string? Token => _token;
    public SteamUser? CurrentUser { get; private set; }
    public int? LastStatus { get; private set; }
    public string LastError { get; private set; } = "";
    public string LastDetail { get; private set; } = "";

    public string DeviceId => platform.DeviceIdentity().Id;

    public void Invalidate() => _token = null;

    public async Task<SessionState> EnsureAsync(bool force = false, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            var probe = platform.Probe();
            CurrentUser = probe.User;

            if (probe.User == null)
            {
                Reset();
                LastError = probe.Detail;
                LastDetail = probe.Detail;
                return new SessionState(false, probe.Detail, NoSteam: true);
            }

            if (!force && _token != null && _steamId == probe.User.SteamId)
                return new SessionState(true, null);

            var (deviceId, deviceName) = platform.DeviceIdentity();

            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/desktop/session")
            {
                Content = JsonContent.Create(new
                {
                    steamId = probe.User.SteamId,
                    platform = probe.User.Platform,
                    personaName = probe.User.Nickname,
                    deviceId,
                    deviceName,
                }),
            };
            request.Headers.TryAddWithoutValidation("X-Player-Lobby", "1");

            using var response = await Http.SendAsync(request, ct);
            var text = await response.Content.ReadAsStringAsync(ct);

            if (!response.IsSuccessStatusCode)
            {
                LastStatus = (int)response.StatusCode;
                LastError = Describe(LastStatus.Value, text);
                LastDetail = $"POST {BaseUrl}/api/desktop/session → HTTP {LastStatus}，响应：{Snippet(text)}";
                Reset(keepStatus: true);
                return new SessionState(false, LastError);
            }

            var token = ReadToken(text);
            if (string.IsNullOrEmpty(token))
            {
                LastStatus = null;
                LastError = "大厅服务端未返回登录凭据（token 为空）。";
                LastDetail = $"POST {BaseUrl}/api/desktop/session → HTTP 200，但响应缺少 token：{Snippet(text)}";
                return new SessionState(false, LastError);
            }

            _token = token;
            _steamId = probe.User.SteamId;
            LastStatus = null;
            LastError = "";
            LastDetail = $"已登录 {BaseUrl} · {probe.User.SteamId}";
            return new SessionState(true, null);
        }
        catch (HttpRequestException ex)
        {
            Reset();
            LastError = $"无法连接大厅服务端：{ex.Message}";
            LastDetail = LastError;
            return new SessionState(false, LastError);
        }
        catch (TaskCanceledException)
        {
            Reset();
            LastError = $"连接大厅服务端超时（{settings.RequestTimeoutSeconds} 秒）。";
            LastDetail = LastError;
            return new SessionState(false, LastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    private void Reset(bool keepStatus = false)
    {
        _token = null;
        _steamId = null;
        if (!keepStatus) LastStatus = null;
    }

    private static string? ReadToken(string text)
    {
        try
        {
            using var doc = JsonDocument.Parse(text);
            return doc.RootElement.TryGetProperty("token", out var t) ? t.GetString() : null;
        }
        catch (JsonException) { return null; }
    }

    private static string Describe(int code, string body) => code switch
    {
        401 or 403 => "大厅账号校验失败，请重新登录 Steam 后再试。",
        404 => "大厅服务端没有该账号记录，请先在大厅注册账号。",
        >= 500 => "大厅服务端暂时不可用，请稍后重试。",
        _ => $"大厅服务端返回 HTTP {code}。",
    } + (body.Length > 0 ? "（" + Snippet(body) + "）" : "");

    private static string Snippet(string text) =>
        text.Length <= 200 ? text : text[..200] + "…";

    public void Dispose()
    {
        _client?.Dispose();
        _http.Dispose();
        _gate.Dispose();
    }
}
