'use strict';

const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_CACHE_TTL_MS = 30 * 1000;

const NOTIFY_CHANNEL = 'whatido:notifications';
const NOTIFY_RETENTION_DEFAULT_DAYS = 30;

const NOTIFY_TYPES = {
  'entry.new': { label: 'Новая запись в журнале', hint: 'Ответ ученика отправлен через форму или запись добавлена вручную', icon: 'book-open', level: 'info', enabled: true, admin: false },
  'entry.ai.corrected': { label: 'ИИ исправил текст', hint: 'Автопроверка изменила текст записи', icon: 'sparkles', level: 'info', enabled: false, admin: false },
  'entry.ai.error': { label: 'Ошибка автопроверки текста', hint: 'ИИ не смог обработать запись после всех попыток', icon: 'bot', level: 'warning', enabled: true, admin: false },
  'photo.job.done': { label: 'Фото обработано', hint: 'Нейросеть или сервер улучшили фото в записи', icon: 'image', level: 'info', enabled: true, admin: false },
  'photo.job.error': { label: 'Ошибка обработки фото', hint: 'Очередь улучшения фото исчерпала попытки', icon: 'image-off', level: 'warning', enabled: true, admin: false },
  'ip.ban': { label: 'IP отправлен в бан', hint: 'Автоблокировка за спам или подбор пароля либо блокировка вручную', icon: 'shield-off', level: 'warning', enabled: true, admin: true },
  'backup.restore': { label: 'Восстановление из бэкапа', hint: 'Данные системы заменены содержимым архива', icon: 'database', level: 'critical', enabled: true, admin: true },
  'backup.create': { label: 'Создан архив бэкапа', hint: 'Архив данных скачан из админ-панели', icon: 'download', level: 'info', enabled: false, admin: true },
  'system.test': { label: 'Тестовое уведомление', hint: 'Проверка доставки уведомлений из настроек', icon: 'send', level: 'info', enabled: true, admin: true, hidden: true },
  'lesson.report': { label: 'Отчёт о занятии', hint: 'Тьютор сохранил отчёт о том, что прошли на занятии', icon: 'notebook-pen', level: 'info', enabled: true, admin: false },
  'lesson.ai.formatted': { label: 'Отчёт оформлен по шаблону', hint: 'ИИ привёл текст отчёта о занятии к деловому виду', icon: 'file-check', level: 'info', enabled: false, admin: false },
  'feedback.ai.ready': { label: 'Отзыв сгенерирован', hint: 'ИИ сформировал отзыв по результатам занятия', icon: 'message-square-heart', level: 'info', enabled: true, admin: false },
  'face.scan.done': { label: 'Найдены лица на фото', hint: 'Фоновая проверка нашла лица на загруженном фото. Сколько именно — в тексте уведомления', icon: 'scan-face', level: 'info', enabled: false, admin: false },
  'face.recognized': { label: 'Ученики распознаны на фото', hint: 'Фоновая проверка сопоставила лица с эталонами и назвала учеников', icon: 'user-round-check', level: 'info', enabled: true, admin: false },
  'face.scan.error': { label: 'Ошибка проверки лиц', hint: 'Сервис face-id недоступен или очередь проверки исчерпала попытки', icon: 'scan-search', level: 'warning', enabled: true, admin: false },
};

function notifySettingKey(type) {
  return 'notify_' + String(type).replace(/\./g, '_');
}

function notifyCatalog() {
  return Object.entries(NOTIFY_TYPES)
    .filter(([, spec]) => !spec.hidden)
    .map(([type, spec]) => ({
      type,
      key: notifySettingKey(type),
      label: spec.label,
      hint: spec.hint,
      icon: spec.icon,
      level: spec.level || 'info',
      admin_only: !!spec.admin,
      default_enabled: spec.enabled !== false,
    }));
}

async function notifyTypeEnabled(getSetting, type) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return false;
  if (String(await getSetting('notify_enabled', 'true')) === 'false') return false;
  const def = spec.enabled !== false ? 'true' : 'false';
  return String(await getSetting(notifySettingKey(type), def)) !== 'false';
}

function notificationVisible(user, n) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (n.admin_only) return false;
  if (n.branch_id === null || n.branch_id === undefined) return true;
  return (user.branch_ids || []).map(Number).includes(Number(n.branch_id));
}

async function pushNotification({ pool, cache, getSetting, type, title, body, link, target, branchId, level, adminOnly }) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return null;
  if (!(await notifyTypeEnabled(getSetting, type))) return null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO notifications (type, level, title, body, link, target, admin_only, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, type, level, title, body, link, target, admin_only, branch_id, created_at`,
      [
        type,
        level || spec.level || 'info',
        String(title || spec.label).slice(0, 200),
        body ? String(body).slice(0, 2000) : null,
        link || null,
        target && Object.keys(target).length ? JSON.stringify(target) : null,
        adminOnly === undefined ? !!spec.admin : !!adminOnly,
        branchId || null,
      ]
    );
    const row = rows[0];
    cache.publish(NOTIFY_CHANNEL, row).catch(err => console.error('Notify publish failed:', err.message));
    return row;
  } catch (e) {
    console.error('Notification failed:', type, e.message);
    return null;
  }
}

async function notifyEntryCreated({ pool, cache, getSetting }, entryId) {
  const id = parseInt(entryId, 10);
  if (!Number.isInteger(id) || id < 1) return null;
  const { rows } = await pool.query(
    `SELECT e.id, e.student_name, e.group_id, g.name AS group_name, g.branch_id
     FROM entries e LEFT JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const ctx = rows[0];
  const fill = s => String(s === null || s === undefined ? '' : s)
    .replace(/\{student\}/g, ctx.student_name || '—')
    .replace(/\{group\}/g, ctx.group_name || '—');
  return pushNotification({
    pool, cache, getSetting,
    type: 'entry.new',
    level: 'info',
    title: fill('Новая запись: {student}'),
    body: fill('Группа {group}'),
    link: 'journal.html',
    target: Object.assign({ entry_id: ctx.id, student_name: ctx.student_name, group_name: ctx.group_name }, {}),
    branchId: ctx.branch_id,
    adminOnly: false,
  });
}

async function purgeOldNotifications({ pool, getSetting }) {
  const raw = parseInt(await getSetting('notify_retention_days', String(NOTIFY_RETENTION_DEFAULT_DAYS)), 10);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 365) : NOTIFY_RETENTION_DEFAULT_DAYS;
  const { rowCount } = await pool.query(
    `DELETE FROM notifications WHERE created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  if (rowCount) console.log(`Notifications pruned: ${rowCount} (older than ${days} days)`);
}

async function ensureNotificationsTable({ pool, getSetting }) {
  await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    type VARCHAR(50) NOT NULL,
    level VARCHAR(20) NOT NULL DEFAULT 'info',
    title VARCHAR(200) NOT NULL,
    body TEXT,
    link VARCHAR(255),
    target JSONB,
    admin_only BOOLEAN NOT NULL DEFAULT false,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_branch_id ON notifications(branch_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notification_reads (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, notification_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('notify_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('notify_retention_days', $1) ON CONFLICT (key) DO NOTHING`,
    [String(NOTIFY_RETENTION_DEFAULT_DAYS)]
  );
  for (const [type, spec] of Object.entries(NOTIFY_TYPES)) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      [notifySettingKey(type), spec.enabled !== false ? 'true' : 'false']
    );
  }
}

module.exports = {
  SESSION_TTL_MS,
  SESSION_CACHE_TTL_MS,
  NOTIFY_CHANNEL,
  NOTIFY_RETENTION_DEFAULT_DAYS,
  NOTIFY_TYPES,
  notifySettingKey,
  notifyCatalog,
  notifyTypeEnabled,
  notificationVisible,
  pushNotification,
  notifyEntryCreated,
  purgeOldNotifications,
  ensureNotificationsTable,
};

function branchScope(user) {
  if (user.role === 'admin') return { admin: true, ids: null };
  return { admin: false, ids: user.branch_ids || [] };
}

function branchWhere(user, alias) {
  const s = branchScope(user);
  if (s.admin) return { where: '', params: [] };
  const aliasPart = alias ? alias + '.' : '';
  if (!s.ids.length) return { where: ' AND 1 = 0', params: [] };
  return { where: ` AND ${aliasPart}branch_id = ANY($1::int[])`, params: [s.ids] };
}

async function groupBelongsToBranches(pool, user, groupId) {
  if (user.role === 'admin') return true;
  const r = await pool.query('SELECT 1 FROM groups WHERE id = $1 AND branch_id = ANY($2::int[])', [groupId, user.branch_ids || []]);
  return r.rowCount > 0;
}

function apiBranchClause(user, expr, params) {
  if (user.role === 'admin') return '';
  const ids = user.branch_ids || [];
  if (!ids.length) return ' AND FALSE';
  const paramIdx = params.length + 1;
  params.push(ids);
  return ` AND ${expr} = ANY($${paramIdx}::int[])`;
}

function safeUser(u) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    email: u.email || null,
    phone: u.phone || null,
    avatar: u.avatar || null,
    role: u.role,
    is_active: u.is_active,
    created_at: u.created_at || null,
    branch_ids: u.branch_ids || [],
  };
}

async function loadUserByToken({ pool, cache, token }) {
  if (!token || typeof token !== 'string') return null;
  const key = 'session:' + token;
  const cached = await cache.get(key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.role, u.is_active,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE s.token = $1 AND s.expires_at > now()
     GROUP BY u.id`,
    [token]
  );
  if (!rows.length) return null;
  const user = safeUser(rows[0]);
  await cache.set(key, user, SESSION_CACHE_TTL_MS);
  return user;
}

function makeRequireAuth({ pool, cache }) {
  return async (req, res, next) => {
    try {
      const token = req.headers['x-auth-token'];
      const user = await loadUserByToken({ pool, cache, token });
      if (!user || !user.is_active) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      req.user = user;
      req.authToken = token;
      next();
    } catch (e) {
      console.error('requireAuth error:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}

function makeRequireAdmin({ pool, cache }) {
  return (req, res, next) => {
    if (req.user) {
      if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      }
      return next();
    }
    const mw = makeRequireAuth({ pool, cache });
    mw(req, res, () => {
      if (req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      }
      next();
    });
  };
}

function makeOptionalAuth({ pool, cache }) {
  return async (req, res, next) => {
    try {
      const token = req.headers['x-auth-token'];
      if (token && typeof token === 'string') {
        const user = await loadUserByToken({ pool, cache, token });
        if (user?.is_active) {
          req.user = user;
          req.authToken = token;
        }
      }
    } catch {}
    next();
  };
}

const DEFAULT_TIMEZONE = (() => {
  const fromEnv = String(process.env.TZ || '').trim();
  return validTimezone(fromEnv) ? fromEnv : 'Europe/Moscow';
})();

function validTimezone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('ru-RU', { timeZone: tz }); return true; } catch { return false; }
}

async function appTimezone(getSetting) {
  const v = String(await getSetting('timezone', DEFAULT_TIMEZONE) || '').trim();
  return validTimezone(v) ? v : DEFAULT_TIMEZONE;
}

async function appTodayIso(getSetting, pool) {
  const tz = await appTimezone(getSetting);
  const { rows } = await pool.query("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS d", [tz]);
  return rows[0].d;
}

async function appHour12(getSetting) {
  return (await getSetting('time_format', '24h')) === '12h';
}

function tzDayStart(idx) { return `($${idx}::date::timestamp AT TIME ZONE $TZ$)`; }
function tzDayEnd(idx) { return `($${idx}::date::timestamp + interval '1 day') AT TIME ZONE $TZ$`; }
function tzWall() { return `(now() AT TIME ZONE $TZ$)`; }

function bindTz(sql, params, tz) {
  if (!sql.includes('$TZ$')) return { sql, params };
  params.push(tz);
  return { sql: sql.replace(/\$TZ\$/g, '$' + params.length), params };
}

function invalidateSettings(cache) {
  cache.dropPrefix('setting:').catch(() => {});
  cache.dropPrefix('share:payload:').catch(() => {});
  cache.dropPrefix('public-settings').catch(() => {});
}

function invalidateStudents(cache) {
  cache.dropPrefix('students:').catch(() => {});
}

function invalidateGroups(cache) {
  cache.dropPrefix('groups:').catch(() => {});
  cache.dropPrefix('students:').catch(() => {});
  cache.dropPrefix('share:payload:').catch(() => {});
}

function invalidateEntries(cache) {
  cache.dropPrefix('entries:').catch(() => {});
  cache.dropPrefix('students:').catch(() => {});
  cache.dropPrefix('share:payload:').catch(() => {});
}

function invalidateLessonReports(cache) {
  cache.dropPrefix('lessons:').catch(() => {});
}

function invalidateFeedbacks(cache) {
  cache.dropPrefix('feedbacks:').catch(() => {});
  cache.dropPrefix('share:payload:').catch(() => {});
}

function invalidateSessions(cache) {
  cache.dropPrefix('session:').catch(() => {});
}

function invalidateApiKeys(cache) {
  cache.dropPrefix('apikey:').catch(() => {});
  cache.dropPrefix('rl:apikey').catch(() => {});
}

function invalidateNotifications(cache) {
  cache.dropPrefix('notifications:').catch(() => {});
}

function invalidateShorts(cache) {
  cache.dropPrefix('shorts:').catch(() => {});
}

function invalidateNotes(cache) {
  cache.dropPrefix('notes:').catch(() => {});
}

function invalidateModules(cache) {
  cache.dropPrefix('modules:').catch(() => {});
}

function invalidateUsers(cache) {
  cache.dropPrefix('users:').catch(() => {});
}

function invalidateStats(cache) {
  cache.dropPrefix('stats:').catch(() => {});
  cache.dropPrefix('dashboard:').catch(() => {});
  cache.dropPrefix('system-info').catch(() => {});
}

function invalidateShare(cache) {
  cache.dropPrefix('share:payload:').catch(() => {});
}

function invalidateAll(cache) {
  return cache.clear().catch(err => console.error('Cache clear failed:', err.message));
}

const SAFE_NAME = /^[\w,.()-]+$/;

function isSafeUploadPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/uploads/')) return false;
  const name = p.slice('/uploads/'.length);
  return name !== '' && !name.includes('/') && !name.includes('..') && SAFE_NAME.test(name);
}

function reqInt(v) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error('Invalid integer');
  return n;
}

function optInt(v, lo = -Infinity, hi = Infinity) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error('Invalid integer');
  return n;
}

function optFloat(v, lo = -Infinity, hi = Infinity) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(hi, Math.max(lo, n));
}

function reqStr(v, max) {
  if (typeof v !== 'string') throw new Error('Invalid string');
  const s = v.trim();
  if (!s || s.length > max) throw new Error('Invalid string length');
  return s;
}

function optStr(v, max) {
  if (v === null || v === undefined) return null;
  return reqStr(v, max);
}

function optText(v, max) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') throw new Error('Invalid string');
  const s = v.trim();
  if (s.length > max) throw new Error('Invalid string length');
  return s;
}

function optTs(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) throw new Error('Invalid timestamp');
  return v;
}

function reqTs(v) {
  const s = optTs(v);
  if (!s) throw new Error('Invalid timestamp');
  return s;
}

function optDate(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Invalid date');
  return v;
}

function reqDate(v) {
  const s = optDate(v);
  if (!s) throw new Error('Invalid date');
  return s;
}

function optUploadPath(v, max) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid path');
  if (!isSafeUploadPath(v)) throw new Error('Invalid upload path');
  return v;
}

function normalizeApiScopes(v) {
  if (!Array.isArray(v)) return ['read'];
  const scopes = v.filter(s => s === 'read' || s === 'write');
  return scopes.length ? scopes : ['read'];
}

function apiKeyRateValue(v) {
  const n = parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1 || n > 10000) throw new Error('Invalid rate limit');
  return n;
}

function apiKeyExpiry(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) throw new Error('Invalid expiry');
  return s;
}

function apiKeyAllowedBranches(v, userBranchIds) {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v)) throw new Error('Invalid branches');
  const allowed = new Set(userBranchIds || []);
  for (const b of v) {
    if (!allowed.has(b)) throw new Error('Branch not allowed');
  }
  return v;
}

function parseShareLinkUrl(v) {
  if (typeof v !== 'string') throw new Error('Invalid URL');
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Invalid URL');
    if (v.length > 500) throw new Error('URL too long');
    return v;
  } catch { throw new Error('Invalid URL'); }
}

async function logAudit(pool, req, action, target) {
  try {
    await pool.query(
      'INSERT INTO audit_log (user_id, action, target, ip) VALUES ($1, $2, $3, $4)',
      [req?.user?.id || null, action, target ?? null, req?.ip?.slice(0, 45) || null]
    );
  } catch (e) {
    console.error('audit log failed:', e);
  }
}

module.exports = {
  SESSION_TTL_MS,
  SESSION_CACHE_TTL_MS,
  NOTIFY_CHANNEL,
  NOTIFY_RETENTION_DEFAULT_DAYS,
  NOTIFY_TYPES,
  notifySettingKey,
  notifyCatalog,
  notifyTypeEnabled,
  notificationVisible,
  pushNotification,
  notifyEntryCreated,
  purgeOldNotifications,
  ensureNotificationsTable,
  branchScope,
  branchWhere,
  groupBelongsToBranches,
  apiBranchClause,
  safeUser,
  loadUserByToken,
  makeRequireAuth,
  makeRequireAdmin,
  makeOptionalAuth,
  DEFAULT_TIMEZONE,
  validTimezone,
  appTimezone,
  appTodayIso,
  appHour12,
  tzDayStart,
  tzDayEnd,
  tzWall,
  bindTz,
  invalidateSettings,
  invalidateStudents,
  invalidateGroups,
  invalidateEntries,
  invalidateLessonReports,
  invalidateFeedbacks,
  invalidateSessions,
  invalidateApiKeys,
  invalidateNotifications,
  invalidateShorts,
  invalidateNotes,
  invalidateModules,
  invalidateUsers,
  invalidateStats,
  invalidateShare,
  invalidateAll,
  SAFE_NAME,
  isSafeUploadPath,
  reqInt,
  optInt,
  optFloat,
  reqStr,
  optStr,
  optText,
  optTs,
  reqTs,
  optDate,
  reqDate,
  optUploadPath,
  normalizeApiScopes,
  apiKeyRateValue,
  apiKeyExpiry,
  apiKeyAllowedBranches,
  parseShareLinkUrl,
  logAudit,
};

function entryAccessible(pool, user, entryId) {
  return pool.query(
    `SELECT e.group_id FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
    [entryId]
  ).then(({ rows }) => {
    if (!rows.length) return { found: false };
    const groupId = rows[0].group_id;
    if (user.role === 'admin') return { found: true, group_id: groupId };
    const allowed = groupId && (groupBelongsToBranches(pool, user, groupId));
    return { found: true, group_id: groupId, allowed };
  });
}

function fixFilename(str) {
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

function isImageName(name) {
  const ext = (path.extname(name || '') || '').toLowerCase();
  return ALLOWED_IMAGE_EXT.has(ext);
}

function isPlayableVideoName(name) {
  const ext = (path.extname(name || '') || '').toLowerCase();
  return ['.mp4', '.m4v', '.webm', '.ogv'].includes(ext);
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function faceThreshold(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0.6;
}
