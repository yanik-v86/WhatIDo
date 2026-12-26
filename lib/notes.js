'use strict';

async function ensureUserNotesTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS user_notes (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
    sort_order INT NOT NULL DEFAULT 0,
    ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ
  )`);
  await pool.query('ALTER TABLE user_notes ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0');
  await pool.query("ALTER TABLE user_notes ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'none'");
  await pool.query('ALTER TABLE user_notes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE user_notes ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_user_notes_user_id ON user_notes(user_id)');
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_notes_pending ON user_notes(ai_status, id) WHERE ai_status = 'pending'`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_user_notes_deleted ON user_notes(deleted_at)');
  await pool.query("INSERT INTO settings (key, value) VALUES ('notes_ai_enabled', 'true') ON CONFLICT (key) DO NOTHING");
}

async function purgeNotes(pool) {
  const r = await pool.query('DELETE FROM user_notes WHERE purge_at IS NOT NULL AND purge_at <= now()');
  return r.rowCount;
}

module.exports = { ensureUserNotesTable, purgeNotes };
