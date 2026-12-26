'use strict';

async function ensureShortMessagesTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS short_messages (
    id SERIAL PRIMARY KEY,
    resident VARCHAR(200) NOT NULL,
    lesson_date DATE NOT NULL,
    topic VARCHAR(500),
    message TEXT NOT NULL,
    used BOOLEAN NOT NULL DEFAULT false,
    used_at DATE,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`ALTER TABLE short_messages ADD COLUMN IF NOT EXISTS used BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE short_messages ADD COLUMN IF NOT EXISTS used_at DATE`);
  await pool.query(`ALTER TABLE short_messages ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_short_messages_date ON short_messages(lesson_date DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_short_messages_deleted ON short_messages(deleted_at)`);
}

async function ensureStudentWorkMarksTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS student_work_marks (
    id SERIAL PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    short_message_id INTEGER NOT NULL REFERENCES short_messages(id) ON DELETE CASCADE,
    delta SMALLINT NOT NULL CHECK (delta IN (-1, 0, 1)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_swm_student_created ON student_work_marks(student_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_swm_shortmsg ON student_work_marks(short_message_id)`);
  await pool.query(`ALTER TABLE student_work_marks ALTER COLUMN author_id DROP NOT NULL`);
}

async function purgeShortMessages(pool) {
  const r = await pool.query('DELETE FROM short_messages WHERE purge_at IS NOT NULL AND purge_at <= now()');
  return r.rowCount;
}

module.exports = {
  ensureShortMessagesTable,
  ensureStudentWorkMarksTable,
  purgeShortMessages,
};
