'use strict';

const MODULE_DESCRIPTION_MAX = 2000;
const RATING_MIN = 1;
const RATING_MAX = 10;

function normalizeModuleDescription(v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new Error('Описание должно быть строкой');
  const s = v.trim();
  if (s.length > MODULE_DESCRIPTION_MAX) throw new Error(`Описание — не длиннее ${MODULE_DESCRIPTION_MAX} символов`);
  return s;
}

async function moduleOverview(pool, id, opts = {}) {
  const zone = typeof opts.tz === 'string' && opts.tz ? opts.tz : 'UTC';
  const { rows } = await pool.query(
    `SELECT m.*, count(e.id)::int AS entries_count,
            round((avg(e.rating) FILTER (WHERE e.rating IS NOT NULL AND e.deleted_at IS NULL))::numeric, 1)::float AS rating_avg,
            (count(e.rating) FILTER (WHERE e.deleted_at IS NULL))::int AS rating_count
       FROM modules m
       LEFT JOIN entries e ON e.module_id = m.id
      WHERE m.id = $1
      GROUP BY m.id`,
    [id]
  );
  if (!rows.length) return null;
  const { rows: distRows } = await pool.query(
    `SELECT rating, count(*)::int AS count
       FROM entries
      WHERE module_id = $1 AND rating IS NOT NULL AND deleted_at IS NULL
      GROUP BY rating`,
    [id]
  );
  const byRating = new Map(distRows.map(r => [Number(r.rating), Number(r.count)]));
  const distribution = [];
  for (let rating = RATING_MIN; rating <= RATING_MAX; rating += 1) {
    distribution.push({ rating, count: byRating.get(rating) || 0 });
  }
  const totalRated = distribution.reduce((sum, x) => sum + x.count, 0);
  const { rows: monthRows } = await pool.query(
    `SELECT to_char(gs.mon, 'YYYY-MM') AS ym, count(e.id)::int AS count
       FROM generate_series(
         date_trunc('month', (now() AT TIME ZONE $2)) - interval '5 months',
         date_trunc('month', (now() AT TIME ZONE $2)),
         interval '1 month'
       ) AS gs(mon)
       LEFT JOIN entries e
         ON e.module_id = $1
        AND e.deleted_at IS NULL
        AND e.created_at >= (gs.mon AT TIME ZONE $2)
        AND e.created_at < ((gs.mon + interval '1 month') AT TIME ZONE $2)
      GROUP BY gs.mon
      ORDER BY gs.mon`,
    [id, zone]
  );
  return { module: rows[0], distribution, total_rated: totalRated, months: monthRows };
}

async function ensureModulesTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS modules (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL UNIQUE,
    description TEXT,
    lessons_count INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    has_attachments BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true');
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT false');
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255)');
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS description TEXT');
  await pool.query('ALTER TABLE entries ADD COLUMN IF NOT EXISTS module_id INT REFERENCES modules(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE entries ADD COLUMN IF NOT EXISTS rating SMALLINT');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_entries_module_id ON entries(module_id)');
}

module.exports = {
  MODULE_DESCRIPTION_MAX,
  RATING_MIN,
  RATING_MAX,
  normalizeModuleDescription,
  moduleOverview,
  ensureModulesTable,
};
