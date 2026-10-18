'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { Pool } = require('pg');
const { createStorage } = require('./storage');
const { createRedis } = require('./redis');
const { buildApp } = require('./lib/app');
const bcrypt = require('bcrypt');
const heicConvert = require('heic-convert');
const { createEntryAutoChecker, createPhotoEnhanceWorker, createLessonReportChecker, createFeedbackWriter, createNoteTitleWorker, createFaceScanWorker } = require('./worker');
const { createZipWriter, renderStudentReport } = require('./student-report');
const { buildEntryDiff, textDiff, normalizeEditSource, stripDiffs } = require('./diff');
const {
  PHOTO_JOB_ACTIONS,
  LESSON_REPORT_TEXT_MAX,
  LESSON_REPORT_TOPIC_MAX,
  SAFE_NAME,
  isSafeUploadPath,
  photoRefKey,
  sanitizeStudentProfile,
  reqInt,
  optInt,
  reqStr,
  optStr,
  optText,
  optTs,
  reqTs,
  optDate,
  optUploadPath,
  normalizeRestoreData,
  BACKUP_FORMAT_VERSION,
  BACKUP_SEQUENCE_TABLES,
  restoredCounts,
  isSupportedBackupVersion,
} = require('./backup-restore');
const {
  makeRequireAuth, makeRequireAdmin, makeOptionalAuth,
  branchScope, branchWhere, groupBelongsToBranches, apiBranchClause,
  invalidateSettings, invalidateStudents, invalidateGroups, invalidateEntries,
  invalidateLessonReports, invalidateFeedbacks, invalidateSessions, invalidateApiKeys,
  invalidateNotifications, invalidateShorts, invalidateNotes, invalidateModules,
  invalidateUsers, invalidateStats, invalidateShare, invalidateAll,
  loadUserByToken, safeUser,
  NOTIFY_CHANNEL, notifyTypeEnabled, notificationVisible, pushNotification,
  notifyCatalog, notifyEntryCreated, ensureNotificationsTable, purgeOldNotifications,
  validTimezone, appTimezone, appTodayIso, appHour12, tzDayStart, tzDayEnd, tzWall, bindTz,
  entryAccessible, fixFilename, isImageName, isPlayableVideoName, cosineSimilarity, faceThreshold,
} = require('./lib/core');
const {
  upload, adminUpload, uploadBackup, chatFilesUpload,
  safeUnlink, sweepOrphanedUploads,
  MAX_FILE_UPLOAD_BYTES, MAX_TOTAL_UPLOAD_BYTES, UPLOAD_REQUEST_TIMEOUT_MS,
} = require('./uploads');

const PORT = process.env.PORT || 3003;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase().trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  connectionTimeoutMillis: 10000,
});

const UPLOADS_DIR = path.join(__dirname, 'uploads');
const storage = createStorage({ dir: UPLOADS_DIR });
const cache = createRedis({
  url: process.env.REDIS_URL,
  prefix: process.env.REDIS_PREFIX,
});

async function cacheGet(key) {
  return cache.get(key);
}

async function cacheSet(key, value, ttlMs) {
  return cache.set(key, value, ttlMs);
}

function cacheDrop(keyPrefix) {
  return cache.dropPrefix(keyPrefix).catch(err => console.error('Cache drop fail:', keyPrefix, err.message));
}

async function cacheWrap(key, ttlMs, fn) {
  const cached = await cache.get(key);
  if (cached !== undefined) return cached;
  const value = await fn();
  await cache.set(key, value, ttlMs);
  return value;
}

async function getSetting(key, def) {
  const cached = await cacheGet('setting:' + key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  const value = rows.length ? rows[0].value : def;
  await cacheSet('setting:' + key, value, 30 * 1000);
  return value;
}

// --- Postgres LISTEN entries_changed ---
const pgClient = require('pg').Client;
const lister = new pgClient({ connectionString: process.env.DATABASE_URL });
let listerConnected = false;
function connectLister() {
  if (listerConnected) return;
  listerConnected = true;
  lister.connect()
    .then(() => lister.query('LISTEN entries_changed'))
    .catch(e => {
      listerConnected = false;
      console.error('LISTEN entries_changed failed:', e.message);
      setTimeout(connectLister, 5000);
    });
}
connectLister();
lister.on('error', (e) => {
  console.error('LISTEN connection error:', e.message);
});
lister.on('end', () => {
  listerConnected = false;
  setTimeout(connectLister, 3000);
});
lister.on('notification', (msg) => {
  let payload = null;
  try { payload = JSON.parse(msg.payload || '{}'); } catch (e) { payload = null; }
  const type = payload && payload.type ? payload.type : 'entry_created';
  if (type === 'ai_status') {
    broadcastAiStatus(payload);
    notifyEntryAi(payload).catch(err => console.error('Notify AI:', err.message));
  } else {
    broadcastEntryChanged();
    notifyEntryCreated({ pool, cache, getSetting }, payload && payload.id).catch(err => console.error('Notify entry:', err.message));
  }
});

// --- SSE events channel ---
const EVENTS_CHANNEL = 'whatido:events';
const sseClients = new Set();

function writeFrame(event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try { client.write(frame); } catch (e) { sseClients.delete(client); }
  }
}

function dispatchEvent(payload) {
  if (payload && payload.type === 'lesson_report_status') {
    writeFrame('lesson_report_status', {
      id: payload.id,
      ai_status: payload.status,
      status: payload.status,
      ai_error: payload.error || null,
      text: payload.text === undefined ? null : payload.text,
      text_ai: payload.text_ai === undefined ? null : payload.text_ai,
      ts: Date.now()
    });
    return;
  }
  if (payload && payload.type === 'feedback_status') {
    writeFrame('feedback_status', payload);
    return;
  }
  if (payload && payload.type === 'face_scan_status') {
    writeFrame('face_scan_status', {
      source_type: payload.source_type,
      source_id: payload.source_id,
      status: payload.status,
      faces: payload.faces || 0,
      matched: payload.matched || 0,
      names: payload.names || '',
      error: payload.error || null,
      ts: Date.now(),
    });
    return;
  }
  if (payload && (payload.type === 'entries_changed' || payload.type === 'lessons_changed' || payload.type === 'shorts_changed' || payload.type === 'notes_changed')) {
    writeFrame(payload.type, { ts: Date.now() });
    return;
  }
  if (payload && payload.type === 'ai_status') {
    writeFrame('ai_status', {
      id: payload.id,
      ai_status: payload.status,
      ai_error: payload.error || null,
      description: payload.description === undefined ? null : payload.description,
      description_ai: payload.description_ai === undefined ? null : payload.description_ai,
      description_original: payload.description_original === undefined ? null : payload.description_original,
      ts: Date.now()
    });
    return;
  }
  writeFrame('entries_changed', { ts: Date.now() });
}

function broadcastEntryChanged() {
  cache.publish(EVENTS_CHANNEL, { type: 'entries_changed' })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastLessonChanged() {
  cache.publish(EVENTS_CHANNEL, { type: 'lessons_changed' })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastFeedbackChanged() {
  cache.publish(EVENTS_CHANNEL, { type: 'feedbacks_changed', ts: Date.now() })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastNotesChanged() {
  cache.publish(EVENTS_CHANNEL, { type: 'notes_changed' })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastAiStatus(payload) {
  cache.publish(EVENTS_CHANNEL, { type: 'ai_status', ...payload })
    .catch(err => console.error('Publish failed:', err.message));
}

cache.on(EVENTS_CHANNEL, message => {
  let payload = null;
  try { payload = JSON.parse(message); } catch (e) { return; }
  if (payload && payload.type) dispatchEvent(payload);
});


// --- Ensure tables ---
async function ensureUsersAndFirstAdmin() {
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255),
    name VARCHAR(200),
    role VARCHAR(20) NOT NULL DEFAULT 'tutor',
    is_active BOOLEAN NOT NULL DEFAULT true,
    avatar TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS user_branches (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    branch_id INT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, branch_id)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token VARCHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS api_keys (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    prefix VARCHAR(16) NOT NULL,
    key_hash VARCHAR(64) NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT ARRAY['read']::TEXT[],
    branch_ids INT[] NOT NULL DEFAULT ARRAY[]::INT[],
    rate_limit_per_min INT,
    created_at TIMESTAMPTZ DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    last_used_ip VARCHAR(45),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS branches (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS groups (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    tutor_id INT REFERENCES users(id) ON DELETE SET NULL,
    cover_path TEXT,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS students (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    group_id INT REFERENCES groups(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    photo_path TEXT,
    profile JSONB,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS settings (
    key VARCHAR(200) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS entries (
    id SERIAL PRIMARY KEY,
    group_id INT REFERENCES groups(id) ON DELETE CASCADE,
    module_id INT REFERENCES modules(id) ON DELETE SET NULL,
    student_name VARCHAR(200),
    lesson_date DATE,
    lesson_time TIME,
    description TEXT,
    photo_path TEXT,
    photo_original_path TEXT,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS project_files (
    id SERIAL PRIMARY KEY,
    entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
    token VARCHAR(64) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    path TEXT NOT NULL,
    size INT DEFAULT 0,
    detached_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS entry_photos (
    id SERIAL PRIMARY KEY,
    entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
    photo_path TEXT NOT NULL,
    photo_original_path TEXT,
    caption TEXT,
    sort_order INT DEFAULT 0,
    face_scanned_at TIMESTAMPTZ,
    face_img_width INT,
    face_img_height INT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS modules (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT '',
    photo_path TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS feedbacks (
    id SERIAL PRIMARY KEY,
    feedback_date DATE NOT NULL,
    group_id INT REFERENCES groups(id) ON DELETE CASCADE,
    resident VARCHAR(200) NOT NULL,
    topic TEXT,
    past_review TEXT,
    short_message_ids INT[] DEFAULT '{}',
    text TEXT NOT NULL DEFAULT '',
    ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
    ai_profile VARCHAR(100),
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    sent_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_reports (
    id SERIAL PRIMARY KEY,
    group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    lesson_date DATE NOT NULL,
    lesson_time TIME,
    topic TEXT,
    text TEXT NOT NULL,
    text_original TEXT,
    text_ai TEXT,
    ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
    ai_checked_at TIMESTAMPTZ,
    ai_error TEXT,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_report_versions (
    id SERIAL PRIMARY KEY,
    lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'manual',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS short_messages (
    id SERIAL PRIMARY KEY,
    resident VARCHAR(200) NOT NULL,
    lesson_date DATE,
    topic TEXT,
    message TEXT NOT NULL DEFAULT '',
    used BOOLEAN NOT NULL DEFAULT false,
    used_at DATE,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS student_work_marks (
    id SERIAL PRIMARY KEY,
    student_id INT REFERENCES students(id) ON DELETE CASCADE,
    group_id INT REFERENCES groups(id) ON DELETE SET NULL,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    short_message_id INT REFERENCES short_messages(id) ON DELETE SET NULL,
    delta SMALLINT CHECK (delta IN (-1,0,1)) DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS user_settings (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key VARCHAR(100) NOT NULL,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, key)
  )`);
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
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_threads (
    id SERIAL PRIMARY KEY,
    tutor_id INT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    last_message_at TIMESTAMPTZ DEFAULT now(),
    last_message_text VARCHAR(300),
    tutor_unread INT NOT NULL DEFAULT 0,
    admin_unread INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    purge_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    thread_id INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    sender_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL DEFAULT '',
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    reply_to_id INT REFERENCES chat_messages(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_attachments (
    id SERIAL PRIMARY KEY,
    message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    token VARCHAR(64) UNIQUE NOT NULL,
    path VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    size INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    type VARCHAR(50) NOT NULL,
    level VARCHAR(20) NOT NULL DEFAULT 'info',
    title VARCHAR(200) NOT NULL,
    body TEXT,
    link VARCHAR(255),
    target JSONB,
    admin_only BOOLEAN NOT NULL DEFAULT false,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notification_reads (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, notification_id)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS banned_ips (
    ip VARCHAR(45) PRIMARY KEY,
    reason TEXT,
    banned_until TIMESTAMPTZ
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    target JSONB,
    ip VARCHAR(45),
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS photo_jobs (
    id SERIAL PRIMARY KEY,
    entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
    action VARCHAR(50) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    before_path TEXT,
    after_path TEXT,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS student_photos (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    photo_path TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS group_photos (
    id SERIAL PRIMARY KEY,
    group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    photo_path TEXT NOT NULL,
    photo_original_path TEXT,
    face_scanned_at TIMESTAMPTZ,
    face_img_width INT,
    face_img_height INT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS student_face_refs (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    photo_path VARCHAR(255) NOT NULL,
    embedding JSONB NOT NULL,
    det_score REAL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS photo_faces (
    id SERIAL PRIMARY KEY,
    source_type VARCHAR(20) NOT NULL,
    source_id INT NOT NULL,
    photo_path VARCHAR(255) NOT NULL,
    bbox JSONB NOT NULL,
    embedding JSONB NOT NULL,
    det_score REAL DEFAULT 0,
    student_id INT REFERENCES students(id) ON DELETE SET NULL,
    confidence REAL DEFAULT 0,
    best_student_id INT REFERENCES students(id) ON DELETE SET NULL,
    best_score REAL NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS face_scan_jobs (
    id SERIAL PRIMARY KEY,
    source_type VARCHAR(20) NOT NULL,
    source_id INT NOT NULL,
    photo_path VARCHAR(255) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    faces_found INT NOT NULL DEFAULT 0,
    faces_matched INT NOT NULL DEFAULT 0,
    matched_names TEXT,
    error TEXT,
    user_id INT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS broken_images (
    id SERIAL PRIMARY KEY,
    source_key VARCHAR(100),
    source_table VARCHAR(100),
    source_column VARCHAR(100),
    source_id INT,
    photo_path TEXT,
    label TEXT,
    row_snapshot JSONB,
    column_value TEXT,
    reason TEXT,
    deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS share_links (
    id SERIAL PRIMARY KEY,
    token VARCHAR(64) UNIQUE NOT NULL,
    scope_type VARCHAR(50) NOT NULL,
    scope_id INT NOT NULL,
    password_hash VARCHAR(255),
    expires_at TIMESTAMPTZ,
    max_downloads INT,
    download_count INT DEFAULT 0,
    created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_settings_key ON settings(key)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_entries_group ON entries(group_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_feedbacks_branch ON feedbacks(branch_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_feedbacks_date ON feedbacks(feedback_date DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_lesson_reports_group_date ON lesson_reports(group_id, lesson_date)`);

  // First admin
  if (ADMIN_PASSWORD) {
    const { rows } = await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
    if (!rows.length) {
      const hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
      await pool.query(
        'INSERT INTO users (username, password_hash, name, role) VALUES ($1, $2, $3, $4)',
        [ADMIN_USERNAME, hash, 'Администратор', 'admin']
      );
      console.log(`Создан первый администратор: ${ADMIN_USERNAME}`);
    }
  }
}

// --- Scheduled tasks ---
async function purgeScheduledDeletions() { /* implemented per-domain */ }
setInterval(() => {
  sweepOrphanedUploads({ pool, storage }).catch(() => {});
}, 60 * 60 * 1000);
setInterval(() => {
  purgeOldNotifications({ pool, getSetting }).catch(() => {});
}, 60 * 60 * 1000);

ensureUsersAndFirstAdmin().catch(err => console.error('Ensure tables failed:', err.message));


// --- Build app with all routes ---
const app = buildApp({
  pool,
  cache,
  storage,
  PORT,
  HTTPS_PORT,
  bcrypt,
  getSetting,
});

// --- SSE /api/events (registered on the built app) ---
app.get('/api/events', async (req, res) => {
  try {
    const token = req.headers['x-auth-token'] || req.query.token;
    const user = await loadUserByToken({ pool, cache, token });
    if (!user || !user.is_active) return res.status(401).end();
  } catch (e) {
    return res.status(500).end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(':ok\n\n');
  sseClients.add(res);
  const ping = setInterval(() => {
    try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); sseClients.delete(res); }
  }, 25000);
  req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
});

// --- HTTPS ---
let httpsServer;
const certFile = path.join(__dirname, 'certs', 'cert.pem');
const keyFile = path.join(__dirname, 'certs', 'key.pem');
if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
  httpsServer = https.createServer(
    { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) },
    app
  );
  httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    console.log(`HTTPS : ${HTTPS_PORT}`);
  });
} else {
  console.warn(`HTTPS сертификат не найден (${certFile}), HTTPS отключён`);
}

const httpServer = app.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP  : ${PORT}`);
});

module.exports = { app, pool, cache, storage, httpServer, httpsServer };
