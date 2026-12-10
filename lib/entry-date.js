'use strict';

const ENTRY_DATE_MIN_ISO = '2000-01-01T00:00:00.000Z';
const ENTRY_DATE_FUTURE_MS = 24 * 60 * 60 * 1000;

function normalizeEntryDate(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Дата не указана');
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) throw new Error('Некорректная дата');
  if (ts < Date.parse(ENTRY_DATE_MIN_ISO)) throw new Error('Дата не может быть раньше 2000 года');
  if (ts > Date.now() + ENTRY_DATE_FUTURE_MS) throw new Error('Дата не может быть в будущем');
  return new Date(ts).toISOString();
}

async function entryCreatedAt(pool, id) {
  const { rows } = await pool.query('SELECT id, created_at FROM entries WHERE id = $1', [id]);
  return rows[0] || null;
}

async function updateEntryDate(pool, id, value) {
  const iso = normalizeEntryDate(value);
  const { rows } = await pool.query(
    'UPDATE entries SET created_at = $1 WHERE id = $2 RETURNING id, created_at',
    [iso, id]
  );
  return rows[0] || null;
}

module.exports = { normalizeEntryDate, entryCreatedAt, updateEntryDate };
