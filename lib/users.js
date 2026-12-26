const bcrypt = require('bcrypt');

const DEFAULT_USER_COLOR = '#2563eb';
const USER_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0891b2', '#4f46e5', '#9333ea', '#475569'];

function normalizeUserColor(value, fallback) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  const base = String(fallback === undefined || fallback === null ? '' : fallback).trim();
  if (/^#[0-9a-fA-F]{6}$/.test(base)) return base.toLowerCase();
  return DEFAULT_USER_COLOR;
}

function randomUserColor() {
  return USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
}

function safeUser(u) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    email: u.email || null,
    phone: u.phone || null,
    avatar: u.avatar || null,
    color: normalizeUserColor(u.color),
    role: u.role,
    is_active: u.is_active,
    created_at: u.created_at || null,
    branch_ids: u.branch_ids || [],
  };
}

async function ensureUserTables(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(150),
    email VARCHAR(255),
    phone VARCHAR(50),
    avatar VARCHAR(255),
    color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
    role VARCHAR(20) NOT NULL DEFAULT 'tutor' CHECK (role IN ('admin','tutor')),
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255)');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(50)');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar VARCHAR(255)');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS color VARCHAR(7) NOT NULL DEFAULT \'#2563eb\'');
  await pool.query(`CREATE TABLE IF NOT EXISTS user_branches (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    branch_id INT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, branch_id)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS user_settings (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT,
    updated_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, key)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token VARCHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`);
  await pool.query('ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE groups ADD COLUMN IF NOT EXISTS tutor_id INT REFERENCES users(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE groups ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT false');
}

async function ensureFirstAdmin(pool, { username = 'admin', password } = {}) {
  if (!password) return;
  const { rows } = await pool.query('SELECT id FROM users WHERE role = \'admin\' LIMIT 1');
  if (rows.length) return;
  const exists = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
  const adminUsername = exists.rows.length ? (username + '-' + Date.now()) : username;
  const hash = await bcrypt.hash(password, 10);
  await pool.query(
    'INSERT INTO users (username, password_hash, name, role) VALUES ($1, $2, $3, $4)',
    [adminUsername, hash, 'Администратор', 'admin']
  );
  console.log(`Создан первый администратор: ${adminUsername}`);
}

module.exports = {
  DEFAULT_USER_COLOR,
  USER_COLORS,
  normalizeUserColor,
  randomUserColor,
  safeUser,
  ensureUserTables,
  ensureFirstAdmin,
};
