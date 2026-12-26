'use strict';

async function ensurePhotoJobsTable(pool, { faceModel = 'gfpgan' } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS photo_jobs (
    id SERIAL PRIMARY KEY,
    entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
    group_photo_id INT REFERENCES group_photos(id) ON DELETE CASCADE,
    action VARCHAR(20) NOT NULL DEFAULT 'ai',
    params JSONB,
    before_path VARCHAR(255),
    after_path VARCHAR(255),
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    applied BOOLEAN NOT NULL DEFAULT false,
    attempts INT NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    finished_at TIMESTAMPTZ
  )`);
  await pool.query(`ALTER TABLE photo_jobs ADD COLUMN IF NOT EXISTS applied BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE photo_jobs ADD COLUMN IF NOT EXISTS group_photo_id INT REFERENCES group_photos(id) ON DELETE CASCADE`);
  await pool.query(`ALTER TABLE photo_jobs ALTER COLUMN entry_id DROP NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_photo_jobs_pending ON photo_jobs(id) WHERE status = 'pending'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_photo_jobs_entry_id ON photo_jobs(entry_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_photo_jobs_group_photo_id ON photo_jobs(group_photo_id)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_worker_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_ai_face_mode', 'off') ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_ai_face_model', $1) ON CONFLICT (key) DO NOTHING`, [faceModel]);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_ai_device_pref', 'auto') ON CONFLICT (key) DO NOTHING`);
}

module.exports = { ensurePhotoJobsTable };
