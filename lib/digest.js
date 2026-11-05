'use strict';

const DIGEST_TITLE_MAX = 200;
const DIGEST_BODY_MAX = 5000;
const DIGEST_IMAGE_MAX = 20;

function isSafeDigestPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/uploads/')) return false;
  const name = p.slice('/uploads/'.length);
  return name !== '' && !name.includes('/') && !name.includes('..') && /^[\w,.()-]+$/.test(name);
}

function ensureDigestTable(pool) {
  return pool.query(`CREATE TABLE IF NOT EXISTS digests (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    is_pinned BOOLEAN NOT NULL DEFAULT false,
    preview_path VARCHAR(255),
    post_at TIMESTAMPTZ,
    hide_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`)
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS title VARCHAR(200) NOT NULL DEFAULT \'\''))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS body TEXT NOT NULL DEFAULT \'\''))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS preview_path VARCHAR(255)'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS post_at TIMESTAMPTZ'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS hide_at TIMESTAMPTZ'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ'))
    .then(() => pool.query('ALTER TABLE digests ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ'))
    .then(() => pool.query(`CREATE TABLE IF NOT EXISTS digest_images (
      id SERIAL PRIMARY KEY,
      digest_id INT NOT NULL REFERENCES digests(id) ON DELETE CASCADE,
      path VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL DEFAULT '',
      size INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now()
    )`))
    .then(() => pool.query('CREATE INDEX IF NOT EXISTS idx_digest_images_digest ON digest_images(digest_id)'))
    .then(() => pool.query('CREATE INDEX IF NOT EXISTS idx_digests_pinned_created ON digests(is_pinned DESC, created_at DESC)'))
    .then(() => pool.query('CREATE INDEX IF NOT EXISTS idx_digests_created ON digests(created_at DESC)'))
    .then(() => pool.query("INSERT INTO settings (key, value) VALUES ('digest_enabled', 'true') ON CONFLICT (key) DO NOTHING"));
}

function validateDigest(body) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > DIGEST_TITLE_MAX) throw new Error('Неверная длина заголовка');
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text || text.length > DIGEST_BODY_MAX) throw new Error('Неверная длина текста');
  const isPinned = body.is_pinned === true;
  const previewPath = body.preview_path == null ? null : String(body.preview_path);
  if (previewPath != null && !isSafeDigestPath(previewPath)) throw new Error('Неверный путь превью');
  const postAt = body.post_at == null ? null : String(body.post_at);
  const hideAt = body.hide_at == null ? null : String(body.hide_at);
  return { title, text, isPinned, previewPath, postAt, hideAt };
}

async function listDigests(pool, { admin = false, userId = null, deleted = false } = {}) {
  const fields = `d.id, d.title, d.body, d.author_id, d.is_pinned, d.preview_path, d.post_at, d.hide_at, d.published_at, d.deleted_at, d.created_at, d.updated_at,
            u.name AS author_name, u.username AS author_username,
            COALESCE((SELECT json_agg(json_build_object('id', di.id, 'path', di.path, 'name', di.name, 'size', di.size) ORDER BY di.id)
                      FILTER (WHERE di.id IS NOT NULL) FROM digest_images di WHERE di.digest_id = d.id), '[]'::json) AS images`;
  const base = `FROM digests d LEFT JOIN users u ON u.id = d.author_id`;
  if (deleted) {
    const { rows } = await pool.query(
      `SELECT ${fields} ${base}
       WHERE d.deleted_at IS NOT NULL AND ($1::boolean OR d.author_id = $2)
       ORDER BY d.deleted_at DESC, d.id DESC`,
      [admin, userId]
    );
    return rows;
  }
  const { rows } = await pool.query(
    `SELECT ${fields} ${base}
     WHERE d.deleted_at IS NULL
       AND ($1::boolean OR (d.published_at IS NOT NULL AND (d.hide_at IS NULL OR d.hide_at > now())))
     ORDER BY d.is_pinned DESC, d.created_at DESC`,
    [admin]
  );
  return rows;
}

async function createDigest(pool, data, authorId) {
  const { title, text, isPinned, previewPath, postAt, hideAt } = validateDigest(data);
  const publishNow = postAt == null;
  const { rows } = await pool.query(
    `INSERT INTO digests (title, body, author_id, is_pinned, preview_path, post_at, hide_at, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, title, body, author_id, is_pinned, preview_path, post_at, hide_at, published_at, created_at, updated_at`,
    [title, text, authorId, isPinned, previewPath, postAt, hideAt, publishNow ? new Date().toISOString() : null]
  );
  return rows[0];
}

async function updateDigest(pool, id, data, authorId, isAdmin) {
  const { title, text, isPinned, previewPath, postAt, hideAt } = validateDigest(data);
  const { rows } = await pool.query(
    `UPDATE digests SET title = $1, body = $2, is_pinned = $3, preview_path = $4, post_at = $5, hide_at = $6, updated_at = now()
     WHERE id = $7 AND deleted_at IS NULL AND ($8::boolean OR author_id = $9)
     RETURNING id, title, body, author_id, is_pinned, preview_path, post_at, hide_at, published_at, created_at, updated_at`,
    [title, text, isPinned, previewPath, postAt, hideAt, id, isAdmin, authorId]
  );
  if (!rows.length) throw { http: 404, message: 'Дайджест не найден или нет прав на редактирование' };
  return rows[0];
}

async function softDeleteDigest(pool, id, authorId, isAdmin) {
  const { rows } = await pool.query(
    `UPDATE digests SET deleted_at = now(), updated_at = now()
     WHERE id = $1 AND deleted_at IS NULL AND ($2::boolean OR author_id = $3)
     RETURNING id, deleted_at`,
    [id, isAdmin, authorId]
  );
  if (!rows.length) throw { http: 404, message: 'Дайджест не найден или уже удалён' };
  return rows[0];
}

async function restoreDigest(pool, id, authorId, isAdmin) {
  const { rows } = await pool.query(
    `UPDATE digests SET deleted_at = NULL, updated_at = now()
     WHERE id = $1 AND deleted_at IS NOT NULL AND ($2::boolean OR author_id = $3)
     RETURNING id, deleted_at`,
    [id, isAdmin, authorId]
  );
  if (!rows.length) throw { http: 404, message: 'Дайджест не найден или не удалён' };
  return rows[0];
}

async function deleteDigestPermanent(pool, id, authorId, isAdmin, unlink) {
  const { rows: found } = await pool.query(
    `SELECT id, preview_path FROM digests
     WHERE id = $1 AND deleted_at IS NOT NULL AND ($2::boolean OR author_id = $3)`,
    [id, isAdmin, authorId]
  );
  if (!found.length) throw { http: 404, message: 'Дайджест не найден или не удалён' };
  const { rows: imgs } = await pool.query('SELECT path FROM digest_images WHERE digest_id = $1', [id]);
  await pool.query('DELETE FROM digests WHERE id = $1', [id]);
  if (typeof unlink === 'function') {
    imgs.forEach(r => unlink(r.path));
    if (found[0].preview_path) unlink(found[0].preview_path);
  }
  return found[0];
}

async function publishDueDigests(pool) {
  const { rows } = await pool.query(
    `UPDATE digests
     SET published_at = now()
     WHERE post_at IS NOT NULL AND post_at <= now() AND published_at IS NULL AND deleted_at IS NULL
     RETURNING id, title, author_id, post_at, published_at`
  );
  return rows;
}

async function toggleDigestPin(pool, id, isAdmin) {
  if (!isAdmin) throw { http: 403, message: 'Только администратор может закреплять дайджесты' };
  const { rows } = await pool.query(
    `UPDATE digests SET is_pinned = NOT is_pinned, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id, is_pinned`,
    [id]
  );
  if (!rows.length) throw { http: 404, message: 'Дайджест не найден' };
  return rows[0];
}

async function listDigestImages(pool, digestId) {
  const { rows } = await pool.query(
    'SELECT id, path, name, size, created_at FROM digest_images WHERE digest_id = $1 ORDER BY id',
    [digestId]
  );
  return rows;
}

async function addDigestImage(pool, digestId, path, name, size, authorId, isAdmin) {
  const { rows } = await pool.query(
    'SELECT id FROM digests WHERE id = $1 AND deleted_at IS NULL AND ($2::boolean OR author_id = $3)',
    [digestId, isAdmin, authorId]
  );
  if (!rows.length) throw { http: 404, message: 'Дайджест не найден или нет прав на добавление вложений' };
  const { rows: existing } = await pool.query('SELECT id FROM digest_images WHERE digest_id = $1', [digestId]);
  if (existing.length >= DIGEST_IMAGE_MAX) throw { http: 400, message: 'Слишком много вложений в сообщении' };
  if (!isSafeDigestPath(path)) throw { http: 400, message: 'Неверный путь файла' };
  const { rows: ins } = await pool.query(
    'INSERT INTO digest_images (digest_id, path, name, size) VALUES ($1, $2, $3, $4) RETURNING id, path, name, size, created_at',
    [digestId, path, name || '', size || 0]
  );
  return ins[0];
}

async function deleteDigestImage(pool, imageId, authorId, isAdmin, unlink) {
  const { rows } = await pool.query(
    `SELECT di.id, di.path FROM digest_images di
     JOIN digests d ON d.id = di.digest_id
     WHERE di.id = $1 AND d.deleted_at IS NULL AND ($2::boolean OR d.author_id = $3)`,
    [imageId, isAdmin, authorId]
  );
  if (!rows.length) throw { http: 404, message: 'Вложение не найдено или нет прав на удаление' };
  await pool.query('DELETE FROM digest_images WHERE id = $1', [imageId]);
  if (typeof unlink === 'function') unlink(rows[0].path);
  return rows[0];
}

module.exports = {
  DIGEST_TITLE_MAX,
  DIGEST_BODY_MAX,
  DIGEST_IMAGE_MAX,
  ensureDigestTable,
  listDigests,
  createDigest,
  updateDigest,
  softDeleteDigest,
  restoreDigest,
  deleteDigestPermanent,
  toggleDigestPin,
  listDigestImages,
  addDigestImage,
  deleteDigestImage,
  publishDueDigests,
};
