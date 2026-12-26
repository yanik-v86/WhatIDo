'use strict';

async function ensureFeedbacksTable(pool, { defaultPrompt = '' } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS feedbacks (
    id SERIAL PRIMARY KEY,
    feedback_date DATE NOT NULL,
    group_id INT REFERENCES groups(id) ON DELETE SET NULL,
    resident VARCHAR(200) NOT NULL,
    topic VARCHAR(500),
    past_review TEXT,
    short_message_ids INT[] DEFAULT '{}'::int[],
    text TEXT NOT NULL DEFAULT '',
    ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
    ai_checked_at TIMESTAMPTZ,
    ai_error TEXT,
    ai_profile VARCHAR(100),
    ai_prompt TEXT,
    ai_model VARCHAR(200),
    ai_duration_ms INT,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS feedback_date DATE`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS group_id INT`);
  await pool.query(`ALTER TABLE feedbacks ALTER COLUMN group_id DROP NOT NULL`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS resident VARCHAR(200)`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS topic VARCHAR(500)`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS past_review TEXT`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS short_message_ids INT[] DEFAULT '{}'::int[]`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS text TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'none'`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_error TEXT`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_profile VARCHAR(100)`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_prompt TEXT`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_model VARCHAR(200)`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS ai_duration_ms INT`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS branch_id INT REFERENCES branches(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now()`);
  await pool.query(`ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_feedbacks_date ON feedbacks(feedback_date DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_feedbacks_deleted ON feedbacks(deleted_at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_feedbacks_pending ON feedbacks(ai_status, id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS feedback_versions (
    id SERIAL PRIMARY KEY,
    feedback_id INT NOT NULL REFERENCES feedbacks(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'manual',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_feedback_versions_feedback ON feedback_versions(feedback_id, id DESC)');
  await pool.query(`INSERT INTO settings (key,value) VALUES ('feedback_ai_enabled','true') ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO settings (key,value) VALUES ('feedback_ai_prompt',$1) ON CONFLICT (key) DO NOTHING`, [defaultPrompt]);
  await pool.query(`INSERT INTO settings (key,value) VALUES ('notify_feedback_ai_ready','false') ON CONFLICT (key) DO NOTHING`);
}

async function purgeFeedbacks(pool) {
  const r = await pool.query('DELETE FROM feedbacks WHERE purge_at IS NOT NULL AND purge_at <= now()');
  return r.rowCount;
}

module.exports = { ensureFeedbacksTable, purgeFeedbacks };
