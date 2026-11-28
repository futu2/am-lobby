'use strict';

// 页面只跑在大厅客户端自己的 WebView2 里：本机 Steam 能力由注入的 window.lobbyClientSteam 提供
// （/desktop/v2/*），不再有「浏览器 + Steam 助手」那套 loopback HTTP 兜底——那个方案已废弃。
const desktopSteam = window.lobbyClientSteam;
const steamBridgeUnavailable = 'desktopSteamUnavailable';
const steamManifestRequired = '未找到 Dota 2 安装清单 appworkshop_570.acf。';
const steamAccountRequired = '未检测到本机 Steam 登录账号，请先登录 Steam。';
const steamAccountMismatch = '本机 Steam 账号与大厅绑定的账号不一致。';
const steamManifestActions = new Set(['create-room', 'join-room', 'match', 'start-room', 'create-party', 'join-party']);
let steamBridgeReport = null;
let steamBridgePayload = '';
let steamBridgePending = null;

const selectedSteamManifest = () => steamBridgeReport;

function validBridgeVersion(version) {
  return typeof version === 'string' && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(version) &&
    version.split('.').every(part => Number(part) <= 65535);
}

// 网吧不少机器的 WebView2 内核偏旧（Chromium < 103 没有 AbortSignal.timeout），
// 直接调用会抛 TypeError: AbortSignal.timeout is not a function，整个请求就断在这里。
// 统一走这个函数，老内核用 AbortController + 定时器兜底。
function bridgeSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function steamInstallationIssue(steamId) {
  const report = selectedSteamManifest();
  if (!report) return steamBridgeUnavailable;
  if (!report.steamId) return steamAccountRequired;
  if (report.steamId !== steamId) return steamAccountMismatch;
  if (!report.path) return steamManifestRequired;
  return '';
}

function updateSteamBridge(payload, report) {
  if (steamBridgePayload === payload) return;
  steamBridgePayload = payload;
  steamBridgeReport = report;
  window.dispatchEvent(new Event('steam-bridge-changed'));
}

function requestSteamBridge(path, { method = 'GET', steamId, workshopVersion, steamPlatform, timeout = 3000 } = {}) {
  return desktopSteam.request(path, { method, steamId, workshopVersion, steamPlatform, timeout });
}

function refreshSteamBridge() {
  if (steamBridgePending) return steamBridgePending;
  steamBridgePending = (async () => {
    try {
      const response = await requestSteamBridge('/v2/status', { timeout: 8000 });
      if (!response.ok) throw new Error(steamBridgeUnavailable);
      const payload = await response.text();
      const report = JSON.parse(payload);
      if (report?.protocol !== 2 || !validBridgeVersion(report.version) ||
          typeof report.path !== 'string' || typeof report.nickname !== 'string' ||
          typeof report.steamId !== 'string' || (report.steamId && !/^\d{17}$/.test(report.steamId)) ||
          !Array.isArray(report.installed) || !report.installed.every(item =>
            Array.isArray(item) && item.length === 2 && item.every(value => typeof value === 'string' && /^\d{1,20}$/.test(value))))
        throw new Error(steamBridgeUnavailable);
      updateSteamBridge(payload, report);
      return report;
    } catch {
      updateSteamBridge('', null);
      return null;
    } finally {
      steamBridgePending = null;
    }
  })();
  return steamBridgePending;
}

function watchSteamBridge() {
  const refresh = () => { if (!document.hidden) void refreshSteamBridge(); };
  refresh();
  window.addEventListener('focus', refresh);
  window.setInterval(refresh, 6000);
}
