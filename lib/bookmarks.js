'use strict';

async function ensureBookmarksTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS bookmarks (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    url VARCHAR(500) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    photo_path TEXT,
    image_mode VARCHAR(10) NOT NULL DEFAULT 'logo',
    open_new_tab BOOLEAN NOT NULL DEFAULT true,
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query("ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS image_mode VARCHAR(10) NOT NULL DEFAULT 'logo'");
  await pool.query('ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS open_new_tab BOOLEAN NOT NULL DEFAULT true');
  await pool.query('ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true');
  await pool.query('ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_bookmarks_sort ON bookmarks(sort_order, id)');
}

module.exports = { ensureBookmarksTable };
