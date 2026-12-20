const { DEFAULT_ITEMS } = require('./sidebar');

const DOCK_POSITIONS = ['top', 'bottom', 'right', 'free'];
const DOCK_SIZES = ['mini', 'normal', 'big', 'free'];
const DOCK_CUSTOM_SIZE_MIN = 24;
const DOCK_CUSTOM_SIZE_MAX = 120;
const DOCK_CUSTOM_SIZE_DEFAULT = 44;
const DOCK_ITEMS_MAX = 40;
const DOCK_DEFAULT_ITEMS = ['dashboard', 'journal', 'calendar', 'digest'];
const DOCK_PAGE_RE = /^[A-Za-z0-9_.-]+$/;

function defaultDockSettings() {
  return {
    enabled: false,
    position: 'bottom',
    size: 'normal',
    custom_size: DOCK_CUSTOM_SIZE_DEFAULT,
    items: DOCK_DEFAULT_ITEMS.slice(),
    show_labels: false,
    x: null,
    y: null,
  };
}

function allowedDockPages(user) {
  const admin = !!(user && user.role === 'admin');
  return DEFAULT_ITEMS
    .filter(it => admin || (it.section === 'base' && it.tutor_visible && it.enabled !== false))
    .map(it => it.page);
}

function boolValue(v) {
  return v === true || v === 'true';
}

function normalizeDockSettings(value, user) {
  let raw = value;
  if (typeof value === 'string') {
    if (!value.trim()) return '';
    try { raw = JSON.parse(value); } catch { throw new Error('Некорректный JSON настроек докбара'); }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Некорректные настройки докбара');

  const def = defaultDockSettings();
  let position = def.position;
  if (raw.position !== undefined && raw.position !== null && raw.position !== '') {
    position = String(raw.position);
    if (!DOCK_POSITIONS.includes(position)) throw new Error('Некорректное положение докбара');
  }
  let size = def.size;
  if (raw.size !== undefined && raw.size !== null && raw.size !== '') {
    size = String(raw.size);
    if (!DOCK_SIZES.includes(size)) throw new Error('Некорректный размер значков докбара');
  }
  let customSize = def.custom_size;
  if (raw.custom_size !== undefined && raw.custom_size !== null && raw.custom_size !== '') {
    const n = Number(raw.custom_size);
    if (Number.isFinite(n)) customSize = Math.min(DOCK_CUSTOM_SIZE_MAX, Math.max(DOCK_CUSTOM_SIZE_MIN, Math.round(n)));
  }

  const allowed = new Set(allowedDockPages(user));
  let items = def.items.filter(page => allowed.has(page));
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items)) throw new Error('Некорректный список пунктов докбара');
    items = [];
    const seen = new Set();
    for (const rawItem of raw.items) {
      const page = String(rawItem == null ? '' : rawItem).trim();
      if (!page) continue;
      if (page.length > 64 || !DOCK_PAGE_RE.test(page)) throw new Error('Некорректный пункт докбара');
      if (!allowed.has(page) || seen.has(page)) continue;
      seen.add(page);
      items.push(page);
      if (items.length >= DOCK_ITEMS_MAX) break;
    }
  }

  let x = null;
  let y = null;
  if (raw.x !== undefined && raw.x !== null && raw.x !== '') {
    const nx = Number(raw.x);
    if (Number.isFinite(nx)) x = Math.round(Math.min(10000, Math.max(-10000, nx)));
  }
  if (raw.y !== undefined && raw.y !== null && raw.y !== '') {
    const ny = Number(raw.y);
    if (Number.isFinite(ny)) y = Math.round(Math.min(10000, Math.max(-10000, ny)));
  }

  return JSON.stringify({
    enabled: boolValue(raw.enabled),
    position,
    size,
    custom_size: customSize,
    items,
    show_labels: boolValue(raw.show_labels),
    x,
    y,
  });
}

module.exports = {
  DOCK_POSITIONS,
  DOCK_SIZES,
  DOCK_CUSTOM_SIZE_MIN,
  DOCK_CUSTOM_SIZE_MAX,
  DOCK_DEFAULT_ITEMS,
  defaultDockSettings,
  allowedDockPages,
  normalizeDockSettings,
};
