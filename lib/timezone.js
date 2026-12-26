'use strict';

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

async function appTodayIso(pool, getSetting) {
  const tz = await appTimezone(getSetting);
  const { rows } = await pool.query('SELECT to_char(now() AT TIME ZONE $1, \'YYYY-MM-DD\') AS d', [tz]);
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

function createTimezoneService({ pool, getSetting }) {
  return {
    appTimezone: () => appTimezone(getSetting),
    appTodayIso: () => appTodayIso(pool, getSetting),
    appHour12: () => appHour12(getSetting),
  };
}

module.exports = {
  DEFAULT_TIMEZONE,
  validTimezone,
  appTimezone,
  appTodayIso,
  appHour12,
  tzDayStart,
  tzDayEnd,
  tzWall,
  bindTz,
  createTimezoneService,
};
