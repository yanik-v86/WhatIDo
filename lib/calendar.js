'use strict';

const { bindTz } = require('./timezone');

const CALENDAR_COLORS = ['blue', 'green', 'orange', 'red', 'purple', 'pink', 'teal', 'brown'];
const CALENDAR_COLOR_HEX = {
  blue: '#2563eb',
  green: '#16a34a',
  orange: '#ea580c',
  red: '#dc2626',
  purple: '#9333ea',
  pink: '#db2777',
  teal: '#0d9488',
  brown: '#78716c',
};
const CALENDAR_REPEAT = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const CALENDAR_REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440];
const CALENDAR_TITLE_MAX = 200;
const CALENDAR_NOTES_MAX = 5000;
const CALENDAR_LOCATION_MAX = 200;
const CALENDAR_REMINDERS_MAX = 5;
const CALENDAR_REMINDER_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const CALENDAR_REMINDER_INTERVAL_MS = 60 * 1000;
const CALENDAR_REMINDER_KEEP_DAYS = 7;
const CALENDAR_RANGE_MAX_DAYS = 62;
const CALENDAR_MAX_DURATION_MS = 31 * 24 * 60 * 60 * 1000;
const CALENDAR_SOURCES = ['groups', 'lesson_reports', 'digests'];
const CALENDAR_WEEK_START_DEFAULT = '1';
const CALENDAR_DAY_START_DEFAULT = '08:00';
const CALENDAR_DAY_END_DEFAULT = '21:00';
const CALENDAR_SOURCE_META = {
  groups: { label: 'Занятия групп', color: 'green', link: 'groups.html' },
  lesson_reports: { label: 'Отчёты о занятиях', color: 'purple', link: 'lessons.html' },
  digests: { label: 'Дайджест', color: 'orange', link: 'digest.html' },
};
const CALENDAR_HISTORY_ACTIONS = ['created', 'updated', 'deleted', 'restored', 'permanent_deleted', 'undone'];
const CALENDAR_HISTORY_LIMIT = 100;

function calError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizeCalendarWeekStart(value) {
  return /^[0-6]$/.test(String(value ?? '')) ? String(value) : null;
}

function normalizeCalendarDayTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? '')) ? String(value) : null;
}

function calendarDayRange(start, end) {
  const from = normalizeCalendarDayTime(start);
  const to = normalizeCalendarDayTime(end);
  return from && to && from < to ? { start: from, end: to } : null;
}

function parseUserId(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return NaN;
  const s = String(value).trim();
  if (!/^\d+$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : NaN;
}

async function resolveCalendarUser(pool, value) {
  const id = parseUserId(value);
  if (Number.isNaN(id)) throw calError(400, 'Неверный пользователь');
  const { rows } = await pool.query(
    `SELECT id, COALESCE(NULLIF(name, ''), username) AS name
       FROM users WHERE id = $1 AND is_active IS NOT FALSE`,
    [id]
  );
  if (!rows.length) throw calError(404, 'Пользователь не найден');
  return { id: rows[0].id, name: rows[0].name };
}

async function calendarTarget(pool, actor, value) {
  const isAdmin = !!actor && actor.role === 'admin';
  if (value == null || value === '') return { isAdmin, user: null };
  const id = parseUserId(value);
  if (Number.isNaN(id)) throw calError(400, 'Неверный пользователь');
  if (!isAdmin) {
    if (!actor || id !== parseUserId(actor.id)) throw calError(403, 'Нельзя назначить событие другому пользователю');
    return { isAdmin, user: null };
  }
  return { isAdmin, user: await resolveCalendarUser(pool, id) };
}

async function calendarAudience(pool, actor, body) {
  const data = body && typeof body === 'object' ? body : {};
  const isAdmin = !!actor && actor.role === 'admin';
  const isCommon = data.is_common === true;
  if (isCommon && !isAdmin) throw calError(403, 'Общее событие может создать только администратор');
  if (!isAdmin && data.user_ids != null) throw calError(403, 'Нельзя назначить событие другим пользователям');
  if (isCommon) return { isAdmin, isCommon: true, users: [] };
  if (Array.isArray(data.user_ids)) {
    if (data.user_ids.length > 50) throw calError(400, 'Слишком много пользователей');
    const users = [];
    for (const raw of data.user_ids) {
      const user = await resolveCalendarUser(pool, raw);
      if (!users.some(u => u.id === user.id)) users.push(user);
    }
    return { isAdmin, isCommon: false, users };
  }
  const target = await calendarTarget(pool, actor, data.user_id);
  return { isAdmin, isCommon: false, users: target.user ? [target.user] : [] };
}

async function listCalendarAssignableUsers(pool) {
  const { rows } = await pool.query(
    `SELECT id, COALESCE(NULLIF(name, ''), username) AS name, role
       FROM users WHERE is_active IS NOT FALSE
      ORDER BY COALESCE(NULLIF(name, ''), username), id`
  );
  return rows;
}

function addDaysIso(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  return !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
}

function normalizeCalendarRange({ from, to, today }) {
  const base = isIsoDate(today) ? today : new Date().toISOString().slice(0, 10);
  if (from != null && from !== '' && !isIsoDate(from)) throw calError(400, 'Неверная дата начала периода');
  if (to != null && to !== '' && !isIsoDate(to)) throw calError(400, 'Неверная дата окончания периода');
  const fromIso = from ? from : base;
  const toIso = to ? to : addDaysIso(fromIso, 6);
  if (toIso < fromIso) throw calError(400, 'Начало периода позже конца');
  const days = Math.round((Date.parse(toIso + 'T00:00:00Z') - Date.parse(fromIso + 'T00:00:00Z')) / 86400000) + 1;
  if (days > CALENDAR_RANGE_MAX_DAYS) throw calError(400, 'Слишком большой период');
  return { fromIso, toIso };
}

function optText(v, max) {
  if (v == null) return '';
  const s = String(v);
  if (s.length > max) throw calError(400, `Слишком длинный текст (максимум ${max})`);
  return s;
}

function reqTitle(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw calError(400, 'Укажите заголовок события');
  if (s.length > CALENDAR_TITLE_MAX) throw calError(400, `Слишком длинный заголовок (максимум ${CALENDAR_TITLE_MAX})`);
  return s;
}

function parseInstant(v, label) {
  if (typeof v !== 'string' || !v.trim()) throw calError(400, `Укажите ${label}`);
  const ts = Date.parse(v);
  if (Number.isNaN(ts)) throw calError(400, `Неверная дата: ${label}`);
  return new Date(ts).toISOString();
}

function normalizeReminders(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw calError(400, 'Неверный список напоминаний');
  const out = [];
  for (const raw of v) {
    const n = Number(raw);
    if (!Number.isInteger(n) || !CALENDAR_REMINDERS.includes(n)) throw calError(400, 'Неверное время напоминания');
    if (!out.includes(n)) out.push(n);
  }
  if (out.length > CALENDAR_REMINDERS_MAX) throw calError(400, `Не больше ${CALENDAR_REMINDERS_MAX} напоминаний`);
  return out.sort((a, b) => a - b);
}

function localDateOfInstant(instant, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(instant));
    const get = name => parts.find(p => p.type === name)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch { return String(instant).slice(0, 10); }
}

function validateCalendarEvent(body, tz) {
  const data = body && typeof body === 'object' ? body : {};
  const title = reqTitle(data.title);
  const notes = optText(data.notes, CALENDAR_NOTES_MAX);
  const location = optText(data.location, CALENDAR_LOCATION_MAX);
  const color = CALENDAR_COLORS.includes(data.color) ? data.color : 'blue';
  const allDay = data.all_day === true;
  const startsAt = parseInstant(data.starts_at, 'дату начала');
  const endsAt = parseInstant(data.ends_at, 'дату окончания');
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (endMs <= startMs) throw calError(400, 'Окончание должно быть позже начала');
  if (endMs - startMs > CALENDAR_MAX_DURATION_MS) throw calError(400, 'Событие не может длиться больше 31 дня');
  const repeatRule = CALENDAR_REPEAT.includes(data.repeat_rule) ? data.repeat_rule : 'none';
  if (repeatRule !== 'none' && endMs - startMs > 7 * 24 * 60 * 60 * 1000) {
    throw calError(400, 'Повторяющееся событие не может длиться больше 7 дней');
  }
  let repeatUntil = null;
  if (repeatRule !== 'none' && data.repeat_until != null && data.repeat_until !== '') {
    if (!isIsoDate(data.repeat_until)) throw calError(400, 'Неверная дата окончания повтора');
    if (data.repeat_until < localDateOfInstant(startsAt, tz || 'UTC')) throw calError(400, 'Повтор должен заканчиваться не раньше начала');
    repeatUntil = data.repeat_until;
  }
  return {
    title,
    notes,
    location,
    color,
    is_common: data.is_common === true,
    all_day: allDay,
    starts_at: startsAt,
    ends_at: endsAt,
    repeat_rule: repeatRule,
    repeat_until: repeatUntil,
    reminder_minutes: normalizeReminders(data.reminder_minutes),
  };
}

async function ensureCalendarEventsTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS calendar_events (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_common BOOLEAN NOT NULL DEFAULT false,
    title VARCHAR(200) NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    location VARCHAR(200) NOT NULL DEFAULT '',
    color VARCHAR(20) NOT NULL DEFAULT 'blue',
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    all_day BOOLEAN NOT NULL DEFAULT false,
    repeat_rule VARCHAR(20) NOT NULL DEFAULT 'none',
    repeat_until DATE,
    reminder_minutes INT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ
  )`);
  await pool.query('ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS is_common BOOLEAN NOT NULL DEFAULT false');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_events_user_start ON calendar_events(user_id, starts_at) WHERE deleted_at IS NULL');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_events_common_start ON calendar_events(starts_at) WHERE deleted_at IS NULL AND is_common');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_events_purge ON calendar_events(purge_at) WHERE purge_at IS NOT NULL');
  await pool.query(`CREATE TABLE IF NOT EXISTS calendar_reminder_sent (
    id BIGSERIAL PRIMARY KEY,
    event_id INT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    occurrence_at TIMESTAMPTZ NOT NULL,
    minutes INT NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, user_id, occurrence_at, minutes)
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_reminder_sent_sent_at ON calendar_reminder_sent(sent_at)');
  await pool.query(`CREATE TABLE IF NOT EXISTS calendar_action_log (
    id BIGSERIAL PRIMARY KEY,
    event_ids INT[] NOT NULL DEFAULT '{}',
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    user_name VARCHAR(200) NOT NULL DEFAULT '',
    action VARCHAR(30) NOT NULL,
    title VARCHAR(500) NOT NULL DEFAULT '',
    before_state JSONB NOT NULL DEFAULT '[]'::jsonb,
    after_state JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_action_log_created ON calendar_action_log(id DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_action_log_user ON calendar_action_log(user_id, id DESC)');
}

function isoOrNull(value) {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isoDateOrNull(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10) || null;
}

function calendarSnapshot(row) {
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || null,
    is_common: row.is_common === true,
    title: row.title || '',
    notes: row.notes || '',
    location: row.location || '',
    color: row.color || 'blue',
    starts_at: isoOrNull(row.starts_at),
    ends_at: isoOrNull(row.ends_at),
    all_day: row.all_day === true,
    repeat_rule: row.repeat_rule || 'none',
    repeat_until: isoDateOrNull(row.repeat_until),
    reminder_minutes: Array.isArray(row.reminder_minutes) ? row.reminder_minutes.map(Number) : [],
    deleted_at: isoOrNull(row.deleted_at),
    purge_at: isoOrNull(row.purge_at),
    created_at: isoOrNull(row.created_at),
    updated_at: isoOrNull(row.updated_at),
  };
}

async function recordCalendarAction(db, { action, actor, before, after }) {
  if (!CALENDAR_HISTORY_ACTIONS.includes(action) || !actor) return null;
  const beforeRows = (Array.isArray(before) ? before : []).map(calendarSnapshot).filter(Boolean);
  const afterRows = (Array.isArray(after) ? after : []).map(calendarSnapshot).filter(Boolean);
  if (!beforeRows.length && !afterRows.length) return null;
  const eventIds = [...new Set([...beforeRows, ...afterRows].map(x => x.id).filter(Number.isInteger))];
  const title = (afterRows[0] || beforeRows[0] || {}).title || '';
  const { rows } = await db.query(
    `INSERT INTO calendar_action_log (event_ids, user_id, user_name, action, title, before_state, after_state)
     VALUES ($1::int[], $2, $3, $4, $5, $6::jsonb, $7::jsonb)
     RETURNING id, created_at`,
    [eventIds, Number(actor.id) || null, String(actor.name || actor.username || '').slice(0, 200), action, title.slice(0, 500), JSON.stringify(beforeRows), JSON.stringify(afterRows)]
  );
  return rows[0];
}

async function withCalendarTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

function normalizeHistorySnapshot(snap) {
  const id = Number(snap && snap.id);
  const userId = Number(snap && snap.user_id);
  const startsAt = isoOrNull(snap && snap.starts_at);
  const endsAt = isoOrNull(snap && snap.ends_at);
  if (!Number.isInteger(id) || id < 1 || !Number.isInteger(userId) || userId < 1 ||
      !startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw calError(409, 'Снимок события повреждён — отмена недоступна');
  }
  const reminders = Array.isArray(snap.reminder_minutes)
    ? [...new Set(snap.reminder_minutes.map(Number).filter(n => CALENDAR_REMINDERS.includes(n)))].slice(0, CALENDAR_REMINDERS_MAX)
    : [];
  return {
    id,
    user_id: userId,
    is_common: snap.is_common === true,
    title: String(snap.title || '').slice(0, CALENDAR_TITLE_MAX),
    notes: String(snap.notes || '').slice(0, CALENDAR_NOTES_MAX),
    location: String(snap.location || '').slice(0, CALENDAR_LOCATION_MAX),
    color: CALENDAR_COLORS.includes(snap.color) ? snap.color : 'blue',
    starts_at: startsAt,
    ends_at: endsAt,
    all_day: snap.all_day === true,
    repeat_rule: CALENDAR_REPEAT.includes(snap.repeat_rule) ? snap.repeat_rule : 'none',
    repeat_until: isIsoDate(snap.repeat_until) ? snap.repeat_until : null,
    reminder_minutes: reminders,
    deleted_at: isoOrNull(snap.deleted_at),
    purge_at: isoOrNull(snap.purge_at),
    created_at: isoOrNull(snap.created_at),
    updated_at: isoOrNull(snap.updated_at),
  };
}

async function loadCalendarEventForActor(db, { userId, isAdmin, id }) {
  const params = [id];
  const where = 'id = $1' + eventOwnerClause(params, { userId, isAdmin });
  const { rows } = await db.query(`SELECT * FROM calendar_events WHERE ${where}`, params);
  return rows[0] || null;
}

async function listCalendarActions(pool, { limit, offset, userId }) {
  const take = Math.min(Math.max(Number.isInteger(limit) ? limit : 10, 1), CALENDAR_HISTORY_LIMIT);
  const skip = Math.max(Number.isInteger(offset) ? offset : 0, 0);
  const params = [take, skip];
  let where = '';
  if (userId) {
    params.push(userId);
    where = `WHERE user_id = $${params.length}`;
  }
  const [rows, total] = await Promise.all([
    pool.query(`SELECT id, event_ids, user_id, user_name, action, title, before_state, after_state, created_at
                  FROM calendar_action_log ${where} ORDER BY id DESC LIMIT $1 OFFSET $2`, params),
    pool.query(`SELECT count(*)::int AS total FROM calendar_action_log ${where}`, userId ? [userId] : []),
  ]);
  return { items: rows.rows, total: total.rows[0] ? total.rows[0].total : 0 };
}

async function getCalendarAction(pool, id) {
  const { rows } = await pool.query(
    `SELECT id, event_ids, user_id, user_name, action, title, before_state, after_state, created_at
       FROM calendar_action_log WHERE id = $1`, [id]
  );
  return rows[0] || null;
}

async function undoCalendarAction(pool, { id, purgeDays, actor }) {
  const log = await getCalendarAction(pool, id);
  if (!log) throw calError(404, 'Запись истории не найдена');
  const before = (Array.isArray(log.before_state) ? log.before_state : []).filter(x => x && x.id).map(normalizeHistorySnapshot);
  const after = (Array.isArray(log.after_state) ? log.after_state : []).filter(x => x && x.id).map(normalizeHistorySnapshot);
  if (!before.length && !after.length) throw calError(409, 'Отмена недоступна для этого действия');
  const beforeMap = new Map(before.map(x => [x.id, x]));
  const hardRemove = log.action === 'undone' && !before.length && after.length > 0;
  const days = Number.isInteger(purgeDays) && purgeDays >= 1 ? purgeDays : 30;
  return withCalendarTransaction(pool, async client => {
    for (const snap of after) {
      if (beforeMap.has(snap.id)) continue;
      if (hardRemove) {
        await client.query('DELETE FROM calendar_events WHERE id = $1', [snap.id]);
        continue;
      }
      const { rowCount } = await client.query(
        `UPDATE calendar_events
            SET deleted_at = now(), purge_at = now() + make_interval(days => $2::int), updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL`, [snap.id, days]
      );
      if (!rowCount) throw calError(409, 'Состояние календаря изменилось, отмена недоступна');
    }
    for (const snap of beforeMap.values()) {
      const okUser = await client.query('SELECT 1 FROM users WHERE id = $1', [snap.user_id]);
      if (!okUser.rowCount) throw calError(409, 'Пользователь события удалён — отмена недоступна');
      const values = [
        snap.user_id, snap.is_common, snap.title, snap.notes, snap.location,
        snap.color, snap.starts_at, snap.ends_at, snap.all_day,
        snap.repeat_rule, snap.repeat_until, snap.reminder_minutes,
        snap.deleted_at, snap.purge_at, snap.created_at || new Date().toISOString(),
        snap.updated_at || new Date().toISOString(), snap.id,
      ];
      const exists = await client.query('SELECT 1 FROM calendar_events WHERE id = $1', [snap.id]);
      if (exists.rowCount) {
        const { rowCount } = await client.query(
          `UPDATE calendar_events SET user_id=$1, is_common=$2, title=$3, notes=$4, location=$5, color=$6,
             starts_at=$7, ends_at=$8, all_day=$9, repeat_rule=$10, repeat_until=$11, reminder_minutes=$12,
             deleted_at=$13, purge_at=$14, created_at=$15, updated_at=$16 WHERE id=$17`, values
        );
        if (!rowCount) throw calError(409, 'Состояние календаря изменилось, отмена недоступна');
      } else {
        await client.query(
          `INSERT INTO calendar_events (id, user_id, is_common, title, notes, location, color, starts_at, ends_at,
             all_day, repeat_rule, repeat_until, reminder_minutes, deleted_at, purge_at, created_at, updated_at)
           VALUES ($17,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, values
        );
        await client.query(`SELECT setval(pg_get_serial_sequence('calendar_events', 'id'), GREATEST((SELECT MAX(id) FROM calendar_events), 1))`);
      }
    }
    await recordCalendarAction(client, {
      action: 'undone', actor, before: log.after_state, after: log.before_state,
    });
    return true;
  });
}

async function listCalendarEvents(pool, { userId, isAdmin, targetUser, fromIso, toIso, tz }) {
  const params = [fromIso, toIso];
  let ownerClause = '';
  const ownerId = targetUser ? targetUser.id : (isAdmin ? null : userId);
  if (ownerId != null) {
    params.push(ownerId);
    ownerClause = ` AND (e.is_common OR e.user_id = $${params.length})`;
  }
  const bound = bindTz(`
    SELECT e.id, e.user_id, e.is_common, COALESCE(NULLIF(u.name, ''), u.username) AS user_name, e.title, e.notes, e.location, e.color, e.all_day,
           e.repeat_rule, e.repeat_until, e.reminder_minutes,
           e.starts_at AS series_start, e.ends_at AS series_end,
           occ.occ_start, occ.occ_end
    FROM calendar_events e
    LEFT JOIN users u ON u.id = e.user_id
    CROSS JOIN LATERAL (
      SELECT s.local_start AT TIME ZONE $TZ$ AS occ_start,
             (s.local_start + (e.ends_at - e.starts_at)) AT TIME ZONE $TZ$ AS occ_end
      FROM (
        SELECT g AS local_start
        FROM generate_series(
          (e.starts_at AT TIME ZONE $TZ$),
          (($2::date + 1)::timestamp),
          CASE e.repeat_rule
            WHEN 'daily' THEN interval '1 day'
            WHEN 'weekly' THEN interval '1 week'
            WHEN 'monthly' THEN interval '1 month'
            WHEN 'yearly' THEN interval '1 year'
          END
        ) AS g
        WHERE e.repeat_rule <> 'none'
      ) s
      WHERE (e.repeat_until IS NULL OR s.local_start::date <= e.repeat_until)
      UNION ALL
      SELECT e.starts_at, e.ends_at
      WHERE e.repeat_rule = 'none'
    ) occ
    WHERE e.deleted_at IS NULL${ownerClause}
      AND occ.occ_end >= ($1::date::timestamp AT TIME ZONE $TZ$)
      AND occ.occ_start < (($2::date + 1)::timestamp AT TIME ZONE $TZ$)
    ORDER BY occ.occ_start, e.id
  `, params, tz);
  const { rows } = await pool.query(bound.sql, bound.params);
  return rows.map(r => ({
    id: r.id,
    user_id: r.user_id,
    user_name: r.user_name || null,
    is_common: r.is_common === true,
    title: r.title,
    notes: r.notes,
    location: r.location,
    color: r.color,
    all_day: r.all_day,
    repeat_rule: r.repeat_rule,
    repeat_until: r.repeat_until ? String(r.repeat_until).slice(0, 10) : null,
    reminder_minutes: r.reminder_minutes || [],
    starts_at: r.series_start,
    ends_at: r.series_end,
    occurrence_start: r.occ_start,
    occurrence_end: r.occ_end,
    is_recurring: r.repeat_rule !== 'none',
  }));
}

function eventOwnerClause(params, { userId, isAdmin }) {
  let clause = '';
  if (!isAdmin) {
    params.push(userId);
    clause += ` AND user_id = $${params.length} AND NOT is_common`;
  }
  return clause;
}

async function createCalendarEvents(pool, { userId, actor, audience, data, tz }) {
  const f = validateCalendarEvent({ ...data, is_common: audience.isCommon }, tz);
  const owners = audience.isCommon || !audience.users.length
    ? [userId]
    : audience.users.map(u => u.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const items = [];
    for (const ownerId of owners) {
      const { rows } = await client.query(
        `INSERT INTO calendar_events
           (user_id, is_common, title, notes, location, color, starts_at, ends_at, all_day, repeat_rule, repeat_until, reminder_minutes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         RETURNING *`,
        [ownerId, f.is_common, f.title, f.notes, f.location, f.color, f.starts_at, f.ends_at, f.all_day, f.repeat_rule, f.repeat_until, f.reminder_minutes]
      );
      items.push(rows[0]);
    }
    await recordCalendarAction(client, { action: 'created', actor, before: [], after: items });
    await client.query('COMMIT');
    return items;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function updateCalendarEvent(pool, { userId, actor, audience, id, data, tz }) {
  const f = validateCalendarEvent({ ...data, is_common: audience.isCommon }, tz);
  return withCalendarTransaction(pool, async client => {
    const before = await loadCalendarEventForActor(client, { userId, isAdmin: audience.isAdmin, id });
    const params = [];
    const sets = [];
    const targetUser = audience.users[0];
    if (targetUser && audience.isAdmin) {
      params.push(targetUser.id);
      sets.push(`user_id = $${params.length}`);
    }
    for (const [column, value] of Object.entries(f)) {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    }
    params.push(id);
    const where = `id = $${params.length} AND deleted_at IS NULL` + eventOwnerClause(params, { userId, isAdmin: audience.isAdmin });
    const { rows } = await client.query(
      `UPDATE calendar_events SET ${sets.join(', ')}, updated_at = now() WHERE ${where} RETURNING *`,
      params
    );
    if (!rows.length) throw calError(404, 'Событие не найдено');
    await recordCalendarAction(client, { action: 'updated', actor, before: [before], after: rows[0] });
    return rows[0];
  });
}

async function softDeleteCalendarEvent(pool, { userId, actor, isAdmin, id, purgeDays }) {
  const days = Number.isInteger(purgeDays) && purgeDays >= 1 ? purgeDays : 30;
  return withCalendarTransaction(pool, async client => {
    const before = await loadCalendarEventForActor(client, { userId, isAdmin, id });
    const params = [id];
    params.push(days);
    const dayIdx = params.length;
    const where = `id = $1 AND deleted_at IS NULL` + eventOwnerClause(params, { userId, isAdmin });
    const { rowCount } = await client.query(
      `UPDATE calendar_events
          SET deleted_at = now(), purge_at = now() + make_interval(days => $${dayIdx}::int), updated_at = now()
        WHERE ${where}`,
      params
    );
    if (!rowCount) throw calError(404, 'Событие не найдено или уже удалено');
    const after = await loadCalendarEventForActor(client, { userId, isAdmin, id });
    await recordCalendarAction(client, { action: 'deleted', actor, before: [before], after: [after] });
    return true;
  });
}

async function restoreCalendarEvent(pool, { userId, actor, isAdmin, id }) {
  return withCalendarTransaction(pool, async client => {
    const before = await loadCalendarEventForActor(client, { userId, isAdmin, id });
    const params = [id];
    const where = `id = $1 AND deleted_at IS NOT NULL` + eventOwnerClause(params, { userId, isAdmin });
    const { rowCount } = await client.query(
      `UPDATE calendar_events SET deleted_at = NULL, purge_at = NULL, updated_at = now() WHERE ${where}`,
      params
    );
    if (!rowCount) throw calError(404, 'Событие не найдено или не удалено');
    const after = await loadCalendarEventForActor(client, { userId, isAdmin, id });
    await recordCalendarAction(client, { action: 'restored', actor, before: [before], after: [after] });
    return true;
  });
}

async function deleteCalendarEventPermanent(pool, { userId, actor, isAdmin, id }) {
  return withCalendarTransaction(pool, async client => {
    const before = await loadCalendarEventForActor(client, { userId, isAdmin, id });
    const params = [id];
    const where = `id = $1 AND deleted_at IS NOT NULL` + eventOwnerClause(params, { userId, isAdmin });
    const { rowCount } = await client.query(`DELETE FROM calendar_events WHERE ${where}`, params);
    if (!rowCount) throw calError(404, 'Событие не найдено');
    await recordCalendarAction(client, { action: 'permanent_deleted', actor, before: [before], after: [] });
    return true;
  });
}

function branchClause(expr, admin, branchIds, params) {
  if (admin) return '';
  if (!branchIds || !branchIds.length) return ' AND 1 = 0';
  const idx = params.length + 1;
  params.push(branchIds);
  return ` AND ${expr} = ANY($${idx}::int[])`;
}

async function listWorkspaceSources(pool, { admin, branchIds, fromIso, toIso, tz }) {
  const out = [];
  const groupParams = [fromIso, toIso];
  const groupWhere = branchClause('g.branch_id', admin, branchIds, groupParams);
  const groupsQuery = `
    SELECT g.id, g.name, g.day_of_week, g.branch_id, b.color AS branch_color,
           ((d.day)::date + g.time_start) AT TIME ZONE $${groupParams.length + 1} AS starts_at,
           ((d.day)::date + g.time_end) AT TIME ZONE $${groupParams.length + 1} AS ends_at
    FROM groups g
    LEFT JOIN branches b ON b.id = g.branch_id
    CROSS JOIN generate_series($1::date, $2::date, interval '1 day') AS d(day)
    WHERE g.deleted_at IS NULL AND g.hidden = false
      AND g.day_of_week IS NOT NULL AND g.time_start IS NOT NULL AND g.time_end IS NOT NULL
      AND g.day_of_week = EXTRACT(DOW FROM d.day)::int${groupWhere}
    ORDER BY starts_at, g.name`;
  groupParams.push(tz);

  const reportParams = [fromIso, toIso];
  const reportWhere = branchClause('COALESCE(lr.branch_id, g.branch_id)', admin, branchIds, reportParams);
  const reportsQuery = `
    SELECT lr.id, lr.topic, g.name AS group_name,
           (lr.lesson_date::timestamp + COALESCE(lr.lesson_time, time '00:00')) AT TIME ZONE $${reportParams.length + 1} AS starts_at,
           CASE WHEN lr.lesson_time IS NULL
                THEN (lr.lesson_date::timestamp + interval '23 hours 59 minutes') AT TIME ZONE $${reportParams.length + 1}
                ELSE (lr.lesson_date::timestamp + lr.lesson_time + interval '1 hour') AT TIME ZONE $${reportParams.length + 1}
           END AS ends_at,
           (lr.lesson_time IS NULL) AS all_day
    FROM lesson_reports lr
    LEFT JOIN groups g ON g.id = lr.group_id
    WHERE lr.lesson_date BETWEEN $1::date AND $2::date${reportWhere}
    ORDER BY starts_at`;
  reportParams.push(tz);

  const [groupsRes, reportsRes, digestsRes] = await Promise.all([
    pool.query(groupsQuery, groupParams),
    pool.query(reportsQuery, reportParams),
    pool.query(
      `SELECT d.id, d.title, COALESCE(d.post_at, d.published_at) AS starts_at,
              COALESCE(d.post_at, d.published_at) + interval '30 minutes' AS ends_at
         FROM digests d
        WHERE d.deleted_at IS NULL AND d.published_at IS NOT NULL
          AND (d.hide_at IS NULL OR d.hide_at > now())
          AND COALESCE(d.post_at, d.published_at) >= ($1::date::timestamp AT TIME ZONE $3)
          AND COALESCE(d.post_at, d.published_at) < (($2::date + 1)::timestamp AT TIME ZONE $3)
        ORDER BY starts_at`,
      [fromIso, toIso, tz]
    ),
  ]);

  const meta = CALENDAR_SOURCE_META;
  out.push({
    id: 'groups',
    label: meta.groups.label,
    color: meta.groups.color,
    items: groupsRes.rows.map(r => ({
      id: `groups:${r.id}:${String(r.starts_at).slice(0, 10)}`,
      source: 'groups',
      title: r.name,
      starts_at: r.starts_at,
      ends_at: r.ends_at,
      all_day: false,
      link: meta.groups.link,
      group_id: r.id,
      branch_id: r.branch_id,
      branch_color: r.branch_color,
    })),
  });
  out.push({
    id: 'lesson_reports',
    label: meta.lesson_reports.label,
    color: meta.lesson_reports.color,
    items: reportsRes.rows.map(r => ({
      id: `lesson_reports:${r.id}`,
      source: 'lesson_reports',
      title: r.topic ? `${r.group_name || 'Занятие'}: ${r.topic}` : `Отчёт: ${r.group_name || 'Занятие'}`,
      subtitle: r.group_name || '',
      starts_at: r.starts_at,
      ends_at: r.ends_at,
      all_day: r.all_day === true,
      link: meta.lesson_reports.link,
    })),
  });
  out.push({
    id: 'digests',
    label: meta.digests.label,
    color: meta.digests.color,
    items: digestsRes.rows.map(r => ({
      id: `digests:${r.id}`,
      source: 'digests',
      title: r.title,
      starts_at: r.starts_at,
      ends_at: r.ends_at,
      all_day: false,
      link: meta.digests.link,
    })),
  });
  return out;
}

async function listDueCalendarReminders(pool, { fromIso, toIso, tz }) {
  const bound = bindTz(`
    WITH occurrences AS (
      SELECT e.id AS event_id, e.user_id, e.is_common, e.title, e.location,
             s.occ_start,
             e.reminder_minutes
      FROM calendar_events e
      CROSS JOIN LATERAL (
        SELECT g.local_start AT TIME ZONE $TZ$ AS occ_start
        FROM (
          SELECT gs AS local_start
          FROM generate_series(
            (e.starts_at AT TIME ZONE $TZ$),
            (($2::timestamptz AT TIME ZONE $TZ$) + interval '1 day')::timestamp,
            CASE e.repeat_rule
              WHEN 'daily' THEN interval '1 day'
              WHEN 'weekly' THEN interval '1 week'
              WHEN 'monthly' THEN interval '1 month'
              WHEN 'yearly' THEN interval '1 year'
            END
          ) AS gs
          WHERE e.repeat_rule <> 'none'
        ) g
        WHERE e.repeat_until IS NULL OR g.local_start::date <= e.repeat_until
        UNION ALL
        SELECT e.starts_at AS occ_start WHERE e.repeat_rule = 'none'
      ) s
      WHERE e.deleted_at IS NULL AND cardinality(e.reminder_minutes) > 0
    )
    SELECT o.event_id, r.user_id, o.title, o.location, o.occ_start, m.minutes AS reminder_minutes
    FROM occurrences o
    CROSS JOIN LATERAL unnest(o.reminder_minutes) AS m(minutes)
    CROSS JOIN LATERAL (
      SELECT o.user_id AS user_id WHERE NOT o.is_common
      UNION ALL
      SELECT u.id FROM users u WHERE o.is_common AND u.is_active IS NOT FALSE
    ) r
    WHERE o.occ_start - (m.minutes || ' minutes')::interval BETWEEN $1::timestamptz AND $2::timestamptz
      AND EXISTS (SELECT 1 FROM users u WHERE u.id = r.user_id AND u.is_active IS NOT FALSE)
      AND NOT EXISTS (
        SELECT 1 FROM calendar_reminder_sent s
        WHERE s.event_id = o.event_id AND s.user_id = r.user_id
          AND s.occurrence_at = o.occ_start AND s.minutes = m.minutes
      )
    ORDER BY o.occ_start, r.user_id, m.minutes
  `, [fromIso, toIso], tz);
  const { rows } = await pool.query(bound.sql, bound.params);
  return rows.map(r => ({
    event_id: r.event_id,
    user_id: r.user_id,
    title: r.title,
    location: r.location || '',
    occurrence_at: r.occ_start,
    minutes: r.reminder_minutes,
  }));
}

function reminderTime(instant, tz) {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz || 'UTC', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(instant));
  } catch {
    return String(instant).slice(11, 16);
  }
}

async function sendDueCalendarReminders(pool, { notify, tz, now, lookbackMs }) {
  if (typeof notify !== 'function') return { scanned: 0, sent: 0 };
  const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const windowMs = Number.isFinite(lookbackMs) ? lookbackMs : CALENDAR_REMINDER_LOOKBACK_MS;
  const fromIso = new Date(at.getTime() - windowMs).toISOString();
  const toIso = at.toISOString();
  const due = await listDueCalendarReminders(pool, { fromIso, toIso, tz: tz || 'UTC' });
  let sent = 0;
  for (const item of due) {
    const { rows } = await pool.query(
      `INSERT INTO calendar_reminder_sent (event_id, user_id, occurrence_at, minutes)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
      [item.event_id, item.user_id, item.occurrence_at, item.minutes]
    );
    if (!rows.length) continue;
    const time = reminderTime(item.occurrence_at, tz);
    const place = item.location ? ` · ${item.location}` : '';
    try {
      await notify({
        type: 'calendar.reminder',
        title: `Напоминание: ${item.title}`,
        body: `Начало в ${time}${place}`,
        link: 'calendar.html',
        target: { event_id: item.event_id, occurrence_at: item.occurrence_at, minutes: item.minutes },
        userId: item.user_id,
        adminOnly: false,
      });
      sent += 1;
    } catch (e) {
      console.error('Calendar reminder notify:', e.message);
      try {
        await pool.query('DELETE FROM calendar_reminder_sent WHERE id = $1', [rows[0].id]);
      } catch (cleanupError) {
        console.error('Calendar reminder dedup cleanup:', cleanupError.message);
      }
    }
  }
  await pool.query(`DELETE FROM calendar_reminder_sent WHERE sent_at < now() - ($1 || ' days')::interval`, [String(CALENDAR_REMINDER_KEEP_DAYS)]);
  return { scanned: due.length, sent };
}

function createCalendarReminderWorker({ pool, notify, timezone }) {
  let timer = null;
  let stopped = false;
  async function tick() {
    if (stopped) return;
    try {
      const tz = await (timezone || (() => 'UTC'))();
      const result = await sendDueCalendarReminders(pool, { notify, tz });
      if (result.sent) console.log(`Calendar reminders sent: ${result.sent} (of ${result.scanned} due)`);
    } catch (e) {
      console.error('Calendar reminder tick:', e.message);
    }
    if (!stopped) timer = setTimeout(tick, CALENDAR_REMINDER_INTERVAL_MS);
  }
  function start() { stopped = false; tick(); }
  function stop() { stopped = true; if (timer) { clearTimeout(timer); timer = null; } }
  function getInfo() {
    return { interval_ms: CALENDAR_REMINDER_INTERVAL_MS, lookback_ms: CALENDAR_REMINDER_LOOKBACK_MS, stopped };
  }
  return { start, stop, getInfo };
}

async function purgeCalendarEvents(pool) {
  const r = await pool.query('DELETE FROM calendar_events WHERE purge_at IS NOT NULL AND purge_at <= now()');
  return r.rowCount;
}

module.exports = {
  CALENDAR_COLORS,
  purgeCalendarEvents,
  CALENDAR_COLOR_HEX,
  CALENDAR_REPEAT,
  CALENDAR_REMINDERS,
  CALENDAR_SOURCES,
  CALENDAR_TITLE_MAX,
  CALENDAR_NOTES_MAX,
  CALENDAR_LOCATION_MAX,
  CALENDAR_RANGE_MAX_DAYS,
  CALENDAR_WEEK_START_DEFAULT,
  CALENDAR_DAY_START_DEFAULT,
  CALENDAR_DAY_END_DEFAULT,
  ensureCalendarEventsTable,
  listDueCalendarReminders,
  sendDueCalendarReminders,
  createCalendarReminderWorker,
  normalizeCalendarRange,
  normalizeCalendarWeekStart,
  normalizeCalendarDayTime,
  calendarDayRange,
  validateCalendarEvent,
  resolveCalendarUser,
  calendarTarget,
  calendarAudience,
  listCalendarAssignableUsers,
  listCalendarEvents,
  createCalendarEvents,
  updateCalendarEvent,
  softDeleteCalendarEvent,
  restoreCalendarEvent,
  deleteCalendarEventPermanent,
  listCalendarActions,
  getCalendarAction,
  undoCalendarAction,
  listWorkspaceSources,
};
