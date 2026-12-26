'use strict';

async function ensureBranchesTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS branches (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL UNIQUE,
    address TEXT,
    phone VARCHAR(50),
    color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE branches ADD COLUMN IF NOT EXISTS color VARCHAR(7) NOT NULL DEFAULT \'#2563eb\'');
  await pool.query(`ALTER TABLE groups ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE groups ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE groups ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE groups ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT false`);
}

module.exports = { ensureBranchesTable };
