using System.Net;
using AmLobby;
using AmLobby.Bridge;
using AmLobby.Platform;
using AmLobby.Platform.Linux;
using AmLobby.Platform.Windows;

// Optional worker mode: the Windows Workshop downloader re-launches this executable
// with --update-map <id> <steamid> <manifest>. On Linux the download goes through
// steamcmd instead, so this path is a no-op there.
if (args.Length >= 1 && args[0] is "--version" or "-v")
{
    Console.WriteLine($"am-lobby {BuildInfo.Version} ({Environment.OSVersion.Platform})");
    return 0;
}

if (args.Length >= 2 && args[0] == "--update-map")
    return UpdateMapWorker.Run(args);

var settings = LobbySettings.Load();
var platform = CreatePlatform();

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    ContentRootPath = AppContext.BaseDirectory,
    WebRootPath = Path.Combine(AppContext.BaseDirectory, "wwwroot"),
    EnvironmentName = Environments.Production,
});

builder.Logging.ClearProviders();
builder.Logging.SetMinimumLevel(LogLevel.Warning);

var port = LobbySettings.PortFromEnv();
builder.WebHost.ConfigureKestrel(options =>
{
    options.Listen(IPAddress.Loopback, port);
    options.AddServerHeader = false;
});

var bridgeToken = Guid.NewGuid().ToString("N");

builder.Services.AddSingleton(platform);
builder.Services.AddSingleton(settings);
builder.Services.AddSingleton<LobbySession>();
builder.Services.AddSingleton<LobbyProxy>();
builder.Services.AddSingleton<SteamBridge>();
builder.Services.AddSingleton<UpdateService>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-store",
});

// The page must have the bridge token before steam-manifest.js runs. The vendor
// client injected it through WebView2; here it is just a script the page loads.
app.MapGet("/bridge.js", (HttpContext http) =>
{
    http.Response.Headers.CacheControl = "no-store";
    return Results.Text(BridgeScript(bridgeToken), "application/javascript; charset=utf-8");
});

app.Map("/api/{**path}", async (HttpContext ctx, LobbyProxy proxy) =>
    await proxy.ForwardAsync(ctx));

var desktop = app.MapGroup("/desktop");
desktop.AddEndpointFilter(async (ctx, next) =>
{
    var supplied = ctx.HttpContext.Request.Headers["X-Lobby-Client"].ToString();
    return supplied == bridgeToken ? await next(ctx) : Results.StatusCode(403);
});

desktop.MapGet("/v2/status", (SteamBridge steam) => Results.Json(steam.Snapshot()));
desktop.MapGet("/v2/diagnostics", (SteamBridge steam, LobbySession lobby) =>
    Results.Json(new
    {
        steam = steam.Diagnose(),
        server = new
        {
            baseUrl = lobby.BaseUrl,
            loggedIn = lobby.Token != null,
            status = lobby.LastStatus,
            error = lobby.LastError,
            detail = lobby.LastDetail,
        },
        client = new { version = BuildInfo.Version, platform = platform.Name },
    }));

desktop.MapPost("/v2/dota2/start", (SteamBridge steam) => Results.StatusCode(steam.StartDota()));
desktop.MapPost("/v2/connect/{address}", async (string address, SteamBridge steam) =>
    Results.StatusCode(await steam.ConnectAsync(address)));
desktop.MapMethods("/v2/download/{id}", ["GET", "POST"],
    (string id, HttpContext ctx, SteamBridge steam) =>
    {
        var (status, body) = steam.Download(
            id, ctx.Request.Method,
            ctx.Request.Headers["X-Lobby-Workshop-Version"].FirstOrDefault());
        return Results.Json(body, statusCode: status);
    });
desktop.MapPost("/v2/workshop/{id}", (string id, SteamBridge steam) =>
    Results.StatusCode(steam.OpenWorkshop(id)));

desktop.MapGet("/v2/update/status", (UpdateService update) => Results.Json(update.Snapshot()));
desktop.MapPost("/v2/update/check", (UpdateService update) => Results.Json(update.Check()));
desktop.MapPost("/v2/update/open", (UpdateService update) => Results.Json(update.Open()));

// The vendor client drew a native roster panel and a modal accept dialog. A browser
// tab has nowhere to put those, and the page already has equivalents — so accept the
// push and let the page render it.
desktop.MapPost("/v2/roster", async (HttpContext ctx) =>
{
    string roomId = "";
    try
    {
        using var doc = await System.Text.Json.JsonDocument.ParseAsync(ctx.Request.Body);
        if (doc.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object &&
            doc.RootElement.TryGetProperty("roomId", out var el) &&
            el.ValueKind == System.Text.Json.JsonValueKind.String)
        {
            roomId = el.GetString() ?? "";
        }
    }
    catch (System.Text.Json.JsonException) { }
    return Results.Ok(new { shown = !string.IsNullOrWhiteSpace(roomId) });
});

desktop.MapPost("/v2/accept/watch", (string? roomId) =>
{
    var valid = roomId is { Length: > 0 and <= 64 } &&
                roomId.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '-' or '_');
    return valid
        ? Results.Ok(new { watching = true })
        : Results.BadRequest(new { error = "房间 ID 无效。" });
});
desktop.MapPost("/v2/accept/stop", () => Results.Ok(new { watching = false }));

app.Lifetime.ApplicationStarted.Register(() =>
{
    var url = app.Urls.FirstOrDefault() ?? $"http://127.0.0.1:{port}";
    Console.WriteLine($"AM游戏大厅 ({platform.Name}) 已启动：{url}");
    Console.WriteLine($"  大厅服务端：{settings.BaseUrl}");
    Console.WriteLine($"  Steam：{platform.Probe().Detail}");
    Console.WriteLine("按 Ctrl+C 退出。");

    if (LobbySettings.OpenBrowser)
        platform.OpenUrl(url + "/");
});

app.Run();
return 0;

IPlatform CreatePlatform()
{
    if (OperatingSystem.IsWindows())
        return new WindowsPlatform();
    if (OperatingSystem.IsLinux())
        return new LinuxPlatform();
    throw new PlatformNotSupportedException(
        $"AM游戏大厅 暂不支持 {Environment.OSVersion.Platform}。");
}

static string BridgeScript(string token)
{
    // Same globals the vendor client injected, so wwwroot/*.js works unmodified.
    return $$"""
'use strict';
(() => {
  const token = '{{token}}';
  window.lobbyClientVersion = '{{BuildInfo.Version}}';
  const headers = extra => ({ 'X-Lobby-Client': token, ...(extra || {}) });
  const signal = ms => {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  };
  window.lobbyClientSteam = {
    request: (path, options = {}) => {
      const extra = {};
      if (options.steamId) extra['X-Lobby-Steam-Id'] = options.steamId;
      if (options.workshopVersion) extra['X-Lobby-Workshop-Version'] = options.workshopVersion;
      if (options.steamPlatform) extra['X-Lobby-Steam-Platform'] = options.steamPlatform;
      const hasBody = options.body !== undefined && options.body !== null;
      if (hasBody) extra['Content-Type'] = 'application/json';
      return fetch('/desktop' + path, {
        method: options.method || 'GET',
        headers: headers(extra),
        body: hasBody ? JSON.stringify(options.body) : undefined,
        credentials: 'omit',
        signal: signal(options.timeout || 3000)
      });
    }
  };
})();
""";
}

/// <summary>Headless worker used by the Windows Workshop downloader.</summary>
internal static class UpdateMapWorker
{
    public static int Run(string[] argv)
    {
        // The real download is performed by the platform's Steam API path; this
        // worker only exists so the parent process can track progress.
        Console.Error.WriteLine("--update-map is handled in-process on this build.");
        return 1;
    }
}
