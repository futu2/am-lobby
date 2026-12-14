# AM游戏大厅 · AM Game Lobby — Linux port

A cross-platform launcher for **AM游戏大厅 (AM Game Lobby)**, a **Dota 2
custom-game** lobby (刀塔大乱斗 / OMG大乱斗). The original client is a
Windows-only WPF + WebView2 application; this project runs the same lobby on
**Linux** and **Windows** using a normal browser.

[![build](https://github.com/futu2/am-lobby/actions/workflows/build.yml/badge.svg)](https://github.com/futu2/am-lobby/actions/workflows/build.yml)

---

## Download

**[Latest release →](https://github.com/futu2/am-lobby/releases/latest)**

| Platform | File | Extract, then |
|---|---|---|
| Windows 10/11 (x64) | [am-lobby-win-x64.zip](https://github.com/futu2/am-lobby/releases/latest/download/am-lobby-win-x64.zip) | double-click `am-lobby.cmd` |
| Windows on ARM | [am-lobby-win-arm64.zip](https://github.com/futu2/am-lobby/releases/latest/download/am-lobby-win-arm64.zip) | double-click `am-lobby.cmd` |
| Linux (x64) | [am-lobby-linux-x64.zip](https://github.com/futu2/am-lobby/releases/latest/download/am-lobby-linux-x64.zip) | `./am-lobby.sh` |
| Linux (arm64) | [am-lobby-linux-arm64.zip](https://github.com/futu2/am-lobby/releases/latest/download/am-lobby-linux-arm64.zip) | `./am-lobby.sh` |

No .NET runtime needed — each build is a self-contained single file, ~45 MB
compressed.
Extract the **whole** archive; the `wwwroot/` directory next to the binary is
the lobby UI.

### Requirements

- **Steam**, running and logged in.
- **Dota 2** installed.
- A browser (any). It opens automatically.

Workshop downloads additionally use `steamcmd` on Linux; without it the page
falls back to opening the Steam Workshop page.

---

## NixOS / Nix

```sh
nix run 'github:futu2/am-lobby'
```

or as a module:

```nix
{
  inputs.am-lobby.url = "github:futu2/am-lobby";
  # ... in configuration.nix
  imports = [ inputs.am-lobby.nixosModules.default ];
  services.am-lobby.enable = true;
}
```

<details>
<summary>Non-flake install</summary>

```nix
let
  am-lobby = pkgs.callPackage (fetchTarball "https://github.com/futu2/am-lobby/archive/main.tar.gz") {};
in
{
  environment.systemPackages = [ am-lobby ];
}
```
</details>

---

## Building from source

```sh
git clone https://github.com/futu2/am-lobby
cd am-lobby

# Linux
dotnet publish src/AmLobby/AmLobby.csproj -c Release -r linux-x64 \
  --self-contained true -p:PublishSingleFile=true \
  -p:IncludeNativeLibrariesForSelfExtract=true \
  -p:EnableCompressionInSingleFile=true -o publish

# Windows
dotnet publish src/AmLobby/AmLobby.csproj -c Release -r win-x64 \
  --self-contained true -p:PublishSingleFile=true -o publish
```

Requires the **.NET 10 SDK**.

Tests:

```sh
dotnet test tests/AmLobby.Tests/AmLobby.Tests.csproj
```

---

## Usage

```
am-lobby [--version]
```

On start it serves the UI on a loopback port and opens your browser. Press
Ctrl+C to stop.

| Environment variable | Meaning |
|---|---|
| `LOBBY_CLIENT_PORT` | fixed port (default: random free port) |
| `LOBBY_CLIENT_SERVER` | override the lobby backend URL |
| `LOBBY_CLIENT_NO_BROWSER=1` | don't open a browser automatically |
| `AM_LOBBY_NO_AUTOSTART=1` | don't launch Dota 2 on startup |
| `AM_LOBBY_NO_VERSION_FALLBACK=1` | pass `/workshop-version` through unmodified |

The vendor's variable names are preserved, so existing scripts keep working.

---

## How it works

Before writing any of this I reverse-engineered the vendor's `LobbySetup.exe`,
and it turned out to be a thin shell around something much simpler:

> **The entire lobby is a web app.** A local ASP.NET Core (Kestrel) server serves
> `wwwroot/` — plain HTML/CSS/JS — to a WebView2 control, and proxies `/api/*` to
> the real backend. WPF only hosted the browser.

So the port keeps the parts that are platform-neutral and replaces only the shell:

| Layer | Original (Windows) | This project |
|---|---|---|
| Rendering | WPF + the WebView2 control | **your browser** |
| UI server | `LocalHost.cs` | `src/AmLobby/Program.cs` |
| Bridge token | injected by WebView2 on document creation | `GET /bridge.js` |
| Steam discovery | Windows registry `ActiveProcess` + process image | Linux config files / Windows registry |
| Launch & join | `steam.exe` + ShellExecute | `steam://` via `xdg-open` / client launch |
| Workshop downloads | `steam_api64.dll` P/Invoke | `steamcmd` (Linux) / worker process (Windows) |
| Native roster & accept windows | second WPF window, modal dialog | the page's built-in views |
| Self-update | downloads and swaps files | removed — package manager / GitHub releases |
| Web UI (`wwwroot/`) | the vendor's | **reused unmodified** |

The web UI needed exactly one addition: a `<script src="/bridge.js">` line, so
the bridge token exists before `steam-manifest.js` runs.

### Layout

```
src/AmLobby/
  Program.cs              # host, routes, bridge injection
  LobbySettings.cs        # appsettings.json + env overrides
  Bridge/
    SteamBridge.cs        # /desktop/v2/* — platform-neutral
    LobbySession.cs       # POST /api/desktop/session, bearer token
    LobbyProxy.cs         # /api/* → backend
    UpdateService.cs      # update endpoints (no-op by design)
  Platform/
    IPlatform.cs          # everything platform-specific
    SteamLayout.cs        # shared: libraries, manifests, Dota probe
    Vdf.cs                # Valve KeyValues parser
    LinuxPlatform.cs      # ~/.local/share/Steam, /proc, xdg-open, steamcmd
    WindowsPlatform.cs    # registry, process image, steam://
  wwwroot/                # the lobby web UI (vendor assets)
tests/AmLobby.Tests/      # 30 unit tests
```

### The interesting platform differences

**Finding Steam.** Windows reads
`HKCU\Software\Valve\Steam\ActiveProcess` → `ActiveUser` (a 32-bit account id)
and `pid`, then resolves the process image to learn the install directory.
Linux has no registry, so the equivalents are `~/.steam/registry.vdf` →
`SteamPID` / `AutoLoginUser`, verified against `/proc/<pid>/exe`.

A subtlety worth knowing: Linux `loginusers.vdf` has **no `MostRecent` field**
(that is a Windows-client thing), so `AutoLoginUser` is the reliable signal.

**Joining a game.** Both platforms turn the room address into a `steam://connect/host:port`
URL — the same mechanism Steam uses for browser links.

**Workshop downloads.** Windows P/Invokes `SteamAPI_InitFlat` from the game's
`steam_api64.dll`; Linux has no equivalent, so downloads go through
`steamcmd +workshop_download_item 570 <id>`.

---

## Dota 2 startup

The vendor's page assumes Dota 2 is already running — it never asks the host to
start it, and only prints the static reminder "请保持 Dota 2 处于运行状态". That
is why the original client appeared to "not detect" anything.

This port fixes that in two places:

1. **On launch** it checks the local Steam install and, if Dota 2 is installed
   but not running, asks Steam to start it (`steam://rungameid/570`). First
   start can take a minute or two to warm up. Disable with
   `AM_LOBBY_NO_AUTOSTART=1`.
2. **A small status strip** (bottom-right, injected by `/bridge.js` — the
   vendor's JS is untouched) polls `/desktop/v2/status` every 5 s and shows:

   | Situation | Shown |
   |---|---|
   | Steam not logged in | 未检测到已登录的 Steam 客户端 |
   | Dota 2 not installed | 未检测到 Dota 2 安装 |
   | Dota 2 installed, not running | **Dota 2 未运行** + 启动 Dota 2 button |
   | Dota 2 running | strip hidden |

The button calls `POST /desktop/v2/dota2/start`, which returns `202` when the
launch request was accepted, `412` if Dota 2 is not installed, `409` if Steam is
not logged in.

## Troubleshooting

### "暂时无法确认地图版本" — cannot join games

Since the vendor's **2.1.x** client release (2026-11-28, `minVersion: 1.5.0`),
the lobby backend answers

```
GET /api/games/{id}/workshop-version  ->  {"manifest": null}
```

for **every** game and every account. The web UI's join button refuses to work
when it cannot compare your local map version against that value, which is what
"暂时无法确认地图版本，请稍后重试。" means.

The backend still accepts joins: it only requires the `X-Lobby-Workshop-Manifest`
header to be present, which the page fills in from *your local* Steam install.

So this client answers that question locally. `appworkshop_570.acf` records both
the installed manifest and Steam's `latest_manifest`; the proxy substitutes the
latter when the server returns null:

```
server:  {"manifest": null}
proxy :  {"manifest": "4981321815151273046"}   <- from local ACF
```

An outdated map is still reported as outdated, because `latest_manifest` is
compared against the installed manifest.

To disable the substitution and see the raw backend response:

```sh
AM_LOBBY_NO_VERSION_FALLBACK=1 am-lobby
```

### Other messages

| Message | Meaning |
|---|---|
| 请先在 Steam 中安装此地图。 | That game's Workshop item is not in `appworkshop_570.acf` — subscribe in Steam. |
| 请先在 Steam 中更新此地图。 | `latest_manifest` differs from the installed manifest — let Steam update it. |
| 未找到 Dota 2 安装清单 appworkshop_570.acf。 | Server says no Workshop manifest; the Steam install or library is wrong. |

## Notes on the backend

Worth stating plainly: `POST /api/desktop/session` issues a bearer token for
whatever Steam ID the caller claims, with **no Steam-side proof**. Reading the
lobby therefore needs no Steam login; *joining* a room still does. That is a
design property of the hosted backend, not of this client.

---

## Packaging notes

If you package this for Nix, two things matter:

1. **`dontStrip = true` / `dontPatchELF = true`.** Nix's fixup phase runs
   binutils over everything it recognises. .NET assemblies are PE/COFF files
   that binutils will happily rewrite, corrupting the PE machine field — after
   which CoreCLR fails with `0x8007000B "incorrect format"`. It compiles
   perfectly and cannot start, which is a confusing bug.
2. **`wwwroot/` must sit next to the binary.** It is runtime content, not an
   embedded resource.

---

## Status

| | |
|---|---|
| Linux x64 | ✅ **verified from the published release zip**: Steam detection, live lobby API, UI render |
| Linux arm64 | ⚠️ builds; untested |
| Windows x64 | ⚠️ builds; **not yet tested on real hardware** — see below |
| Windows arm64 | ⚠️ builds; untested |
| macOS | ⚠️ builds; untested, and the vendor client has no macOS story |

The Windows path reimplements the registry lookups, but I have no Windows
machine to verify against. If you can test it, please open an issue either way.

## Limitations

- No separate always-on-top roster window or modal accept dialog (the page has
  its own equivalents).
- No self-update (see above).
- Workshop downloads need `steamcmd` on Linux.
- The vendor's web assets are **not** MIT — see [LICENSE](LICENSE).

## License

MIT for the code; the `wwwroot/` assets remain the vendor's property. This is
an unofficial, unaffiliated port.
