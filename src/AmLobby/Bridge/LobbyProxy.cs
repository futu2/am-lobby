using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Primitives;

namespace AmLobby.Bridge;

/// <summary>
/// Forwards <c>/api/*</c> to the lobby backend, attaching the bearer token and the
/// headers the server expects. Same contract as the original LobbyProxy.
/// </summary>
public sealed class LobbyProxy(LobbySession session, AmLobby.Platform.IPlatform platform) : IDisposable
{
    private static readonly HashSet<string> ForwardedHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Accept", "Accept-Language", "Content-Type", "User-Agent",
        "X-Player-Lobby", "X-Lobby-Steam-Manifest", "X-Lobby-Local-Steam",
        "X-Lobby-Workshop-Game", "X-Lobby-Workshop-Manifest"
    };

    private readonly HttpClient _http = new(new HttpClientHandler
    {
        UseCookies = false,
        AllowAutoRedirect = false,
        AutomaticDecompression = DecompressionMethods.All
    })
    {
        Timeout = TimeSpan.FromSeconds(45)
    };

    public async Task ForwardAsync(HttpContext context)
    {
        var path = context.Request.Path.Value ?? "";
        if (!path.StartsWith("/api/", StringComparison.Ordinal))
        {
            await WriteError(context, 404, "没有这个接口。");
            return;
        }

        byte[] body = [];
        if ((context.Request.ContentLength ?? 0) > 0 || context.Request.Headers.TransferEncoding.Count > 0)
        {
            using var buffer = new MemoryStream();
            await context.Request.Body.CopyToAsync(buffer, context.RequestAborted);
            body = buffer.ToArray();
        }

        var state = await session.EnsureAsync(force: false, context.RequestAborted);
        if (!state.Ok)
        {
            await WriteError(context, 409, state.Error ?? "大厅账号暂时不可用。");
            return;
        }

        var response = await SendAsync(context, body);
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            response.Dispose();
            session.Invalidate();
            var retry = await session.EnsureAsync(force: true, context.RequestAborted);
            if (!retry.Ok)
            {
                await WriteError(context, 409, retry.Error ?? "大厅账号暂时不可用。");
                return;
            }
            response = await SendAsync(context, body);
        }

        using (response)
        {
            context.Response.StatusCode = (int)response.StatusCode;
            var contentType = response.Content.Headers.ContentType?.ToString();
            if (!string.IsNullOrEmpty(contentType))
                context.Response.ContentType = contentType;

            if (response.StatusCode is HttpStatusCode.NoContent or HttpStatusCode.NotModified)
                return;

            // The lobby backend has returned {"manifest":null} for every game since the
            // 2.1.x client release, and the web UI blocks joining when it cannot tell
            // whether the local map is current ("暂时无法确认地图版本"). Answer that one
            // question locally from appworkshop_570.acf instead of failing.
            if (response.StatusCode == HttpStatusCode.OK &&
                TryGetWorkshopVersionGameId(context.Request.Path.Value, out var gameId) &&
                await TryWritePatchedWorkshopVersionAsync(context, response, gameId))
            {
                return;
            }

            await response.Content.CopyToAsync(context.Response.Body, context.RequestAborted);
        }
    }

    private async Task<HttpResponseMessage> SendAsync(HttpContext context, byte[] body)
    {
        var uri = session.BaseUrl + context.Request.Path + context.Request.QueryString;
        using var request = new HttpRequestMessage(new HttpMethod(context.Request.Method), uri);

        if (body.Length != 0)
        {
            request.Content = new ByteArrayContent(body);
            var contentType = context.Request.ContentType;
            if (!string.IsNullOrEmpty(contentType))
                request.Content.Headers.TryAddWithoutValidation("Content-Type", contentType);
        }

        foreach (KeyValuePair<string, StringValues> header in context.Request.Headers)
        {
            if (ForwardedHeaders.Contains(header.Key) &&
                !header.Key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
            {
                request.Headers.TryAddWithoutValidation(header.Key, header.Value.ToArray());
            }
        }

        if (session.Token is { Length: > 0 } token)
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        request.Headers.TryAddWithoutValidation("X-Lobby-Device", session.DeviceId);
        request.Headers.TryAddWithoutValidation("X-Lobby-Accept-Flow", "v1");

        try
        {
            return await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead,
                context.RequestAborted);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return new HttpResponseMessage(HttpStatusCode.BadGateway)
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(new { error = "大厅服务端暂不可用，请稍后重试。" }),
                    Encoding.UTF8, "application/json")
            };
        }
    }

    /// <summary>Server-to-server call used by the accept watcher.</summary>
    public async Task<(int Status, string Body)> CallAsync(HttpMethod method, string path,
        string? json, CancellationToken ct)
    {
        if (session.Token == null)
        {
            var state = await session.EnsureAsync(force: false, ct);
            if (!state.Ok)
                return (409, JsonSerializer.Serialize(new { error = state.Error ?? "大厅账号暂时不可用。" }));
        }

        using var request = new HttpRequestMessage(method, session.BaseUrl + path);
        if (json != null)
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        request.Headers.TryAddWithoutValidation("X-Player-Lobby", "1");
        request.Headers.TryAddWithoutValidation("X-Lobby-Accept-Flow", "v1");
        if (session.Token is { Length: > 0 } token)
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        request.Headers.TryAddWithoutValidation("X-Lobby-Device", session.DeviceId);

        try
        {
            using var response = await _http.SendAsync(request, ct);
            var text = await response.Content.ReadAsStringAsync(ct);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
                session.Invalidate();
            return ((int)response.StatusCode, text);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return (502, JsonSerializer.Serialize(new { error = "大厅服务端暂不可用，请稍后重试。" }));
        }
    }

    /// <summary>Matches <c>/api/games/{id}/workshop-version</c> and returns the id.</summary>
    private static bool TryGetWorkshopVersionGameId(string? path, out string gameId)
    {
        gameId = "";
        if (string.IsNullOrEmpty(path)) return false;

        const string prefix = "/api/games/";
        const string suffix = "/workshop-version";
        if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        if (!path.EndsWith(suffix, StringComparison.OrdinalIgnoreCase)) return false;

        var id = path[prefix.Length..^suffix.Length];
        if (!AmLobby.Platform.AddressRules.IsNumericId(id)) return false;

        gameId = id;
        return true;
    }

    /// <summary>
    /// If the backend answered with a null/absent manifest, substitute the locally known
    /// version and write the response. Returns false when the caller should pass the
    /// original response through untouched.
    /// </summary>
    private async Task<bool> TryWritePatchedWorkshopVersionAsync(
        HttpContext context, HttpResponseMessage response, string gameId)
    {
        if (Environment.GetEnvironmentVariable("AM_LOBBY_NO_VERSION_FALLBACK") == "1")
            return false;

        var text = await response.Content.ReadAsStringAsync(context.RequestAborted);
        if (!TryReadManifest(text, out var manifest) || !string.IsNullOrEmpty(manifest))
            return false;

        var local = LocalManifest(gameId);
        if (string.IsNullOrEmpty(local))
            return false;   // nothing better to offer; let the page show its own error

        var payload = Encoding.UTF8.GetBytes(
            JsonSerializer.Serialize(new { manifest = local }));

        context.Response.StatusCode = 200;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.ContentLength = payload.Length;
        await context.Response.Body.WriteAsync(payload, context.RequestAborted);
        return true;
    }

    private static bool TryReadManifest(string json, out string? manifest)
    {
        manifest = null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return false;
            if (!doc.RootElement.TryGetProperty("manifest", out var el)) return true;
            manifest = el.ValueKind == JsonValueKind.String ? el.GetString() : null;
            return true;
        }
        catch (JsonException) { return false; }
    }

    /// <summary>
    /// The map version the local Steam install expects for a Workshop item. Prefers
    /// <c>latest_manifest</c> (what Steam last saw upstream); falls back to the installed
    /// manifest, so a genuinely outdated map is still reported as outdated.
    /// </summary>
    private string? LocalManifest(string workshopId)
    {
        var user = platform.Probe().User;
        var libraries = platform.Libraries(user);
        var workshop = platform.Workshop(libraries);
        return workshop?.Expected(workshopId) ?? workshop?.Installed(workshopId);
    }

    private static async Task WriteError(HttpContext context, int status, string message)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json; charset=utf-8";
        await context.Response.WriteAsync(JsonSerializer.Serialize(new { error = message }),
            Encoding.UTF8, context.RequestAborted);
    }

    public void Dispose() => _http.Dispose();
}
