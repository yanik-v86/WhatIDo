'use strict';

const BROKEN_IMAGE_SOURCES = [
  { key: 'entries.photo_path', table: 'entries', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Главное фото записи' },
  { key: 'entries.photo_original_path', table: 'entries', column: 'photo_original_path', idColumn: 'id', kind: 'column', label: 'Оригинал фото записи' },
  { key: 'entry_photos.photo_path', table: 'entry_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фото записи' },
  { key: 'group_photos.photo_path', table: 'group_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фотохроника группы' },
  { key: 'group_photos.photo_original_path', table: 'group_photos', column: 'photo_original_path', idColumn: 'id', kind: 'column', label: 'Оригинал фото группы' },
  { key: 'student_photos.photo_path', table: 'student_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фото ученика' },
  { key: 'students.photo_path', table: 'students', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Аватар ученика' },
  { key: 'users.avatar', table: 'users', column: 'avatar', idColumn: 'id', kind: 'column', label: 'Аватар пользователя' },
  { key: 'groups.cover_path', table: 'groups', column: 'cover_path', idColumn: 'id', kind: 'column', label: 'Обложка группы' },
  { key: 'modules.photo_path', table: 'modules', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Фото темы' },
  { key: 'bookmarks.photo_path', table: 'bookmarks', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Картинка закладки' },
  { key: 'software.photo_path', table: 'software', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Картинка софта' },
  { key: 'software.file_path', table: 'software', column: 'file_path', idColumn: 'id', kind: 'column', label: 'Файл софта' },
  { key: 'student_face_refs.photo_path', table: 'student_face_refs', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Эталон лица' },
  { key: 'doc_images.path', table: 'doc_images', column: 'path', idColumn: 'id', kind: 'row', label: 'Картинка документации' },
  { key: 'doc_files.path', table: 'doc_files', column: 'path', idColumn: 'id', kind: 'row', label: 'Вложение документации' },
  { key: 'digest_images.path', table: 'digest_images', column: 'path', idColumn: 'id', kind: 'row', label: 'Картинка дайджеста' },
  { key: 'digests.preview_path', table: 'digests', column: 'preview_path', idColumn: 'id', kind: 'column', label: 'Обложка дайджеста' },
  { key: 'quiz_assets.path', table: 'quiz_assets', column: 'path', idColumn: 'id', kind: 'row', label: 'Файл теста' },
  { key: 'quizzes.cover_path', table: 'quizzes', column: 'cover_path', idColumn: 'id', kind: 'column', label: 'Обложка теста' },
  { key: 'quiz_grade_ranges.image_path', table: 'quiz_grade_ranges', column: 'image_path', idColumn: 'id', kind: 'row', label: 'Картинка критерия оценки' },
  { key: 'project_files.path', table: 'project_files', column: 'path', idColumn: 'id', kind: 'row', label: 'Файл проекта' },
  { key: 'chat_attachments.path', table: 'chat_attachments', column: 'path', idColumn: 'id', kind: 'row', label: 'Вложение чата' },
  { key: 'lesson_report_attachments.path', table: 'lesson_report_attachments', column: 'path', idColumn: 'id', kind: 'row', label: 'Вложение отчёта о занятии' },
  { key: 'photo_jobs.before_path', table: 'photo_jobs', column: 'before_path', idColumn: 'id', kind: 'column', label: 'Фото до обработки' },
  { key: 'photo_jobs.after_path', table: 'photo_jobs', column: 'after_path', idColumn: 'id', kind: 'column', label: 'Фото после обработки' },
  { key: 'settings.system_logo', table: 'settings', column: 'value', idColumn: null, kind: 'setting', label: 'Логотип системы', where: `key = 'system_logo'` },
  { key: 'settings.system_favicon', table: 'settings', column: 'value', idColumn: null, kind: 'setting', label: 'Favicon системы', where: `key = 'system_favicon'` },
];

function brokenImageSource(key) {
  return BROKEN_IMAGE_SOURCES.find(s => s.key === key) || null;
}

function brokenSourceRowsSql(src) {
  const where = src.kind === 'setting'
    ? `${src.where} AND ${src.column} IS NOT NULL AND ${src.column} <> ''`
    : `${src.column} IS NOT NULL`;
  const idExpr = src.kind === 'setting' ? 'NULL::int' : src.idColumn;
  return `SELECT ${idExpr} AS id, ${src.column} AS path FROM ${src.table} WHERE ${where}`;
}

async function scanBrokenImages(pool, storage) {
  const have = new Set();
  try {
    const objects = await storage.listAll('');
    for (const o of objects) have.add(o.key);
  } catch (err) {
    console.error('Broken images list failed:', err.message);
  }
  const candidates = [];
  let checked = 0;
  for (const src of BROKEN_IMAGE_SOURCES) {
    let rows;
    try {
      ({ rows } = await pool.query(brokenSourceRowsSql(src)));
    } catch (err) {
      console.error('Broken images scan failed:', src.key, err.message);
      continue;
    }
    for (const r of rows) {
      if (!r.path) continue;
      const key = storage.keyFromPath(r.path);
      if (!key) continue;
      checked++;
      if (have.has(key)) continue;
      candidates.push({ source_key: src.key, label: src.label, source_table: src.table, source_column: src.column, source_id: r.id == null ? null : Number(r.id), path: r.path, key });
    }
  }
  const items = [];
  const CONC = 8;
  for (let i = 0; i < candidates.length; i += CONC) {
    const batch = candidates.slice(i, i + CONC);
    const res = await Promise.all(batch.map(async c => {
      try { return (await storage.exists(c.key)) ? null : c; } catch { return c; }
    }));
    for (const r of res) {
      if (!r) continue;
      delete r.key;
      items.push(r);
    }
  }
  return { items, checked };
}

async function quarantineBrokenReference(pool, storage, src, id, userId) {
  let path = null;
  if (src.kind === 'setting') {
    const { rows } = await pool.query(`SELECT ${src.column} AS path FROM ${src.table} WHERE ${src.where}`);
    if (!rows.length) return { error: 'not_found' };
    path = rows[0].path;
  } else {
    const { rows } = await pool.query(`SELECT ${src.column} AS path FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (!rows.length) return { error: 'not_found' };
    path = rows[0].path;
  }
  if (!path) return { error: 'empty' };
  const key = storage.keyFromPath(path);
  if (!key) return { error: 'bad_path' };
  if (await storage.exists(key)) return { error: 'exists' };

  if (src.kind === 'row') {
    const { rows } = await pool.query(`SELECT * FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (!rows.length) return { error: 'not_found' };
    const snapshot = rows[0];
    await pool.query(
      `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, row_snapshot, reason, deleted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
      [src.key, src.table, src.column, id, path, src.label, JSON.stringify(snapshot), 'missing', userId]
    );
    await pool.query(`DELETE FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (src.table === 'group_photos') {
      await pool.query('UPDATE groups SET cover_path = NULL WHERE cover_path = $1', [path]);
      await pool.query(`DELETE FROM photo_faces WHERE source_type = 'group' AND source_id = $1`, [id]);
    } else if (src.table === 'entry_photos') {
      await pool.query(`DELETE FROM photo_faces WHERE source_type = 'entry' AND source_id = $1`, [id]);
    }
    return { ok: true, path };
  }

  if (src.kind === 'setting') {
    await pool.query(
      `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, column_value, reason, deleted_by)
       VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8)`,
      [src.key, src.table, src.column, path, src.label, path, 'missing', userId]
    );
    await pool.query(`UPDATE ${src.table} SET ${src.column} = NULL WHERE ${src.where}`);
    return { ok: true, path };
  }

  await pool.query(
    `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, column_value, reason, deleted_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [src.key, src.table, src.column, id, path, src.label, path, 'missing', userId]
  );
  await pool.query(`UPDATE ${src.table} SET ${src.column} = NULL WHERE ${src.idColumn} = $1`, [id]);
  return { ok: true, path };
}

async function restoreBrokenImage(pool, id) {
  const { rows } = await pool.query('SELECT * FROM broken_images WHERE id = $1', [id]);
  if (!rows.length) return { error: 'not_found' };
  const row = rows[0];
  const src = brokenImageSource(row.source_key);
  if (!src) return { error: 'bad_source' };

  if (row.row_snapshot) {
    const snap = row.row_snapshot;
    const { rows: cols } = await pool.query(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
      [src.table]
    );
    const names = [];
    const types = [];
    for (const c of cols) {
      if (!Object.prototype.hasOwnProperty.call(snap, c.column_name)) continue;
      names.push(c.column_name);
      types.push(c.data_type);
    }
    if (!names.length) return { error: 'bad_snapshot' };
    const vals = names.map((name, i) => {
      const v = snap[name];
      if (v == null) return null;
      if (types[i] === 'json' || types[i] === 'jsonb') return JSON.stringify(v);
      return v;
    });
    const ph = names.map((_, i) => `$${i + 1}`);
    await pool.query(
      `INSERT INTO ${src.table} (${names.map(n => `"${n}"`).join(', ')}) VALUES (${ph.join(', ')}) ON CONFLICT (id) DO NOTHING`,
      vals
    );
  } else if (src.kind === 'setting') {
    await pool.query(
      `UPDATE ${src.table} SET ${src.column} = $1 WHERE ${src.where} AND (${src.column} IS NULL OR ${src.column} = '')`,
      [row.column_value]
    );
  } else {
    await pool.query(
      `UPDATE ${src.table} SET ${src.column} = $1 WHERE ${src.idColumn} = $2 AND (${src.column} IS NULL OR ${src.column} = '')`,
      [row.column_value, row.source_id]
    );
  }
  await pool.query('DELETE FROM broken_images WHERE id = $1', [id]);
  return { ok: true };
}

async function ensureBrokenImagesTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS broken_images (
    id SERIAL PRIMARY KEY,
    source_key VARCHAR(80) NOT NULL,
    source_table VARCHAR(64) NOT NULL,
    source_column VARCHAR(64) NOT NULL,
    source_id INT,
    photo_path VARCHAR(255) NOT NULL,
    label VARCHAR(200),
    row_snapshot JSONB,
    column_value VARCHAR(255),
    reason VARCHAR(200),
    deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ DEFAULT now(),
    purge_at TIMESTAMPTZ
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_broken_images_purge ON broken_images(purge_at)');
}

async function purgeBrokenImages(pool) {
  const r = await pool.query('DELETE FROM broken_images WHERE purge_at IS NOT NULL AND purge_at <= now()');
  return r.rowCount;
}

module.exports = {
  BROKEN_IMAGE_SOURCES,
  purgeBrokenImages,
  brokenImageSource,
  brokenSourceRowsSql,
  scanBrokenImages,
  quarantineBrokenReference,
  restoreBrokenImage,
  ensureBrokenImagesTable,
};
