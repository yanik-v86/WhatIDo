(function () {
  const API_BASE = location.origin;
  const POSITIONS = ['top', 'bottom', 'right', 'free'];
  const SIZES = ['mini', 'normal', 'big', 'free'];
  const SIZE_MAP = {
    mini: { item: 32, icon: 16 },
    normal: { item: 42, icon: 20 },
    big: { item: 54, icon: 26 },
  };
  const CUSTOM_MIN = 24;
  const CUSTOM_MAX = 120;
  const DEFAULT_ITEMS = ['dashboard', 'journal', 'calendar', 'digest'];
  const PAGE_RE = /^[A-Za-z0-9_.-]+$/;

  let config = defaultConfig();
  let navItems = [];
  let activePage = '';
  let saving = Promise.resolve();
  let dragState = null;

  function defaultConfig() {
    return {
      enabled: false,
      position: 'bottom',
      size: 'normal',
      custom_size: 44,
      items: DEFAULT_ITEMS.slice(),
      show_labels: false,
      x: null,
      y: null,
    };
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function parseConfig(raw) {
    const def = defaultConfig();
    let src = raw;
    if (typeof src === 'string') {
      if (!src.trim()) src = null;
      else {
        try { src = JSON.parse(src); } catch { src = null; }
      }
    }
    if (!src || typeof src !== 'object' || Array.isArray(src)) return def;
    const cfg = Object.assign({}, def);
    cfg.enabled = src.enabled === true || src.enabled === 'true';
    if (POSITIONS.includes(src.position)) cfg.position = src.position;
    if (SIZES.includes(src.size)) cfg.size = src.size;
    if (src.custom_size !== undefined && src.custom_size !== null && src.custom_size !== '') {
      const cs = Number(src.custom_size);
      if (Number.isFinite(cs)) cfg.custom_size = clamp(Math.round(cs), CUSTOM_MIN, CUSTOM_MAX);
    }
    cfg.show_labels = src.show_labels === true || src.show_labels === 'true';
    if (Array.isArray(src.items)) {
      const seen = new Set();
      cfg.items = [];
      for (const rawItem of src.items) {
        const page = String(rawItem == null ? '' : rawItem).trim();
        if (!page || page.length > 64 || !PAGE_RE.test(page) || seen.has(page)) continue;
        seen.add(page);
        cfg.items.push(page);
      }
    }
    if (src.x !== undefined && src.x !== null && src.x !== '' && Number.isFinite(Number(src.x))) {
      cfg.x = Math.round(Number(src.x));
    }
    if (src.y !== undefined && src.y !== null && src.y !== '' && Number.isFinite(Number(src.y))) {
      cfg.y = Math.round(Number(src.y));
    }
    return cfg;
  }

  function cacheKey() {
    const user = typeof currentUser !== 'undefined' ? currentUser : null;
    if (!user) return '';
    const who = user.id != null ? String(user.id) : (user.username || '');
    return who ? `whatido:dock:${who}` : '';
  }

  function readCache() {
    const key = cacheKey();
    if (!key) return null;
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function writeCache(cfg) {
    const key = cacheKey();
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(cfg)); } catch {}
  }

  async function load() {
    config = parseConfig(readCache());
    try {
      const res = await fetch(`${API_BASE}/api/user-settings`, { headers: hdr() });
      if (!res.ok) return;
      const data = await res.json();
      const raw = data && data.settings ? data.settings.dock_settings : null;
      config = raw ? parseConfig(raw) : defaultConfig();
      writeCache(config);
      render();
    } catch {}
  }

  function getNavItems() {
    return navItems.map(it => ({ page: it.page, label: it.label, icon: it.icon }));
  }

  function setNav(items, active) {
    navItems = (Array.isArray(items) ? items : [])
      .filter(it => it && it.page && PAGE_RE.test(String(it.page)))
      .map(it => ({ page: String(it.page), label: String(it.label || it.page), icon: String(it.icon || 'circle') }));
    activePage = active || (document.body && document.body.dataset ? document.body.dataset.page : '') || '';
  }

  function getConfig() {
    return parseConfig(JSON.stringify(config));
  }

  function setConfig(raw) {
    config = parseConfig(raw);
    writeCache(config);
    render();
  }

  function clearDockSpace() {
    document.documentElement.style.removeProperty('--dock-bottom-space');
    document.documentElement.style.removeProperty('--dock-top-space');
  }

  function syncDockSpace(dock, pos) {
    if (dock && dock.classList.contains('dock--inline')) {
      clearDockSpace();
      return;
    }
    if ((pos !== 'bottom' && pos !== 'top') || !dock) {
      clearDockSpace();
      return;
    }
    const h = dock.offsetHeight || dock.getBoundingClientRect().height || 60;
    const varName = pos === 'bottom' ? '--dock-bottom-space' : '--dock-top-space';
    document.documentElement.style.setProperty(varName, `${Math.round(h) + 20}px`);
    document.documentElement.style.removeProperty(pos === 'bottom' ? '--dock-top-space' : '--dock-bottom-space');
  }

  function clearDockBodyClasses() {
    document.body.classList.remove('has-dock-top', 'has-dock-bottom', 'has-dock-right', 'has-dock-free', 'has-dock-inline');
  }

  function isMobileChat() {
    return !!(document.body && document.body.dataset && document.body.dataset.page === 'chat')
      && window.matchMedia('(max-width: 900px)').matches;
  }

  function saveConfig() {
    const snapshot = JSON.stringify(config);
    writeCache(config);
    const run = () => fetch(`${API_BASE}/api/user-settings`, {
      method: 'PUT',
      headers: hdrJson(),
      body: JSON.stringify({ settings: { dock_settings: snapshot } }),
      keepalive: true,
    }).then(res => { if (!res.ok) throw new Error('save failed'); });
    const next = saving.then(run, run);
    saving = next.catch(() => {});
    return next.catch(() => {
      if (typeof showToast === 'function') showToast('Не удалось сохранить настройки панели', true);
    });
  }

  function sidebarWidth() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--sidebar');
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : 240;
  }

  function clampFree(dock) {
    const w = dock.offsetWidth || 200;
    const h = dock.offsetHeight || 48;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    config.x = Math.round(clamp(Number(config.x) || 0, 8, maxX));
    config.y = Math.round(clamp(Number(config.y) || 0, 8, maxY));
    dock.style.left = `${config.x}px`;
    dock.style.top = `${config.y}px`;
  }

  function placeFree(dock) {
    if (config.x == null || config.y == null) {
      const sidebar = sidebarWidth();
      const w = dock.offsetWidth || 220;
      const h = dock.offsetHeight || 48;
      const minX = sidebar + 12;
      const maxX = Math.max(minX, window.innerWidth - w - 12);
      config.x = Math.round(clamp((window.innerWidth + sidebar) / 2 - w / 2, minX, maxX));
      config.y = Math.round(clamp(window.innerHeight - h - 24, 12, Math.max(12, window.innerHeight - h - 12)));
      dock.style.left = `${config.x}px`;
      dock.style.top = `${config.y}px`;
      return;
    }
    clampFree(dock);
  }

  function bindDrag(dock) {
    const handle = dock.querySelector('[data-dock-drag]');
    if (!handle) return;
    handle.addEventListener('pointerdown', ev => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.preventDefault();
      const rect = dock.getBoundingClientRect();
      config.x = Math.round(rect.left);
      config.y = Math.round(rect.top);
      dragState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        origX: config.x,
        origY: config.y,
        dock,
      };
      dock.classList.add('dragging');
      try { handle.setPointerCapture(ev.pointerId); } catch {}
    });
    handle.addEventListener('pointermove', ev => {
      if (!dragState || dragState.pointerId !== ev.pointerId) return;
      const w = dock.offsetWidth || 200;
      const h = dock.offsetHeight || 48;
      const dx = ev.clientX - dragState.startX;
      const dy = ev.clientY - dragState.startY;
      config.x = Math.round(clamp(dragState.origX + dx, 8, Math.max(8, window.innerWidth - w - 8)));
      config.y = Math.round(clamp(dragState.origY + dy, 8, Math.max(8, window.innerHeight - h - 8)));
      dock.style.left = `${config.x}px`;
      dock.style.top = `${config.y}px`;
    });
    const finish = ev => {
      if (!dragState || dragState.pointerId !== ev.pointerId) return;
      const d = dragState.dock;
      dragState = null;
      d.classList.remove('dragging');
      try { handle.releasePointerCapture(ev.pointerId); } catch {}
      saveConfig();
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  }

  function render() {
    const old = document.getElementById('dock');
    if (!config.enabled) {
      if (old) old.remove();
      clearDockBodyClasses();
      clearDockSpace();
      return;
    }
    const items = config.items
      .map(page => navItems.find(it => it.page === page))
      .filter(Boolean);
    if (!items.length) {
      if (old) old.remove();
      clearDockBodyClasses();
      clearDockSpace();
      return;
    }
    const inline = isMobileChat();
    const pos = inline ? 'bottom' : (POSITIONS.includes(config.position) ? config.position : 'bottom');
    const labels = !!config.show_labels;
    let size = SIZE_MAP[config.size] || SIZE_MAP.normal;
    if (config.size === 'free') {
      const itemPx = clamp(Number(config.custom_size) || 44, CUSTOM_MIN, CUSTOM_MAX);
      size = { item: itemPx, icon: Math.max(12, Math.round(itemPx * 0.48)) };
    }
    const active = activePage || (document.body && document.body.dataset ? document.body.dataset.page : '') || '';
    const handleHtml = pos === 'free' && !inline
      ? '<button type="button" class="dock-handle" data-dock-drag title="Перетащить панель" aria-label="Перетащить панель"><i data-lucide="grip-vertical"></i></button>'
      : '';
    const itemsHtml = items.map(it => {
      const activeCls = active && it.page === active ? ' active' : '';
      const labelHtml = labels ? `<span class="dock-label">${escapeHtml(it.label)}</span>` : '';
      return `<a class="dock-item${activeCls}" href="${escapeHtml(it.page)}.html" data-dock-page="${escapeHtml(it.page)}" data-nav="${escapeHtml(it.page)}" title="${escapeHtml(it.label)}" aria-label="${escapeHtml(it.label)}"${activeCls ? ' aria-current="page"' : ''}><i data-lucide="${escapeHtml(it.icon)}"></i>${labelHtml}</a>`;
    }).join('');
    const dock = document.createElement('div');
    dock.id = 'dock';
    dock.className = `dock dock--${pos}${inline ? ' dock--inline' : ''}${labels ? ' dock--labels' : ''}`;
    dock.setAttribute('role', 'navigation');
    dock.setAttribute('aria-label', 'Быстрая панель');
    dock.style.setProperty('--dock-item-size', `${size.item}px`);
    dock.style.setProperty('--dock-icon-size', `${size.icon}px`);
    dock.innerHTML = handleHtml + itemsHtml;
    const inlineTarget = inline ? document.querySelector('.main') : null;
    if (inlineTarget) {
      if (old) old.remove();
      inlineTarget.appendChild(dock);
    } else if (old && old.parentElement === document.body) {
      old.replaceWith(dock);
    } else {
      if (old) old.remove();
      document.body.appendChild(dock);
    }
    clearDockBodyClasses();
    if (inline) document.body.classList.add('has-dock-inline');
    else document.body.classList.add(`has-dock-${pos}`);
    if (pos === 'free' && !inline) placeFree(dock);
    syncDockSpace(dock, pos);
    bindDrag(dock);
    if (typeof renderIcons === 'function') renderIcons();
  }

  window.addEventListener('resize', () => {
    if (!config.enabled || config.position !== 'free') return;
    const dock = document.getElementById('dock');
    if (!dock || dock.classList.contains('dock--inline')) return;
    clampFree(dock);
    writeCache(config);
  });

  const mobileChatMq = window.matchMedia('(max-width: 900px)');
  const onMobileChatChange = () => {
    if (document.body && document.body.dataset.page === 'chat' && config.enabled) render();
  };
  if (mobileChatMq.addEventListener) mobileChatMq.addEventListener('change', onMobileChatChange);
  else if (mobileChatMq.addListener) mobileChatMq.addListener(onMobileChatChange);

  window.addEventListener('storage', e => {
    const key = cacheKey();
    if (!key || e.key !== key || !e.newValue) return;
    config = parseConfig(e.newValue);
    render();
  });

  window.WhatIDoDock = {
    load,
    render,
    setNav,
    getNavItems,
    getConfig,
    setConfig,
    saveConfig,
    defaults: defaultConfig,
    parseConfig,
    CUSTOM_MIN,
    CUSTOM_MAX,
    POSITIONS,
    SIZES,
  };
})();
