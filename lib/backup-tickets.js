const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const BACKUP_TTL_MS = 30 * 60 * 1000;
const BACKUP_TICKETS_MAX = 3;
const BACKUP_HISTORY_LIMIT = 10;
const BACKUP_DIR = path.join(os.tmpdir(), 'wido-backups');
const ERROR_TEXT_LIMIT = 500;

function unlinkQuiet(p) {
  try { fs.rmSync(p, { force: true }); } catch (e) {
    console.error('backup cleanup failed:', e.message);
  }
}

async function ensureBackupTicketsTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_tickets (
      token VARCHAR(48) PRIMARY KEY,
      file TEXT NOT NULL,
      name TEXT NOT NULL,
      size BIGINT NOT NULL DEFAULT 0,
      pinned BOOLEAN NOT NULL DEFAULT FALSE,
      status VARCHAR(16) NOT NULL DEFAULT 'ready',
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL
    )`);
  await pool.query("ALTER TABLE backup_tickets ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'ready'");
  await pool.query('ALTER TABLE backup_tickets ADD COLUMN IF NOT EXISTS error TEXT');
  await pool.query('ALTER TABLE backup_tickets ADD COLUMN IF NOT EXISTS counts JSONB');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_backup_tickets_created ON backup_tickets (created_at DESC)');
  const stale = await pool.query(
    "UPDATE backup_tickets SET status = 'error', error = 'Формирование было прервано перезапуском приложения' WHERE status = 'building' RETURNING token"
  );
  if (stale.rowCount) console.log(`Сброшено незавершённых задач формирования бэкапа: ${stale.rowCount}`);
}

async function hasBuildingJob(pool) {
  const r = await pool.query("SELECT 1 FROM backup_tickets WHERE status = 'building' LIMIT 1");
  return r.rowCount > 0;
}

async function createBackupJob(pool, name) {
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + BACKUP_TTL_MS);
  const r = await pool.query(
    `INSERT INTO backup_tickets (token, file, name, size, status, expires_at)
     SELECT $1, '', $2, 0, 'building', $3
     WHERE NOT EXISTS (SELECT 1 FROM backup_tickets WHERE status = 'building')
     RETURNING token`,
    [token, name, expiresAt]
  );
  return r.rowCount ? { token } : null;
}

async function finishBackupJob(pool, token, { file, name, size, counts }) {
  const expiresAt = new Date(Date.now() + BACKUP_TTL_MS);
  await pool.query(
    'UPDATE backup_tickets SET file = $2, name = $3, size = $4, counts = $5, status = \'ready\', error = NULL, expires_at = $6 WHERE token = $1',
    [token, file, name, Number.isFinite(size) && size > 0 ? Math.floor(size) : 0, counts ? JSON.stringify(counts) : null, expiresAt]
  );
}

async function failBackupJob(pool, token, error) {
  await pool.query(
    "UPDATE backup_tickets SET status = 'error', error = $2 WHERE token = $1",
    [token, String(error || 'ошибка формирования').slice(0, ERROR_TEXT_LIMIT)]
  );
}

function decorateTicket(t) {
  t.pinned = t.pinned === true;
  t.file_exists = t.status === 'ready' && fs.existsSync(t.file);
  return t;
}

async function getBackupTicket(pool, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) return null;
  const r = await pool.query('SELECT * FROM backup_tickets WHERE token = $1', [token]);
  return r.rowCount ? decorateTicket(r.rows[0]) : null;
}

async function listBackupTickets(pool, limit = BACKUP_HISTORY_LIMIT) {
  const lim = Math.min(Math.max(Number.parseInt(limit, 10) || BACKUP_HISTORY_LIMIT, 1), 100);
  const r = await pool.query(
    'SELECT * FROM backup_tickets ORDER BY created_at DESC, token LIMIT $1', [lim]
  );
  return r.rows.map(decorateTicket);
}

async function setBackupTicketPinned(pool, token, pinned) {
  const r = await pool.query(
    'UPDATE backup_tickets SET pinned = $2 WHERE token = $1 RETURNING *',
    [token, pinned === true]
  );
  return r.rowCount ? decorateTicket(r.rows[0]) : null;
}

async function deleteBackupTicket(pool, token) {
  const r = await pool.query('DELETE FROM backup_tickets WHERE token = $1 RETURNING file', [token]);
  if (r.rowCount) unlinkQuiet(r.rows[0].file);
  return !!r.rowCount;
}

async function pruneBackupTickets(pool) {
  const expired = await pool.query(
    "DELETE FROM backup_tickets WHERE pinned = FALSE AND status <> 'building' AND expires_at <= now() RETURNING file"
  );
  expired.rows.forEach(r => unlinkQuiet(r.file));
  const capped = await pool.query(
    `WITH keep AS (
       SELECT token FROM backup_tickets
       WHERE pinned = FALSE AND status <> 'building'
       ORDER BY created_at DESC, token LIMIT $1
     )
     DELETE FROM backup_tickets
     WHERE pinned = FALSE AND status <> 'building' AND token NOT IN (SELECT token FROM keep)
     RETURNING file`,
    [BACKUP_TICKETS_MAX]
  );
  capped.rows.forEach(r => unlinkQuiet(r.file));
}

async function sweepBackupStorage(pool) {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return;
    const cutoff = Date.now() - BACKUP_TTL_MS - 5 * 60 * 1000;
    const live = await pool.query(
      "SELECT DISTINCT file FROM backup_tickets WHERE file <> '' AND (pinned = TRUE OR status <> 'error')"
    );
    const keep = new Set(live.rows.map(r => r.file));
    for (const f of fs.readdirSync(BACKUP_DIR)) {
      const fp = path.join(BACKUP_DIR, f);
      let st;
      try { st = fs.statSync(fp); } catch (e) { continue; }
      if (st.isFile() && st.mtimeMs < cutoff && !keep.has(fp)) fs.rmSync(fp, { force: true });
    }
  } catch (e) {
    console.error('backup sweep failed:', e.message);
  }
}

async function runBackupJob(pool, token, deps) {
  let archive;
  try {
    archive = await deps.build();
    await finishBackupJob(pool, token, { file: archive.file, name: archive.name, size: archive.size, counts: archive.counts });
  } catch (err) {
    console.error('backup job failed:', err.message);
    try {
      await failBackupJob(pool, token, err.message || String(err));
      await deps.audit('backup.create.error', { error: String(err.message || err).slice(0, ERROR_TEXT_LIMIT) });
    } catch (e) {
      console.error('backup job fail-mark failed:', e.message);
    }
    return;
  }
  try {
    await deps.audit('backup.create', { size: archive.size, counts: archive.counts });
    await deps.notify({
      type: 'backup.create',
      title: 'Создан архив бэкапа',
      body: `${archive.name} · ${(archive.size / 1024 / 1024).toFixed(1)} МБ`,
      link: 'settings.html#sec-backup',
      adminOnly: true,
    });
  } catch (err) {
    console.error('backup job post-finish failed:', err.message);
  }
}

module.exports = {
  BACKUP_TTL_MS,
  BACKUP_TICKETS_MAX,
  BACKUP_HISTORY_LIMIT,
  BACKUP_DIR,
  ensureBackupTicketsTable,
  hasBuildingJob,
  createBackupJob,
  finishBackupJob,
  failBackupJob,
  runBackupJob,
  getBackupTicket,
  listBackupTickets,
  setBackupTicketPinned,
  deleteBackupTicket,
  pruneBackupTickets,
  sweepBackupStorage,
};
