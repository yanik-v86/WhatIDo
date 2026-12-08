const LESSON_ATTACH_MAX_FILES = 10;
const LESSON_ATTACH_TOTAL_MAX = 20;
const LESSON_ATTACH_NAME_MAX = 255;
const LESSON_ATTACH_URL_MAX = 1000;
const LESSON_ATTACH_VIEW_MAX = 2 * 1024 * 1024;

const LESSON_ATTACH_ALLOWED_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf',
  '.zip', '.rar', '.7z', '.tar', '.gz',
  '.cs', '.py', '.css', '.js',
]);

const LESSON_ATTACH_TEXT_EXT = new Set(['.txt', '.md', '.csv', '.css', '.js', '.py', '.cs']);

function attachmentViewable(name) {
  const ext = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return !!ext && LESSON_ATTACH_TEXT_EXT.has(ext[0]);
}

function decodeAttachmentText(buf) {
  if (!buf || !buf.length) return '';
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '');
  try {
    return new TextDecoder('windows-1251', { fatal: false }).decode(buf);
  } catch {
    return utf8.replace(/^\uFEFF/, '');
  }
}

function attachmentVisible(att, user) {
  if (!att) return false;
  if (user && user.role === 'admin') return true;
  if (!att.author_only) return true;
  return !!(user && att.author_id && Number(att.author_id) === Number(user.id));
}

function attachmentManageable(att, user) {
  if (!att || !user) return false;
  if (user.role === 'admin') return true;
  return att.author_id != null && Number(att.author_id) === Number(user.id);
}

async function ensureLessonReportAttachmentsTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_report_attachments (
    id SERIAL PRIMARY KEY,
    lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
    token VARCHAR(64) UNIQUE NOT NULL,
    kind VARCHAR(8) NOT NULL DEFAULT 'file' CHECK (kind IN ('file', 'link')),
    path VARCHAR(255),
    url VARCHAR(1000),
    name VARCHAR(255) NOT NULL,
    size INT NOT NULL DEFAULT 0,
    author_only BOOLEAN NOT NULL DEFAULT FALSE,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_lesson_report_attachments_report ON lesson_report_attachments(lesson_report_id)');
  await pool.query('ALTER TABLE lesson_report_attachments ADD COLUMN IF NOT EXISTS author_only BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('ALTER TABLE lesson_report_attachments ADD COLUMN IF NOT EXISTS url VARCHAR(1000)');
  await pool.query('ALTER TABLE lesson_report_attachments ADD COLUMN IF NOT EXISTS kind VARCHAR(8) NOT NULL DEFAULT \'file\'');
}

async function listLessonAttachments(pool, reportIds, user) {
  const ids = (reportIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0);
  const map = new Map();
  if (!ids.length) return map;
  const admin = !!(user && user.role === 'admin');
  const uid = user && user.id ? Number(user.id) : null;
  const { rows } = await pool.query(
    `SELECT id, lesson_report_id, token, kind, path, url, name, size, author_only, author_id, created_at
       FROM lesson_report_attachments
      WHERE lesson_report_id = ANY($1::int[])
        AND ($2::boolean OR author_only = FALSE OR author_id = $3)
      ORDER BY id`,
    [ids, admin, uid]
  );
  for (const row of rows) {
    const key = Number(row.lesson_report_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return map;
}

async function attachLessonAttachments(pool, items, user) {
  const list = (items || []).map(x => ({ ...x }));
  const map = await listLessonAttachments(pool, list.map(x => x.id), user);
  for (const item of list) item.attachments = map.get(Number(item.id)) || [];
  return list;
}

async function lessonAttachmentById(pool, reportId, attachmentId) {
  const id = Number(attachmentId);
  if (!Number.isInteger(id) || id < 1) return null;
  const { rows } = await pool.query(
    'SELECT * FROM lesson_report_attachments WHERE id = $1 AND lesson_report_id = $2',
    [id, reportId]
  );
  return rows[0] || null;
}

async function insertLessonAttachmentFile(pool, { reportId, path, name, size, authorOnly, authorId, token }) {
  const { rows } = await pool.query(
    `INSERT INTO lesson_report_attachments (lesson_report_id, token, kind, path, name, size, author_only, author_id)
     VALUES ($1, $2, 'file', $3, $4, $5, $6, $7)
     RETURNING id, lesson_report_id, token, kind, path, url, name, size, author_only, author_id, created_at`,
    [reportId, token, path, name, size || 0, !!authorOnly, authorId || null]
  );
  return rows[0];
}

async function insertLessonAttachmentLink(pool, { reportId, url, name, authorOnly, authorId, token }) {
  const { rows } = await pool.query(
    `INSERT INTO lesson_report_attachments (lesson_report_id, token, kind, url, name, size, author_only, author_id)
     VALUES ($1, $2, 'link', $3, $4, 0, $5, $6)
     RETURNING id, lesson_report_id, token, kind, path, url, name, size, author_only, author_id, created_at`,
    [reportId, token, url, name, !!authorOnly, authorId || null]
  );
  return rows[0];
}

async function setLessonAttachmentVisibility(pool, id, authorOnly) {
  const { rows } = await pool.query(
    `UPDATE lesson_report_attachments SET author_only = $2 WHERE id = $1
     RETURNING id, lesson_report_id, token, kind, path, url, name, size, author_only, author_id, created_at`,
    [id, !!authorOnly]
  );
  return rows[0] || null;
}

async function deleteLessonAttachment(pool, id) {
  const { rows } = await pool.query('DELETE FROM lesson_report_attachments WHERE id = $1 RETURNING *', [id]);
  return rows[0] || null;
}

async function lessonAttachmentPaths(pool, reportId) {
  const { rows } = await pool.query(
    'SELECT path FROM lesson_report_attachments WHERE lesson_report_id = $1 AND path IS NOT NULL',
    [reportId]
  );
  return rows.map(r => r.path);
}

function parseAttachmentUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  if (s.length > LESSON_ATTACH_URL_MAX) throw new Error(`Ссылка слишком длинная (макс. ${LESSON_ATTACH_URL_MAX} символов)`);
  let u;
  try { u = new URL(s); } catch { throw new Error('Некорректная ссылка'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Ссылка должна начинаться с http:// или https://');
  return u.href;
}

function normalizeAttachmentName(name, fallback) {
  const s = typeof name === 'string' ? name.trim() : '';
  const base = s || fallback || '';
  return base.slice(0, LESSON_ATTACH_NAME_MAX);
}

module.exports = {
  LESSON_ATTACH_MAX_FILES,
  LESSON_ATTACH_TOTAL_MAX,
  LESSON_ATTACH_NAME_MAX,
  LESSON_ATTACH_URL_MAX,
  LESSON_ATTACH_VIEW_MAX,
  LESSON_ATTACH_ALLOWED_EXT,
  LESSON_ATTACH_TEXT_EXT,
  attachmentViewable,
  decodeAttachmentText,
  ensureLessonReportAttachmentsTable,
  attachmentVisible,
  attachmentManageable,
  listLessonAttachments,
  attachLessonAttachments,
  lessonAttachmentById,
  insertLessonAttachmentFile,
  insertLessonAttachmentLink,
  setLessonAttachmentVisibility,
  deleteLessonAttachment,
  lessonAttachmentPaths,
  parseAttachmentUrl,
  normalizeAttachmentName,
};
