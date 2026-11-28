using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Primitives;

namespace AmLobby.Bridge;

/// <summary>
/// Forwards <c>/api/*</c> to the lobby backend, attaching the bearer token and the
/// headers the server expects. Same contract as the original LobbyProxy.
/// </summary>
public sealed class LobbyProxy(LobbySession session) : IDisposable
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

    private static async Task WriteError(HttpContext context, int status, string message)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json; charset=utf-8";
        await context.Response.WriteAsync(JsonSerializer.Serialize(new { error = message }),
            Encoding.UTF8, context.RequestAborted);
    }

    public void Dispose() => _http.Dispose();
}
