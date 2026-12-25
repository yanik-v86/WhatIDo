const API = location.origin;
let token = sessionStorage.getItem('authToken');
let currentUser = null;
let sidebarConfig = null;
let sidebarMarks = new Set();
let sidebarMarksChain = Promise.resolve();
let sidebarMarksFailNotified = false;
function hdr() { return { 'X-Auth-Token': token }; }
function hdrJson() { return { 'Content-Type': 'application/json', 'X-Auth-Token': token }; }
function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

function linkifyTextHtml(text) {
  const escaped = esc(String(text == null ? '' : text));
  let inlined = 0;
  return escaped.replace(/https?:\/\/[^\s"'`<>()]+/g, function (m) {
    let tail = '';
    const t = m.match(/[.,;:!?]+$/);
    let url = m;
    if (t) { tail = t[0]; url = m.slice(0, m.length - tail.length); }
    let html = `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${tail}`;
    if (inlined < 12 && /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(url)) {
      inlined++;
      html += `<br><img class="text-inline-img" src="${url}" data-img="${url}" loading="lazy" alt="">`;
    }
    return html;
  });
}
function thumbSrc(p) {
  if (!p) return p;
  if (p.startsWith('/uploads/.originals/')) return `${API}${p}`;
  if (p.startsWith('/uploads/')) return `${API}/uploads/thumb/${p.slice('/uploads/'.length)}`;
  if (p.includes('/api/files/')) return p + (p.includes('?') ? '&' : '?') + 'thumb=1';
  return p;
}

// --- Auth check ---
async function checkAuth() {
  if (!token) { location.href = 'login.html'; return false; }
  try {
    const res = await fetch(`${API}/api/auth/me`, { headers: hdr() });
    if (!res.ok) { cleanupSession(); return false; }
    currentUser = await res.json();
    await Promise.all([
      initDateTime(),
      loadSidebarConfig(),
      loadSidebarMarks(),
      window.WhatIDoDock ? window.WhatIDoDock.load() : Promise.resolve(),
    ]);
    return true;
  } catch { cleanupSession(); return false; }
}

function cleanupSession() {
  sessionStorage.removeItem('authToken');
  token = null;
  currentUser = null;
  location.href = 'login.html';
}

function isAdmin() { return currentUser && currentUser.role === 'admin'; }

async function loadSidebarConfig() {
  try {
    const res = await fetch(`${API}/api/sidebar`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    sidebarConfig = Array.isArray(data.items) ? data.items : null;
  } catch { sidebarConfig = null; }
}

function sidebarMarksCacheKey() {
  if (!currentUser) return '';
  const who = currentUser.id != null ? String(currentUser.id) : (currentUser.username || '');
  return who ? `whatido:sidebar-marks:${who}` : '';
}

function readSidebarMarksCache() {
  const key = sidebarMarksCacheKey();
  if (!key) return [];
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function writeSidebarMarksCache() {
  const key = sidebarMarksCacheKey();
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify([...sidebarMarks])); } catch {}
}

function parseSidebarMarks(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try { list = JSON.parse(list || '[]'); } catch { list = []; }
  }
  return Array.isArray(list) ? new Set(list.map(String)) : new Set();
}

async function loadSidebarMarks() {
  sidebarMarks = parseSidebarMarks(readSidebarMarksCache());
  try {
    const res = await fetch(`${API}/api/user-settings`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    const marks = data && data.settings ? data.settings.sidebar_marks : null;
    sidebarMarks = parseSidebarMarks(marks);
    writeSidebarMarksCache();
    refreshSidebarDots();
  } catch {}
}

function refreshSidebarDots() {
  document.querySelectorAll('.nav-dot[data-mark]').forEach(el => {
    const on = sidebarMarks.has(el.dataset.mark);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function postSidebarMarks(snapshot) {
  return fetch(`${API}/api/user-settings`, {
    method: 'PUT',
    headers: hdrJson(),
    body: JSON.stringify({ settings: { sidebar_marks: snapshot } }),
    keepalive: true
  }).then(res => { if (!res.ok) throw new Error('save failed'); });
}

function queueSidebarMarksSave() {
  const snapshot = JSON.stringify([...sidebarMarks]);
  const run = () => postSidebarMarks(snapshot);
  const next = sidebarMarksChain.then(run, run);
  sidebarMarksChain = next.catch(() => {});
  return next.catch(async () => {
    if (sidebarMarksFailNotified) return;
    sidebarMarksFailNotified = true;
    try {
      showToast('Не удалось сохранить метки');
      await loadSidebarMarks();
      refreshSidebarDots();
    } finally {
      setTimeout(() => { sidebarMarksFailNotified = false; }, 3000);
    }
  });
}

function toggleSidebarMark(el) {
  const page = el.dataset.mark;
  if (!page) return;
  const on = !sidebarMarks.has(page);
  if (on) sidebarMarks.add(page); else sidebarMarks.delete(page);
  el.classList.toggle('on', on);
  el.setAttribute('aria-pressed', on ? 'true' : 'false');
  writeSidebarMarksCache();
  queueSidebarMarksSave();
}

window.addEventListener('storage', e => {
  const key = sidebarMarksCacheKey();
  if (!key || e.key !== key || !e.newValue) return;
  sidebarMarks = parseSidebarMarks(e.newValue);
  refreshSidebarDots();
});

async function requireAdminPage() {
  if (!(await checkAuth())) return false;
  if (!isAdmin()) { location.href = 'journal.html'; return false; }
  return true;
}

async function doLogout() {
  try { await fetch(`${API}/api/auth/logout`, { method: 'POST', headers: hdr() }); } catch {}
  cleanupSession();
}

// --- Sidebar rail ---
const SIDEBAR_RAIL_KEY = 'whatido:sidebar-rail';
let sidebarTipEl = null;

function sidebarRailStored() {
  try { return localStorage.getItem(SIDEBAR_RAIL_KEY) === '1'; } catch { return false; }
}

function sidebarRailOn() {
  return document.documentElement.classList.contains('sidebar-collapsed');
}

function applySidebarRail(on, save) {
  if (save) {
    document.documentElement.classList.add('sidebar-anim');
    void document.documentElement.offsetWidth;
  }
  document.documentElement.classList.toggle('sidebar-collapsed', !!on);
  if (save) {
    try { localStorage.setItem(SIDEBAR_RAIL_KEY, on ? '1' : '0'); } catch {}
  }
  syncSidebarRail();
}

function syncSidebarRail() {
  const collapsed = sidebarRailOn();
  const btn = document.getElementById('sidebarRailBtn');
  if (btn) {
    const label = collapsed ? 'Развернуть меню' : 'Свернуть меню';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
    btn.innerHTML = `<i data-lucide="${collapsed ? 'panel-left-open' : 'panel-left-close'}"></i>`;
    renderIcons();
  }
  document.querySelectorAll('#sidebar [data-rail-label]').forEach(el => {
    if (collapsed) {
      if (el.dataset.railRestore !== '1') {
        el.dataset.railTitle = el.getAttribute('title') || '';
        el.dataset.railAria = el.getAttribute('aria-label') || '';
        el.dataset.railRestore = '1';
      }
      el.removeAttribute('title');
      el.setAttribute('aria-label', el.dataset.railLabel);
      return;
    }
    if (el.dataset.railRestore !== '1') return;
    if (el.dataset.railTitle) el.setAttribute('title', el.dataset.railTitle);
    else el.removeAttribute('title');
    if (el.dataset.railAria) el.setAttribute('aria-label', el.dataset.railAria);
    else el.removeAttribute('aria-label');
    delete el.dataset.railTitle;
    delete el.dataset.railAria;
    delete el.dataset.railRestore;
  });
  hideSidebarTip();
}

function ensureSidebarTip() {
  if (sidebarTipEl && sidebarTipEl.isConnected) return sidebarTipEl;
  sidebarTipEl = document.createElement('div');
  sidebarTipEl.className = 'sidebar-tip';
  sidebarTipEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(sidebarTipEl);
  return sidebarTipEl;
}

function showSidebarTip(el) {
  if (!sidebarRailOn()) return;
  const text = el.dataset.railLabel;
  if (!text) return;
  const tip = ensureSidebarTip();
  tip.textContent = text;
  tip.classList.add('show');
  const rect = el.getBoundingClientRect();
  const h = tip.offsetHeight;
  const top = Math.min(Math.max(rect.top + rect.height / 2, h / 2 + 8), window.innerHeight - h / 2 - 8);
  const side = document.getElementById('sidebar');
  const sideRight = side ? side.getBoundingClientRect().right : rect.right;
  tip.style.left = `${Math.round(Math.max(rect.right, sideRight) + 10)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function hideSidebarTip() {
  if (sidebarTipEl) sidebarTipEl.classList.remove('show');
}

applySidebarRail(sidebarRailStored(), false);

document.addEventListener('mouseover', e => {
  if (!sidebarRailOn()) return;
  const el = e.target.closest('#sidebar [data-rail-label]');
  if (!el) return;
  if (e.relatedTarget && el.contains(e.relatedTarget)) return;
  showSidebarTip(el);
});
document.addEventListener('mouseout', e => {
  const el = e.target.closest('#sidebar [data-rail-label]');
  if (!el) return;
  if (e.relatedTarget && el.contains(e.relatedTarget)) return;
  hideSidebarTip();
});
document.addEventListener('focusin', e => {
  if (!sidebarRailOn()) return;
  const el = e.target.closest('#sidebar [data-rail-label]');
  if (el) showSidebarTip(el);
});
document.addEventListener('focusout', e => {
  if (e.target.closest('#sidebar [data-rail-label]')) hideSidebarTip();
});
document.addEventListener('scroll', () => hideSidebarTip(), true);
window.addEventListener('resize', () => hideSidebarTip());
window.addEventListener('storage', e => {
  if (e.key !== SIDEBAR_RAIL_KEY) return;
  applySidebarRail(e.newValue === '1', false);
});

// --- Sidebar ---
function buildSidebar(active) {
  const el = document.getElementById('sidebar');
  if (!el) return;
  const fallbackBase = [
    { page: 'dashboard', label: 'Дашборд', icon: 'layout-dashboard', section: 'base', tutorVisible: true },
    { page: 'profile', label: 'Профиль', icon: 'user' },
    { page: 'journal', label: 'Журнал', icon: 'book-open' },
    { page: 'calendar', label: 'Календарь', icon: 'calendar-days' },
    { page: 'quizzes', label: 'Тесты и опросы', icon: 'clipboard-list' },
    { page: 'lessons', label: 'Отчёты о занятиях', icon: 'notebook-pen' },
    { page: 'postlesson', label: 'Задачи после занятия', icon: 'list-checks' },
    { page: 'students', label: 'Ученики', icon: 'graduation-cap' },
    { page: 'groups', label: 'Группы', icon: 'users' },
    { page: 'feedback', label: 'Обратная связь', icon: 'message-square-heart' },
    { page: 'shorts', label: 'Короткие сообщения', icon: 'zap' },
    { page: 'digest', label: 'Дайджест', icon: 'newspaper', tutorVisible: true },
    { page: 'chat', label: 'Чаты', icon: 'messages-square', chatBadge: true },
    { page: 'notifications', label: 'Уведомления', icon: 'bell', badge: true },
    { page: 'photos', label: 'Фото', icon: 'Image' },
    { page: 'files', label: 'Файлы', icon: 'folder' },
    { page: 'links', label: 'Ссылки', icon: 'link' },
    { page: 'bookmarks', label: 'Закладки', icon: 'bookmark' },
    { page: 'software', label: 'Софт', icon: 'package' },
    { page: 'docs', label: 'Документация', icon: 'book-open-text' },
    { page: 'trash', label: 'Корзина', icon: 'trash-2' },
    { page: 'notes', label: 'Заметки', icon: 'sticky-note' },
  ];
  const fallbackAdmin = [
    { page: 'settings', label: 'Настройки', icon: 'settings' },
    { page: 'modules', label: 'Темы модулей', icon: 'layers' },
    { page: 'users', label: 'Пользователи', icon: 'user-cog' },
    { page: 'branches', label: 'Филиалы', icon: 'building-2' },
    { page: 'audit', label: 'Аудит', icon: 'scroll-text' },
    { page: 'worker', label: 'Воркер ИИ', icon: 'bot' },
    { page: 'faces', label: 'Сканер лиц', icon: 'scan-face' },
    { page: 'apikeys', label: 'API-ключи', icon: 'key-round' },
    { page: 'bans', label: 'Блокировки', icon: 'shield-off' },
    { page: 'sidebar', label: 'Меню', icon: 'panel-left' },
  ];
  fallbackBase.forEach(i => { i.section = 'base'; i.tutorVisible = true; });
  fallbackAdmin.forEach(i => { i.section = 'admin'; i.tutorVisible = false; });
  let base = fallbackBase;
  let adminNav = fallbackAdmin;
  if (sidebarConfig) {
    const sorted = [...sidebarConfig].sort((a, b) => {
      if (a.section !== b.section) return a.section === 'base' ? -1 : 1;
      return (a.sort_order || 0) - (b.sort_order || 0);
    });
    const toNav = (i) => ({ page: i.page, label: i.label, icon: i.icon, kind: i.kind || 'item', badge: i.page === 'notifications', chatBadge: i.page === 'chat' });
    base = sorted.filter(i => i.section === 'base' && i.enabled !== false).map(toNav);
    adminNav = sorted.filter(i => i.section === 'admin' && i.enabled !== false).map(toNav);
  }
  const userName = currentUser?.name || currentUser?.username || '';
  const roleLabel = isAdmin() ? 'Администратор' : 'Тутор';
  const renderItem = n => {
    if (n.kind === 'divider') return `<div class="nav-divider"></div>`;
    if (n.kind === 'group') return `<div class="nav-group-title">${esc(n.label)}</div>`;
    const isAct = n.page === active;
    const adminOnly = n.section === 'admin' || n.tutorVisible === false;
    const badgeHtml = n.badge ? `<span class="sidebar-badge" id="sidebarNotifyBadge" ${notifyUnread > 0 ? '' : 'hidden'}>${notifyUnread > 99 ? '99+' : notifyUnread}</span>` : '';
    const chatBadgeHtml = n.chatBadge ? `<span class="sidebar-badge" id="sidebarChatBadge" ${chatUnread > 0 ? '' : 'hidden'}>${chatUnread > 99 ? '99+' : chatUnread}</span>` : '';
    const marked = sidebarMarks.has(n.page);
    const pageAttr = esc(String(n.page || '')).replace(/"/g, '&quot;');
    const labelAttr = esc(String(n.label || '')).replace(/"/g, '&quot;');
    const markHtml = `<span class="nav-dot${marked ? ' on' : ''}" role="button" tabindex="0" data-mark="${pageAttr}" aria-pressed="${marked ? 'true' : 'false'}" aria-label="Метка внимания: ${labelAttr}" title="Метка внимания"></span>`;
    return `<a href="${n.page}.html" data-nav="${n.page}" data-rail-label="${labelAttr}" class="${isAct ? 'active' : ''} ${isAdmin() && adminOnly ? 'nav-admin-only' : ''}" title="${n.label}${isAdmin() && adminOnly ? ' (только администратор)' : ''}">
      <i data-lucide="${n.icon}"></i>
      <span class="nav-text">${n.label}</span>
      ${markHtml}
      ${badgeHtml}
      ${chatBadgeHtml}
    </a>`;
  };
  el.innerHTML = `
    <div class="logo">
      <span class="logo-ic" id="sidebarLogo"></span>
      <span id="sidebarName">Админ-панель</span>
      <button type="button" class="sidebar-rail-btn" id="sidebarRailBtn" data-sidebar-rail title="Свернуть меню" aria-label="Свернуть меню" aria-pressed="false"><i data-lucide="panel-left-close"></i></button>
    </div>
    <div class="user-box">
      <div class="user-avatar"><i data-lucide="${isAdmin() ? 'shield-check' : 'user'}"></i></div>
      <div class="user-meta">
        <div class="user-name" title="${esc(userName)}">${esc(userName)}</div>
        <div class="user-role">${roleLabel}</div>
      </div>
      <a href="#" class="notify-bell" id="notifyBell" data-rail-label="Быстрые уведомления" title="Быстрые уведомления">
        <i data-lucide="bell"></i>
        <span class="notify-badge" id="notifyBadge" ${notifyUnread > 0 ? '' : 'hidden'}>${notifyUnread > 99 ? '99+' : notifyUnread}</span>
      </a>
    </div>
    <div class="nav-scroll-wrap">
      <nav>
        <div class="nav-group">
          <div class="nav-group-title">Основное</div>
          <div class="nav-items">
            ${base.map(renderItem).join('')}
          </div>
        </div>
        ${isAdmin() ? `
        <div class="nav-group">
          <div class="nav-group-title">Администрирование</div>
          <div class="nav-items">
            ${adminNav.map(renderItem).join('')}
          </div>
        </div>` : ''}
      </nav>
    </div>
    <div class="bottom">
      <div class="bottom-actions">
        <div class="home-row">
          <a href="/" data-nav="home" data-rail-label="На главную" title="Перейти на главную страницу">
            <i data-lucide="home"></i>
            <span>На главную</span>
          </a>
          <button type="button" class="theme-toggle" id="themeToggle" data-theme-toggle data-rail-label="Тема оформления" title="Тема оформления" aria-label="Тема оформления"></button>
        </div>
      </div>
      <div class="bottom-footer">
        <a class="logout-btn" href="#" data-action="logout" data-rail-label="Выйти" title="Выйти из аккаунта">
          <i data-lucide="log-out"></i>
          <span>Выйти</span>
        </a>
        <span class="version" id="sidebarVersion"></span>
      </div>
    </div>`;
  renderIcons();
  syncThemeToggle();
  syncSidebarRail();
  if (window.WhatIDoDock) {
    const dockNav = [...base, ...(isAdmin() ? adminNav : [])]
      .filter(n => n.page && n.kind !== 'divider' && n.kind !== 'group')
      .map(n => ({ page: n.page, label: n.label || n.page, icon: n.icon || 'circle' }));
    window.WhatIDoDock.setNav(dockNav, active);
    window.WhatIDoDock.render();
  }
  loadVersion();
  loadBrand();
  initNotifications();
  loadChatUnread();
  if (document.body.dataset.page === 'chat') {
    setTimeout(() => connectChatStream(), 1500);
  } else {
    setInterval(loadChatUnread, 30000);
  }
}

async function loadBrand() {
  const logoEl = document.getElementById('sidebarLogo');
  const nameEl = document.getElementById('sidebarName');
  if (!logoEl || !nameEl) return;
  try {
    const res = await fetch(`${API}/api/public-settings`);
    if (!res.ok) return;
    const s = await res.json();
    if ((s.system_name || '').trim()) nameEl.textContent = s.system_name;
    if (s.system_logo) {
      const img = document.createElement('img');
      img.src = s.system_logo;
      img.alt = '';
      logoEl.classList.add('has-logo');
      logoEl.appendChild(img);
    }
  } catch {}
}

async function loadVersion() {
  const el = document.getElementById('sidebarVersion');
  if (!el) return;
  try {
    const res = await fetch(`${API}/version.json?t=${Date.now()}`);
    if (!res.ok) { el.textContent = ''; return; }
    const v = await res.json();
    if (!v.short) { el.textContent = ''; return; }
    const d = (v.date || '').slice(0, 10);
    el.textContent = `v${v.short}${d ? ' · ' + d : ''}`;
    el.title = `${v.short} · ${v.date || ''}`;
  } catch { el.textContent = ''; }
}

// --- Notifications ---
const NOTIFY_ICONS = {
  'entry.new': 'book-open',
  'entry.ai.corrected': 'sparkles',
  'entry.ai.error': 'bot',
  'photo.job.done': 'image',
  'photo.job.error': 'image-off',
  'ip.ban': 'shield-off',
  'backup.restore': 'database',
  'backup.create': 'download',
  'system.test': 'send',
  'lesson.report': 'notebook-pen',
  'lesson.ai.formatted': 'file-check',
  'feedback.ai.ready': 'message-square-heart',
  'feedback.ai.error': 'message-square-x',
  'farewell.ai.done': 'mail-x',
  'farewell.ai.error': 'mail-warning',
  'face.scan.done': 'scan-face',
  'face.recognized': 'user-round-check',
  'face.scan.error': 'scan-search',
  'chat.message': 'bell',
  'calendar.reminder': 'bell-ring',
};
const NOTIFY_LEVELS = { warning: 'Предупреждение', critical: 'Важно', info: '' };

let notifyList = [];
let notifyUnread = 0;
let notifyStream = null;
let notifyReconnectTimer = null;
let desktopNotify = localStorage.getItem('notifyDesktop') === '1';

function notifyIcon(type) { return NOTIFY_ICONS[type] || 'bell'; }

function attrEsc(s) { return esc(String(s === null || s === undefined ? '' : s).replace(/"/g, '&quot;')); }

function notifyTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 60000) return 'только что';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} ч назад`;
  return fmtDateTime(d);
}

function setNotifyUnread(n) {
  notifyUnread = Number(n) || 0;
  const badge = document.getElementById('notifyBadge');
  if (badge) {
    badge.textContent = notifyUnread > 99 ? '99+' : String(notifyUnread);
    badge.hidden = notifyUnread <= 0;
  }
  const navBadge = document.getElementById('sidebarNotifyBadge');
  if (navBadge) {
    navBadge.textContent = notifyUnread > 99 ? '99+' : String(notifyUnread);
    navBadge.hidden = notifyUnread <= 0;
  }
}

let chatUnread = 0;
let chatStream = null;
let chatReconnectTimer = null;

function setChatUnread(n) {
  chatUnread = Number(n) || 0;
  const badge = document.getElementById('sidebarChatBadge');
  if (badge) {
    badge.textContent = chatUnread > 99 ? '99+' : String(chatUnread);
    badge.hidden = chatUnread <= 0;
  }
}

async function loadChatUnread() {
  try {
    const res = await fetch(`${API}/api/chat/unread`, { headers: hdr() });
    if (!res.ok) return;
    setChatUnread((await res.json()).unread);
  } catch {}
}

function connectChatStream() {
  if (chatStream) { chatStream.close(); chatStream = null; }
  const connect = () => {
    const t = sessionStorage.getItem('authToken');
    if (!t) return;
    chatStream = new EventSource(`${API}/api/chat/stream?token=${encodeURIComponent(t)}`);
    chatStream.addEventListener('ready', ev => {
      try { setChatUnread(JSON.parse(ev.data).unread); } catch {}
    });
    chatStream.addEventListener('message', ev => {
      let p = null;
      try { p = JSON.parse(ev.data); } catch { return; }
      if (!p || !p.message) return;
      const m = p.message;
      if (m.sender_id !== currentUser?.id) {
        setChatUnread(chatUnread + 1);
        showToast(`Новое сообщение в чате: ${(m.sender_name || '').trim() || 'диалог'}`);
      }
      if (typeof onChatMessage === 'function') onChatMessage(p);
    });
    chatStream.addEventListener('message_update', ev => {
      let p = null;
      try { p = JSON.parse(ev.data); } catch { return; }
      if (p && typeof onChatMessageUpdate === 'function') onChatMessageUpdate(p);
    });
    chatStream.addEventListener('message_delete', ev => {
      let p = null;
      try { p = JSON.parse(ev.data); } catch { return; }
      if (p && typeof onChatMessageDelete === 'function') onChatMessageDelete(p);
    });
    chatStream.addEventListener('thread_update', ev => {
      let p = null;
      try { p = JSON.parse(ev.data); } catch { return; }
      if (p && typeof onChatThreadUpdate === 'function') onChatThreadUpdate(p);
    });
    chatStream.onerror = () => {
      if (chatStream) { chatStream.close(); chatStream = null; }
      clearTimeout(chatReconnectTimer);
      chatReconnectTimer = setTimeout(connect, 5000);
    };
  };
  connect();
  window.addEventListener('beforeunload', () => { if (chatStream) chatStream.close(); });
}

function notifyItemHtml(n, expanded) {
  const level = NOTIFY_LEVELS[n.level] ? ` level-${n.level}` : '';
  return `<a href="#" class="notify-item${n.read ? '' : ' unread'}${level}" data-notify-id="${n.id}" data-notify-link="${attrEsc(n.link || '')}">
    <span class="notify-ic"><i data-lucide="${notifyIcon(n.type)}"></i></span>
    <span class="notify-body">
      <span class="notify-title">${esc(n.title)}</span>
      ${n.body ? `<span class="notify-text">${esc(n.body)}</span>` : ''}
      <span class="notify-time">${esc(notifyTime(n.created_at))}</span>
    </span>
  </a>`;
}

function notifyPanelEl() {
  let panel = document.getElementById('notifyPanel');
  if (panel) return panel;
  panel = document.createElement('div');
  panel.className = 'notify-panel';
  panel.id = 'notifyPanel';
  panel.hidden = true;
  document.body.appendChild(panel);
  return panel;
}

function renderNotifyPanel() {
  const panel = notifyPanelEl();
  if (!panel) return;
  const items = notifyList.slice(0, 12);
  panel.innerHTML = `
    <div class="notify-head">
      <b>Уведомления</b>
      <button type="button" class="notify-link" id="notifyReadAll">Прочитать все</button>
    </div>
    <div class="notify-list">
      ${items.length ? items.map(n => notifyItemHtml(n, false)).join('') : '<div class="notify-empty">Пока уведомлений нет</div>'}
    </div>
    <div class="notify-foot">
      <a href="notifications.html">Все уведомления${notifyUnread ? ` (${notifyUnread})` : ''}</a>
      <button type="button" class="notify-link" id="notifyDesktopToggle">${desktopNotify ? 'В браузере: вкл' : 'В браузере: выкл'}</button>
    </div>`;
  renderIcons();
}

async function loadNotifications() {
  try {
    const res = await fetch(`${API}/api/notifications?limit=20`, { headers: hdr() });
    if (!res.ok) return;
    const data = await res.json();
    notifyList = data.items || [];
    setNotifyUnread(data.unread);
    renderNotifyPanel();
  } catch {}
}

function toggleNotifyPanel(force) {
  const panel = notifyPanelEl();
  if (!panel) return;
  const open = force === undefined ? panel.hidden : !!force;
  panel.hidden = !open;
  if (open) {
    const bell = document.getElementById('notifyBell');
    const rect = bell ? bell.getBoundingClientRect() : null;
    panel.style.left = rect ? (rect.right + 8) + 'px' : '240px';
    panel.style.top = rect ? rect.top + 'px' : '80px';
    renderNotifyPanel();
    loadNotifications();
  }
}
async function markNotifyRead(id) {
  const item = notifyList.find(n => n.id === id);
  if (item && !item.read) {
    item.read = true;
    setNotifyUnread(Math.max(0, notifyUnread - 1));
    renderNotifyPanel();
  }
  try { await fetch(`${API}/api/notifications/${id}/read`, { method: 'POST', headers: hdr() }); } catch {}
}

async function markAllNotifyRead() {
  try {
    const res = await fetch(`${API}/api/notifications/read-all`, { method: 'POST', headers: hdr() });
    if (!res.ok) return;
    notifyList.forEach(n => { n.read = true; });
    setNotifyUnread(0);
    renderNotifyPanel();
    if (typeof onNotifyListChanged === 'function') onNotifyListChanged();
  } catch {}
}

function showDesktopNotification(n) {
  if (!desktopNotify) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const note = new Notification(n.title, { body: n.body || '', tag: 'whatido-' + n.id });
    note.onclick = () => {
      window.focus();
      if (n.link) location.href = n.link;
      note.close();
    };
  } catch {}
}

async function toggleDesktopNotifications() {
  if (desktopNotify) {
    desktopNotify = false;
    localStorage.setItem('notifyDesktop', '0');
    renderNotifyPanel();
    return;
  }
  if (typeof Notification === 'undefined') { showToast('Браузер не поддерживает уведомления'); return; }
  let perm = Notification.permission;
  if (perm === 'default') {
    try { perm = await Notification.requestPermission(); } catch {}
  }
  if (perm !== 'granted') { showToast('Разрешение на уведомления не выдано'); return; }
  desktopNotify = true;
  localStorage.setItem('notifyDesktop', '1');
  renderNotifyPanel();
  showToast('Уведомления в браузере включены');
}

function handleIncomingNotification(n) {
  notifyList.unshift(n);
  if (notifyList.length > 40) notifyList.length = 40;
  setNotifyUnread(notifyUnread + 1);
  renderNotifyPanel();
  if (n.level === 'warning' || n.level === 'critical') showToast(n.title);
  showDesktopNotification(n);
  if (typeof onNotificationArrived === 'function') onNotificationArrived(n);
}

function connectNotifyStream() {
  if (notifyStream) { notifyStream.close(); notifyStream = null; }
  const connect = () => {
    const t = sessionStorage.getItem('authToken');
    if (!t) return;
    notifyStream = new EventSource(`${API}/api/notifications/stream?token=${encodeURIComponent(t)}`);
    notifyStream.addEventListener('ready', ev => {
      try { setNotifyUnread(JSON.parse(ev.data).unread); } catch {}
    });
    notifyStream.addEventListener('notification', ev => {
      let n = null;
      try { n = JSON.parse(ev.data); } catch { return; }
      if (!n || !n.id) return;
      handleIncomingNotification(n);
    });
    notifyStream.onerror = () => {
      if (notifyStream) { notifyStream.close(); notifyStream = null; }
      clearTimeout(notifyReconnectTimer);
      notifyReconnectTimer = setTimeout(connect, 5000);
    };
  };
  connect();
  window.addEventListener('beforeunload', () => { if (notifyStream) notifyStream.close(); });
}

function initNotifications() {
  const bell = document.getElementById('notifyBell');
  const panel = notifyPanelEl();
  if (!bell || !panel) return;
  panel.addEventListener('click', e => {
    if (e.target.closest('#notifyReadAll')) { markAllNotifyRead(); return; }
    if (e.target.closest('#notifyDesktopToggle')) { toggleDesktopNotifications(); return; }
    const item = e.target.closest('[data-notify-id]');
    if (!item) return;
    e.preventDefault();
    const id = parseInt(item.dataset.notifyId, 10);
    const link = item.dataset.notifyLink;
    toggleNotifyPanel(false);
    markNotifyRead(id);
    if (link) location.href = link;
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#notifyBell')) { e.preventDefault(); toggleNotifyPanel(); return; }
    if (panel.hidden) return;
    if (e.target.closest('#notifyPanel')) return;
    toggleNotifyPanel(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) toggleNotifyPanel(false); });
  loadNotifications();
  setTimeout(connectNotifyStream, 3000);
}

// --- Common UI ---
function renderIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function syncThemeToggle() {
  const btn = document.getElementById('themeToggle');
  if (!btn || !window.WhatIDoTheme) return;
  const mode = WhatIDoTheme.get();
  btn.innerHTML = `<i data-lucide="${WhatIDoTheme.icons[mode]}"></i>`;
  btn.title = 'Тема оформления · нажмите, чтобы переключить';
  btn.setAttribute('aria-label', btn.title);
  renderIcons();
  if (sidebarRailOn()) syncSidebarRail();
}

document.addEventListener('whatido:themechange', () => { syncThemeToggle(); });

function showToast(msg, isError) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.toggle('error', !!isError);
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3000);
}

function photoImgError(el) {
  const tile = el.closest('.ph-card') || el.closest('.photo-item');
  if (!tile || tile.classList.contains('ph-broken')) return;
  tile.classList.add('ph-broken');
  const tag = tile.querySelector('.ph-broken-tag');
  if (tag) tag.hidden = false;
  const btn = tile.querySelector('.ph-broken-btn');
  if (btn) btn.hidden = false;
}

async function quarantineBrokenPhoto(sourceKey, sourceId) {
  if (!sourceKey || sourceId == null) { alert('Нельзя определить источник фото'); return false; }
  if (!confirm('Файл отсутствует в хранилище. Переместить запись в «Битые изображения»? Оттуда её можно восстановить или удалить безвозвратно.')) return false;
  try {
    const res = await fetch(`${API}/api/broken-images`, {
      method: 'POST',
      headers: hdrJson(),
      body: JSON.stringify({ items: [{ source_key: sourceKey, source_id: sourceId }] })
    });
    if (!res.ok) { const e = await res.json(); alert(e.error || 'Ошибка'); return false; }
    const data = await res.json();
    if (!data.quarantined) { showToast('Не перемещено: файл найден в хранилище', true); return false; }
    showToast('Перемещено в «Битые изображения»');
    return true;
  } catch (err) {
    alert('Ошибка сети: ' + err.message);
    return false;
  }
}

function showImg(src) {
  const img = document.getElementById('imgModalSrc');
  const m = document.getElementById('imgModal');
  if (img && m) {
    const nav = document.getElementById('imgModalNav');
    if (nav) nav.hidden = true;
    img.src = src;
    m.classList.add('open');
  }
}

const imgModalEl = document.getElementById('imgModal');
if (imgModalEl) {
  imgModalEl.addEventListener('click', e => {
    if (e.target === imgModalEl) {
      imgModalEl.classList.remove('open');
      const srcEl = document.getElementById('imgModalSrc');
      if (srcEl) srcEl.removeAttribute('src');
      const nav = document.getElementById('imgModalNav');
      if (nav) nav.hidden = true;
    }
  });
}

async function fillAutocomplete() {
  const res = await fetch(`${API}/api/students`, { headers: hdr() });
  const students = await res.json();
  const names = students.map(s => s.name);
  const dlEdit = document.getElementById('studentEditList');
  if (dlEdit) {
    dlEdit.innerHTML = '';
    names.forEach(n => { const o = document.createElement('option'); o.value = n; dlEdit.appendChild(o); });
  }
  const dlAdd = document.getElementById('studentAddList');
  if (dlAdd) {
    dlAdd.innerHTML = '';
    names.forEach(n => { const o = document.createElement('option'); o.value = n; dlAdd.appendChild(o); });
  }
}

function copyStudentLink(name) {
  const url = `${location.origin}/?nameInput=${encodeURIComponent(name)}`;
  const done = () => showToast('Ссылка скопирована: ' + url);
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
  } else {
    fallbackCopy(url, done);
  }
}

function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch { prompt('Скопируйте вручную:', text); }
  document.body.removeChild(ta);
}

function studentUrlContent(name) {
  const url = `${location.origin}/?nameInput=${encodeURIComponent(name)}`;
  return `[InternetShortcut]\r\nURL=${url}\r\n`;
}

function safeWindowsName(name) {
  return String(name).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportStudentUrlZip(students, zipName) {
  if (typeof JSZip === 'undefined') { alert('JSZip не загружен'); return; }
  const zip = new JSZip();
  students.forEach(s => {
    zip.file(safeWindowsName(s.name) + '.url', studentUrlContent(s.name));
  });
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, zipName);
}

function copyText(text) {
  const done = () => showToast('Скопировано: ' + text);
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

let lessonModalGroups = null;
let lessonModalGroupsPromise = null;
let lessonGroupTouched = false;

function lessonTodayIso() {
  return todayIso();
}

function lessonNowTime() {
  return nowHm();
}

function lessonDowFromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return -1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

function lessonMinutes(hm) {
  const m = /^\s*(\d{1,2}):(\d{2})/.exec(String(hm || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function lessonGroupForDateTime(isoDate, hmTime) {
  const groups = lessonModalGroups || [];
  const dow = lessonDowFromIso(isoDate);
  const minutes = lessonMinutes(hmTime);
  if (dow < 0 || minutes == null) return null;
  let best = null;
  let bestStart = -1;
  for (const g of groups) {
    if (g.day_of_week == null || !g.time_start || !g.time_end) continue;
    if (Number(g.day_of_week) !== dow) continue;
    const start = lessonMinutes(g.time_start);
    const end = lessonMinutes(g.time_end);
    if (start == null || end == null || end < start) continue;
    if (minutes < start || minutes > end) continue;
    if (start > bestStart) { bestStart = start; best = g; }
  }
  return best;
}

function applyLessonGroupAuto(modal) {
  if (lessonGroupTouched) return null;
  const groupSel = modal.querySelector('#lessonGroup');
  if (!groupSel) return null;
  const g = lessonGroupForDateTime(modal.querySelector('#lessonDate').value, modal.querySelector('#lessonTime').value);
  if (!g) return null;
  const value = String(g.id);
  if (!Array.from(groupSel.options).some(o => o.value === value)) return null;
  groupSel.value = value;
  return g;
}

async function loadLessonGroups() {
  if (lessonModalGroups) return lessonModalGroups;
  if (!lessonModalGroupsPromise) {
    lessonModalGroupsPromise = fetch(`${API}/api/groups`, { headers: hdr() })
      .then(res => (res.ok ? res.json() : []))
      .then(g => { lessonModalGroups = Array.isArray(g) ? g.filter(x => !x.deleted_at) : []; return lessonModalGroups; })
      .catch(() => { lessonModalGroups = []; return lessonModalGroups; });
  }
  return lessonModalGroupsPromise;
}

function ensureLessonModal() {
  let modal = document.getElementById('lessonModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'lessonModal';
  modal.innerHTML = `
    <div class="edit-modal lesson-modal">
      <div class="lesson-modal-head">
        <h3 id="lessonModalTitle">Что прошли на занятии</h3>
        <button type="button" class="btn-link lesson-side-toggle" id="lessonSideToggle" title="Показать комментарий и вложения" aria-expanded="true" aria-controls="lessonSideCol">
          <i data-lucide="chevron-right"></i><span>Комментарий и вложения</span>
        </button>
      </div>
      <form id="lessonForm" class="settings-stack" style="gap:12px" autocomplete="off">
        <input type="hidden" id="lessonId">
        <div class="lesson-form-grid">
          <div class="lesson-col lesson-col-main">
            <div class="settings-field">
              <label>Группа <span style="color:#ef4444">*</span></label>
              <select id="lessonGroup" class="settings-input" required></select>
            </div>
            <div class="lesson-row">
              <div class="settings-field">
                <label>Дата занятия <span style="color:#ef4444">*</span></label>
                <input type="date" id="lessonDate" class="settings-input" required>
              </div>
              <div class="settings-field">
                <label>Время</label>
                <input type="time" id="lessonTime" class="settings-input">
              </div>
            </div>
            <div class="settings-field">
              <label>Тема занятия</label>
              <input type="text" id="lessonTopic" class="settings-input" maxlength="300"
                placeholder="Например: циклы for и while, задачи на списки">
            </div>
            <div class="settings-field">
              <label>Что прошли на занятии <span style="color:#ef4444">*</span></label>
              <textarea id="lessonText" class="settings-input" rows="6" maxlength="5000" required
                placeholder="Например: разобрали циклы for и while, решали задачи на списки, домашнее задание — функции"></textarea>
              <span class="hint" id="lessonHint">0 / 5000</span>
            </div>
            <div class="lesson-dup" id="lessonDup" hidden>
              <span>За эту группу и дату отчёт уже есть — создать второй нельзя.</span>
              <button type="button" class="btn-link" id="lessonDupGo">Перейти к существующему отчёту</button>
            </div>
            <label class="toggle lesson-ai-toggle" id="lessonAiRow">
              <input type="checkbox" id="lessonAiCheck" checked>
              <span class="toggle-track"><span class="toggle-thumb"></span></span>
              <span class="toggle-text"><b>Проверить по шаблону делового сообщения</b><small>ИИ сверит текст с шаблоном из настроек и, если не совпадёт, оформит его как деловое сообщение</small></span>
            </label>
            <div class="lesson-ai-status" id="lessonAiStatus" hidden></div>
          </div>
          <div class="lesson-col lesson-col-side" id="lessonSideCol">
            <div class="settings-field">
              <label>Внутренний комментарий для тьюторов</label>
              <textarea id="lessonInternalComment" class="settings-input lesson-comment" rows="4" maxlength="2000"
                placeholder="Виден всем, кто открывает отчёт. Например: что повторить, на что обратить внимание, договорённости с учеником"></textarea>
              <span class="hint" id="lessonInternalCommentHint">0 / 2000</span>
            </div>
            <div class="lesson-attach" id="lessonAttach">
              <div class="lesson-attach-header">
                <span class="lesson-attach-title">Вложения</span>
                <span class="hint" id="lessonAttachCount"></span>
              </div>
              <div class="lesson-attach-actions">
                <button type="button" class="btn-primary ghost lesson-attach-btn" id="lessonAttachFileBtn"><i data-lucide="paperclip"></i>Файл</button>
                <button type="button" class="btn-primary ghost lesson-attach-btn" id="lessonAttachLinkBtn"><i data-lucide="link"></i>Ссылка</button>
                <span class="hint lesson-attach-tip">Можно вставить файл или картинку из буфера (Ctrl+V)</span>
                <input type="file" id="lessonAttachInput" multiple hidden>
              </div>
              <div class="lesson-attach-linkform" id="lessonAttachLinkForm" hidden>
                <input type="url" id="lessonAttachLinkUrl" class="settings-input" placeholder="https://…" maxlength="1000">
                <input type="text" id="lessonAttachLinkName" class="settings-input" placeholder="Название (необязательно)" maxlength="255">
                <button type="button" class="btn-primary" id="lessonAttachLinkAdd">Добавить</button>
                <button type="button" class="btn-link" id="lessonAttachLinkCancel">Отмена</button>
              </div>
              <div class="lesson-attach-list" id="lessonAttachList"></div>
            </div>
          </div>
        </div>
        <div class="card-foot" style="justify-content:flex-end;gap:8px">
          <button type="button" class="btn-primary ghost" id="lessonVersionsBtn" hidden>История версий</button>
          <button type="button" class="btn-primary ghost" id="lessonCancel">Отмена</button>
          <button type="submit" class="btn-primary" id="lessonSubmit">Сохранить</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(modal);

  const groupSel = modal.querySelector('#lessonGroup');
  const textEl = modal.querySelector('#lessonText');
  const hintEl = modal.querySelector('#lessonHint');
  const submitBtn = modal.querySelector('#lessonSubmit');

  textEl.addEventListener('input', () => { hintEl.textContent = `${textEl.value.length} / 5000`; });
  const commentEl = modal.querySelector('#lessonInternalComment');
  const commentHintEl = modal.querySelector('#lessonInternalCommentHint');
  commentEl.addEventListener('input', () => { commentHintEl.textContent = `${commentEl.value.length} / 2000`; });
  modal.querySelector('#lessonCancel').addEventListener('click', closeLessonModal);
  modal.querySelector('#lessonSideToggle').addEventListener('click', () => {
    const box = modal.querySelector('.lesson-modal') || modal;
    setLessonSideOpen(modal, box.classList.contains('lesson-side-collapsed'));
  });
  modal.querySelector('#lessonVersionsBtn').addEventListener('click', () => {
    const id = modal.querySelector('#lessonId').value;
    if (id) openLessonVersions(id);
  });
  groupSel.addEventListener('change', () => { lessonGroupTouched = true; prefetchLessonForGroupDate(); });
  modal.querySelector('#lessonDate').addEventListener('change', () => {
    applyLessonGroupAuto(modal);
    prefetchLessonForGroupDate();
  });
  modal.querySelector('#lessonTime').addEventListener('change', () => {
    applyLessonGroupAuto(modal);
    prefetchLessonForGroupDate();
  });
  modal.querySelector('#lessonDupGo').addEventListener('click', () => {
    const id = modal.querySelector('#lessonDup').dataset.id;
    if (!id) return;
    openLessonModal({ id });
  });
  const attachInput = modal.querySelector('#lessonAttachInput');
  const attachLinkForm = modal.querySelector('#lessonAttachLinkForm');
  const attachList = modal.querySelector('#lessonAttachList');
  modal.querySelector('#lessonAttachFileBtn').addEventListener('click', () => attachInput.click());
  attachInput.addEventListener('change', () => {
    addLessonAttachFiles(modal, attachInput.files);
    attachInput.value = '';
  });
  modal.querySelector('#lessonAttachLinkBtn').addEventListener('click', () => {
    attachLinkForm.hidden = !attachLinkForm.hidden;
    if (!attachLinkForm.hidden) modal.querySelector('#lessonAttachLinkUrl').focus();
  });
  modal.querySelector('#lessonAttachLinkCancel').addEventListener('click', () => hideLessonLinkForm(modal));
  const submitLink = () => {
    const urlEl = modal.querySelector('#lessonAttachLinkUrl');
    const nameEl = modal.querySelector('#lessonAttachLinkName');
    if (!addLessonAttachLink(modal, urlEl.value, nameEl.value)) return;
    urlEl.value = '';
    nameEl.value = '';
    hideLessonLinkForm(modal);
  };
  modal.querySelector('#lessonAttachLinkAdd').addEventListener('click', submitLink);
  ['#lessonAttachLinkUrl', '#lessonAttachLinkName'].forEach(sel => {
    modal.querySelector(sel).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); submitLink(); }
    });
  });
  attachList.addEventListener('change', e => {
    const cb = e.target.closest('[data-attach-private]');
    if (!cb) return;
    const row = cb.closest('[data-attach-idx]');
    if (row) setLessonAttachPrivate(modal, Number(row.dataset.attachIdx), cb.checked);
  });
  attachList.addEventListener('click', e => {
    const del = e.target.closest('[data-attach-del]');
    if (!del) return;
    e.preventDefault();
    const row = del.closest('[data-attach-idx]');
    if (row) removeLessonAttachment(modal, Number(row.dataset.attachIdx));
  });
  modal.addEventListener('paste', e => {
    if (!modal.classList.contains('open') || lessonAttachReadonly) return;
    const files = e.clipboardData && e.clipboardData.files ? Array.from(e.clipboardData.files) : [];
    if (!files.length) return;
    e.preventDefault();
    addLessonAttachFiles(modal, files);
  });
    modal.querySelector('#lessonForm').addEventListener('submit', e => submitLessonModal(e));

  let topicDebounceTimer = null;
  modal.querySelector('#lessonTopic').addEventListener('input', () => {
    clearTimeout(topicDebounceTimer);
    topicDebounceTimer = setTimeout(async () => {
      const topicEl = modal.querySelector('#lessonTopic');
      const topic = topicEl.value.trim();
      if (!topic) return;
      const textEl = modal.querySelector('#lessonText');
      const aiCheckEl = modal.querySelector('#lessonAiCheck');
      const existingText = textEl.value.trim();
      try {
        const res = await fetch(`${API}/api/lesson-reports/by-topic?topic=${encodeURIComponent(topic)}`, { headers: hdr() });
        if (!res.ok) return;
        const data = await res.json();
        const report = data?.report;
        if (!report || report.topic !== topic) return;
        if (existingText) {
          const replace = confirm(`Заменить текст последним отчётом по теме "${topic}"?`);
          if (!replace) return;
        }
        textEl.value = report.text || '';
        textEl.dispatchEvent(new Event('input'));
        if (aiCheckEl) aiCheckEl.checked = false;
      } catch {}
    }, 400);
  });

  return modal;
}

async function submitLessonModal(e) {
  e.preventDefault();
  const modal = document.getElementById('lessonModal');
  if (!modal) return;
  const groupSel = modal.querySelector('#lessonGroup');
  const dateEl = modal.querySelector('#lessonDate');
  const timeEl = modal.querySelector('#lessonTime');
  const textEl = modal.querySelector('#lessonText');
  const topicEl = modal.querySelector('#lessonTopic');
  const commentEl = modal.querySelector('#lessonInternalComment');
  const submitBtn = modal.querySelector('#lessonSubmit');
  const aiCheckEl = modal.querySelector('#lessonAiCheck');
  const groupId = groupSel.value;
  const date = dateEl.value;
  const text = textEl.value.trim();
  if (!groupId) { showToast('Выберите группу'); groupSel.focus(); return; }
  if (!date) { showToast('Укажите дату занятия'); return; }
  if (!text) { showToast('Введите текст отчёта'); textEl.focus(); return; }
  const id = modal.querySelector('#lessonId').value;
  const aiCheck = !!aiCheckEl && aiCheckEl.checked;
  submitBtn.disabled = true;
  try {
    const res = await fetch(`${API}/api/lesson-reports${id ? '/' + id : ''}`, {
      method: id ? 'PUT' : 'POST',
      headers: hdrJson(),
      body: JSON.stringify({ group_id: Number(groupId), lesson_date: date, lesson_time: timeEl.value || null, topic: topicEl.value.trim(), internal_comment: commentEl ? commentEl.value.trim() : '', text, ai_check: aiCheck }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409 && data.id) {
        showLessonDuplicate(modal, data.id);
        showToast('За эту группу и дату отчёт уже есть — новый создать нельзя');
        return;
      }
      showToast(data.error || 'Не удалось сохранить отчёт');
      return;
    }
    const reportId = Number(data.id || id || 0);
    let flush = { ok: true, failed: 0 };
    if (reportId && lessonAttachItems.some(it => it.staged)) {
      const prevLabel = submitBtn.textContent;
      submitBtn.textContent = 'Загрузка вложений…';
      flush = await flushLessonAttachments(reportId);
      submitBtn.textContent = prevLabel;
    }
    closeLessonModal();
    if (!flush.ok) {
      showToast(`Отчёт сохранён, но ${flush.failed} вложени(й) загрузить не удалось`);
    } else if (data.ai_status === 'pending' || data.ai_status === 'processing') {
      showToast('Отчёт сохранён — ИИ проверяет текст по шаблону');
    } else if (data.ai_status === 'error') {
      showToast(`Отчёт сохранён, проверка по шаблону не удалась: ${data.ai_error || 'ошибка ИИ'}`);
    } else {
      showToast(id ? 'Отчёт о занятии обновлён' : 'Отчёт о занятии сохранён');
    }
    if (typeof onLessonReportSaved === 'function') onLessonReportSaved();
  } catch {
    showToast('Ошибка сети');
  } finally {
    submitBtn.disabled = false;
  }
}

let lessonDupSeq = 0;

async function prefetchLessonForGroupDate() {
  const modal = document.getElementById('lessonModal');
  if (!modal || !modal.classList.contains('open')) return;
  if (modal.querySelector('#lessonId').value) return;
  const groupId = modal.querySelector('#lessonGroup').value;
  const date = modal.querySelector('#lessonDate').value;
  if (!groupId || !date) { showLessonDuplicate(modal, null); return; }
  const seq = ++lessonDupSeq;
  try {
    const q = `group_id=${encodeURIComponent(groupId)}&date_from=${encodeURIComponent(date)}&date_to=${encodeURIComponent(date)}&limit=1`;
    const res = await fetch(`${API}/api/lesson-reports?${q}`, { headers: hdr() });
    if (seq !== lessonDupSeq) return;
    if (!res.ok) { showLessonDuplicate(modal, null); return; }
    const data = await res.json();
    if (seq !== lessonDupSeq) return;
    const item = (data.items || [])[0];
    showLessonDuplicate(modal, item ? item.id : null);
  } catch {
    if (seq === lessonDupSeq) showLessonDuplicate(modal, null);
  }
}

function showLessonDuplicate(modal, existingId) {
  const row = modal.querySelector('#lessonDup');
  if (!row) return;
  row.dataset.id = existingId ? String(existingId) : '';
  row.hidden = !existingId;
}

function setLessonSideOpen(modal, open) {
  if (!modal) return;
  const box = modal.querySelector('.lesson-modal') || modal;
  box.classList.toggle('lesson-side-collapsed', !open);
  const btn = modal.querySelector('#lessonSideToggle');
  if (!btn) return;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.title = open ? 'Скрыть комментарий и вложения' : 'Показать комментарий и вложения';
}

function syncLessonSide(modal) {
  if (!modal) return;
  const commentEl = modal.querySelector('#lessonInternalComment');
  const hasComment = !!(commentEl && commentEl.value.trim());
  setLessonSideOpen(modal, hasComment || lessonAttachItems.length > 0);
}

function canManageLessonReport(r) {
  if (isAdmin()) return true;
  if (!currentUser || !r || r.author_id == null) return false;
  return Number(r.author_id) === Number(currentUser.id);
}

const LESSON_ATTACH_TOTAL_LIMIT = 20;
const LESSON_ATTACH_BATCH_LIMIT = 10;
const LESSON_ATTACH_IMAGE_RE = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|jfif)$/i;
const LESSON_ATTACH_TEXT_RE = /\.(txt|md|csv|css|js|py|cs)$/i;

let lessonAttachItems = [];
let lessonAttachReadonly = false;

function lessonAttachIsImage(name) {
  return LESSON_ATTACH_IMAGE_RE.test(String(name || ''));
}

function lessonAttachmentViewable(name) {
  return LESSON_ATTACH_TEXT_RE.test(String(name || ''));
}

function lessonAttachAttr(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function lessonAttachSizeText(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '';
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
}

function lessonAttachFileUrl(a, opts = {}) {
  const q = new URLSearchParams({ token: String(token || '') });
  if (opts.thumb) q.set('thumb', '1');
  if (opts.play) q.set('play', '1');
  return `${API}/api/lesson-reports/files/${a.token}?${q.toString()}`;
}

function lessonAttachPastedName(file) {
  const raw = String(file && file.name || '').trim();
  const ext = (raw.match(/\.[a-z0-9]+$/i) || [''])[0];
  const base = raw.replace(/\.[^./\\]+$/, '');
  if (!base || /^(image|blob|screenshot|изображение)$/i.test(base)) {
    return `Вставка ${lessonTodayIso()} ${lessonNowTime()}${ext || '.png'}`;
  }
  return raw;
}

function lessonAttachItemHtml(it, idx) {
  let ico;
  if (it.kind === 'link') {
    ico = '<span class="lesson-attach-ico"><i data-lucide="link"></i></span>';
  } else if (it.previewUrl) {
    ico = `<span class="lesson-attach-ico"><img src="${lessonAttachAttr(it.previewUrl)}" alt="" data-img="${lessonAttachAttr(it.previewUrl)}"></span>`;
  } else if (!it.staged && lessonAttachIsImage(it.name)) {
    ico = `<span class="lesson-attach-ico"><img src="${lessonAttachAttr(lessonAttachFileUrl(it, { thumb: true }))}" alt="" data-fallback="${lessonAttachAttr(lessonAttachFileUrl(it))}" data-img="${lessonAttachAttr(lessonAttachFileUrl(it))}"></span>`;
  } else {
    ico = '<span class="lesson-attach-ico"><i data-lucide="file"></i></span>';
  }
  const isImage = it.kind === 'file' && (it.previewUrl || (!it.staged && lessonAttachIsImage(it.name)));
  const fullImg = isImage ? (it.previewUrl || lessonAttachFileUrl(it)) : '';
  const href = it.kind === 'link' ? it.url : (!it.staged ? lessonAttachFileUrl(it, { play: true }) : '');
  const viewable = it.kind === 'file' && !it.staged && lessonAttachmentViewable(it.name);
  const viewAttrs = viewable
    ? ` data-view-file="${lessonAttachAttr(it.token)}" data-view-name="${lessonAttachAttr(it.name)}" title="Открыть для просмотра"`
    : (isImage ? ` data-img="${lessonAttachAttr(fullImg)}" title="Открыть изображение"` : '');
  const nameHtml = href
    ? `<a class="lesson-attach-name" href="${lessonAttachAttr(href)}"${viewAttrs} target="_blank" rel="noopener noreferrer">${esc(it.name)}</a>`
    : `<span class="lesson-attach-name"${isImage ? ` data-img="${lessonAttachAttr(fullImg)}"` : ''}>${esc(it.name)}</span>`;
  const meta = [lessonAttachSizeText(it.size), it.staged ? 'не сохранено' : ''].filter(Boolean).join(' · ');
  return `<div class="lesson-attach-item${it.author_only ? ' is-private' : ''}" data-attach-idx="${idx}">
    ${ico}
    <span class="lesson-attach-main">${nameHtml}${meta ? `<span class="lesson-attach-meta">${esc(meta)}</span>` : ''}</span>
    <label class="lesson-attach-private" title="Скрыть вложение от других тьюторов — видеть будете только вы и админ">
      <input type="checkbox" data-attach-private${it.author_only ? ' checked' : ''}${lessonAttachReadonly ? ' disabled' : ''}>
      <span>Только я</span>
    </label>
    ${lessonAttachReadonly ? '' : '<button type="button" class="lesson-attach-del" data-attach-del title="Удалить вложение"><i data-lucide="x"></i></button>'}
  </div>`;
}

function renderLessonAttachments(modal) {
  if (!modal) return;
  const listEl = modal.querySelector('#lessonAttachList');
  if (!listEl) return;
  modal.classList.toggle('lesson-attach-readonly', lessonAttachReadonly);
  const countEl = modal.querySelector('#lessonAttachCount');
  if (countEl) countEl.textContent = lessonAttachItems.length ? `${lessonAttachItems.length} / ${LESSON_ATTACH_TOTAL_LIMIT}` : '';
  listEl.innerHTML = lessonAttachItems.length
    ? lessonAttachItems.map((it, idx) => lessonAttachItemHtml(it, idx)).join('')
    : '<div class="lesson-attach-empty">Вложений нет — прикрепите файл, картинку или ссылку</div>';
  renderIcons();
}

function hideLessonLinkForm(modal) {
  const form = modal && modal.querySelector('#lessonAttachLinkForm');
  if (!form) return;
  form.hidden = true;
  form.querySelectorAll('input').forEach(el => { el.value = ''; });
}

const LESSON_FILE_FONT_KEY = 'whatido:lesson-file-font';
const LESSON_FILE_FONT_MIN = 10;
const LESSON_FILE_FONT_MAX = 32;
const LESSON_FILE_FONT_DEFAULT = 13;

function lessonFileFontSize() {
  let size = LESSON_FILE_FONT_DEFAULT;
  try {
    const raw = Number(localStorage.getItem(LESSON_FILE_FONT_KEY));
    if (Number.isFinite(raw) && raw > 0) size = raw;
  } catch {}
  return Math.min(LESSON_FILE_FONT_MAX, Math.max(LESSON_FILE_FONT_MIN, Math.round(size)));
}

function applyLessonFileFontSize(modal) {
  const m = modal || document.getElementById('lessonFileModal');
  if (!m) return;
  const size = lessonFileFontSize();
  const body = m.querySelector('#lessonFileBody');
  if (body) body.style.fontSize = `${size}px`;
  const dec = m.querySelector('#lessonFileFontDec');
  const inc = m.querySelector('#lessonFileFontInc');
  if (dec) dec.disabled = size <= LESSON_FILE_FONT_MIN;
  if (inc) inc.disabled = size >= LESSON_FILE_FONT_MAX;
}

function changeLessonFileFontSize(modal, delta) {
  const next = Math.min(LESSON_FILE_FONT_MAX, Math.max(LESSON_FILE_FONT_MIN, lessonFileFontSize() + delta));
  try { localStorage.setItem(LESSON_FILE_FONT_KEY, String(next)); } catch {}
  applyLessonFileFontSize(modal);
}

function ensureLessonFileModal() {
  let modal = document.getElementById('lessonFileModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-overlay lesson-file-overlay';
  modal.id = 'lessonFileModal';
  modal.innerHTML = `
    <div class="lesson-file-modal">
      <div class="lesson-file-head">
        <span class="lesson-file-name" id="lessonFileName"></span>
        <div class="lesson-file-font">
          <button type="button" class="lesson-file-font-btn" id="lessonFileFontDec" title="Уменьшить шрифт">A−</button>
          <button type="button" class="lesson-file-font-btn" id="lessonFileFontInc" title="Увеличить шрифт">A+</button>
        </div>
        <div class="lesson-file-actions">
          <a class="lesson-file-dl" id="lessonFileDownload" href="#" target="_blank" rel="noopener noreferrer"><i data-lucide="download"></i>Скачать</a>
          <button type="button" class="lesson-file-close" id="lessonFileClose" title="Закрыть"><i data-lucide="x"></i></button>
        </div>
      </div>
      <pre class="lesson-file-body" id="lessonFileBody"></pre>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('#lessonFileClose').addEventListener('click', closeLessonFileViewer);
  modal.querySelector('#lessonFileFontDec').addEventListener('click', () => changeLessonFileFontSize(modal, -1));
  modal.querySelector('#lessonFileFontInc').addEventListener('click', () => changeLessonFileFontSize(modal, 1));
  modal.addEventListener('click', e => { if (e.target === modal) closeLessonFileViewer(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeLessonFileViewer();
  });
  applyLessonFileFontSize(modal);
  return modal;
}

let lessonCodeHighlightPromise = null;

function loadLessonCodeHighlighter() {
  if (window.WhatIDoCodeHighlight) return Promise.resolve(window.WhatIDoCodeHighlight);
  if (lessonCodeHighlightPromise) return lessonCodeHighlightPromise;
  lessonCodeHighlightPromise = new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'js/code-highlight.js';
    script.onload = () => resolve(window.WhatIDoCodeHighlight || null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
  return lessonCodeHighlightPromise;
}

function lessonAttachPublicFileUrl(attToken) {
  return `${API}/api/lesson-reports/files/${attToken}?token=${encodeURIComponent(String(token || ''))}`;
}

async function openLessonFileViewer(attToken, name) {
  if (!attToken) return;
  const modal = ensureLessonFileModal();
  const body = modal.querySelector('#lessonFileBody');
  const dl = modal.querySelector('#lessonFileDownload');
  const fileUrl = lessonAttachPublicFileUrl(attToken);
  modal.querySelector('#lessonFileName').textContent = name || 'Файл';
  dl.href = fileUrl;
  dl.setAttribute('download', name || '');
  body.textContent = 'Загрузка…';
  body.classList.add('is-loading');
  modal.classList.add('open');
  renderIcons();
  applyLessonFileFontSize(modal);
  try {
    const res = await fetch(`${fileUrl}&view=1`, { headers: hdr(), cache: 'no-store' });
    if (!modal.classList.contains('open')) return;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      body.textContent = data.error || `Не удалось открыть файл (${res.status})`;
      return;
    }
    const text = await res.text();
    body.textContent = text || '(пустой файл)';
    const hl = await loadLessonCodeHighlighter();
    const lang = hl ? hl.langForName(name) : '';
    if (lang && modal.classList.contains('open')) body.innerHTML = hl.highlight(text, lang);
  } catch {
    if (modal.classList.contains('open')) body.textContent = 'Ошибка сети';
  } finally {
    body.classList.remove('is-loading');
  }
}

function closeLessonFileViewer() {
  const modal = document.getElementById('lessonFileModal');
  if (!modal) return;
  modal.classList.remove('open');
  const body = modal.querySelector('#lessonFileBody');
  if (body) body.textContent = '';
}

function addLessonAttachFiles(modal, fileList) {
  if (lessonAttachReadonly) return;
  const files = Array.from(fileList || []).filter(f => f && f.size);
  if (!files.length) return;
  const room = LESSON_ATTACH_TOTAL_LIMIT - lessonAttachItems.length;
  if (room <= 0) {
    showToast(`К отчёту можно прикрепить не больше ${LESSON_ATTACH_TOTAL_LIMIT} вложений`);
    return;
  }
  const take = files.slice(0, Math.min(room, LESSON_ATTACH_BATCH_LIMIT));
  take.forEach(file => {
    const name = lessonAttachPastedName(file);
    lessonAttachItems.push({
      staged: true,
      kind: 'file',
      file,
      name,
      size: file.size,
      author_only: false,
      previewUrl: lessonAttachIsImage(name) ? URL.createObjectURL(file) : '',
    });
  });
  if (files.length > take.length) showToast(`Прикреплено ${take.length} из ${files.length} — лимит вложений`);
  renderLessonAttachments(modal);
  setLessonSideOpen(modal, true);
}

function addLessonAttachLink(modal, url, name) {
  if (lessonAttachReadonly) return false;
  const value = String(url || '').trim();
  if (!value) { showToast('Укажите ссылку'); return false; }
  let u;
  try { u = new URL(value); } catch { showToast('Некорректная ссылка'); return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    showToast('Ссылка должна начинаться с http:// или https://');
    return false;
  }
  if (lessonAttachItems.length >= LESSON_ATTACH_TOTAL_LIMIT) {
    showToast(`К отчёту можно прикрепить не больше ${LESSON_ATTACH_TOTAL_LIMIT} вложений`);
    return false;
  }
  const label = String(name || '').trim() || u.hostname || u.href;
  lessonAttachItems.push({
    staged: true,
    kind: 'link',
    url: u.href,
    name: label.slice(0, 255),
    size: 0,
    author_only: false,
  });
  renderLessonAttachments(modal);
  setLessonSideOpen(modal, true);
  return true;
}

async function setLessonAttachPrivate(modal, idx, checked) {
  const it = lessonAttachItems[idx];
  if (!it) return;
  if (it.staged) {
    it.author_only = !!checked;
    renderLessonAttachments(modal);
    return;
  }
  const reportId = modal.querySelector('#lessonId').value;
  try {
    const res = await fetch(`${API}/api/lesson-reports/${reportId}/attachments/${it.id}`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ author_only: !!checked }),
    });
    if (!res.ok) throw new Error();
    const data = await res.json();
    it.author_only = data.author_only === true;
  } catch {
    showToast('Не удалось изменить доступ к вложению');
  }
  renderLessonAttachments(modal);
}

async function removeLessonAttachment(modal, idx) {
  const it = lessonAttachItems[idx];
  if (!it) return;
  if (!it.staged) {
    const reportId = modal.querySelector('#lessonId').value;
    try {
      const res = await fetch(`${API}/api/lesson-reports/${reportId}/attachments/${it.id}`, {
        method: 'DELETE',
        headers: hdr(),
      });
      if (!res.ok) { showToast('Не удалось удалить вложение'); return; }
    } catch {
      showToast('Ошибка сети');
      return;
    }
  }
  if (it.previewUrl) URL.revokeObjectURL(it.previewUrl);
  lessonAttachItems.splice(idx, 1);
  renderLessonAttachments(modal);
}

function resetLessonAttachState(modal) {
  lessonAttachItems.forEach(it => { if (it.previewUrl) URL.revokeObjectURL(it.previewUrl); });
  lessonAttachItems = [];
  lessonAttachReadonly = false;
  if (modal) hideLessonLinkForm(modal);
  renderLessonAttachments(modal);
}

async function flushLessonAttachments(reportId) {
  const pending = lessonAttachItems.filter(it => it.staged);
  if (!reportId || !pending.length) return { ok: true, failed: 0 };
  let failed = 0;
  for (const it of pending) {
    if (it.kind !== 'link') continue;
    try {
      const res = await fetch(`${API}/api/lesson-reports/${reportId}/links`, {
        method: 'POST',
        headers: hdrJson(),
        body: JSON.stringify({ url: it.url, name: it.name, author_only: it.author_only }),
      });
      if (!res.ok) failed++;
    } catch { failed++; }
  }
  const groups = new Map();
  pending.filter(it => it.kind !== 'link').forEach(it => {
    const key = it.author_only ? '1' : '0';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });
  for (const [flag, items] of groups) {
    const fd = new FormData();
    items.forEach(it => fd.append('files', it.file, it.name));
    fd.append('author_only', flag);
    try {
      const res = await fetch(`${API}/api/lesson-reports/${reportId}/attachments`, {
        method: 'POST',
        headers: hdr(),
        body: fd,
      });
      if (!res.ok) failed += items.length;
    } catch { failed += items.length; }
  }
  return { ok: failed === 0, failed };
}

function setLessonModalReadonly(modal, readonly) {
  modal.querySelectorAll('#lessonGroup, #lessonDate, #lessonTime, #lessonTopic, #lessonText, #lessonInternalComment').forEach(el => { el.disabled = readonly; });
  const aiRow = modal.querySelector('#lessonAiRow');
  if (aiRow) aiRow.hidden = readonly;
  const submit = modal.querySelector('#lessonSubmit');
  if (submit) { submit.hidden = readonly; submit.textContent = 'Обновить'; }
  const title = modal.querySelector('#lessonModalTitle');
  if (title) title.textContent = readonly ? 'Просмотр отчёта о занятии' : 'Редактирование отчёта';
  lessonAttachReadonly = readonly;
  if (modal.querySelector('#lessonAttachList')) renderLessonAttachments(modal);
}

function fillLessonModalFromReport(modal, r) {
  modal.querySelector('#lessonId').value = r.id;
  if (r.lesson_time && !modal.querySelector('#lessonTime').value) {
    modal.querySelector('#lessonTime').value = String(r.lesson_time).slice(0, 5);
  }
  if (!modal.querySelector('#lessonText').value) {
    const textEl = modal.querySelector('#lessonText');
    textEl.value = r.text || '';
    textEl.dispatchEvent(new Event('input'));
  }
  if (!modal.querySelector('#lessonTopic').value) {
    modal.querySelector('#lessonTopic').value = r.topic || '';
  }
  const commentEl = modal.querySelector('#lessonInternalComment');
  if (commentEl) {
    commentEl.value = r.internal_comment || '';
    commentEl.dispatchEvent(new Event('input'));
  }
  const aiCheck = modal.querySelector('#lessonAiCheck');
  if (aiCheck) aiCheck.checked = false;
  lessonAttachItems.forEach(it => { if (it.previewUrl) URL.revokeObjectURL(it.previewUrl); });
  lessonAttachItems = (Array.isArray(r.attachments) ? r.attachments : []).map(a => ({
    staged: false,
    id: a.id,
    token: a.token,
    kind: a.kind,
    path: a.path,
    url: a.url,
    name: a.name,
    size: a.size,
    author_only: a.author_only === true,
    previewUrl: '',
  }));
  updateLessonAiRow(modal, r);
  setLessonModalReadonly(modal, !canManageLessonReport(r));
  syncLessonSide(modal);
}

function lessonAiStatusText(r) {
  if (!r || !r.ai_status || r.ai_status === 'none') return '';
  if (r.ai_status === 'pending') return 'ИИ проверяет текст по шаблону…';
  if (r.ai_status === 'processing') return 'ИИ оформляет текст по шаблону…';
  if (r.ai_status === 'done' && r.text_ai) return 'ИИ оформил текст по шаблону';
  if (r.ai_status === 'skipped') return 'Текст уже соответствует шаблону';
  if (r.ai_status === 'reverted') return 'Возвращена исходная версия текста';
  if (r.ai_status === 'error') return `Проверка по шаблону не удалась: ${r.ai_error || 'ошибка ИИ'}`;
  return `Статус ИИ: ${r.ai_status}`;
}

function updateLessonAiRow(modal, r) {
  const row = modal.querySelector('#lessonAiRow');
  const status = modal.querySelector('#lessonAiStatus');
  const versionsBtn = modal.querySelector('#lessonVersionsBtn');
  if (row) row.hidden = false;
  const text = lessonAiStatusText(r);
  if (status) {
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle('err', !!r && r.ai_status === 'error');
  }
  if (versionsBtn) versionsBtn.hidden = !modal.querySelector('#lessonId').value;
}

function resetLessonModalFields(modal) {
  lessonDupSeq++;
  lessonGroupTouched = false;
  modal.querySelector('#lessonId').value = '';
  setLessonModalReadonly(modal, false);
  resetLessonAttachState(modal);
  showLessonDuplicate(modal, null);
  modal.querySelector('#lessonDate').value = lessonTodayIso();
  modal.querySelector('#lessonTime').value = lessonNowTime();
  modal.querySelector('#lessonTopic').value = '';
  const textEl = modal.querySelector('#lessonText');
  textEl.value = '';
  textEl.dispatchEvent(new Event('input'));
  const commentEl = modal.querySelector('#lessonInternalComment');
  if (commentEl) {
    commentEl.value = '';
    commentEl.dispatchEvent(new Event('input'));
  }
  const aiCheck = modal.querySelector('#lessonAiCheck');
  if (aiCheck) aiCheck.checked = true;
  updateLessonAiRow(modal, null);
  modal.querySelector('#lessonModalTitle').textContent = 'Что прошли на занятии';
  modal.querySelector('#lessonSubmit').textContent = 'Сохранить';
  setLessonSideOpen(modal, false);
}

const LESSON_VERSION_LABELS = {
  manual: 'Тьютор',
  ai: 'ИИ по шаблону',
  restore: 'Восстановлено'
};

let currentLessonVersionId = '';
let currentLessonVersionManaged = false;
let lessonVersionItems = [];
let lessonVersionsDiffOn = false;
let lessonVersionsNotice = 'Загрузка…';

function ensureLessonVersionsModal() {
  let modal = document.getElementById('lessonVersionsModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'lessonVersionsModal';
  modal.innerHTML = `
    <div class="edit-modal lesson-modal version-modal">
      <div class="lesson-versions-head">
        <h3>История версий отчёта</h3>
        <label class="toggle lesson-versions-toggle">
          <input type="checkbox" id="lessonVersionsDiffToggle">
          <span class="toggle-track"><span class="toggle-thumb"></span></span>
          <span class="toggle-text"><small>Показать изменения</small></span>
        </label>
      </div>
      <div class="lesson-versions-legend" id="lessonVersionsLegend" hidden>Сравнение с предыдущей версией: <ins class="lesson-diff-add">добавлено</ins>, <del class="lesson-diff-del">удалено</del></div>
      <div class="lesson-versions" id="lessonVersionsList"><div class="empty">Загрузка…</div></div>
      <div class="card-foot" style="justify-content:flex-end;gap:8px">
        <button type="button" class="btn-primary ghost" id="lessonVersionsClose">Закрыть</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', e => { if (e.target === modal) closeLessonVersions(); });
  modal.querySelector('#lessonVersionsClose').addEventListener('click', closeLessonVersions);
  modal.querySelector('#lessonVersionsDiffToggle').addEventListener('change', e => {
    lessonVersionsDiffOn = !!e.target.checked;
    renderLessonVersions();
  });
  return modal;
}

function closeLessonVersions() {
  const modal = document.getElementById('lessonVersionsModal');
  if (modal) modal.classList.remove('open');
}

const LESSON_DIFF_MAX_CELLS = 400000;
const LESSON_DIFF_MAX_CHARS = 12000;

function lessonDiffTokens(text) {
  return String(text || '').split(/(\s+)/).filter(Boolean);
}

function lessonDiffLcs(a, b) {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const dp = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    const rowBase = i * w;
    const nextBase = (i + 1) * w;
    for (let j = m - 1; j >= 0; j--) {
      dp[rowBase + j] = a[i] === b[j]
        ? dp[nextBase + j + 1] + 1
        : Math.max(dp[nextBase + j], dp[rowBase + j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'eq', text: a[i] }); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { out.push({ type: 'del', text: a[i] }); i++; }
    else { out.push({ type: 'add', text: b[j] }); j++; }
  }
  while (i < n) { out.push({ type: 'del', text: a[i] }); i++; }
  while (j < m) { out.push({ type: 'add', text: b[j] }); j++; }
  return out;
}

function lessonDiffSegments(before, after) {
  const a = lessonDiffTokens(before);
  const b = lessonDiffTokens(after);
  if (!a.length || !b.length) return [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tailA = a.length;
  let tailB = b.length;
  while (tailA > head && tailB > head && a[tailA - 1] === b[tailB - 1]) { tailA--; tailB--; }
  const out = [];
  if (head) out.push({ type: 'eq', text: a.slice(0, head).join('') });
  const midA = a.slice(head, tailA);
  const midB = b.slice(head, tailB);
  if (midA.length * midB.length <= LESSON_DIFF_MAX_CELLS) out.push(...lessonDiffLcs(midA, midB));
  else {
    if (midA.length) out.push({ type: 'del', text: midA.join('') });
    if (midB.length) out.push({ type: 'add', text: midB.join('') });
  }
  if (tailA < a.length) out.push({ type: 'eq', text: a.slice(tailA).join('') });
  const compact = [];
  for (const seg of out) {
    if (!seg.text) continue;
    const last = compact[compact.length - 1];
    if (last && last.type === seg.type) last.text += seg.text;
    else compact.push({ type: seg.type, text: seg.text });
  }
  return compact;
}

function lessonDiffHtml(before, after) {
  const segments = lessonDiffSegments(before, after);
  if (!segments.length) return esc(after);
  let html = '';
  let chars = 0;
  for (const seg of segments) {
    if (chars >= LESSON_DIFF_MAX_CHARS) { html += '…'; break; }
    const text = seg.text.slice(0, LESSON_DIFF_MAX_CHARS - chars);
    chars += text.length;
    if (seg.type === 'add') html += `<ins class="lesson-diff-add">${esc(text)}</ins>`;
    else if (seg.type === 'del') html += `<del class="lesson-diff-del">${esc(text)}</del>`;
    else html += esc(text);
  }
  return html;
}

function lessonVersionTextHtml(text, prevText) {
  const after = String(text || '');
  if (prevText === null || prevText === undefined) return esc(after);
  return lessonDiffHtml(String(prevText), after);
}

function lessonChangeValueText(value) {
  const v = value === null || value === undefined ? '' : String(value).trim();
  return v || 'пусто';
}

function lessonVersionChangesHtml(v) {
  const changes = Array.isArray(v.changes) ? v.changes : [];
  if (!changes.length) return '';
  const chips = changes.map(c => {
    const label = c.label || c.field || '';
    if (c.stats) {
      const words = [];
      if (c.stats.added_words) words.push(`+${c.stats.added_words}`);
      if (c.stats.removed_words) words.push(`−${c.stats.removed_words}`);
      const hint = words.length ? `${words.join(' / ')} слов` : 'правки';
      const title = `${label}: символов ${c.stats.chars_before} → ${c.stats.chars_after}`.replace(/\s+/g, ' ');
      return `<span class="lesson-change" title="${esc(title).replace(/"/g, '&quot;')}">`
        + `<span class="lesson-change-label">${esc(label)}</span>`
        + `<span class="lesson-change-num">${esc(hint)}</span>`
        + '</span>';
    }
    const before = lessonChangeValueText(c.before);
    const after = lessonChangeValueText(c.after);
    const title = `${label}: ${before} → ${after}`.replace(/\s+/g, ' ').slice(0, 300);
    return `<span class="lesson-change" title="${esc(title).replace(/"/g, '&quot;')}">`
      + `<span class="lesson-change-label">${esc(label)}</span>`
      + `<span class="lesson-change-from">${esc(before)}</span>`
      + '<span class="lesson-change-arrow">→</span>'
      + `<span class="lesson-change-to">${esc(after)}</span>`
      + '</span>';
  }).join('');
  return `<div class="lesson-version-changes">${chips}</div>`;
}

function lessonVersionItemHtml(v, index, prevText) {
  const label = LESSON_VERSION_LABELS[v.source] || v.source || 'Версия';
  const who = v.author_name || v.author_username || '';
  return `
    <div class="lesson-version${index === 0 ? ' current' : ''}">
      <div class="lesson-version-head">
        <span class="lesson-version-label">${esc(label)}</span>
        <span class="lesson-version-time">${esc(notifyTime(v.created_at))}</span>
      </div>
      ${lessonVersionChangesHtml(v)}
      <div class="lesson-version-text">${lessonVersionTextHtml(v.text, prevText)}</div>
      <div class="lesson-version-foot">
        ${who ? `<span class="lesson-version-author">${esc(who)}</span>` : ''}
        ${index === 0 ? '<span class="lesson-badge">текущая</span>' : ''}
        ${index === 0 ? '' : (currentLessonVersionManaged ? `<button type="button" class="btn-link" data-restore="${v.id}" data-report="${v.lesson_report_id || currentLessonVersionId || ''}">Восстановить</button>` : '')}
      </div>
    </div>`;
}

function renderLessonVersions() {
  const modal = document.getElementById('lessonVersionsModal');
  if (!modal) return;
  const list = modal.querySelector('#lessonVersionsList');
  const toggle = modal.querySelector('#lessonVersionsDiffToggle');
  const legend = modal.querySelector('#lessonVersionsLegend');
  if (toggle) toggle.checked = lessonVersionsDiffOn;
  if (legend) legend.hidden = !lessonVersionsDiffOn;
  const items = lessonVersionItems;
  if (!items.length) {
    list.innerHTML = `<div class="empty">${esc(lessonVersionsNotice)}</div>`;
    return;
  }
  list.innerHTML = items.map((v, i) => lessonVersionItemHtml(
    v,
    i,
    lessonVersionsDiffOn && i + 1 < items.length ? items[i + 1].text : null
  )).join('');
  renderIcons();
}

async function openLessonVersions(id) {
  currentLessonVersionId = String(id || '');
  currentLessonVersionManaged = false;
  lessonVersionsDiffOn = false;
  lessonVersionItems = [];
  lessonVersionsNotice = 'Загрузка…';
  const modal = ensureLessonVersionsModal();
  modal.classList.add('open');
  renderLessonVersions();
  try {
    const res = await fetch(`${API}/api/lesson-reports/${id}/versions`, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      lessonVersionsNotice = data.error || 'Не удалось загрузить историю';
      renderLessonVersions();
      return;
    }
    currentLessonVersionManaged = canManageLessonReport({ author_id: data.author_id });
    lessonVersionItems = data.items || [];
    lessonVersionsNotice = 'Версий пока нет';
    renderLessonVersions();
  } catch {
    lessonVersionsNotice = 'Ошибка сети';
    renderLessonVersions();
  }
}

async function restoreLessonVersion(id, versionId, btn) {
  if (!confirm('Восстановить эту версию отчёта?')) return;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${API}/api/lesson-reports/${id}/versions/${versionId}/restore`, { method: 'POST', headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Не удалось восстановить версию'); return; }
    closeLessonVersions();
    showToast('Версия отчёта восстановлена');
    if (typeof onLessonReportSaved === 'function') onLessonReportSaved();
  } catch {
    showToast('Ошибка сети');
  } finally {
    if (btn) btn.disabled = false;
  }
}

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-restore]');
  if (!btn) return;
  e.preventDefault();
  let id = btn.dataset.report || currentLessonVersionId;
  if (!id) {
    const lessonModal = document.getElementById('lessonModal');
    id = (lessonModal && lessonModal.querySelector('#lessonId').value) || '';
  }
  if (!id) return;
  restoreLessonVersion(id, btn.dataset.restore, btn);
});

async function openLessonModal(opts = {}) {
  const modal = ensureLessonModal();
  const groupSel = modal.querySelector('#lessonGroup');
  const previous = groupSel.value;
  const groups = await loadLessonGroups();
  groupSel.innerHTML = '';
  if (!groups.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'Нет доступных групп';
    groupSel.appendChild(o);
  } else {
    groups.forEach(g => {
      const o = document.createElement('option');
      o.value = g.id;
      o.textContent = g.branch_name ? `${g.name} (${g.branch_name})` : g.name;
      groupSel.appendChild(o);
    });
  }

  resetLessonModalFields(modal);
  const wanted = opts.groupId ? String(opts.groupId) : previous;
  if (wanted && groups.some(g => String(g.id) === wanted)) groupSel.value = wanted;
  if (!opts.id && !opts.groupId) applyLessonGroupAuto(modal);

  if (opts.text) {
    const textEl = modal.querySelector('#lessonText');
    textEl.value = opts.text;
    textEl.dispatchEvent(new Event('input'));
  }

  modal.classList.add('open');

  if (opts.id) {
    try {
      const res = await fetch(`${API}/api/lesson-reports/${opts.id}`, { headers: hdr() });
      if (res.ok) {
        const r = await res.json();
        groupSel.value = String(r.group_id);
        modal.querySelector('#lessonDate').value = String(r.lesson_date).slice(0, 10);
        modal.querySelector('#lessonTime').value = r.lesson_time ? String(r.lesson_time).slice(0, 5) : '';
        fillLessonModalFromReport(modal, r);
      }
    } catch {}
  } else {
    await prefetchLessonForGroupDate();
  }

  renderIcons();
  setTimeout(() => modal.querySelector('#lessonText').focus(), 50);
}
function closeLessonModal() {
  const modal = document.getElementById('lessonModal');
  if (!modal) return;
  lessonAttachItems.forEach(it => { if (it.previewUrl) URL.revokeObjectURL(it.previewUrl); });
  lessonAttachItems = [];
  modal.classList.remove('open');
}

function renderPager(el, page, totalPages, onPage) {
  if (!el) return;
  if (totalPages <= 1) { el.innerHTML = ''; return; }
  let html = `<button ${page === 1 ? 'disabled' : ''} data-nav="-1">‹</button>`;
  for (let i = 1; i <= totalPages; i++) {
    if (totalPages > 9 && i > 2 && i < totalPages - 1 && Math.abs(i - page) > 2) {
      if (i === 3) html += `<button disabled>…</button>`;
      continue;
    }
    html += `<button class="${i === page ? 'active' : ''}" data-page="${i}">${i}</button>`;
  }
  html += `<button ${page === totalPages ? 'disabled' : ''} data-nav="1">›</button>`;
  el.innerHTML = html;
  el._onPage = onPage;
  el._page = page;
  if (!el._bound) {
    el._bound = true;
    el.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn || btn.disabled) return;
      const p = btn.dataset.page ? parseInt(btn.dataset.page, 10) : el._page + parseInt(btn.dataset.nav, 10);
      if (el._onPage) el._onPage(p);
    });
  }
}

document.addEventListener('click', e => {
  const markEl = e.target.closest('[data-mark]');
  if (markEl) { e.preventDefault(); e.stopPropagation(); toggleSidebarMark(markEl); return; }
  const themeBtn = e.target.closest('[data-theme-toggle]');
  if (themeBtn) { e.preventDefault(); if (window.WhatIDoTheme) WhatIDoTheme.next(); return; }
  const railBtn = e.target.closest('[data-sidebar-rail]');
  if (railBtn) { e.preventDefault(); applySidebarRail(!sidebarRailOn(), true); return; }
  const viewEl = e.target.closest('[data-view-file]');
  if (viewEl) { e.preventDefault(); openLessonFileViewer(viewEl.dataset.viewFile, viewEl.dataset.viewName); return; }
  const imgEl = e.target.closest('[data-img]');
  if (imgEl) { e.preventDefault(); showImg(imgEl.dataset.img); return; }
  const out = e.target.closest('[data-action="logout"]');
  if (out) { e.preventDefault(); doLogout(); }
});

document.addEventListener('error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  const fallback = img.dataset.fallback;
  if (!fallback || img.dataset.fallbackUsed) return;
  img.dataset.fallbackUsed = '1';
  img.src = fallback;
}, true);

document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const markEl = e.target.closest('[data-mark]');
  if (!markEl) return;
  e.preventDefault();
  toggleSidebarMark(markEl);
});
