const { ensureLessonReportAttachmentsTable } = require('./lesson-attachments');

const LESSON_REPORT_EDIT_DENIED = 'Изменять отчёт о занятии может только его автор или администратор';

function lessonReportEditable(report, user) {
  if (!report || !user) return false;
  if (user.role === 'admin') return true;
  if (report.author_id == null) return false;
  return Number(report.author_id) === Number(user.id);
}

function lessonReportWriteBlocked(res, report, user) {
  if (lessonReportEditable(report, user)) return false;
  res.status(403).json({ error: LESSON_REPORT_EDIT_DENIED });
  return true;
}

function stripLessonTopicNumber(topic) {
  return String(topic || '').trim().replace(/\s*\d+\s*\/\s*\d+\s*$/, '').trim();
}

async function findCurrentLessonTopic(pool, { groupId, timezone }) {
  const { rows } = await pool.query(`
    SELECT lr.topic
    FROM lesson_reports lr
    WHERE lr.group_id = $2
      AND lr.lesson_date = (now() AT TIME ZONE $1)::date
    ORDER BY lr.lesson_time NULLS LAST, lr.id DESC
    LIMIT 1
  `, [timezone, groupId]);
  return rows.length ? stripLessonTopicNumber(rows[0].topic) || null : null;
}

async function ensureLessonReportsTable(pool, { defaultPrompt = '' } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_reports (
    id SERIAL PRIMARY KEY,
    group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    lesson_date DATE NOT NULL,
    lesson_time TIME,
    topic TEXT,
    internal_comment TEXT,
    text TEXT NOT NULL,
    text_original TEXT,
    text_ai TEXT,
    ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
    ai_checked_at TIMESTAMPTZ,
    ai_error TEXT,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS branch_id INT REFERENCES branches(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS lesson_time TIME');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS text_original TEXT');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS text_ai TEXT');
  await pool.query("ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'none'");
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_error TEXT');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS topic TEXT');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS internal_comment TEXT');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_lesson_reports_group_date ON lesson_reports(group_id, lesson_date)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_lesson_reports_date ON lesson_reports(lesson_date DESC)');
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_report_versions (
    id SERIAL PRIMARY KEY,
    lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'manual',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    changes JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query("ALTER TABLE lesson_report_versions ADD COLUMN IF NOT EXISTS changes JSONB NOT NULL DEFAULT '[]'::jsonb");
  await pool.query('CREATE INDEX IF NOT EXISTS idx_lesson_report_versions_report ON lesson_report_versions(lesson_report_id, id DESC)');
  await ensureLessonReportAttachmentsTable(pool);
  await pool.query("INSERT INTO settings (key, value) VALUES ('lesson_ai_enabled', 'true') ON CONFLICT (key) DO NOTHING");
  await pool.query(
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
    ['lesson_ai_prompt', defaultPrompt]
  );
}

module.exports = {
  LESSON_REPORT_EDIT_DENIED,
  lessonReportEditable,
  lessonReportWriteBlocked,
  stripLessonTopicNumber,
  findCurrentLessonTopic,
  ensureLessonReportsTable,
};
