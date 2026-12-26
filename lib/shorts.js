'use strict';

const { tzWall, bindTz } = require('./timezone');

const SHORTS_MARK_USED_SQL = `UPDATE short_messages SET used = true, used_at = ${tzWall()}::date WHERE id = ANY($1::int[]) AND deleted_at IS NULL`;
const SHORTS_RELEASE_SQL = `UPDATE short_messages sm SET used = false, used_at = NULL
  WHERE sm.id = ANY($1::int[]) AND sm.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM feedbacks f WHERE f.id <> $2 AND f.deleted_at IS NULL AND f.sent_at IS NOT NULL AND sm.id = ANY(f.short_message_ids))`;

async function shortsMarkUsed(q, ids, tz) {
  if (!ids.length) return false;
  const { sql, params } = bindTz(SHORTS_MARK_USED_SQL, [ids], tz);
  await q.query(sql, params);
  return true;
}

async function shortsRelease(q, ids, fbId) {
  if (!ids.length) return false;
  await q.query(SHORTS_RELEASE_SQL, [ids, fbId]);
  return true;
}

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
  SHORTS_MARK_USED_SQL,
  SHORTS_RELEASE_SQL,
  shortsMarkUsed,
  shortsRelease,
  ensureShortMessagesTable,
  ensureStudentWorkMarksTable,
  purgeShortMessages,
};
