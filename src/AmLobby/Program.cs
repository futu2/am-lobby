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

// Run the vendor's official Avalonia client on Linux via Wine, with the native
// Steam account bridged in. See Wine/WineLauncher.cs for why this exists.
if (args.Length >= 1 && args[0] == "--wine")
{
    using var cts = new CancellationTokenSource();
    Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
    return await new AmLobby.Wine.WineLauncher(CreatePlatform()).RunAsync(cts.Token);
}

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

    _ = Task.Run(() => EnsureDotaRunningAsync(platform));

    if (LobbySettings.OpenBrowser)
        platform.OpenUrl(url + "/");
});

// The vendor client assumes Dota 2 is already running and the page only prints a
// reminder. Starting it for the user is the whole point of a launcher, so do it —
// unless AM_LOBBY_NO_AUTOSTART=1 says not to.
static async Task EnsureDotaRunningAsync(IPlatform platform)
{
    if (Environment.GetEnvironmentVariable("AM_LOBBY_NO_AUTOSTART") == "1")
        return;

    try
    {
        var user = platform.Probe().User;
        if (user == null) return;                                  // no Steam: nothing to do
        if (platform.Dota(platform.Libraries(user)) == null) return; // Dota not installed
        if (platform.IsDotaRunning()) return;

        Console.WriteLine("Dota 2 未运行，正在通过 Steam 启动…");
        if (platform.StartDota(user))
            Console.WriteLine("已发出启动命令（首次启动需要一两分钟预热）。");
        else
            Console.WriteLine("自动启动失败，请手动打开 Dota 2。");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"自动启动 Dota 2 时出错（已忽略）：{ex.Message}");
    }
}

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
  // --- launcher status strip (added by this port) -------------------------
  // The vendor page never asks the host to start Dota 2 and never reports
  // whether Steam/Dota are up; it just prints a static reminder. This strip
  // polls /desktop/v2/status and offers the missing action.
  const statusUrl = '/desktop/v2/status';
  const strip = document.createElement('div');
  strip.id = 'am-launcher-status';
  strip.style.cssText = [
    'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483000',
    'display:none', 'align-items:center', 'gap:10px',
    'padding:10px 14px', 'border-radius:10px',
    'background:rgba(20,20,24,.95)', 'color:#e8e8ea',
    'font:13px/1.4 system-ui,sans-serif',
    'box-shadow:0 6px 24px rgba(0,0,0,.45)', 'border:1px solid rgba(255,255,255,.12)'
  ].join(';');
  const stripText = document.createElement('span');
  const stripBtn = document.createElement('button');
  stripBtn.type = 'button';
  stripBtn.style.cssText = [
    'cursor:pointer', 'border:0', 'border-radius:6px', 'padding:5px 10px',
    'background:#3b82f6', 'color:#fff', 'font:inherit'
  ].join(';');
  strip.appendChild(stripText);
  strip.appendChild(stripBtn);

  let busy = false;
  const show = (text, action) => {
    stripText.textContent = text;
    stripBtn.hidden = !action;
    stripBtn.textContent = action ? action.label : '';
    stripBtn.onclick = action
      ? async () => { if (busy) return; busy = true; await action.run(); busy = false; refresh(); }
      : null;
    strip.style.display = 'flex';
  };
  const hide = () => { strip.style.display = 'none'; };

  async function refresh() {
    let st;
    try {
      const res = await fetch(statusUrl, {
        headers: { 'X-Lobby-Client': token },
        credentials: 'omit',
        signal: signal(4000)
      });
      if (!res.ok) { hide(); return; }
      st = await res.json();
    } catch { hide(); return; }

    if (!st.steamId) { show('未检测到已登录的 Steam 客户端', null); return; }
    if (st.dotaInstalled === false) { show('未检测到 Dota 2 安装', null); return; }
    if (st.dota2Stopped) {
      show('Dota 2 未运行', {
        label: '启动 Dota 2',
        run: () => fetch('/desktop/v2/dota2/start', {
          method: 'POST', headers: { 'X-Lobby-Client': token }, credentials: 'omit'
        })
      });
      return;
    }
    hide();
  }

  const startStatus = () => {
    document.body.appendChild(strip);
    refresh();
    setInterval(refresh, 5000);
  };
  if (document.body) startStatus();
  else document.addEventListener('DOMContentLoaded', startStatus);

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
