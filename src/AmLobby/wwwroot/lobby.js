'use strict';

const byId = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeHtml = value => protectContent(String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]));
const button = (label, action, options = {}) =>
  `<button type="button" class="button ${options.className || ''}" data-action="${action}"${options.value == null ? '' : ` data-value="${escapeHtml(options.value)}"`}${options.disabled ? ' disabled' : ''}${options.title ? ` title="${escapeHtml(options.title)}"` : ''}${options.describedBy ? ` aria-describedby="${escapeHtml(options.describedBy)}"` : ''}>${options.icon ? icon(options.icon) : ''}${escapeHtml(t(label))}</button>`;
const markup = new Map();
const gameSelectionKey = 'lobby-selected-game';
const invitationHistoryKey = 'lobby-seen-invitations';
const roomConnectionKey = 'lobby-last-steam-connection';
const state = {
  account: null, sessionLoaded: false, sessionError: '', snapshot: null, profiles: {}, social: null, partyActivity: {},
  page: 1, filter: 'all', password: '', snapshotError: '', socialError: '', roomStatus: null, myRoomPassword: null,
  chat: [], chatLines: 0, chatRoomId: null, chatError: '', roomError: '', lastHeartbeat: 0, generation: 0,
  chatOpen: false, chatUnread: false, chatInitialized: false,
  games: [], gameId: null, mapNames: new Map(), roomTickets: {}, roomRefreshSeconds: 5, tester: false,
  selectedRoomId: null, view: 'lobby', switchingGame: false, enteringRoom: false
};
const titles = { lobby: 'AM游戏大厅', friends: '好友列表', account: '账号设置' };
const labels = { friend: '好友申请', party: '小队邀请', room: '房间邀请' };
const roomConnectionPhases = {
  0: ['gathering', '集结中', ''],
  1: ['searching', '正在寻找服务器', '正在为房间分配可用服务器。'],
  2: ['starting', '正在启动专用服务器', '已分配服务器，正在启动对局。'],
  3: ['ready', '对局已启动', '']
};
const ready = () => Boolean(state.account?.ready);
const room = () => state.snapshot?.myRoom;
const party = () => state.snapshot?.myParty;
const isHost = () => Boolean(room() && room().hostPlayerId === state.account?.steamId);
const isListedRoom = candidate => candidate.canJoin === true && candidate.id !== room()?.id;
const isLeader = () => Boolean(party() && party().leaderId === state.account?.steamId);
const canPlay = (id = state.gameId) => state.games.some(game => game.id === id && game.playable);
const workshopCache = new Map();
const workshopVersions = new Map();
const workshopDownloads = new Map();
const workshopTags = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'div', 'dl', 'dt', 'em', 'font',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre',
  's', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul'
]);
const hiddenWorkshopTags = new Set(['embed', 'iframe', 'noscript', 'object', 'script', 'style', 'template']);
let workshopRequests = 0;
let seenInvitations = new Set();
let invitedInForeground = false;

function set(id, html) {
  if (markup.get(id) === html) return;
  byId(id).innerHTML = localizeMarkup(html);
  markup.set(id, html);
}

async function api(path, data, method = data === undefined ? 'GET' : 'POST', workshop = null) {
  const options = { method, headers: { 'X-Player-Lobby': '1' }, signal: bridgeSignal(25000) };
  if (workshop) {
    const manifest = selectedSteamManifest();
    if (manifest?.path) options.headers['X-Lobby-Steam-Manifest'] = '1';
    if (manifest?.steamId) options.headers['X-Lobby-Local-Steam'] = manifest.steamId;
    options.headers['X-Lobby-Workshop-Game'] = workshop.id;
    options.headers['X-Lobby-Workshop-Manifest'] = workshop.installed;
  }
  if (data !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api/' + path, options);
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (workshop && (payload?.error === '请先在 Steam 中更新此地图。' ||
        payload?.error === '暂时无法确认地图版本，请稍后重试。')) {
      workshopVersions.delete(workshop.id);
      void loadWorkshopVersion(workshop.id);
    }
    const error = new Error(t(payload?.error || '请求失败，请稍后重试。'));
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function game(action, data = {}) {
  const requiresManifest = steamManifestActions.has(action) || (action === 'auto-open' && Boolean(data.autoOpen));
  if (!requiresManifest) return api('game/' + action, data);
  const id = data.gameId || (action === 'start-room' || action === 'auto-open' ? room()?.gameId : null) || state.gameId;
  const workshop = await requireSteamInstallation(id);
  return api('game/' + action, { ...data, gameId: id }, 'POST', workshop);
}

function installedWorkshopManifest(id) {
  const value = selectedSteamManifest()?.installed.find(item => item[0] === id)?.[1];
  return value && value !== '0' ? value : null;
}

function workshopIssue(id) {
  if (!id) return '请先选择游戏。';
  const installed = installedWorkshopManifest(id);
  if (!installed) return '请先在 Steam 中安装此地图。';
  const version = workshopVersions.get(id);
  if (!version?.manifest) return version?.pending || !version ? '正在检查地图版本…' : '暂时无法确认地图版本，请稍后重试。';
  return version.manifest === installed ? '' : '请先在 Steam 中更新此地图。';
}

const gameInstallationIssue = id => steamInstallationIssue(state.account?.steamId) || workshopIssue(id);

async function requireSteamInstallation(id) {
  await refreshSteamBridge();
  const issue = steamInstallationIssue(state.account?.steamId);
  if (issue) throw new Error(issue);
  if (installedWorkshopManifest(id)) await loadWorkshopVersion(id);
  const versionIssue = workshopIssue(id);
  if (versionIssue) throw new Error(versionIssue);
  return { id, installed: installedWorkshopManifest(id) };
}

function steamAccountMismatchWarning() {
  return `<p class="steam-account-warning steam-account-mismatch" role="status">${escapeHtml(t(steamAccountMismatch))}
    <strong>无法开始游戏。</strong></p>`;
}

function steamInstallationPrompt(issue) {
  if (issue === steamAccountMismatch) return steamAccountMismatchWarning();
  return `<p class="steam-account-warning" role="status">${escapeHtml(t(issue))}</p>`;
}

function needsSteamSetup(issue) {
  return issue && (issue !== steamManifestRequired || !selectedSteamManifest()?.steamId);
}

function avatar(person, size = '') {
  return person?.avatar
    ? `<img class="avatar ${size}" src="${escapeHtml(person.avatar)}" alt="">`
    : `<span class="avatar ${size}" aria-hidden="true">${icon('user')}</span>`;
}

function player(id) {
  if (id && id === state.account?.steamId) return state.account;
  return state.profiles[id] || { nickname: id ? `Steam · ${id.slice(-6)}` : t('Steam 玩家') };
}

function empty(title, description, symbol, action = '') {
  return `<div class="empty"><span class="empty-icon">${icon(symbol)}</span><strong>${escapeHtml(t(title))}</strong>${description ? `<p>${escapeHtml(t(description))}</p>` : ''}${action}</div>`;
}

// 桌面客户端诊断：本机 Steam 识别结果 + 大厅服务端登录结果，方便排查到底卡在哪一步。
let diagnostics = null;
let diagnosticsAt = 0;

async function loadDiagnostics(force = false) {
  if (!desktopSteam) return null;
  if (!force && diagnostics && Date.now() - diagnosticsAt < 10000) return diagnostics;
  try {
    const response = await desktopSteam.request('/v2/diagnostics', { timeout: 5000 });
    diagnostics = response.ok ? await response.json() : null;
  } catch {
    diagnostics = null;
  }
  diagnosticsAt = Date.now();
  return diagnostics;
}

function diagnosticsText() {
  if (!diagnostics) return '';
  const steam = diagnostics.steam || {};
  const server = diagnostics.server || {};
  const lines = [
    `客户端版本：${diagnostics.client?.version || '未知'}`,
    `本机 Steam：${steam.detail || (steam.detected ? '已识别' : '未识别')}`,
    steam.diagnostic ? steam.diagnostic.split('\n').map(line => `  ${line}`).join('\n') : '',
    steam.executable ? `客户端路径：${steam.executable}` : '',
    steam.libraries?.length ? `Steam 目录：${steam.libraries.join(' | ')}` : '',
    `大厅服务端：${server.baseUrl || ''}`,
    `登录状态：${server.loggedIn ? '已登录' : '未登录'}${server.status ? `（HTTP ${server.status}）` : ''}`,
    !server.loggedIn && server.error ? `失败原因：${server.error}` : '',
    !server.loggedIn && server.detail ? `请求详情：${server.detail}` : '',
    server.lastAttempt ? `检测时间：${server.lastAttempt}` : '',
    `日志文件：${diagnostics.client?.log || ''}`
  ];
  return lines.filter(Boolean).join('\n');
}

function diagnosticsMarkup() {
  if (!diagnostics) return '';
  const steam = diagnostics.steam || {};
  const server = diagnostics.server || {};
  const steamOk = Boolean(steam.detected);
  const serverOk = Boolean(server.loggedIn);
  return `<section class="panel padded"><h2>诊断信息</h2>
    <dl class="account-info">
      <div><dt>本机 Steam</dt><dd class="${steamOk ? 'status' : 'steam-account-warning'}">${escapeHtml(steam.detail || '未识别')}</dd></div>
      ${steam.diagnostic ? `<div><dt>读取详情</dt><dd class="diagnostic">${escapeHtml(steam.diagnostic)}</dd></div>` : ''}
      ${steam.executable ? `<div><dt>客户端路径</dt><dd>${escapeHtml(steam.executable)}</dd></div>` : ''}
      ${steam.libraries?.length ? `<div><dt>Steam 目录</dt><dd>${steam.libraries.map(escapeHtml).join('<br>')}</dd></div>` : ''}
      <div><dt>大厅服务端</dt><dd class="${serverOk ? 'status' : 'steam-account-warning'}">${escapeHtml(server.baseUrl || '')}${serverOk ? ' · 已登录' : ` · 未登录${server.status ? `（HTTP ${server.status}）` : ''}`}</dd></div>
      ${!serverOk && server.error ? `<div><dt>失败原因</dt><dd>${escapeHtml(server.error)}</dd></div>` : ''}
      ${!serverOk && server.detail ? `<div><dt>请求详情</dt><dd>${escapeHtml(server.detail)}</dd></div>` : ''}
      <div><dt>客户端版本</dt><dd>${escapeHtml(diagnostics.client?.version || '')}</dd></div>
      <div><dt>日志文件</dt><dd>${escapeHtml(diagnostics.client?.log || '')}</dd></div>
    </dl>
    <div class="actions">${button('复制诊断信息', 'copy-diagnostics', { className: 'secondary' })}${button('重新检测', 'retry-session', { className: 'quiet' })}</div>
  </section>`;
}

function gate() {
  if (!state.sessionLoaded) return ['正在识别本机 Steam 账号', '请稍候。', ''];
  if (state.sessionError) return ['无法进入大厅', state.sessionError, button('重新检测', 'retry-session', { className: 'secondary' })];
  if (!state.account) return ['未识别到本机 Steam 账号', '请先在本机登录 Steam 或蒸汽平台，再重新检测。',
    button('重新检测', 'retry-session', { className: 'secondary' })];
  return ['设置大厅昵称', '大厅中的其他玩家会看到你的昵称。', button('设置昵称', 'nickname')];
}

function renderIdentity() {
  const account = state.account;
  const name = account?.nickname || t('我的账号');
  const profileText = !account
    ? (state.sessionError ? '登录失败' : '未识别 Steam')
    : (account.ready ? 'Steam 已登录' : '待设置昵称');
  set('sidebar-profile', `<button class="profile-tile" type="button" data-action="${account ? 'account' : 'retry-session'}" aria-label="${account ? '账号设置' : '重新检测本机 Steam'}">${avatar(account)}<span><strong>${escapeHtml(name)}</strong><small>${profileText}</small></span></button>`);
  set('top-account', account
    ? `<a class="top-login" href="#account">${avatar(account, 'small')}${escapeHtml(name)}</a>`
    : `<div class="actions account-entry"><button class="top-login" type="button" data-action="retry-session">${icon('refresh')}重新检测</button></div>`);
  const roomActionUnavailable = !canPlay() || Boolean(workshopIssue(state.gameId)) || !state.snapshot || state.switchingGame ||
    state.enteringRoom || Boolean(room()) || Boolean(party() && !isLeader());
  const installationIssue = account?.steamId && steamInstallationIssue(account.steamId);
  set('hero-action', !ready() ? gate()[2] : needsSteamSetup(installationIssue)
    ? steamInstallationPrompt(installationIssue)
    : button('快速匹配', 'match', { icon: 'play', className: 'hero-button', disabled: roomActionUnavailable }) +
      button('创建房间', 'create-room', { icon: 'plus', className: 'secondary hero-button', disabled: roomActionUnavailable }));
  const switchLocked = Boolean(room()) || state.enteringRoom || state.switchingGame;
  set('switch-control', `<span${room() ? ' title="请先离开当前房间，再切换游戏。"' : ''}>${button('切换游戏', 'switch-game', { className: 'quiet', disabled: switchLocked })}</span>`);
}

function workshopUrl(value) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value, 'https://steamcommunity.com/');
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function workshopImageUrl(value) {
  const url = workshopUrl(value);
  if (!url || url.port) return null;
  const host = url.hostname;
  return host === 'images.steamusercontent.com' || host === 'steamuserimages-a.akamaihd.net' || host.endsWith('.steamstatic.com')
    ? url.href : null;
}

function sanitizeWorkshopMarkup(html) {
  if (!html) return '';
  const source = document.createElement('template');
  const result = document.createElement('template');
  source.innerHTML = html;

  // The source fragment stays inert. Rebuild only the allowed elements and attributes.
  function copy(parent, content) {
    for (const node of content.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        parent.append(node.data);
        continue;
      }
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || hiddenWorkshopTags.has(node.localName)) continue;
      const tag = node.localName;
      if (!workshopTags.has(tag)) {
        copy(parent, node);
        continue;
      }

      const element = result.content.ownerDocument.createElement(tag);
      if (tag === 'a') {
        const url = workshopUrl(node.getAttribute('href'));
        if (url) {
          element.href = url.href;
          element.target = '_blank';
          element.rel = 'noopener noreferrer';
        }
      } else if (tag === 'img') {
        const url = workshopImageUrl(node.getAttribute('src'));
        if (!url) continue;
        element.loading = 'lazy';
        element.alt = node.getAttribute('alt') || '';
        element.src = url;
      } else if (tag === 'font') {
        const color = node.getAttribute('color')?.trim();
        if (color && /^(?:#[0-9a-f]{3}(?:[0-9a-f]{3})?|[a-z]{3,20})$/i.test(color))
          element.setAttribute('color', color);
      }
      copy(element, node);
      parent.append(element);
    }
  }

  copy(result.content, source.content);
  return protectContent(result.innerHTML);
}

function renderGames() {
  const id = state.gameId;
  byId('lobby-picker').hidden = Boolean(id);
  byId('lobby-rooms').hidden = !id;
  if (!id || gameDialog.open) renderGameCards(gameDialog.open ? 'switch-catalog' : 'game-catalog');
  if (!id) return;

  byId('hero-title').textContent = gameTitle(id);
  renderGameUpdate(id);
  byId('workshop').hidden = false;
  const cached = workshopCache.get(id);
  const data = cached?.loading ? null : cached;
  const cover = workshopImageUrl(data?.imageUrl);
  set('lobby-hero-art', cover ? `<img class="lobby-hero-cover" src="${escapeHtml(cover)}" alt="" decoding="async">` : '');
  set('workshop-body', `<div class="stack workshop-content">${data?.title ? `<strong>${escapeHtml(data.title)}</strong>` : ''}
    ${data?.descriptionHtml ? `<div class="workshop-description">${data.descriptionHtml}</div>` :
      data?.description ? `<p class="workshop-text">${escapeHtml(data.description)}</p>` : ''}
    ${data?.unavailable && !data?.title ? '<p class="hint">游戏介绍暂不可用。</p>' : (!data ? '<p class="hint">正在读取游戏介绍…</p>' : '')}
    <a class="button quiet" href="https://steamcommunity.com/sharedfiles/filedetails/?id=${encodeURIComponent(id)}&amp;l=${language === 'en' ? 'english' : 'schinese'}" target="_blank" rel="noopener noreferrer">打开 Steam 创意工坊</a></div>`);
  set('changelog-body', data?.changes?.length
    ? data.changes.map(change => `<article class="workshop-change"><strong>${escapeHtml(change.date)}</strong>
      ${change.textHtml ? `<div class="workshop-description">${change.textHtml}</div>` :
        change.text ? `<p class="workshop-text">${escapeHtml(change.text)}</p>` : ''}</article>`).join('')
    : `<p class="hint">${!data ? '正在读取更新日志…' : data.unavailable ? '更新日志暂不可用。' : '暂无更新日志。'}</p>`);
}

function loadWorkshopVersion(id) {
  const cached = workshopVersions.get(id);
  if (cached?.pending) return cached.pending;
  if (cached?.retryAt > Date.now()) return Promise.resolve(cached.manifest);
  const version = { manifest: cached?.manifest ?? null, retryAt: 0, pending: null };
  workshopVersions.set(id, version);
  version.pending = api(`games/${encodeURIComponent(id)}/workshop-version`).then(result => {
    version.manifest = result?.manifest || null;
    return version.manifest;
  }).catch(() => {
    version.manifest = null;
    return null;
  }).finally(() => {
    version.pending = null;
    version.retryAt = Date.now() + (version.manifest ? 60000 : 15000);
    if (state.gameId === id) {
      render();
      if (inviteDialog.open) renderInvitationList();
    }
  });
  return version.pending;
}

function renderGameUpdate(id) {
  const report = selectedSteamManifest();
  if (!ready() || report?.steamId !== state.account.steamId) {
    set('game-update', '');
    return;
  }
  void loadWorkshopVersion(id);
  const version = workshopVersions.get(id);
  const installed = installedWorkshopManifest(id);
  const current = Boolean(installed && version.manifest === installed);
  const job = workshopDownloads.get(id);
  const running = job?.state === 'running';
  const message = current ? '工坊地图已是最新版本。' : running ? 'Steam 正在下载地图，请稍候…' :
    !installed ? '本机尚未安装此地图。' : version.manifest ? '工坊地图有可用更新。' :
    version.pending ? '正在检查地图版本…' : '暂时无法确认地图版本。';
  const failure = !current && job?.state === 'failed' ? `<p class="steam-account-warning">${escapeHtml(t(workshopDownloadError(job.code)))}</p>` : '';
  const update = current ? '' : report.workshopDownload === true
    ? button(installed ? '更新' : '下载', 'update-workshop', { className: 'secondary', value: id, disabled: running })
    : `<p class="hint">${escapeHtml(t('workshopNeeds64Bit'))}</p>`;
  const downloads = !current && (running || job?.state === 'failed')
    ? '<a class="button quiet" href="steam://open/downloads">打开 Steam 下载</a>' : '';
  set('game-update', `<p class="hint">${escapeHtml(t(message))}</p>${update}${downloads}${failure}`);
}

function workshopDownloadError(code) {
  if (code === 3) return '未找到 Dota 2 安装，请先在 Steam 中安装 Dota 2。';
  if (code === 4) return steamAccountMismatch;
  if (code === 6) return 'Steam 尚未完成地图下载，请检查 Steam 下载队列。';
  return 'Steam 未能完成地图下载，请检查 Steam 下载队列后重试。';
}

async function watchWorkshopDownload(id, steamId, job) {
  try {
    while (job.state === 'running') {
      await new Promise(resolve => window.setTimeout(resolve, 1500));
      const response = await requestSteamBridge(`/v2/download/${encodeURIComponent(id)}`, { steamId });
      if (!response.ok) throw new Error();
      Object.assign(job, await response.json());
    }
    await refreshSteamBridge();
  } catch {
    job.state = 'failed';
    job.code = 5;
  }
  if (state.gameId === id) render();
}

function playableGames() {
  return state.games.filter(game => game.playable);
}

function renderGameCards(target) {
  const games = playableGames();
  const currentRoom = !state.gameId ? room() : null;
  let catalog;
  if (games.length) {
    catalog = `<div class="game-grid">${games.map(item => {
      const name = gameTitle(item.id);
      const cover = workshopImageUrl(workshopCache.get(item.id)?.imageUrl);
      const current = item.id === state.gameId;
      return `<article class="panel game-card">
        <div class="game-card-art" aria-hidden="true">
          <span class="game-card-icon">${icon('rooms')}</span>
          ${cover ? `<img class="game-card-cover" src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async">` : ''}
        </div>
        <div class="game-card-body">
          <h2>${escapeHtml(name)}</h2>
          ${button(current ? '当前游戏' : state.gameId ? '切换到此游戏' : '进入大厅', 'select-game',
            { value: item.id, disabled: current || state.switchingGame || Boolean(currentRoom && currentRoom.gameId !== item.id),
              icon: 'door', className: current ? 'secondary' : '' })}
        </div>
      </article>`;
    }).join('')}</div>`;
  } else if (state.sessionError) {
    catalog = empty('无法加载游戏', state.sessionError, 'rooms', button('重试', 'retry-session', { className: 'secondary' }));
  } else {
    catalog = state.sessionLoaded
      ? empty('暂无游戏', '请稍后再回来查看。', 'rooms')
      : empty('正在加载游戏', '请稍候。', 'rooms');
  }
  if (!currentRoom) return set(target, catalog);
  const status = state.roomError ? null : state.roomStatus?.status;
  const action = status === 0 ? button('离开房间', 'leave-room', { className: 'quiet' })
    : isHost() && [1, 2].includes(status) ? button('取消匹配', 'cancel-room', { className: 'quiet' }) : '';
  set(target, `<div class="stack"><section class="panel padded">
    <p class="hint">你仍在原游戏的房间中。离开后可选择其他游戏。</p>
    ${action ? `<div class="actions">${action}</div>` : ''}</section>${catalog}</div>`);
}

function gameTitle(id) {
  return workshopCache.get(id)?.title || '#' + id;
}

function loadVisibleWorkshops() {
  const ids = state.view === 'lobby' && (!state.gameId || gameDialog.open)
    ? playableGames().map(item => item.id) : [state.gameId];
  for (const id of ids) {
    if (workshopRequests >= 4) break;
    const previous = workshopCache.get(id);
    if (!id || previous?.refreshAt > Date.now() || !state.games.some(item => item.id === id)) continue;
    workshopCache.set(id, previous ? { ...previous, refreshAt: Infinity } : { refreshAt: Infinity, loading: true });
    workshopRequests++;
    api(`games/${encodeURIComponent(id)}/workshop?language=${language}`).then(data => {
      const cacheMs = Math.min(60000, Math.max(1000, data?.cacheRemainingMs ?? 60000));
      const refreshAt = Date.now() + cacheMs;
      if (!data?.title && previous?.title) {
        workshopCache.set(id, { ...previous, refreshAt });
        return;
      }
      const changes = (data?.changes || []).map(change => ({ ...change, textHtml: sanitizeWorkshopMarkup(change.textHtml) }));
      workshopCache.set(id, { ...data, changes, descriptionHtml: sanitizeWorkshopMarkup(data?.descriptionHtml), refreshAt });
    }).catch(() => {
      workshopCache.set(id, { ...(previous ?? { unavailable: true }), refreshAt: Date.now() + 60000 });
    }).finally(() => {
      workshopRequests--;
      renderGames();
      loadVisibleWorkshops();
    });
  }
}

function roomJoinButton(candidate, label = '加入') {
  // 房间状态不是 0（集结中）就置灰「切换房间」：找服务器/启动服务器/已开局时离开会把这一局拆掉（服务端也会拒）。
  // 不在房间里时 roomStatus 可能还是上一个房间的残留，所以必须带上 room() 判断。
  const busy = Boolean(room()) && (state.roomStatus?.status ?? 0) !== 0;
  const canJoin = !busy && candidate.canJoin && canPlay() && !gameInstallationIssue(state.gameId) && Boolean(state.roomTickets[candidate.id]) &&
    (!party() || isLeader()) && !state.enteringRoom && !state.switchingGame;
  return button(room() ? '切换房间' : label, 'join-room', {
    value: candidate.id,
    disabled: !canJoin,
    className: 'secondary',
    title: busy ? '房间正在开局，暂时不能切换房间' : ''
  });
}

const indexMapNames = names => new Map((names || []).map(map => [map.mapName, map]));
function localizedMapName(mapName, names) {
  const map = names.get(mapName);
  return (language === 'en' ? map?.nameEn : map?.nameZh) || mapName || t('未知地图');
}
const roomMapName = item => localizedMapName(item.mapName, state.mapNames);
const roomDescription = item => item?.name?.trim() || '';
function roomDescriptionLine(item) {
  const description = roomDescription(item);
  return description ? `<p class="room-description">${escapeHtml(description)}</p>` : '';
}
const roomHostLine = item => item.hostPlayerId
  ? `<small class="room-host"><span>${escapeHtml(player(item.hostPlayerId).nickname)}</span>${roleBadge('host')}</small>` : '';
const roomPlayerCount = item => `${escapeHtml(item.memberCount ?? 0)} / ${escapeHtml(item.maxMembers ?? '—')}`;

function renderRooms() {
  const snapshot = state.snapshot;
  const listed = snapshot?.rooms || [];
  const rooms = listed.filter(isListedRoom);
  const count = byId('room-count');
  count.hidden = !snapshot || Boolean(state.snapshotError);
  const totalPages = Math.max(1, Number(snapshot?.totalPages || 1));
  if (snapshot) count.textContent = String(totalPages === 1 ? rooms.length : snapshot.total ?? rooms.length);
  const selected = state.filter === 'private' ? 'private-rooms' : 'all-rooms';
  for (const tab of document.querySelectorAll('.tabs button')) {
    const active = tab.dataset.action === selected;
    tab.classList.toggle('active', active);
    if (tab.classList.contains('tab')) tab.setAttribute('aria-pressed', active);
    tab.disabled = !ready() || (!canPlay() && tab.dataset.action !== 'refresh');
  }
  if (!ready()) {
    const [title, description, action] = gate();
    set('room-list', empty(title, description, 'lock', state.sessionError ? action : ''));
    return;
  }
  if (state.snapshotError) {
    set('room-list', empty('无法加载房间', state.snapshotError, 'rooms', button('重试', 'refresh', { className: 'secondary' })));
    return;
  }
  if (!canPlay()) return set('room-list', empty('该游戏当前不可玩', '请选择其他游戏。', 'rooms'));
  if (!snapshot) return set('room-list', empty('正在加载房间', '请稍候。', 'rooms'));
  const pagination = state.page > 1 || totalPages > 1
    ? `<div class="pagination">${button('上一页', 'page', { value: state.page - 1, disabled: state.page <= 1, className: 'quiet' })}<span>${state.page} / ${totalPages}</span>${button('下一页', 'page', { value: state.page + 1, disabled: state.page >= totalPages, className: 'quiet' })}</div>` : '';
  if (!rooms.length) {
    set('room-list', empty('暂无房间', state.filter === 'private' ? '没有找到使用此密码的房间。' : '可以创建房间，或稍后刷新列表。', 'rooms') + pagination);
    return;
  }
  set('room-list', rooms.map(item => `<div class="room-row"><span class="room-marker">${icon(state.filter === 'private' ? 'lock' : 'rooms')}</span>
      <div class="room-summary"><div class="room-title-line">
        <button class="room-title" type="button" data-action="preview-room" data-value="${escapeHtml(item.id)}">${escapeHtml(roomMapName(item))}</button>
        ${roomHostLine(item)}</div>${roomDescriptionLine(item)}</div>
      <span class="room-players" aria-label="房间人数">${roomPlayerCount(item)}</span>
      ${roomJoinButton(item)}</div>`).join('') + pagination);
}

function renderAside() {
  const account = state.account;
  byId('lobby-team-panels').hidden = !ready();
  if (ready()) {
    set('lobby-aside', '');
    return;
  }
  const [, , action] = gate();
  const steps = [
    ['steam', '本机 Steam 账号', Boolean(account?.steamId)],
    ['user', '设置大厅昵称', Boolean(account?.nickname)]
  ];
  const serverLine = diagnostics?.server && !diagnostics.server.loggedIn
    ? `<p class="hint">大厅服务端：${escapeHtml(diagnostics.server.error || '未连接')}</p>` : '';
  set('lobby-aside', `<h2 class="aside-heading">账号</h2><section class="panel side-card"><h2>开始游玩</h2>
    <p>客户端会自动识别本机登录的 Steam 或蒸汽平台账号，无需注册，也不需要输入密码。</p>
    <ul class="checklist">${steps.map(([symbol, label, done]) =>
      `<li>${icon(symbol)}<span>${label}</span>${done ? '<span class="done" aria-label="已完成">' + icon('check') + '</span>' : '<small>未完成</small>'}</li>`).join('')}</ul>
    ${serverLine}
    ${action.replace('class="button ', 'class="button wide secondary ')}</section>`);
}

function roleBadge(role) {
  const host = role === 'host';
  const label = escapeHtml(t(host ? '房主' : '队长'));
  return `<span class="role-badge ${role}" role="img" aria-label="${label}" title="${label}">${icon(host ? 'crown' : 'flag')}</span>`;
}

function people(items, controls = () => '', status = () => '', badge = () => '') {
  return items.map(item => `<div class="person-row">${avatar(item)}<div class="row-heading"><strong>${escapeHtml(item.nickname)}${badge(item)}</strong>${status(item)}</div><div class="actions">${controls(item)}</div></div>`).join('');
}

// ---------------------------------------------------------------- 房间成员（客户端吸附面板）
// 成员名单不在网页里画了，改成推给桌面客户端，由它贴在主窗口右侧显示。
// 浏览器里没有这个接口，什么都不做（网页版已下线，这里只是兜底）。
let lastRosterSignature = '';

function syncRoster(room, canEdit) {
  const bridge = window.lobbyClientSteam;
  if (!bridge || !room) return '';
  const members = (room.members || []).map(member => {
    const person = player(member.id) || {};
    return {
      id: String(member.id ?? ''),
      name: person.nickname || '',
      avatar: person.avatar || '',
      host: Boolean(member.isHost || member.id === room.hostPlayerId)
    };
  });
  const payload = {
    roomId: String(room.id || ''),
    title: roomMapName(room) || '',
    max: Number(room.maxMembers || 0),
    canKick: Boolean(canEdit),
    self: state.account?.steamId || '',
    members
  };
  const signature = JSON.stringify(payload);
  if (signature === lastRosterSignature) return '';
  lastRosterSignature = signature;
  try {
    bridge.request('/v2/roster', { method: 'POST', body: payload, timeout: 3000 }).catch(() => { });
  } catch { }
  return '';
}

/** 离开房间/看别人的房间：让客户端把面板收起来。 */
function clearRoster() {
  if (!window.lobbyClientSteam || lastRosterSignature === '') return;
  lastRosterSignature = '';
  try {
    window.lobbyClientSteam.request('/v2/roster', { method: 'POST', body: { roomId: '' }, timeout: 3000 }).catch(() => { });
  } catch { }
}

// 客户端面板上的「移出」按钮最终回到这里，走和网页里完全一样的一条请求。
window.lobbyKick = steamId => {
  if (!steamId) return;
  Promise.resolve(game('kick-room', { value: String(steamId) })).catch(error => toast(error.message));
};

function roomMemberList(room, controls) {
  const members = (room.members || []).map(member => ({ ...player(member.id), ...member }));
  return `<div class="member-list room-member-list" data-room-id="${escapeHtml(room.id)}" role="region" aria-label="房间成员" tabindex="0">${people(
    members, controls, undefined, member => member.isHost || member.id === room.hostPlayerId ? roleBadge('host') : '')}</div>`;
}

function setRoomDetails(roomId, html) {
  const panel = byId('room-controls');
  const previous = panel.querySelector('.room-member-list');
  const preserveScroll = previous?.dataset.roomId === String(roomId);
  const scrollTop = preserveScroll ? previous.scrollTop : 0;
  const hadFocus = preserveScroll && document.activeElement === previous;

  set('room-controls', html);
  if (!preserveScroll) return;
  const members = panel.querySelector('.room-member-list');
  if (!members || members === previous) return;
  members.scrollTop = scrollTop;
  if (hadFocus) members.focus({ preventScroll: true });
}

let lastRoomConnection = '';
let roomConnectionPending = false;
let waitingForDota2 = false;
// 只有在本进程里亲眼看到这一局「集结/找服务器/启动中 → 对局已启动」，才允许自动连接。
// 打开大厅时房间已经是对局已启动（客户端刚更新完、玩家正在游戏里）不自动连，避免把人从游戏里拽出来。
let autoConnectArmed = '';
// 第一份快照不算「换房」：页面刚打开时房间可能已经在对局中，不能因此上膛。
let snapshotSeen = false;

function roomConnectionScope(current) {
  return `${state.account.steamId}/${current.id}/`;
}

function readyRoomConnection() {
  const current = room();
  const status = state.roomStatus;
  if (!ready() || !current || !canPlay() || state.roomError || status?.status !== 3 || !status.inRoom || !status.serverAddress ||
      gameInstallationIssue(current.gameId || state.gameId)) return null;
  const report = selectedSteamManifest();
  const { platform } = report;
  if (platform !== 'steam' && platform !== 'steam-china') return null;
  const address = status.serverAddress;
  return { address, platform, steamId: report.steamId, gameId: current.gameId || state.gameId,
    viaHelper: report.serverConnect === true && report.dota2Startup === true, key: roomConnectionScope(current) + address };
}

function markRoomConnection(key) {
  lastRoomConnection = key;
  try { localStorage.setItem(roomConnectionKey, key); } catch { /* Keep the attempt in this page. */ }
}

function resetRoomConnection(current) {
  const scope = roomConnectionScope(current);
  if (lastRoomConnection.startsWith(scope)) lastRoomConnection = '';
  try {
    if (localStorage.getItem(roomConnectionKey)?.startsWith(scope)) localStorage.removeItem(roomConnectionKey);
  } catch { /* The in-memory attempt is already cleared. */ }
}

async function launchRoomConnection(connection) {
  const deadline = Date.now() + 120000;
  do {
    const latest = readyRoomConnection();
    if (!latest?.viaHelper || latest.key !== connection.key || latest.platform !== connection.platform) return;
    // 客户端会先等 1 秒再发 steam://connect，这里给足超时，别在它还没回应时就中断。
    const response = await requestSteamBridge(`/v2/connect/${connection.address}`, {
      method: 'POST', steamId: connection.steamId, steamPlatform: connection.platform, timeout: 10000
    });
    if (response.status !== 202) {
      // 502 = 协议、explorer、exe 三种发送方式全失败（Steam 没装/没登录/被安全软件拦），细节看客户端日志。
      if (response.status === 502) throw new Error('无法启动 Steam 客户端，请确认 Steam 已登录后重试。');
      if (!response.ok) throw new Error('desktopConnectFailed');
      markRoomConnection(connection.key);
      return;
    }
    if (!waitingForDota2) {
      waitingForDota2 = true;
      renderRoom();
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  } while (Date.now() < deadline);
  throw new Error('Dota 2 启动超时，请在客户端启动后重试连接。');
}

function finishRoomConnection() {
  roomConnectionPending = false;
  waitingForDota2 = false;
  renderRoom();
}

function maybeAutoConnect() {
  if (roomConnectionPending) return;
  const connection = readyRoomConnection();
  if (!connection?.viaHelper || lastRoomConnection === connection.key) return;
  // 没看到过这一局开局（第一次拿到的状态就是 3）就只显示「重连游戏」按钮，等玩家自己点。
  if (!connection.key.startsWith(autoConnectArmed) || !autoConnectArmed) return;
  try {
    if (localStorage.getItem(roomConnectionKey) === connection.key) return;
  } catch { /* The in-memory attempt still prevents repeats. */ }
  lastRoomConnection = connection.key;
  roomConnectionPending = true;
  renderRoom();
  void launchRoomConnection(connection)
    .catch(error => toast(error?.message || '自动连接失败，请点击连接按钮重试。', true))
    .finally(finishRoomConnection);
}

function roomInviteIssue() {
  if (state.roomError || state.roomStatus?.inRoom !== true || state.roomStatus.status == null)
    return '暂时无法确认房间可邀请好友，请稍后重试。';
  return state.roomStatus.status === 0 ? '' : '房间已开始游戏，无法邀请好友。';
}

function roomDetailsHeading(item) {
  const shortId = String(item.id ?? '').slice(0, 8);
  return `<div class="room-title-line"><h2>${escapeHtml(roomMapName(item))}</h2>${roomHostLine(item)}</div>
    <p class="hint" aria-label="房间人数">${roomPlayerCount(item)}</p>
    ${shortId ? `<p class="hint">房间 ID · ${escapeHtml(shortId)}</p>` : ''}${roomDescriptionLine(item)}`;
}

function roomStatusMarkup(status, connection, action = '') {
  const serverPhase = roomConnectionPhases[status?.status];
  if (state.roomError || !serverPhase) {
    const message = state.roomError || '正在查询房间状态…';
    return `<p class="hint">${escapeHtml(t(message))}</p>`;
  }
  const [phase, title, description] = connection?.viaHelper && waitingForDota2
    ? ['waiting', '等待 Dota 2 启动', 'Dota 2 启动后会自动连接服务器。']
    : serverPhase;
  return `<div class="room-connection${action ? ' has-action' : ''}" data-state="${phase}">
    <span class="connection-symbol" aria-hidden="true">${phase === 'gathering' ? icon('users') : '<span></span><span></span><span></span>'}</span>
    <div role="status" aria-atomic="true"><p class="connection-title">${escapeHtml(t(title))}</p>
      ${description ? `<p class="connection-description">${escapeHtml(t(description))}</p>` : ''}</div>
    ${action ? `<div class="connection-action">${action}</div>` : ''}
    <span class="connection-track" aria-hidden="true"></span>
  </div>`;
}

function renderRoom() {
  const current = room();
  const preview = state.snapshot?.rooms?.find(item => item.id === state.selectedRoomId && isListedRoom(item));
  if (preview) {
    // 看的是别人的房间：右侧面板收起来，成员仍然在卡片里预览。
    clearRoster();
    return setRoomDetails(preview.id, `<section class="panel padded">${roomDetailsHeading(preview)}
      ${preview.members?.length ? roomMemberList(preview) : ''}
      <div class="actions">${roomJoinButton(preview, '加入房间')}${current ? button('返回我的房间', 'show-room', { className: 'quiet' }) : ''}</div></section>`);
  }
  if (!current) {
    clearRoster();
    return set('room-controls', '<section class="panel padded"><h2>房间信息</h2><p class="hint">你还没有加入房间。</p></section>');
  }
  const status = state.roomStatus;
  const host = isHost();
  const gathering = status?.status === 0;
  const canEdit = host && gathering;
  const canPlayLocally = !gameInstallationIssue(current.gameId || state.gameId);
  const minimumPlayers = state.mapNames.get(current.mapName)?.minimumPlayers ?? 1;
  // 测试者可以直接开局（服务端会改成开一次接受窗口），所以人数不足也不拦按钮。
  const needsPlayers = canEdit && !state.tester && minimumPlayers > 1 && (current.memberCount ?? 0) < minimumPlayers;
  const connection = readyRoomConnection();
  // 「重连游戏」只在「对局已启动」时出现（等 Dota 2 启动的那一段不重复给按钮），
  // 颜色跟着状态块的 signal 走，不再单独占一排。
  const reconnect = connection?.viaHelper && !waitingForDota2
    ? button(roomConnectionPending ? '正在连接…' : '重连游戏', 'connect-room',
      { icon: 'play', className: 'reconnect', disabled: roomConnectionPending })
    : '';
  const password = state.myRoomPassword ?? t('密码暂不可用');
  const controls = [
    canEdit && button('开始对局', 'start-room', { icon: 'play', disabled: needsPlayers || !canPlay(current.gameId) || !canPlayLocally }),
    canEdit && button('房间设置', 'room-settings', { className: 'secondary' }),
    canEdit && button('打乱成员', 'shuffle-room', { className: 'quiet' }),
    host && [1, 2].includes(status?.status) && button('取消匹配', 'cancel-room', { className: 'quiet' }),
    gathering && button('离开房间', 'leave-room', { className: 'quiet' })
  ].filter(Boolean).join('');
  setRoomDetails(current.id, `<section class="panel padded">${roomDetailsHeading(current)}
    <p class="hint room-password"><span>房间密码</span><span class="room-password-value">${escapeHtml(password || t('无密码'))}</span></p>
    ${roomStatusMarkup(status, connection, reconnect)}
    ${connection && !connection.viaHelper ? `<p class="hint">${escapeHtml(t('desktopSteamUnavailable'))}</p>` : ''}
    ${syncRoster(current, canEdit)}
    <div class="actions">${controls}${host && !roomInviteIssue() ? button('邀请好友', 'choose-friend', { className: 'secondary', icon: 'friend', value: 'room' }) : ''}</div>
    ${needsPlayers ? `<p class="hint">${escapeHtml(t('开局至少需要 {count} 人。').replace('{count}', minimumPlayers))}</p>` : ''}
    </section>`);
}

// ---------------------------------------------------------------- 人满接受对局
// 房间人满后由服务端开一个 30 秒的接受窗口：全部接受才调用开局，没接受的会被房主踢出房间。
// 桌面客户端里这个窗口是原生 WPF 的（页面只把房间 ID 交给客户端，由它自己轮询和提交），
// 浏览器/老客户端才退回下面这套 HTML 弹窗。
const acceptDialog = byId('accept-dialog');
let acceptState = null;
let acceptRoomId = null;
let acceptDeadlineAt = 0;
let acceptPollTimer = null;
let acceptTickTimer = null;
let acceptResultKey = '';
const acceptMe = () => state.account?.steamId || '';
const acceptNative = Boolean(window.lobbyClientSteam);
let acceptNativeRound = '';
let acceptNativeBroken = false;
// 接受窗口不能按 Esc 关掉：要么接受，要么拒绝，否则就等 30 秒被处理。
acceptDialog.addEventListener('cancel', event => event.preventDefault());

// 交给原生窗口；返回 false 表示这次还是得用页面弹窗（浏览器或老客户端）。
function armNativeAcceptance(payload) {
  if (!acceptNative || acceptNativeBroken) return false;
  if (acceptNativeRound === payload.roundId) return true;
  acceptNativeRound = payload.roundId;
  const fallback = () => {
    acceptNativeBroken = true;
    acceptNativeRound = '';
    if (acceptState) renderHtmlAcceptance();
  };
  try {
    window.lobbyClientSteam.request(`/v2/accept/watch?roomId=${encodeURIComponent(payload.roomId)}`,
      { method: 'POST', timeout: 4000 }).then(response => { if (!response.ok) fallback(); }, fallback);
  } catch { fallback(); }
  return true;
}

function stopNativeAcceptance() {
  if (!acceptNative || !acceptNativeRound) return;
  acceptNativeRound = '';
  try { window.lobbyClientSteam.request('/v2/accept/stop', { method: 'POST', timeout: 3000 }).catch(() => {}); } catch { }
}

function renderHtmlAcceptance() {
  if (!acceptDialog.open) acceptDialog.showModal();
  renderAcceptance();
  startAcceptPolling();
}

function applyAcceptance(payload) {
  // 快照里没有 roomAccept 不代表窗口没了，可能只是这份快照比服务端开窗口早一拍。
  if (!payload) return;
  const myRoomId = room()?.id || null;
  const active = payload.active === true && Boolean(payload.roomId) && payload.roomId === (myRoomId || acceptRoomId);
  if (active) {
    acceptRoomId = payload.roomId;
    acceptState = payload;
    // 服务端给的是剩余毫秒，换算成本地截止时间，倒计时就不受两边时钟差影响。
    acceptDeadlineAt = Date.now() + Math.max(0, Number(payload.remainingMs || 0));
    if (!armNativeAcceptance(payload)) renderHtmlAcceptance();
    return;
  }

  acceptState = null;
  stopAcceptPolling();
  stopNativeAcceptance();
  if (acceptDialog.open) acceptDialog.close();
  const result = payload.result;
  const key = String(payload.roundId || payload.roomId || '') + ':' + (result ? result.kind : 'closed');
  if (result && key !== acceptResultKey) {
    acceptResultKey = key;
    const mine = Array.isArray(result.kicked) && result.kicked.includes(acceptMe());
    if (result.kind === 'started') toast('全体已接受，正在开始对局。');
    else if (result.kind === 'timeout') toast(mine ? '未在限定时间内接受，你已被移出房间。' : '有人未在限定时间内接受，已回到房间。', mine);
    else if (result.kind === 'cancelled') toast('房主未接受，本次开局取消。');
    else if (result.kind === 'failed') toast('开始对局失败，请稍后重试。', true);
  }
  acceptRoomId = null;
}

function renderAcceptance() {
  const me = acceptMe();
  const accepted = new Set(acceptState?.accepted || []);
  const declined = new Set(acceptState?.declined || []);
  const roster = acceptState?.roster || [];
  byId('accept-members').innerHTML = localizeMarkup(roster.map(id => {
    const person = player(id);
    const mark = accepted.has(id) ? `<small class="accept-state accepted">${escapeHtml(t('已接受'))}</small>`
      : declined.has(id) ? `<small class="accept-state declined">${escapeHtml(t('已拒绝'))}</small>`
      : `<small class="accept-state waiting">${escapeHtml(t('等待中'))}</small>`;
    return `<div class="person-row">${avatar(person)}<div class="row-heading"><strong>${escapeHtml(person.nickname)}</strong>${mark}</div></div>`;
  }).join(''));
  const answered = accepted.has(me) ? 'yes' : declined.has(me) ? 'no' : '';
  byId('accept-actions').innerHTML = answered
    ? `<p class="accept-note">${escapeHtml(t(answered === 'yes' ? '已接受，等待其他玩家…' : '已拒绝，正在返回房间…'))}</p>`
    : `${button('接受', 'room-accept')}${button('拒绝', 'room-decline', { className: 'quiet' })}`;
  renderAcceptanceCountdown();
}

function renderAcceptanceCountdown() {
  if (!acceptState) return;
  const left = Math.max(0, Math.ceil((acceptDeadlineAt - Date.now()) / 1000));
  const seconds = byId('accept-seconds');
  if (seconds.textContent !== String(left)) seconds.textContent = String(left);
  acceptDialog.classList.toggle('urgent', left <= 10);
}

function startAcceptPolling() {
  if (acceptPollTimer) return;
  acceptPollTimer = setInterval(() => { if (!document.hidden) void refreshAcceptance(); }, 1000);
  acceptTickTimer = setInterval(renderAcceptanceCountdown, 250);
}

function stopAcceptPolling() {
  if (acceptPollTimer) clearInterval(acceptPollTimer);
  if (acceptTickTimer) clearInterval(acceptTickTimer);
  acceptPollTimer = null;
  acceptTickTimer = null;
}

async function refreshAcceptance() {
  const roomId = acceptRoomId || room()?.id;
  if (!roomId) return;
  try { applyAcceptance(await api(`game/room-accept?roomId=${encodeURIComponent(roomId)}`)); }
  catch { /* 网络抖动就等下一秒，本地倒计时会先归零 */ }
}

async function answerAcceptance(accept) {
  const roomId = acceptState?.roomId || room()?.id;
  if (!roomId) return;
  if (!accept) toast('已拒绝本局。');
  try {
    applyAcceptance(await api('game/room-accept', { roomId, accept }));
  } catch (error) {
    toast(error.message, true);
    void refreshAcceptance();
  }
}

function resetChat(roomId) {  Object.assign(state, {
    chatRoomId: roomId, chat: [], chatLines: 0, chatError: '', chatInitialized: false, chatOpen: false, chatUnread: false
  });
  byId('chat-form').reset();
}

function updateChat(result) {
  const next = result?.lines ?? state.chatLines;
  const restarted = next < state.chatLines;
  if (restarted) {
    state.chat = [];
    state.chatUnread = false;
  }
  const previous = restarted ? 0 : state.chatLines;
  const messages = (result?.messages || []).filter(message => message.lines == null || message.lines > previous);
  if (state.chatOpen && state.view === 'lobby' && !document.hidden) {
    state.chatUnread = false;
  } else if (state.chatInitialized && !restarted && messages.some(message => message.steamId !== state.account.steamId)) {
    state.chatUnread = true;
  }
  state.chatLines = next;
  state.chat = [...state.chat, ...messages].slice(-100);
  state.chatInitialized = true;
}

function renderChat() {
  const available = state.view === 'lobby' && Boolean(room());
  byId('view-lobby').classList.toggle('chat-available', available);
  byId('room-chat').hidden = !available;
  byId('chat-panel').hidden = !available || !state.chatOpen;
  byId('chat-send').hidden = !available || !state.chatOpen;
  byId('chat-dot').hidden = !state.chatUnread;
  byId('chat-input').setAttribute('aria-label', t(state.chatUnread ? '聊天消息，有未读消息' : '聊天消息'));
  if (!available || !state.chatOpen) return;

  const feed = byId('chat-feed');
  const next = state.chat.map(message => `<p><strong>${escapeHtml(player(message.steamId).nickname)}</strong>　${escapeHtml(message.content)}</p>`).join('') ||
    `<p class="hint">${escapeHtml(t(state.chatError || '暂无消息。'))}</p>`;
  const scrollToEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 45;
  set('chat-feed', next);
  if (scrollToEnd) feed.scrollTop = feed.scrollHeight;
}

function toggleChat(open) {
  if (!room() || state.view !== 'lobby' || state.chatOpen === open) return;
  state.chatOpen = open;
  if (open) state.chatUnread = false;
  renderChat();
  if (open) {
    const feed = byId('chat-feed');
    feed.scrollTop = feed.scrollHeight;
  } else byId('rooms-heading').focus({ preventScroll: true });
}

function partyMemberStatus(member) {
  const activity = state.partyActivity[member.id];
  const label = activity === 'game' ? '游戏中' : activity === 'room' ? '房间中' : member.online ? '在线' : '离线';
  return `<small class="${activity || member.online ? 'status' : ''}">${label}</small>`;
}

function renderParty() {
  if (!ready()) return;
  const squad = party();
  const leader = isLeader();
  if (!squad) {
    const error = state.snapshotError;
    const disabled = Boolean(gameInstallationIssue(state.gameId));
    return set('party-detail', `<section class="panel padded"><h2>我的小队</h2><p class="hint">${escapeHtml(t(error || (state.snapshot ? '你还没有小队' : '正在加载小队')))}</p>
      ${state.snapshot && !error ? `<div class="actions">${button('创建小队', 'create-party', { icon: 'plus', disabled })}${button('加入小队', 'join-party', { className: 'secondary', disabled })}</div>` : ''}</section>`);
  }
  const members = (squad.members || []).map(member => ({ ...player(member.id), ...member }));
  const partyId = escapeHtml(t('小队 ID：{id}').replace('{id}', () => String(squad.id)));
  const copyLabel = escapeHtml(t('复制小队 ID'));
  set('party-detail', `<section class="panel padded"><h2>小队成员 <span class="count">${members.length} / ${escapeHtml(squad.maxMembers)}</span></h2>
    <p class="hint party-id"><span>${partyId}</span>
      <button class="icon-button party-id-copy" type="button" data-action="copy" data-value="${escapeHtml(squad.id)}" aria-label="${copyLabel}" title="${copyLabel}">${icon('copy')}</button></p>
    <div class="member-list">${people(members, member => leader && member.id !== state.account.steamId
      ? button('移出', 'kick-party', { value: member.id, className: 'quiet' }) : '',
    partyMemberStatus, member => member.id === squad.leaderId ? roleBadge('leader') : '')}</div>
    <div class="actions">${button('离开小队', 'leave-party', { className: 'quiet' })}${leader ? button('解散小队', 'confirm-disband', { className: 'danger' }) : ''}</div>
    ${leader ? `<div class="actions">${button('邀请好友', 'choose-friend', { className: 'secondary', icon: 'friend', value: 'party' })}</div>` : ''}</section>`);
}

function renderFriends() {
  const accountReady = ready();
  const incoming = accountReady ? incomingInvitations() : [];
  const hasFriendRequest = incoming.some(item => item.kind === 'friend');
  const friendsNav = byId('friends-nav');
  const requestDescription = 'pending-friend-request';
  friendsNav.classList.toggle('has-friend-request', hasFriendRequest);
  if (hasFriendRequest) friendsNav.setAttribute('aria-describedby', requestDescription);
  else friendsNav.removeAttribute('aria-describedby');
  if (!accountReady) {
    const [title, description, action] = gate();
    return set('friends-detail', `<div class="panel">${empty(state.sessionError ? title : '完成账号设置后添加好友', description, 'friend', action)}</div>`);
  }
  const friends = state.social?.friends || [];
  const pending = incoming.length;
  const note = state.socialError || (!state.social ? '正在加载好友…' : '暂无好友。');
  set('friends-detail', `<div class="page-grid"><section class="panel padded"><div class="section-heading"><h2>我的好友</h2>
    <div class="actions">${button(pending ? `查看邀请 · ${pending}` : '查看邀请', 'invitations', {
      className: hasFriendRequest ? 'quiet has-friend-request' : 'quiet',
      describedBy: hasFriendRequest ? requestDescription : undefined
    })}
      ${button('导入 Steam 好友', 'import-steam-friends', { className: 'secondary', icon: 'steam' })}
      ${button('添加好友', 'add-friend', { icon: 'friend' })}</div></div>
    ${friends.length ? `<div class="member-list">${people(friends, person =>
      button('删除好友', 'remove-friend', { value: person.friendId, className: 'quiet' }),
    person => `<small>ID · ${escapeHtml(person.friendId)}</small>`)}</div>` : `<p class="hint">${escapeHtml(t(note))}</p>`}</section>
    <section class="panel padded"><h2>我的好友 ID</h2><p class="card-description">${escapeHtml(state.account.friendId)}</p><div class="actions">${button('复制好友 ID', 'copy', { value: state.account.friendId, icon: 'copy', className: 'secondary' })}</div></section></div>`);
}

// ---------------------------------------------------------------- 版本检测
// 客户端在大厅运行期每 5 分钟查一次 latest.json，这里只负责把状态画出来，
// 并把「检查更新」「有新版本」两个动作转给本机服务（都由客户端弹窗完成）。
const clientUpdatePollMs = 60000;
let clientUpdate = null;
let clientUpdatePayload = '';
let clientUpdateFetchedAt = 0;
let clientUpdateChecking = false;
let clientUpdateNudge = '';

async function refreshClientUpdate(force = false) {
  if (!window.lobbyClientSteam) return;
  if (!force && Date.now() - clientUpdateFetchedAt < 30000) return;
  clientUpdateFetchedAt = Date.now();
  try {
    const response = await requestSteamBridge('/v2/update/status', { timeout: 8000 });
    if (!response.ok) return;                    // 旧版本客户端没有这个接口，安静跳过
    applyClientUpdate(await response.text());
  } catch { /* 拿不到就保留上一次结果，不影响大厅使用 */ }
}

function applyClientUpdate(payload) {
  if (payload === clientUpdatePayload) return;
  let status;
  try { status = JSON.parse(payload); } catch { return; }
  if (!status || typeof status.current !== 'string') return;
  clientUpdatePayload = payload;
  clientUpdate = status;
  renderClientUpdate();
  renderAccount();
}

// 版本号来自注入的 window.lobbyClientVersion（客户端启动时写死），
// 版本接口拿不到时也能显示，不至于玩家完全不知道装的是哪一版。
function clientVersion() {
  return clientUpdate?.current || window.lobbyClientVersion || '';
}

function clientUpdateSummary() {
  const version = clientVersion();
  if (!version) return '';
  const line = `${t('客户端版本')} ${escapeHtml(version)}`;
  const status = clientUpdate;
  if (!status) return line;
  if (clientUpdateChecking || status.checking) return `${line} · ${t('正在检查更新…')}`;
  if (status.error) return `${line} · ${t('检查更新失败')}：${escapeHtml(status.error)}`;
  if (status.latest) {
    return `${line} · ${t('发现新版本')} ${escapeHtml(status.latest)}` + (status.forced ? `（${t('必须更新')}）` : '');
  }
  // checkedAt 为空说明这一版还没查过（关掉了自动更新），只显示版本号。
  return status.checkedAt ? `${line} · ${t('已是最新版本')}` : line;
}

function renderClientUpdate() {
  const host = byId('sidebar-update');
  if (!host) return;
  const status = clientUpdate;
  const checking = clientUpdateChecking || status?.checking;
  let html = '';
  if (!status) {
    // 状态还没回来：有版本号就先占位，总比侧栏什么都没有强。
    const version = clientVersion();
    if (version) {
      html = `<button class="update-nudge current" type="button" data-action="check-update">
      <span class="update-nudge-title">${icon('refresh')}<b>${t('客户端版本')} ${escapeHtml(version)}</b></span>
    </button>`;
    }
  } else if (status.latest) {
    // 有新版本：点开是更新窗口（强制版本红底、窗口里没有跳过）。
    html = `<button class="update-nudge${status.forced ? ' forced' : ''}" type="button" data-action="open-update">
      <span class="update-nudge-title">${icon('refresh')}<b>${status.forced ? t('需要更新到') : t('有新版本')} ${escapeHtml(status.latest)}</b></span>
    </button>`;
  } else {
    // 已是最新：也留一行，玩家随时能看到自己装的版本，点一下等于重新检查。
    // 没查过（关掉自动更新、或还没查回来）就只显示版本号，别谎报「已是最新」。
    const suffix = checking ? t('正在检查更新…')
      : status.error ? t('检查更新失败')
      : status.checkedAt ? t('已是最新版本') : '';
    const text = suffix ? `${status.current} · ${suffix}` : status.current;
    html = `<button class="update-nudge current" type="button" data-action="check-update"${checking ? ' disabled' : ''}>
      <span class="update-nudge-title">${icon('refresh')}<b>${escapeHtml(text)}</b></span>
    </button>`;
  }
  host.hidden = !html;
  if (clientUpdateNudge === html) return;
  clientUpdateNudge = html;
  host.innerHTML = html ? localizeMarkup(html) : '';
}

function renderAccount() {
  const account = state.account;
  if (!account) {
    const [title, description, action] = gate();
    return set('account-detail', `<div class="page-grid"><section class="panel padded">${empty(title, description, 'user', action)}</section>${diagnosticsMarkup()}</div>`);
  }

  const manifest = selectedSteamManifest();
  const clientName = manifest?.platform === 'steam-china' ? '蒸汽平台' : manifest?.platform === 'steam' ? 'Steam' : '';
  // 登录方式按识别到的平台显示；桥接状态还没回来时退回诊断信息里的平台。
  const platform = manifest?.platform || diagnostics?.steam?.platform || '';
  const loginMethod = platform === 'steam-china' ? '蒸汽平台登录' : platform === 'steam' ? 'Steam 登录' : '';
  const installationStatus = steamInstallationIssue(account.steamId);
  const updateLine = clientUpdateSummary();
  set('account-detail', `<div class="page-grid"><section class="panel padded"><div class="account-profile">${avatar(account, 'large')}<span><strong>${escapeHtml(account.nickname || t('我的账号'))}</strong><span class="hint">${account.avatar ? 'Steam 头像' : 'Steam 头像暂不可用'}</span></span></div>
    <dl class="account-info">
      <div><dt>Steam 账号</dt><dd>${escapeHtml(account.steamId || '')}</dd></div>
      <div><dt>登录方式</dt><dd>${escapeHtml(t(loginMethod || '自动识别本机账号，无需密码'))}</dd></div>
      <div><dt>好友 ID</dt><dd>${account.ready ? escapeHtml(account.friendId) + ' ' + button('复制', 'copy', { value: account.friendId, className: 'quiet' }) : '完成账号设置后可用'}</dd></div>
      <div><dt>大厅昵称</dt><dd>${button(account.nickname ? '编辑昵称' : '设置昵称', 'nickname', { className: 'secondary' })}</dd></div></dl>
    <div class="actions">${button('同步 Steam 头像', 'sync-steam-avatar', { className: 'quiet' })}</div></section>
    <section class="panel padded" id="steam-manifest-settings"><h2>${escapeHtml(t('desktopSteamTitle'))}</h2>
      ${clientName ? `<p class="hint">${escapeHtml(t('本机客户端'))} · ${escapeHtml(t(clientName))}</p>` : ''}
      ${manifest?.steamId ? `<p class="card-description">${escapeHtml(manifest.nickname || t('Steam 玩家'))} · ${escapeHtml(manifest.steamId)}</p>` : ''}
      ${manifest?.path ? `<p class="card-description steam-path">${escapeHtml(manifest.path).split('\\').join('\\<wbr>')}</p>` : ''}
      ${installationStatus === steamAccountMismatch ? steamAccountMismatchWarning() :
        installationStatus ? `<p class="hint">${escapeHtml(t(installationStatus))}</p>` : ''}
      <p class="hint">客户端直接读取本机 Steam 与 Dota 2 数据，不需要额外的 Steam 助手，也不需要浏览器授权。</p>
      ${updateLine ? `<p class="hint" id="account-update">${updateLine}</p>` : ''}
      <div class="actions">${button('重新检测本机 Steam', 'connect-steam-bridge', { className: 'secondary' })}</div>
    </section></div>`);
}

function render() {
  renderIdentity();
  renderGames();
  renderRooms();
  renderAside();
  renderRoom();
  renderChat();
  renderParty();
  renderFriends();
  renderAccount();
  loadVisibleWorkshops();
  maybeAutoConnect();
}

function navigate() {
  const requested = location.hash.slice(1);
  const page = Object.prototype.hasOwnProperty.call(titles, requested) ? requested : 'lobby';
  state.view = page;
  if (page !== 'lobby') {
    state.chatOpen = false;
    closeChangelog();
    if (gameDialog.open) gameDialog.close();
  }
  byId('breadcrumb').textContent = t(titles[page]);
  for (const key of Object.keys(titles)) byId('view-' + key).hidden = key !== page;
  for (const link of document.querySelectorAll('[data-nav]')) {
    const target = link.dataset.nav;
    const active = target === page;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.setAttribute('aria-label', t(titles[target]));
  }
  renderChat();
  loadVisibleWorkshops();
  // 进账号页时顺手刷一下版本状态，保证卡片里的版本行是最新的（手动检查在左侧栏）。
  if (page === 'account') void refreshClientUpdate(true);
}

function rememberGame(id) {
  Object.assign(state, { gameId: id, mapNames: new Map(), snapshot: null, partyActivity: {}, snapshotError: '', selectedRoomId: null,
    roomTickets: {}, page: 1, filter: 'all', password: '', myRoomPassword: null });
  try {
    if (id) sessionStorage.setItem(gameSelectionKey, id);
    else sessionStorage.removeItem(gameSelectionKey);
  } catch { /* Keep the current game in memory. */ }
  closeChangelog();
  byId('workshop').open = false;
}

function returnToGamePicker(notify = true) {
  const current = room();
  const squad = party();
  rememberGame(null);
  if (current) state.snapshot = { myRoom: current, myParty: squad };
  resetChat(null);
  if (gameDialog.open) gameDialog.close();
  if (dialog.open && dialog.querySelector('[data-game-form]')) dialog.close();
  if (location.hash !== '#lobby') history.replaceState(history.state, '', '#lobby');
  navigate();
  if (notify) toast('该游戏当前不可玩。', true);
}

function requireGameSwitch(id = null) {
  if (room() && (!id || state.gameId || room().gameId !== id))
    throw new Error('请先离开当前房间，再切换游戏。');
  if (state.enteringRoom || state.switchingGame) throw new Error('正在处理房间操作，请稍候。');
}

function openGamePicker() {
  requireGameSwitch();
  renderGameCards('switch-catalog');
  gameDialog.showModal();
  loadVisibleWorkshops();
}

async function selectGame(id) {
  if (!canPlay(id) || id === state.gameId) return;
  requireGameSwitch(id);
  if (ready()) {
    state.switchingGame = true;
    render();
    try { await refresh(id); }
    finally { state.switchingGame = false; render(); }
  } else {
    rememberGame(id);
    render();
  }
  if (gameDialog.open) gameDialog.close();
  byId(state.gameId ? 'hero-title' : 'games-title').focus();
}

let toastTimer;
function toast(message, error = false) {
  const element = byId('toast');
  element.textContent = t(message);
  element.classList.toggle('error', error);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 5000);
}

async function loadSession() {
  try {
    const result = await api('account/session');
    if (state.account?.friendId !== result.account?.friendId || !result.account?.ready) {
      Object.assign(state, { snapshot: null, profiles: {}, social: null, partyActivity: {}, page: 1, filter: 'all',
        password: '', snapshotError: '', socialError: '', roomStatus: null, myRoomPassword: null, roomError: '', lastHeartbeat: 0, selectedRoomId: null });
      resetChat(null);
      state.generation++;
      resetInvitationAlerts(result.account);
    }
    state.account = result.account;
    state.roomRefreshSeconds = result.roomRefreshSeconds || 5;
    state.games = result.games || [];
    const title = result.lobbyTitle;
    byId('lobby-brand-title').textContent = title || t('AM游戏大厅');
    byId('lobby-brand-title').title = title || '';
    byId('lobby-brand-caption').hidden = Boolean(title);
    byId('games-title').textContent = title || t('选择游戏');
    document.title = title || t('AM游戏大厅 · Dota 2 自定义游戏');
    if (!state.gameId) {
      try { state.gameId = sessionStorage.getItem(gameSelectionKey); } catch { /* Open the picker when storage is unavailable. */ }
    }
    if (state.gameId && !canPlay()) returnToGamePicker(state.sessionLoaded);
    schedulePolling();
    state.sessionError = '';
  } catch (error) {
    state.sessionError = error.message;
    await loadDiagnostics();
  }
  state.sessionLoaded = true;
  navigate();
  render();
  if (ready()) await refresh();
}

async function refresh(switchTo = null) {
  if (!ready() || (state.switchingGame && !switchTo)) return;
  const generation = ++state.generation;
  const selectedGameId = switchTo || state.gameId;
  const gameId = selectedGameId || room()?.gameId;
  const snapshotRequest = !gameId ? null : !switchTo && state.filter === 'private'
    ? game('snapshot', { page: state.page, password: state.password, gameId })
    : api(`game/snapshot?page=${switchTo ? 1 : state.page}&gameId=${encodeURIComponent(gameId)}`);
  const results = await Promise.allSettled([snapshotRequest, api('social/')]);
  if (generation !== state.generation) return;
  const [snapshot, social] = results;
  if (results.some(result => result.status === 'rejected' && [401, 403].includes(result.reason.status))) {
    await loadSession();
    if (switchTo) throw results.find(result => result.status === 'rejected').reason;
    return;
  }
  if (snapshot.value) {
    const previousRoomId = room()?.id || null;
    const actualGameId = snapshot.value.snapshot?.myRoom?.gameId || gameId;
    state.games = snapshot.value.games || state.games;
    const unavailable = selectedGameId && (!canPlay(selectedGameId) || !canPlay(actualGameId));
    if (unavailable) returnToGamePicker();
    else if (selectedGameId && actualGameId !== state.gameId) rememberGame(actualGameId);
    state.snapshot = snapshot.value.snapshot;
    state.myRoomPassword = room() ? snapshot.value.myRoomPassword ?? null : null;
    state.partyActivity = snapshot.value.partyActivity || {};
    state.mapNames = indexMapNames(snapshot.value.mapNames);
    state.profiles = snapshot.value.profiles;
    state.roomTickets = snapshot.value.roomTickets || {};
    // 测试者名单由后台维护：不受最低开局人数限制，可以直接开接受窗口。
    state.tester = snapshot.value.tester === true;
    state.snapshotError = '';
    const activeRoom = room()?.id || null;
    if (activeRoom && gameDialog.open) gameDialog.close();
    if (!unavailable && switchTo && switchTo !== actualGameId) toast('请先离开当前房间，再切换游戏。', true);
    if (previousRoomId !== activeRoom) {
      Object.assign(state, { roomStatus: null, roomError: '' });
      // 换房（进新房/换到别的房间）那一刻先当「还没开局」上膛：
      // 上游每局都是新房间，进房后 5 秒内就开局也不会错过自动连接。
      if (snapshotSeen && activeRoom) autoConnectArmed = roomConnectionScope({ id: activeRoom });
    }
    snapshotSeen = true;
    const chatRoomId = state.gameId ? activeRoom : null;
    if (state.chatRoomId !== chatRoomId) resetChat(chatRoomId);
  } else if (snapshot.status === 'rejected') {
    if (switchTo) throw snapshot.reason;
    state.snapshotError = snapshot.reason.message;
  }
  if (social.status === 'fulfilled') {
    state.social = social.value;
    state.socialError = '';
  } else state.socialError = social.reason.message;
  render();
  applyAcceptance(snapshot.value?.roomAccept);
  checkInvitations();
  const current = gameId && room();
  if (!current) return;
  const [status, chat] = await Promise.allSettled([
    game('room-status', { roomId: current.id }),
    state.gameId ? api(`game/chat?roomId=${encodeURIComponent(current.id)}&lines=${state.chatLines}`) : null
  ]);
  if (generation !== state.generation) return;
  if (status.status === 'fulfilled') {
    state.roomStatus = status.value;
    state.roomError = '';
    if (status.value?.inRoom && [0, 1, 2].includes(status.value.status)) {
      resetRoomConnection(current);
      autoConnectArmed = roomConnectionScope(current);
    }
  } else state.roomError = status.reason.message;
  if (state.gameId) {
    if (chat.status === 'fulfilled') {
      state.chatError = '';
      updateChat(chat.value);
    } else state.chatError = chat.reason.message;
  } else renderGameCards('game-catalog');
  renderRoom();
  renderChat();
  maybeAutoConnect();
}

let polling = false;
let pollTimer;
let pollSeconds;
function schedulePolling() {
  if (pollSeconds === state.roomRefreshSeconds) return;
  clearInterval(pollTimer);
  pollSeconds = state.roomRefreshSeconds;
  pollTimer = setInterval(poll, pollSeconds * 1000);
}

async function poll() {
  if (polling || state.switchingGame || !state.sessionLoaded || (!ready() && !state.gameId)) return;
  polling = true;
  try {
    if ((room() || party()) && Date.now() - state.lastHeartbeat > 12000) {
      state.lastHeartbeat = Date.now();
      void game('heartbeat').catch(() => {});
    }
    if (ready() && state.gameId) await refresh();
    else await loadSession();
  } finally { polling = false; }
}

const dialog = byId('dialog');
const gameDialog = byId('game-dialog');
const inviteDialog = byId('invite-dialog');
const incomingInvitations = () => state.social?.invitations.filter(item => item.incoming) || [];
const lobbyInForeground = () => !document.hidden && document.hasFocus();

function resetInvitationAlerts(account) {
  invitedInForeground = false;
  seenInvitations.clear();
  if (inviteDialog.open) inviteDialog.close();
  if (!account?.ready) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(invitationHistoryKey));
    if (saved?.friendId === account.friendId && Array.isArray(saved.ids)) seenInvitations = new Set(saved.ids);
  } catch { /* Keep the display history in memory when storage is unavailable. */ }
}

function rememberDisplayedInvitations(incoming) {
  if (!incoming.length || !lobbyInForeground()) return;
  invitedInForeground = true;
  if (incoming.length === seenInvitations.size && incoming.every(item => seenInvitations.has(item.id))) return;
  seenInvitations = new Set(incoming.map(item => item.id));
  try {
    sessionStorage.setItem(invitationHistoryKey, JSON.stringify({ friendId: state.account.friendId, ids: [...seenInvitations] }));
  } catch { /* The in-memory history still prevents repeated prompts. */ }
}

function renderInvitationList() {
  const incoming = incomingInvitations();
  const outgoing = state.social?.invitations.filter(item => !item.incoming) || [];
  const list = (title, items, controls, action = '') => items.length ? `<section><div class="invite-section-heading"><h3>${title}</h3>${action}</div><div class="member-list">${people(
    items.map(item => ({ ...item.player, inviteId: item.id, kind: item.kind })), controls, person => `<small>${labels[person.kind] || '邀请'}</small>`)}</div></section>` : '';
  const installationIssue = steamInstallationIssue(state.account?.steamId);
  const mapIssue = workshopIssue(state.gameId);
  const pending = list('收到的邀请', incoming, person =>
    button('接受', 'accept-invite', { value: person.inviteId, disabled: Boolean(installationIssue || mapIssue) && person.kind !== 'friend' }) +
    button('拒绝', 'decline-invite', { value: person.inviteId, className: 'quiet' }),
    button('拒绝所有', 'decline-all-invites', { className: 'danger' }));
  const sent = list('发出的邀请', outgoing);
  const gameInvites = incoming.some(item => item.kind !== 'friend');
  const manifestHint = !gameInvites ? '' : needsSteamSetup(installationIssue)
    ? steamInstallationPrompt(installationIssue, { className: 'secondary' })
    : mapIssue ? `<p class="steam-account-warning" role="status">${escapeHtml(t(mapIssue))}</p>` : '';
  set('invite-body', pending || sent ? `<div class="stack">${manifestHint}${pending}${sent}</div>` : '<p class="hint">暂无待处理邀请。</p>');
  rememberDisplayedInvitations(incoming);
}

function openInvitations() {
  renderInvitationList();
  if (!inviteDialog.open) inviteDialog.showModal();
}

function checkInvitations() {
  if (!lobbyInForeground()) return;
  if (inviteDialog.open) {
    renderInvitationList();
    return;
  }
  if (invitedInForeground || document.querySelector('dialog[open]')) return;
  if (incomingInvitations().some(item => !seenInvitations.has(item.id))) openInvitations();
}

function showDialog(title, body) {
  byId('dialog-title').textContent = t(title);
  byId('dialog-body').innerHTML = localizeMarkup(body);
  if (!dialog.open) dialog.showModal();
}

function openForm(title, body, submit, label = '确认', gameScoped = false) {
  showDialog(title, `<form class="stack"${gameScoped ? ' data-game-form' : ''}>${body}<p class="dialog-error" role="alert" hidden></p><button class="button" type="submit">${escapeHtml(t(label))}</button></form>`);
  const form = byId('dialog-body').querySelector('form');
  const submitButton = form.querySelector('[type="submit"]');
  const error = form.querySelector('.dialog-error');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submitButton.disabled = true;
    error.hidden = true;
    try {
      await submit(new FormData(form));
      if (dialog.contains(form)) dialog.close();
    } catch (problem) {
      error.textContent = t(problem.message);
      error.hidden = false;
    } finally {
      submitButton.disabled = false;
    }
  });
  return form;
}

async function nicknameForm() {
  const { account, nicknameChangeDays = 7 } = await api('account/session');
  if (!account?.steamId || account.friendId !== state.account?.friendId) return;
  const interval = t('昵称每{days}天只能修改1次。').replace('{days}', nicknameChangeDays);
  openForm('设置大厅昵称', `<label class="field">昵称<input name="nickname" autocomplete="nickname" minlength="2" maxlength="20" value="${escapeHtml(account.nickname)}" required></label>
    <p class="hint">昵称长度为 2–20 个字符。 ${escapeHtml(interval)}</p>`,
    async data => {
      await api('account/nickname', { nickname: data.get('nickname') });
      await loadSession();
      toast('昵称已保存。');
    }, '保存昵称');
}

async function mapForm(action) {
  const gameId = state.gameId;
  await requireSteamInstallation(gameId);
  if (!canPlay(gameId)) throw new Error('该游戏当前不可玩。');
  const { maps, mapNames } = await api(`game/maps?gameId=${encodeURIComponent(gameId)}`);
  if (state.gameId !== gameId) return;
  if (!Array.isArray(maps) || !maps.length) throw new Error('当前游戏暂无可用地图。');
  const names = indexMapNames(mapNames);
  const options = maps.map(map => `<option value="${escapeHtml(map)}">${escapeHtml(localizedMapName(map, names))}</option>`).join('');
  const creating = action === 'create-room';
  openForm(creating ? '创建房间' : '快速匹配',
    `<label class="field">地图<select name="mapName" required>${options}</select></label>` +
    (creating ? `<label class="field">房间密码（选填）<input name="password" type="text" maxlength="128" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
    <label class="field">房间描述（选填）<input name="description" maxlength="64"></label>
    <label class="field check"><input type="checkbox" name="autoOpen" checked>人满时自动开局</label>` : ''),
    async data => {
      if (state.gameId !== gameId) throw new Error('游戏已切换，请重新打开操作。');
      if (room()) throw new Error('请先离开当前房间。');
      // 房主可以自己决定人满后是自动开局还是等自己点开始；匹配的房间沿用上游默认（自动开局）。
      const autoOpen = creating ? Boolean(data.get('autoOpen')) : true;
      await mutate(action, { gameId, name: data.get('description'), mapName: data.get('mapName'), password: data.get('password'), autoOpen },
        creating ? '房间已创建。' : '已进入匹配房间。');
      await showRoom();
    }, creating ? '创建房间' : '开始匹配', true);
}

function roomSettings() {
  const current = room();
  if (!current) return;
  // 密码框直接带出当前密码：改了就是新密码，清空就是改成公开房间，不再有额外的勾选框。
  const currentPassword = state.myRoomPassword ?? '';
  // 上游没给 autoOpen 时按 true 处理（老房间默认就是人满自动开局）。
  const autoOpen = current.autoOpen !== false;
  const form = openForm('房间设置', `<label class="field">房间描述（选填）<input name="description" maxlength="64" value="${escapeHtml(roomDescription(current))}"></label>
    <label class="field">房间密码（留空＝公开房间）<input name="password" type="text" maxlength="128" autocomplete="off" spellcheck="false" autocapitalize="off" value="${escapeHtml(currentPassword)}"></label>
    <p class="hint">密码不能包含空格。</p>
    <label class="field check"><input type="checkbox" name="autoOpen"${autoOpen ? ' checked' : ''}>人满时自动开局</label>`,
  async data => {
    const roomId = current.id;
    const description = data.get('description').trim();
    const password = String(data.get('password') ?? '').replace(/\s+/g, '');
    const renamed = description !== roomDescription(room());
    const passwordChanged = password !== currentPassword;
    const nextAutoOpen = Boolean(data.get('autoOpen'));
    const autoOpenChanged = nextAutoOpen !== autoOpen;
    // 什么都没改时明确说一句，别再出现「点了保存、窗口关了、其实什么都没发生」。
    if (!renamed && !passwordChanged && !autoOpenChanged) {
      toast('没有需要保存的修改。');
      return;
    }
    if (renamed) await game('name-room', { name: description, roomId });
    if (passwordChanged) await game('password-room', { password, roomId });
    if (autoOpenChanged) await game('auto-open', { autoOpen: nextAutoOpen, roomId });
    toast('房间设置已保存。');
    await refresh();
  }, '保存设置', true);
  // 空格直接输不进去：密码是要口头/打字转告给别人的，带空格十个有九个对不上。
  const passwordInput = form.querySelector('[name="password"]');
  passwordInput.addEventListener('input', () => {
    const cleaned = passwordInput.value.replace(/\s+/g, '');
    if (cleaned !== passwordInput.value) passwordInput.value = cleaned;
  });
}

async function enterRoom(operation) {
  if (state.enteringRoom || state.switchingGame) throw new Error('正在处理房间操作，请稍候。');
  state.enteringRoom = true;
  renderIdentity();
  renderRooms();
  renderRoom();
  try {
    return await operation();
  } finally {
    state.enteringRoom = false;
    renderIdentity();
    renderRooms();
    renderRoom();
  }
}

async function mutate(action, data, message) {
  const submit = async () => {
    await game(action, data);
    if (message) toast(message);
    await refresh();
  };
  if (['create-room', 'match'].includes(action)) await enterRoom(submit);
  else await submit();
}

function showPanel(id) {
  if (!state.gameId) return;
  if (location.hash !== '#lobby') {
    location.hash = 'lobby';
    navigate();
  }
  byId(id).scrollIntoView({ block: 'nearest', behavior: 'instant' });
}
function showRoom() {
  if (state.selectedRoomId) {
    state.selectedRoomId = null;
    renderRoom();
  }
  showPanel('my-room');
}

async function sendInvite(friendId, kind) {
  await api('social/invite', { friendId, kind });
  toast('邀请已发送。');
  await refresh();
}

async function chooseFriend(kind) {
  const groupId = (kind === 'room' ? room() : party())?.id;
  const canInvite = () => kind === 'room' ? isHost() && room()?.id === groupId : isLeader() && party()?.id === groupId;
  if (!canInvite() || (kind === 'room' && roomInviteIssue())) return;
  const title = kind === 'room' ? '邀请好友加入房间' : '邀请好友加入小队';
  const inCurrentParty = friend => friend.steamId && party()?.members?.some(member => member.id === friend.steamId);
  const friends = (state.social?.friends || []).filter(friend => !inCurrentParty(friend));
  if (!friends.length) {
    showDialog(title, `<p class="hint">${escapeHtml(t(state.socialError || (state.social ? '暂无好友可邀请。' : '正在加载好友…')))}</p>`);
    return;
  }
  const options = friends.map(friend => `<label class="person-row friend-option">
    <input type="radio" name="friendId" value="${escapeHtml(friend.friendId)}" required>${avatar(friend)}
    <span class="row-heading"><strong>大厅昵称 · ${escapeHtml(friend.nickname)}</strong>
      <small>Steam 昵称 · <span data-steam-name="${escapeHtml(friend.friendId)}">正在读取…</span></small>
      <small>好友 ID · ${escapeHtml(friend.friendId)}</small></span></label>`).join('');
  const form = openForm(title, `<fieldset class="friend-field"><legend>选择好友</legend><div class="member-list friend-picker">${options}</div></fieldset>`, async data => {
    if (!canInvite()) throw new Error('当前房间或小队已变更，请重新邀请。');
    const issue = kind === 'room' && roomInviteIssue();
    if (issue) throw new Error(issue);
    const friendId = data.get('friendId');
    const friend = friends.find(candidate => candidate.friendId === friendId);
    if (friend && inCurrentParty(friend)) throw new Error('该好友已在你的小队中。');
    await sendInvite(friendId, kind);
  }, '发送邀请', true);
  const steamNames = await api('social/friends/steam-names').catch(() => null);
  if (!dialog.open || !form.isConnected) return;
  for (const name of form.querySelectorAll('[data-steam-name]'))
    name.textContent = steamNames?.[name.dataset.steamName] || t('Steam 昵称暂不可用');
}

function removeFriend(id) {
  const friend = state.social?.friends.find(person => person.friendId === id);
  if (!friend) return;
  openForm('删除好友', `<p class="card-description">${escapeHtml(friend.nickname)}</p><p class="hint">删除后，你们将从彼此的好友列表移除。</p>`, async () => {
    await api('social/friends/' + encodeURIComponent(id), undefined, 'DELETE');
    toast('已删除好友。');
    await refresh();
  }, '确认删除');
}

async function openSteamFriendPicker() {
  const title = '导入 Steam 好友';
  showDialog(title, '<p id="steam-friends-loading" class="hint" role="status">正在读取 Steam 好友…</p>');
  const loading = byId('steam-friends-loading');
  let result;
  try { result = await api('social/steam-friends'); }
  catch (error) {
    if (dialog.open && loading.isConnected) {
      loading.textContent = error.message;
      loading.classList.add('dialog-error');
    }
    return;
  }
  if (!dialog.open || !loading.isConnected) return;

  const owner = result.steamName ? `<p class="hint">当前 Steam 显示名 · <strong>${escapeHtml(result.steamName)}</strong></p>` : '';
  if (!result.friends.length) {
    showDialog(title, owner + '<p class="hint">暂无可导入的 Steam 好友。</p>');
    return;
  }

  const options = result.friends.map(friend => `<label class="person-row friend-option">
    <input type="checkbox" name="steamIds" value="${escapeHtml(friend.steamId)}">${avatar(friend)}
    <span class="row-heading"><strong>${escapeHtml(friend.steamName || t('Steam 显示名暂不可用'))}</strong>
      <small>大厅昵称 · ${escapeHtml(friend.nickname)}</small></span></label>`).join('');
  const form = openForm(title, `${owner}<div class="member-list friend-picker">${options}</div>`, async data => {
    const steamIds = data.getAll('steamIds');
    if (!steamIds.length) throw new Error('请选择要导入的 Steam 好友。');
    const { imported } = await api('social/steam-friends/import', { steamIds });
    toast(imported ? 'Steam 好友已导入。' : '没有新的大厅好友可导入。');
    await refresh();
  }, '导入所选好友');
  form.querySelector('input').focus();
}

async function replyInvite(id, accept, password = '') {
  const invitation = state.social?.invitations.find(item => String(item.id) === id);
  const panel = accept && ({ room: 'my-room', party: 'party-detail' })[invitation?.kind];
  const gameId = state.gameId;
  const workshop = panel ? await requireSteamInstallation(gameId) : null;
  const submit = async () => {
    await api('social/invite/' + id, { accept, password, gameId }, 'POST', workshop);
    toast(accept ? '已接受邀请。' : '已拒绝邀请。');
    if (panel && state.gameId) {
      location.hash = 'lobby';
      navigate();
    }
    await refresh();
  };
  if (accept && invitation?.kind === 'room') await enterRoom(async () => {
    try { await submit(); }
    catch (error) { await refresh(); throw error; }
  });
  else await submit();
  if (inviteDialog.open && !incomingInvitations().length) inviteDialog.close();
  if (panel === 'my-room') showRoom();
  else if (panel) showPanel(panel);
}

async function syncSteamAvatar() {
  const account = state.account;
  if (!account?.steamId) return;
  const { avatar } = await api('account/steam/avatar', {});
  if (state.account?.friendId !== account.friendId) return;
  state.account = { ...state.account, avatar };
  render();
  toast('Steam 头像已同步。');
}

const actions = {
  'select-game': selectGame,
  'switch-game': openGamePicker,
  'connect-steam-bridge': async () => {
    await refreshSteamBridge(true);
    await loadSession();
  },
  'check-update': async () => {
    if (!window.lobbyClientSteam) throw new Error('当前环境不支持版本检测。');
    clientUpdateChecking = true;
    renderAccount();
    renderClientUpdate();                // 侧栏那块也要变成「正在检查更新…」
    try {
      const response = await requestSteamBridge('/v2/update/check', { method: 'POST', timeout: 20000 });
      if (!response.ok) throw new Error('版本检测失败，请稍后重试。');
      const text = await response.text();
      clientUpdatePayload = '';          // 手动检查一律重绘，哪怕结果和上次一样
      applyClientUpdate(text);
      const status = JSON.parse(text);
      if (status?.error) throw new Error(status.error);
      if (status?.latest) toast(`${t('发现新版本')} ${status.latest}，${t('正在打开更新窗口…')}`);
      else toast(`${t('已是最新版本')} ${status?.current || ''}。`);
    } finally {
      clientUpdateChecking = false;
      renderAccount();
      renderClientUpdate();
    }
  },
  'open-update': async () => {
    if (!window.lobbyClientSteam) throw new Error('当前环境不支持版本检测。');
    const response = await requestSteamBridge('/v2/update/open', { method: 'POST', timeout: 8000 });
    if (!response.ok) throw new Error('没能打开更新窗口，请重试。');
  },
  'update-workshop': async id => {
    if (id !== state.gameId) return;
    const report = await refreshSteamBridge();
    if (!report) throw new Error(steamBridgeUnavailable);
    if (!report.steamId) throw new Error(steamAccountRequired);
    if (report.steamId !== state.account?.steamId) throw new Error(steamAccountMismatch);
    if (report.workshopDownload !== true) throw new Error('desktopSteamUnavailable');
    const version = await loadWorkshopVersion(id);
    const response = await requestSteamBridge(`/v2/download/${encodeURIComponent(id)}`, {
      method: 'POST', steamId: report.steamId, workshopVersion: version || '0'
    });
    if (response.status === 409) {
      await refreshSteamBridge();
      throw new Error(steamInstallationIssue(state.account.steamId) || steamBridgeUnavailable);
    }
    if (response.status === 429) throw new Error('desktopWorkshopBusy');
    if (!response.ok) throw new Error(workshopDownloadError(5));
    const job = await response.json();
    workshopDownloads.set(id, job);
    render();
    void watchWorkshopDownload(id, report.steamId, job);
  },
  nickname: nicknameForm,
  'sync-steam-avatar': syncSteamAvatar,
  'retry-session': async () => {
    await loadSession();
    await loadDiagnostics(true);
    render();
    if (!state.sessionError) toast('已重新检测本机 Steam 账号。');
  },
  'copy-diagnostics': async () => {
    const text = diagnosticsText();
    if (!text) throw new Error('还没有可复制的诊断信息。');
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      toast('诊断信息已复制。');
      return;
    }
    openForm('诊断信息', `<label class="field">内容<textarea rows="8" readonly>${escapeHtml(text)}</textarea></label>`, () => {}, '完成');
    byId('dialog-body').querySelector('textarea').select();
  },
  account: () => { location.hash = 'account'; },
  friends: () => { location.hash = 'friends'; },
  invitations: openInvitations,
  'close-dialog': () => dialog.close(),
  'close-invitations': () => inviteDialog.close(),
  copy: async value => {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(value);
      toast('已复制。');
    } else {
      openForm('复制内容', `<label class="field">内容<input value="${escapeHtml(value)}" readonly></label>`, () => {}, '完成').querySelector('input').select();
    }
  },
  refresh,
  'all-rooms': () => filter('all'),
  'private-rooms': () => openForm('查找私密房间', '<label class="field">房间密码<input name="password" type="password" maxlength="128" required></label>',
    data => filter('private', data.get('password')), '查找', true),
  page: async value => { state.page = Number(value); await refresh(); },
  'create-room': () => mapForm('create-room'),
  match: () => mapForm('match'),
  'join-room': async value => {
    const data = { roomId: value, roomTicket: state.roomTickets[value], password: state.filter === 'private' ? state.password : '' };
    await enterRoom(async () => {
      try {
        await game('join-room', data);
        state.selectedRoomId = null;
        toast('已加入房间。');
      } finally { await refresh(); }
    });
    showRoom();
  },
  'show-room': showRoom,
  'connect-room': async () => {
    const connection = readyRoomConnection();
    if (roomConnectionPending || !connection?.viaHelper) return;
    roomConnectionPending = true;
    renderRoom();
    try {
      await requireSteamInstallation(connection.gameId);
      await launchRoomConnection(connection);
    } finally { finishRoomConnection(); }
  },
  'preview-room': value => { state.selectedRoomId = value; renderRoom(); showPanel('my-room'); },
  'leave-room': () => mutate('leave-room', {}, '已离开房间。'),
  // 测试者的「开始对局」由服务端改成开接受窗口，返回的是窗口状态而不是开局结果。
  'start-room': async () => {
    const result = await game('start-room', {});
    toast(result?.active ? '等待所有玩家接受…' : '正在分配专用服务器。');
    await refresh();
  },
  'room-accept': () => answerAcceptance(true),
  'room-decline': () => answerAcceptance(false),
  'cancel-room': () => mutate('cancel-room', {}, '已取消匹配。'),
  'shuffle-room': () => mutate('shuffle-room', { roomId: room().id }, '成员顺序已打乱。'),
  'room-settings': roomSettings,
  'kick-room': value => mutate('kick-room', { targetSteamId: value }, '成员已移出房间。'),
  'create-party': () => mutate('create-party', {}, '小队已创建。'),
  'join-party': () => openForm('加入小队', '<label class="field">小队 ID<input name="partyId" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required></label>',
    data => mutate('join-party', { partyId: data.get('partyId') }, '已加入小队。'), '加入小队', true),
  'leave-party': () => mutate('leave-party', {}, '已离开小队。'),
  'confirm-disband': () => openForm('解散小队', '<p class="card-description">所有成员都将离开当前小队。</p>', () => mutate('disband-party', {}, '已解散小队。'), '解散小队'),
  'kick-party': value => mutate('kick-party', { targetSteamId: value }, '成员已移出小队。'),
  'add-friend': () => openForm('添加好友', '<label class="field">好友 ID<input name="friendId" maxlength="10" minlength="10" pattern="[a-fA-F0-9]{10}" required></label>',
    data => sendInvite(data.get('friendId'), 'friend'), '发送好友申请'),
  'choose-friend': chooseFriend,
  'import-steam-friends': openSteamFriendPicker,
  'remove-friend': removeFriend,
  'accept-invite': value => {
    const invitation = state.social?.invitations.find(item => String(item.id) === value);
    if (invitation?.kind === 'room') {
      if (inviteDialog.open) inviteDialog.close();
      if (!state.gameId) {
        location.hash = 'lobby';
        toast('请先选择游戏，再接受房间邀请。');
        return;
      }
      return openForm('接受房间邀请', '<label class="field">房间密码（私密房间需要）<input name="password" type="password" maxlength="128" autocomplete="new-password"></label>',
        data => replyInvite(value, true, data.get('password')), '加入房间', true);
    }
    return replyInvite(value, true);
  },
  'decline-invite': value => replyInvite(value, false),
  'decline-all-invites': async () => {
    await api('social/invite/decline-all', {});
    toast('已拒绝所有收到的邀请。');
    await refresh();
  }
};

async function filter(name, password = '') {
  state.page = 1;
  state.filter = name;
  state.password = password;
  await refresh();
}

const pendingActions = new Set();
document.addEventListener('click', async event => {
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  const { action, value } = control.dataset;
  const key = action + ':' + (value || '');
  const handler = actions[action];
  if (!handler || pendingActions.has(key)) return;
  pendingActions.add(key);
  control.disabled = true;
  try { await handler(value); }
  catch (error) { toast(error.message, true); }
  finally {
    pendingActions.delete(key);
    control.disabled = false;
  }
});

byId('chat-input').addEventListener('focus', () => toggleChat(true));
byId('chat-close').addEventListener('click', () => toggleChat(false));
byId('room-chat').addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.chatOpen) toggleChat(false);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    invitedInForeground = false;
    return;
  }
  checkInvitations();
  if (state.chatOpen && state.chatUnread) {
    state.chatUnread = false;
    renderChat();
  }
});
window.addEventListener('blur', () => { invitedInForeground = false; });
window.addEventListener('focus', checkInvitations);
byId('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = form.elements.content;
  const current = room();
  const submit = form.querySelector('button');
  const content = input.value;
  if (!current || submit.disabled || !content.trim()) return;
  submit.disabled = true;
  try {
    await game('chat', { roomId: current.id, content });
    if (room()?.id === current.id && input.value === content) input.value = '';
    await refresh();
  } catch (error) { toast(error.message, true); }
  finally { submit.disabled = false; }
});

const changelog = byId('changelog');
const changelogToggle = byId('changelog-toggle');
const changelogPopover = byId('changelog-popover');
let changelogPinned = false;

function showChangelog(visible) {
  changelogPopover.hidden = !visible;
  changelogToggle.setAttribute('aria-expanded', String(visible));
}

function closeChangelog() {
  changelogPinned = false;
  showChangelog(false);
}

changelog.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') showChangelog(true); });
changelog.addEventListener('pointerleave', () => { if (!changelogPinned) showChangelog(false); });
changelogToggle.addEventListener('click', () => {
  changelogPinned = !changelogPinned;
  showChangelog(changelogPinned);
});
document.addEventListener('click', event => { if (!changelog.contains(event.target)) closeChangelog(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !changelogPopover.hidden) closeChangelog();
});

window.addEventListener('steam-bridge-changed', () => {
  render();
  if (inviteDialog.open) renderInvitationList();
});
window.addEventListener('hashchange', navigate);
window.setInterval(() => { if (!document.hidden && state.view === 'lobby') loadVisibleWorkshops(); }, 5000);
// 版本状态：客户端自己每 5 分钟查一次，页面这边定时把结果取回来（本地请求，几乎无开销）。
window.setInterval(() => { if (!document.hidden) void refreshClientUpdate(); }, clientUpdatePollMs);
window.addEventListener('focus', () => { void refreshClientUpdate(); });
for (const region of ['game-catalog', 'switch-catalog', 'lobby-hero-art']) {
  byId(region).addEventListener('error', event => {
    if (event.target.matches('.game-card-cover, .lobby-hero-cover')) event.target.hidden = true;
  }, true);
}
navigate();
render();
// 先用注入的版本号把侧栏那行占上，接口回来（或有新版本）时再更新。
renderClientUpdate();
void watchSteamBridge();
void refreshClientUpdate(true);
loadSession().finally(schedulePolling);
