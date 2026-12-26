'use strict';

async function ensureEntryPhotosTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS entry_photos (
    id SERIAL PRIMARY KEY,
    entry_id INT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    photo_path VARCHAR(255) NOT NULL,
    caption TEXT,
    sort_order INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_entry_photos_entry_id ON entry_photos(entry_id)');
}

async function ensurePhotoOriginalColumn(pool) {
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS photo_original_path VARCHAR(255)`);
  await pool.query(`ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS photo_original_path VARCHAR(255)`);
}

async function ensureEntryAiColumns(pool, { getSetting } = {}) {
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_original TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_ai TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_error TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS client_id VARCHAR(64)`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS rating SMALLINT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_entries_ai_pending ON entries(id) WHERE ai_status = 'pending' AND deleted_at IS NULL`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_entries_client_id ON entries(client_id) WHERE client_id IS NOT NULL`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION notify_entries_changed() RETURNS trigger AS $$
    BEGIN
      IF (TG_OP = 'INSERT') THEN
        PERFORM pg_notify('entries_changed', json_build_object('type', 'entry_created', 'id', NEW.id)::text);
      ELSIF (TG_OP = 'UPDATE' AND OLD.ai_status IS DISTINCT FROM NEW.ai_status) THEN
        PERFORM pg_notify('entries_changed', json_build_object('type', 'ai_status', 'id', NEW.id, 'status', NEW.ai_status, 'error', NEW.ai_error, 'description', NEW.description, 'description_ai', NEW.description_ai, 'description_original', NEW.description_original)::text);
      END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(`DROP TRIGGER IF EXISTS trg_entries_notify ON entries`);
  await pool.query(`CREATE TRIGGER trg_entries_notify AFTER INSERT OR UPDATE OF ai_status ON entries FOR EACH ROW EXECUTE FUNCTION notify_entries_changed()`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('ai_autocheck_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
  const marker = await getSetting('ai_autocheck_migrated', '');
  if (marker !== '1') {
    await pool.query(`UPDATE entries SET description_original = description WHERE description_original IS NULL`);
    await pool.query(`UPDATE entries SET ai_status = 'skipped' WHERE ai_status = 'pending'`);
    await pool.query(`INSERT INTO settings (key, value) VALUES ('ai_autocheck_migrated', '1') ON CONFLICT (key) DO UPDATE SET value = '1'`);
  }
}

async function purgeEntries(pool, { removeEntryFiles }) {
  const { rows } = await pool.query('SELECT id FROM entries WHERE purge_at IS NOT NULL AND purge_at <= now()');
  for (const r of rows) {
    await removeEntryFiles(r.id);
    await pool.query('DELETE FROM entries WHERE id = $1', [r.id]);
  }
  return rows.length;
}

module.exports = {
  ensureEntryPhotosTable,
  ensurePhotoOriginalColumn,
  ensureEntryAiColumns,
  purgeEntries,
};
