'use strict';

const content = document.getElementById('admin-content');
const statusLine = document.getElementById('admin-status');
const mapNamesDialog = document.getElementById('map-names-dialog');
const mapNamesContent = document.getElementById('map-names-content');
const gameTitles = new Map();
const escapeAdmin = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// 老 WebView2 内核（Chromium < 103）没有 AbortSignal.timeout，直接调用会抛 TypeError。
function adminSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function adminApi(path, data, timeout = 15000) {
  const options = { headers: { 'X-Player-Lobby': '1' }, signal: adminSignal(timeout) };
  if (data !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api/admin/' + path, options);
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(t(result?.error || '请求失败，请稍后重试。'));
  return result;
}

async function showGameTitle(heading) {
  const id = heading.dataset.gameTitle;
  let cached = gameTitles.get(id);
  if (!cached || cached.refreshAt <= Date.now()) {
    cached = { title: cached?.title, refreshAt: Infinity, request: null };
    cached.request = fetch(`/api/games/${encodeURIComponent(id)}/workshop?language=${language}`,
      { signal: adminSignal(15000) })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(game => {
        const cacheMs = Math.min(60000, Math.max(1000, game?.cacheRemainingMs ?? 60000));
        cached.refreshAt = Date.now() + cacheMs;
        if (typeof game?.title === 'string' && game.title.trim()) cached.title = game.title.trim();
        return cached.title;
      });
    gameTitles.set(id, cached);
  }
  const title = await cached.request;
  if (!title || !heading.isConnected) return;
  heading.textContent = title;
  heading.parentElement.querySelector('[data-workshop-id]').hidden = false;
}

function report(message, isError = false) {
  statusLine.textContent = t(message);
  statusLine.classList.toggle('dialog-error', isError);
  statusLine.hidden = !message;
}

async function editMapSettings(control) {
  const path = `games/${encodeURIComponent(control.dataset.mapNames)}/maps`;
  const title = control.closest('.person-row').querySelector('[data-game-title]').textContent;
  document.getElementById('map-names-title').textContent = `${t('地图设置')} · ${title}`;
  mapNamesContent.innerHTML = localizeMarkup('<p class="hint" role="status">正在读取地图…</p>');
  const loading = mapNamesContent.firstElementChild;
  mapNamesDialog.showModal();
  let maps;
  try {
    maps = await adminApi(path);
  } catch (error) {
    if (loading.isConnected) {
      loading.className = 'dialog-error';
      loading.textContent = error.message;
    }
    return;
  }
  if (!mapNamesDialog.open || !loading.isConnected) return;
  if (!maps.length) {
    loading.textContent = t('当前游戏暂无可用地图。');
    return;
  }
  const field = (map, index, suffix, label) => `<input name="${suffix}-${index}" maxlength="100"
    aria-label="${escapeAdmin(t(label))} · ${protectContent(escapeAdmin(map.mapName))}"
    value="${protectContent(escapeAdmin(map[suffix]))}">`;
  mapNamesContent.innerHTML = localizeMarkup(`<form class="stack">
    <p class="hint">留空时显示原始地图名。</p>
    <p class="hint">最低人数仅用于房主手动开始对局。</p>
    <div class="map-name-list"><table class="map-name-table">
      <thead><tr><th scope="col">原始地图名</th><th scope="col">中文名</th><th scope="col">英文名</th><th scope="col">最低开局人数</th></tr></thead>
      <tbody>${maps.map((map, index) => `<tr><th scope="row"><code>${protectContent(escapeAdmin(map.mapName))}</code></th>
        <td>${field(map, index, 'nameZh', '中文名')}</td><td>${field(map, index, 'nameEn', '英文名')}</td>
        <td><input name="minimumPlayers-${index}" type="number" min="1" max="20" step="1" required
          aria-label="最低开局人数 · ${protectContent(escapeAdmin(map.mapName))}" value="${escapeAdmin(map.minimumPlayers ?? 1)}"></td></tr>`).join('')}</tbody>
    </table></div>
    <p class="dialog-error" role="alert" hidden></p>
    <div class="actions"><button class="button" type="submit">保存地图设置</button></div>
  </form>`);
  const form = mapNamesContent.querySelector('form');
  const save = form.querySelector('[type="submit"]');
  const errorLine = form.querySelector('.dialog-error');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled) return;
    const fields = new FormData(form);
    const updates = maps.flatMap((map, index) => {
      const nameZh = fields.get(`nameZh-${index}`).trim();
      const nameEn = fields.get(`nameEn-${index}`).trim();
      const minimumPlayers = Number(fields.get(`minimumPlayers-${index}`));
      const minimumChanged = minimumPlayers !== (map.minimumPlayers ?? 1);
      return !minimumChanged && nameZh === (map.nameZh || '') && nameEn === (map.nameEn || '') ? []
        : [{ mapName: map.mapName, nameZh, nameEn, ...(minimumChanged ? { minimumPlayers } : {}) }];
    });
    if (!updates.length) { mapNamesDialog.close(); return; }
    save.disabled = true;
    errorLine.hidden = true;
    try {
      await adminApi(path, { maps: updates });
      if (form.isConnected) mapNamesDialog.close();
      report('地图设置已保存。');
    } catch (error) {
      errorLine.textContent = error.message;
      errorLine.hidden = false;
    } finally { save.disabled = false; }
  });
}

function signIn(configured) {
  content.innerHTML = localizeMarkup(`<section class="panel padded"><h2>${configured ? '管理员登录' : '创建管理员账号'}</h2>
    <form id="admin-account-form" class="stack">
    ${configured ? '' : '<p class="hint">管理员初始化码可在大厅服务的启动日志中查看。</p><label class="field">初始化码<input name="setupCode" maxlength="256" type="password" required></label>'}
    <label class="field">用户名<input name="username" autocomplete="username" minlength="3" maxlength="32" required></label>
    <label class="field">密码<input name="password" type="password" ${configured ? 'autocomplete="current-password"' : 'autocomplete="new-password" minlength="12"'} maxlength="128" required></label>
    <button class="button" type="submit">${configured ? '登录' : '创建管理员'}</button></form></section>`);
  document.getElementById('admin-account-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit(event.submitter, () => adminApi(configured ? 'login' : 'setup', Object.fromEntries(form)), '');
  });
}

function manage({ username, lobbyTitle, nicknameChangeDays = 7, changelogLimit = 5 }, games) {
  content.innerHTML = localizeMarkup(`<section class="panel padded"><div class="section-heading"><h2>大厅设置</h2><div class="actions"><span class="hint">${escapeAdmin(username)}</span><button class="button quiet" type="button" data-logout>退出登录</button></div></div>
    <div class="stack">
    <form id="lobby-title-form" class="stack"><label class="field">大厅标题<input name="title" maxlength="60" value="${protectContent(escapeAdmin(lobbyTitle))}" placeholder="留空使用默认标题"></label>
    <button class="button" type="submit">保存标题</button></form>
    <form id="nickname-change-days-form" class="stack"><label class="field">昵称修改间隔（天）<input name="days" type="number" min="1" max="2147483647" step="1" value="${escapeAdmin(nicknameChangeDays)}" required></label>
    <button class="button" type="submit">保存昵称修改间隔</button></form>
    <form id="changelog-limit-form" class="stack"><label class="field">更新日志显示条数<input name="count" type="number" min="0" max="2147483647" step="1" value="${escapeAdmin(changelogLimit)}" required></label>
    <p class="hint">仅显示创意工坊第一页中有内容的更新。</p>
    <button class="button" type="submit">保存更新日志设置</button></form>
    </div></section>
    <section class="panel padded"><h2>添加游戏</h2>
    <form id="game-form" class="stack"><label class="field">创意工坊 ID<input name="id" inputmode="numeric" pattern="[1-9][0-9]{0,19}" maxlength="20" required></label>
    <label><input name="playable" type="checkbox" checked> 可玩</label><button class="button" type="submit">保存游戏</button></form></section>
    <section class="panel padded"><h2>支持的游戏</h2><div class="member-list">${games.map((game, index) => `<div class="person-row">
    <div class="row-heading"><strong data-game-title="${escapeAdmin(game.id)}">${escapeAdmin(game.id)}</strong>
    <small><span data-workshop-id hidden>${escapeAdmin(game.id)} · </span>${game.playable ? '可玩' : '已停用'}</small></div>
    <button class="button quiet" type="button" data-move="up" data-id="${escapeAdmin(game.id)}" ${index === 0 ? 'disabled' : ''}>上移</button>
    <button class="button quiet" type="button" data-move="down" data-id="${escapeAdmin(game.id)}" ${index === games.length - 1 ? 'disabled' : ''}>下移</button>
    <a class="button quiet" href="https://steamcommunity.com/sharedfiles/filedetails/?id=${encodeURIComponent(game.id)}&amp;l=${language === 'en' ? 'english' : 'schinese'}" target="_blank" rel="noopener noreferrer">创意工坊</a>
    <button class="button quiet" type="button" data-sync-game="${escapeAdmin(game.id)}">同步信息</button>
    <button class="button quiet" type="button" data-map-names="${escapeAdmin(game.id)}">地图设置</button>
    <button class="button ${game.playable ? 'danger' : 'secondary'}" type="button" data-game="${escapeAdmin(game.id)}">${game.playable ? '停用' : '启用'}</button></div>`).join('')}</div></section>`);
  for (const heading of content.querySelectorAll('[data-game-title]')) void showGameTitle(heading);
  for (const control of content.querySelectorAll('[data-map-names]'))
    control.addEventListener('click', () => void editMapSettings(control));
  document.getElementById('game-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit(event.submitter, () => adminApi('games', { id: form.get('id'), playable: form.has('playable') }), '游戏已保存。');
  });
  document.getElementById('lobby-title-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit(event.submitter, () => adminApi('title', { title: form.get('title') }), '大厅标题已保存。');
  });
  document.getElementById('nickname-change-days-form').addEventListener('submit', event => {
    event.preventDefault();
    const days = Number(new FormData(event.currentTarget).get('days'));
    void submit(event.submitter, () => adminApi('nickname-change-days', { days }), '昵称修改间隔已保存。');
  });
  document.getElementById('changelog-limit-form').addEventListener('submit', event => {
    event.preventDefault();
    const count = Number(new FormData(event.currentTarget).get('count'));
    void submit(event.submitter, () => adminApi('changelog-limit', { count }), '更新日志显示条数已保存。');
  });
  for (const control of content.querySelectorAll('[data-game]')) control.addEventListener('click', () => {
    const game = games.find(item => item.id === control.dataset.game);
    void submit(control, () => adminApi('games', { id: game.id, playable: !game.playable }), '游戏已保存。');
  });
  for (const control of content.querySelectorAll('[data-move]')) control.addEventListener('click', () => {
    const { id, move: direction } = control.dataset;
    void submit(control, () => adminApi('games/move', { id, direction }), '展示顺序已保存。');
  });
  for (const control of content.querySelectorAll('[data-sync-game]')) control.addEventListener('click', () => {
    const id = control.dataset.syncGame;
    void submit(control, async () => {
      await adminApi(`games/${encodeURIComponent(id)}/workshop/sync`, {}, 25000);
      const cached = gameTitles.get(id);
      if (cached) cached.refreshAt = 0;
    }, '创意工坊信息已同步。');
  });
  content.querySelector('[data-logout]').addEventListener('click', event => {
    void submit(event.currentTarget, () => adminApi('logout', {}), '已退出登录。');
  });
}

async function load() {
  const state = await adminApi('session');
  if (state.username) manage(state, await adminApi('games'));
  else signIn(state.configured);
}

async function submit(button, action, message) {
  if (button.disabled) return;
  button.disabled = true;
  report('');
  try { await action(); await load(); report(message); }
  catch (error) { report(error.message, true); }
  finally { button.disabled = false; }
}

void load().catch(error => report(error.message, true));
