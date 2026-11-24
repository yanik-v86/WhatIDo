'use strict';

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
const CALENDAR_RANGE_MAX_DAYS = 62;
const CALENDAR_MAX_DURATION_MS = 31 * 24 * 60 * 60 * 1000;
const CALENDAR_SOURCES = ['groups', 'lesson_reports', 'digests'];
const CALENDAR_SOURCE_META = {
  groups: { label: 'Занятия групп', color: 'green', link: 'groups.html' },
  lesson_reports: { label: 'Отчёты о занятиях', color: 'purple', link: 'lessons.html' },
  digests: { label: 'Дайджест', color: 'orange', link: 'digest.html' },
};

function calError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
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
    all_day: allDay,
    starts_at: startsAt,
    ends_at: endsAt,
    repeat_rule: repeatRule,
    repeat_until: repeatUntil,
    reminder_minutes: normalizeReminders(data.reminder_minutes),
  };
}

function bindTz(sql, params, tz) {
  if (!sql.includes('$TZ$')) return { sql, params };
  params.push(tz);
  return { sql: sql.replace(/\$TZ\$/g, '$' + params.length), params };
}

async function ensureCalendarEventsTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS calendar_events (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_events_user_start ON calendar_events(user_id, starts_at) WHERE deleted_at IS NULL');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_calendar_events_purge ON calendar_events(purge_at) WHERE purge_at IS NOT NULL');
}

async function listCalendarEvents(pool, { userId, fromIso, toIso, tz }) {
  const params = [userId, fromIso, toIso];
  const bound = bindTz(`
    SELECT e.id, e.title, e.notes, e.location, e.color, e.all_day,
           e.repeat_rule, e.repeat_until, e.reminder_minutes,
           e.starts_at AS series_start, e.ends_at AS series_end,
           occ.occ_start, occ.occ_end
    FROM calendar_events e
    CROSS JOIN LATERAL (
      SELECT s.local_start AT TIME ZONE $TZ$ AS occ_start,
             (s.local_start + (e.ends_at - e.starts_at)) AT TIME ZONE $TZ$ AS occ_end
      FROM (
        SELECT g AS local_start
        FROM generate_series(
          (e.starts_at AT TIME ZONE $TZ$),
          (($3::date + 1)::timestamp),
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
    WHERE e.user_id = $1
      AND e.deleted_at IS NULL
      AND occ.occ_end >= ($2::date::timestamp AT TIME ZONE $TZ$)
      AND occ.occ_start < (($3::date + 1)::timestamp AT TIME ZONE $TZ$)
    ORDER BY occ.occ_start, e.id
  `, params, tz);
  const { rows } = await pool.query(bound.sql, bound.params);
  return rows.map(r => ({
    id: r.id,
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

async function createCalendarEvent(pool, { userId, data, tz }) {
  const f = validateCalendarEvent(data, tz);
  const { rows } = await pool.query(
    `INSERT INTO calendar_events
       (user_id, title, notes, location, color, starts_at, ends_at, all_day, repeat_rule, repeat_until, reminder_minutes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [userId, f.title, f.notes, f.location, f.color, f.starts_at, f.ends_at, f.all_day, f.repeat_rule, f.repeat_until, f.reminder_minutes]
  );
  return rows[0];
}

async function updateCalendarEvent(pool, { userId, id, data, tz }) {
  const f = validateCalendarEvent(data, tz);
  const { rows } = await pool.query(
    `UPDATE calendar_events
        SET title = $3, notes = $4, location = $5, color = $6, starts_at = $7, ends_at = $8,
            all_day = $9, repeat_rule = $10, repeat_until = $11, reminder_minutes = $12, updated_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
      RETURNING *`,
    [id, userId, f.title, f.notes, f.location, f.color, f.starts_at, f.ends_at, f.all_day, f.repeat_rule, f.repeat_until, f.reminder_minutes]
  );
  if (!rows.length) throw calError(404, 'Событие не найдено');
  return rows[0];
}

async function softDeleteCalendarEvent(pool, { userId, id, purgeDays }) {
  const days = Number.isInteger(purgeDays) && purgeDays >= 1 ? purgeDays : 30;
  const { rowCount } = await pool.query(
    `UPDATE calendar_events
        SET deleted_at = now(), purge_at = now() + make_interval(days => $3::int), updated_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [id, userId, days]
  );
  if (!rowCount) throw calError(404, 'Событие не найдено или уже удалено');
  return true;
}

async function restoreCalendarEvent(pool, { userId, id }) {
  const { rowCount } = await pool.query(
    `UPDATE calendar_events
        SET deleted_at = NULL, purge_at = NULL, updated_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL`,
    [id, userId]
  );
  if (!rowCount) throw calError(404, 'Событие не найдено или не удалено');
  return true;
}

async function deleteCalendarEventPermanent(pool, { userId, id }) {
  const { rowCount } = await pool.query(
    'DELETE FROM calendar_events WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL',
    [id, userId]
  );
  if (!rowCount) throw calError(404, 'Событие не найдено');
  return true;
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
    SELECT g.id, g.name, g.day_of_week,
           ((d.day)::date + g.time_start) AT TIME ZONE $${groupParams.length + 1} AS starts_at,
           ((d.day)::date + g.time_end) AT TIME ZONE $${groupParams.length + 1} AS ends_at
    FROM groups g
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

module.exports = {
  CALENDAR_COLORS,
  CALENDAR_COLOR_HEX,
  CALENDAR_REPEAT,
  CALENDAR_REMINDERS,
  CALENDAR_SOURCES,
  CALENDAR_TITLE_MAX,
  CALENDAR_NOTES_MAX,
  CALENDAR_LOCATION_MAX,
  CALENDAR_RANGE_MAX_DAYS,
  ensureCalendarEventsTable,
  normalizeCalendarRange,
  validateCalendarEvent,
  listCalendarEvents,
  createCalendarEvent,
  updateCalendarEvent,
  softDeleteCalendarEvent,
  restoreCalendarEvent,
  deleteCalendarEventPermanent,
  listWorkspaceSources,
};
