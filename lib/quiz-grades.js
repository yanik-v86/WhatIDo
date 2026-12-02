const GRADE_NAME_MAX = 200;
const GRADE_DESC_MAX = 2000;
const GRADE_LABEL_MAX = 200;
const GRADE_RANGES_MAX = 30;
const GRADE_SCORE_MAX = 100000;
const GRADE_IMAGES_LIMIT = 300;

function gradeError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function gradeText(v, max, label, required) {
  if (v === undefined || v === null) {
    if (required) throw gradeError(400, `${label}: обязательное поле`);
    return '';
  }
  if (typeof v !== 'string') throw gradeError(400, `${label}: неверный текст`);
  const s = v.trim();
  if (required && !s) throw gradeError(400, `${label}: обязательное поле`);
  if (s.length > max) throw gradeError(400, `${label}: максимум ${max} символов`);
  return s;
}

function gradeScore(v, label) {
  if (v === undefined || v === null || v === '') throw gradeError(400, `${label}: обязательное поле`);
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > GRADE_SCORE_MAX) throw gradeError(400, `Неверное значение: ${label}`);
  return Math.round(n * 100) / 100;
}

function gradeImagePath(v, label) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\/uploads\/[\w,.()-]+$/.test(v)) throw gradeError(400, `${label}: неверный путь к картинке`);
  return v;
}

function normalizeRanges(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > GRADE_RANGES_MAX) throw gradeError(400, `Диапазонов не больше ${GRADE_RANGES_MAX}`);
  return list.map((raw, i) => {
    const label = `Диапазон ${i + 1}`;
    if (!raw || typeof raw !== 'object') throw gradeError(400, `${label}: неверные данные`);
    const min = gradeScore(raw.min_score, `${label}: мин. балл`);
    const max = gradeScore(raw.max_score, `${label}: макс. балл`);
    if (max < min) throw gradeError(400, `${label}: макс. балл меньше минимального`);
    return {
      min_score: min,
      max_score: max,
      label: gradeText(raw.label, GRADE_LABEL_MAX, `${label}: результат`, true),
      image_path: gradeImagePath(raw.image_path, label),
    };
  });
}

function normalizeScale(body) {
  const name = gradeText(body.name, GRADE_NAME_MAX, 'Название', true);
  const description = gradeText(body.description, GRADE_DESC_MAX, 'Описание', false) || null;
  const rawSort = body.sort_order;
  const sortOrder = rawSort === undefined || rawSort === null || rawSort === '' ? 0 : Number(rawSort);
  if (!Number.isFinite(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    throw gradeError(400, 'Неверное значение: порядок сортировки');
  }
  const ranges = normalizeRanges(body.ranges);
  if (!ranges.length) throw gradeError(400, 'Добавьте хотя бы один диапазон баллов');
  return { name, description, sort_order: Math.trunc(sortOrder), ranges };
}

function rangeToJson(row) {
  return {
    id: row.id,
    min_score: Number(row.min_score),
    max_score: Number(row.max_score),
    label: row.label,
    image_path: row.image_path || null,
  };
}

function scaleToJson(row, ranges) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || null,
    sort_order: row.sort_order,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ranges: ranges || [],
  };
}

async function ensureQuizGradeTables(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS quiz_grade_scales (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL DEFAULT '',
    description TEXT,
    sort_order INT NOT NULL DEFAULT 0,
    created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS quiz_grade_ranges (
    id SERIAL PRIMARY KEY,
    scale_id INT NOT NULL REFERENCES quiz_grade_scales(id) ON DELETE CASCADE,
    min_score NUMERIC(8,2) NOT NULL DEFAULT 0,
    max_score NUMERIC(8,2) NOT NULL DEFAULT 0,
    label VARCHAR(200) NOT NULL DEFAULT '',
    image_path TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_quiz_grade_ranges_scale ON quiz_grade_ranges(scale_id)');
}

async function listGradeScales(pool) {
  const { rows: scales } = await pool.query(
    'SELECT * FROM quiz_grade_scales ORDER BY sort_order ASC, id ASC'
  );
  if (!scales.length) return [];
  const { rows: ranges } = await pool.query(
    'SELECT * FROM quiz_grade_ranges ORDER BY scale_id ASC, min_score ASC, id ASC'
  );
  const map = new Map();
  for (const r of ranges) {
    if (!map.has(r.scale_id)) map.set(r.scale_id, []);
    map.get(r.scale_id).push(rangeToJson(r));
  }
  return scales.map(s => scaleToJson(s, map.get(s.id) || []));
}

async function getGradeScale(pool, id) {
  const { rows } = await pool.query('SELECT * FROM quiz_grade_scales WHERE id = $1', [id]);
  if (!rows.length) throw gradeError(404, 'Критерий оценки не найден');
  const { rows: ranges } = await pool.query(
    'SELECT * FROM quiz_grade_ranges WHERE scale_id = $1 ORDER BY min_score ASC, id ASC',
    [id]
  );
  return scaleToJson(rows[0], ranges.map(rangeToJson));
}

async function assertUniqueName(client, name, excludeId) {
  const { rows } = await client.query(
    'SELECT id FROM quiz_grade_scales WHERE lower(name) = lower($1) AND id <> $2 LIMIT 1',
    [name, excludeId || 0]
  );
  if (rows.length) throw gradeError(400, 'Критерий с таким названием уже есть');
}

async function insertRanges(client, scaleId, ranges) {
  for (const r of ranges) {
    await client.query(
      `INSERT INTO quiz_grade_ranges (scale_id, min_score, max_score, label, image_path)
       VALUES ($1,$2,$3,$4,$5)`,
      [scaleId, r.min_score, r.max_score, r.label, r.image_path]
    );
  }
}

async function unusedImages(client, candidates) {
  const list = [...new Set((candidates || []).filter(Boolean))];
  if (!list.length) return [];
  const { rows } = await client.query(
    'SELECT DISTINCT image_path FROM quiz_grade_ranges WHERE image_path = ANY($1::text[])',
    [list]
  );
  const used = new Set(rows.map(r => r.image_path));
  return list.filter(p => !used.has(p));
}

async function createGradeScale(pool, user, body = {}) {
  const data = normalizeScale(body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertUniqueName(client, data.name, 0);
    const { rows } = await client.query(
      'INSERT INTO quiz_grade_scales (name, description, sort_order, created_by) VALUES ($1,$2,$3,$4) RETURNING *',
      [data.name, data.description, data.sort_order, user.id]
    );
    await insertRanges(client, rows[0].id, data.ranges);
    await client.query('COMMIT');
    return { item: await getGradeScale(pool, rows[0].id) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function updateGradeScale(pool, id, body = {}) {
  const data = normalizeScale(body);
  const client = await pool.connect();
  let removed = [];
  try {
    await client.query('BEGIN');
    const { rows: existing } = await client.query('SELECT id FROM quiz_grade_scales WHERE id = $1', [id]);
    if (!existing.length) throw gradeError(404, 'Критерий оценки не найден');
    await assertUniqueName(client, data.name, id);
    const { rows: oldRanges } = await client.query(
      'SELECT image_path FROM quiz_grade_ranges WHERE scale_id = $1',
      [id]
    );
    await client.query(
      'UPDATE quiz_grade_scales SET name = $2, description = $3, sort_order = $4, updated_at = now() WHERE id = $1',
      [id, data.name, data.description, data.sort_order]
    );
    await client.query('DELETE FROM quiz_grade_ranges WHERE scale_id = $1', [id]);
    await insertRanges(client, id, data.ranges);
    removed = await unusedImages(client, oldRanges.map(r => r.image_path));
    await client.query('COMMIT');
    return { item: await getGradeScale(pool, id), removed };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function deleteGradeScale(pool, id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: existing } = await client.query('SELECT id FROM quiz_grade_scales WHERE id = $1', [id]);
    if (!existing.length) throw gradeError(404, 'Критерий оценки не найден');
    const { rows: oldRanges } = await client.query(
      'SELECT image_path FROM quiz_grade_ranges WHERE scale_id = $1',
      [id]
    );
    await client.query('DELETE FROM quiz_grade_scales WHERE id = $1', [id]);
    const removed = await unusedImages(client, oldRanges.map(r => r.image_path));
    await client.query('COMMIT');
    return { removed };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function gradeForScore(ranges, score) {
  const value = Number(score);
  if (!Number.isFinite(value)) return null;
  for (const r of ranges || []) {
    const min = Number(r.min_score);
    const max = Number(r.max_score);
    if (value >= min && value <= max) {
      return {
        label: r.label,
        image_path: r.image_path || null,
        min_score: min,
        max_score: max,
      };
    }
  }
  return null;
}

async function listGradeImages(pool, limit) {
  const max = Math.min(Math.max(Number(limit) || GRADE_IMAGES_LIMIT, 1), GRADE_IMAGES_LIMIT);
  const { rows } = await pool.query(
    `SELECT path FROM (
        SELECT path FROM doc_images
        UNION SELECT photo_path AS path FROM bookmarks WHERE photo_path IS NOT NULL
        UNION SELECT photo_path AS path FROM student_photos
        UNION SELECT photo_path AS path FROM group_photos
        UNION SELECT photo_path AS path FROM entry_photos
        UNION SELECT path FROM quiz_assets WHERE path ~* '\\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|jfif|ico)$'
        UNION SELECT image_path AS path FROM quiz_grade_ranges WHERE image_path IS NOT NULL
      ) t
      WHERE path LIKE '/uploads/%'
      ORDER BY path DESC
      LIMIT $1`,
    [max]
  );
  return rows.map(r => r.path);
}

module.exports = {
  GRADE_NAME_MAX,
  GRADE_LABEL_MAX,
  GRADE_RANGES_MAX,
  ensureQuizGradeTables,
  listGradeScales,
  getGradeScale,
  createGradeScale,
  updateGradeScale,
  deleteGradeScale,
  gradeForScore,
  listGradeImages,
};
