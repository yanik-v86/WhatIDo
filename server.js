const express = require('express');
const { Pool, types } = require('pg');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const helmet = require('helmet');
const bcrypt = require('bcrypt');
const heicConvert = require('heic-convert');
const { createEntryAutoChecker, createPhotoEnhanceWorker, createLessonReportChecker, createFeedbackWriter, createNoteTitleWorker, createFaceScanWorker, createQuizAiWorker, createDigestPublisher, createFarewellWorker } = require('./worker');
const { createZipWriter, renderStudentReport } = require('./student-report');

const { createStorage, mimeFor } = require('./storage');
const { createRedis } = require('./redis');
const { buildEntryDiff, textDiff, normalizeEditSource, stripDiffs } = require('./diff');
const { DEFAULT_USER_COLOR, normalizeUserColor, randomUserColor } = require('./lib/users');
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
  assertRestoreSpace,
  assertRestoreUploadSpace,
  backupRequestTimeoutMs,
  isDiskFullError,
  parseBackupLimitMb,
  removeTempDir,
  tarEntryFilter,
  sweepRestoreTempDirs,
} = require('./lib/restore');
const {
  BACKUP_TTL_MS,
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
} = require('./lib/backup-tickets');
const { normalizeStudentStatus, ensureStudentsTable } = require('./lib/students');
const { lessonReportWriteBlocked, findCurrentLessonTopic } = require('./lib/lesson-reports');
const { groupOwnedBy } = require('./lib/groups');
const { ensureProjectFileSizeColumn, backfillProjectFileSizes } = require('./lib/file-sizes');
const { resolveImgbbEndpoint, friendlyApiError } = require('./lib/feedback-imgbb');
const { ensureFarewellTable, createFarewell, listFarewells, listFarewellTemplates, findFarewell, setFarewellStatus, updateFarewellText, setFarewellSent, farewellForUser, deleteFarewell, restoreFarewell, deleteFarewellPermanent, FAREWELL_AI_DEFAULT_PROMPT } = require('./lib/farewell');
const {
  listGradeScales,
  createGradeScale,
  updateGradeScale,
  deleteGradeScale,
  listGradeImages,
} = require('./lib/quiz-grades');
const {
  QUIZ_MEDIA_EXT,
  mediaKind: quizMediaKind,
  ensureQuizTables,
  quizError,
  listQuizzes,
  createQuiz,
  rotatePublicToken,
  getQuiz,
  saveQuiz,
  softDeleteQuiz,
  restoreQuiz,
  deleteQuizPermanent,
  setCover: setQuizCover,
  addAsset: addQuizAsset,
  updateAsset: updateQuizAsset,
  deleteAsset: deleteQuizAsset,
  startAttempt: startQuizAttempt,
  restartAttempt: restartQuizAttempt,
  submitAttempt: submitQuizAttempt,
  getPublicQuiz,
  startPublicAttempt,
  submitPublicAttempt,
  lookupSystemOptions,
  lookupPublicQuizOptions,
  listAttempts: listQuizAttempts,
  getAttempt: getQuizAttempt,
  studentQuizResults,
  quizStats,
  purgeQuizzes,
  cleanupQuizAssets,
  normalizeQuizPins,
} = require('./lib/quizzes');
const { generateQuizDraft, normalizeQuizAiRequest } = require('./lib/quiz-ai');
const {
  ensureQuizAiJobsTable,
  createQuizAiJob,
  findActiveQuizAiJob,
  getQuizAiJob,
  listQuizAiJobs,
} = require('./lib/quiz-ai-jobs');
const { aiHttpErrorFromResponse, aiHttpErrorText, aiHttpErrorDetail } = require('./lib/ai-errors');
const { findBrokenFaceRefs, scanAllBrokenFaceRefs, cleanupAllBrokenFaceRefs, deleteFaceRef } = require('./lib/photo-cleanup');
const {
  ensureDocsTables,
  docsTree,
  getArticle: getDocArticle,
  createSection: createDocSection,
  updateSection: updateDocSection,
  deleteSection: deleteDocSection,
  reorderSections: reorderDocSections,
  createArticle: createDocArticle,
  updateArticle: updateDocArticle,
  deleteArticle: deleteDocArticle,
  reorderArticles: reorderDocArticles,
  registerImage: registerDocImage,
  listDocImages: listDocImages,
  deleteDocImage: deleteDocImage,
  updateDocImageCaption: updateDocImageCaption,
  listAllImages: listAllDocImages,
  listAllFiles: listAllDocFiles,
  registerFile: registerFile,
  listDocFiles,
  listUnattachedDocFiles,
  attachDocFile,
  replaceDocFile,
  deleteDocFile,
  searchArticles: searchDocArticles,
  publicTree: publicDocTree,
  publicArticle: publicDocArticle,
  docsError,
} = require('./lib/docs');
const {
  achError,
  normAchDate,
  achRecordFields,
  achFieldsError,
  ACH_TYPE_NAME_MAX,
  ACH_VALUE_MAX,
  ACH_NOTE_MAX,
  listTypes: achListTypes,
  createType: achCreateType,
  updateType: achUpdateType,
  deleteType: achDeleteType,
  reorderTypes: achReorderTypes,
  listForStudent: achListForStudent,
  createRecord: achCreateRecord,
  updateRecord: achUpdateRecord,
  deleteRecord: achDeleteRecord,
} = require('./lib/achievements');
const { ensureSidebarItemsTable, listSidebarItems, normalizeSidebarPayload, normalizeSidebarMarks } = require('./lib/sidebar');
const { ensureDigestTable, listDigests, createDigest, updateDigest, softDeleteDigest, restoreDigest, deleteDigestPermanent, toggleDigestPin, listDigestImages, addDigestImage, deleteDigestImage, publishDueDigests } = require('./lib/digest');
const {
  ensureCalendarEventsTable,
  normalizeCalendarRange,
  normalizeCalendarWeekStart,
  normalizeCalendarDayTime,
  calendarDayRange,
  CALENDAR_WEEK_START_DEFAULT,
  CALENDAR_DAY_START_DEFAULT,
  CALENDAR_DAY_END_DEFAULT,
  calendarTarget,
  calendarAudience,
  listCalendarAssignableUsers,
  listCalendarEvents,
  createCalendarEvents,
  updateCalendarEvent,
  softDeleteCalendarEvent,
  restoreCalendarEvent,
  deleteCalendarEventPermanent,
  listCalendarActions,
  getCalendarAction,
  undoCalendarAction,
  listWorkspaceSources,
  createCalendarReminderWorker,
} = require('./lib/calendar');
const { parseTaskKey, getTaskStates, getClosures, saveStepState, closeTask, reopenTask, ensurePostLessonTaskTables } = require('./lib/post-lesson-tasks');
const { normalizeEntryClientId, findEntryByClientId, entryExistsByClientId } = require('./lib/entry-submit');

const https = require('https');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

types.setTypeParser(1082, v => v);

const app = express();
app.set('etag', false);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20, connectionTimeoutMillis: 10000 });
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const storage = createStorage({ dir: UPLOADS_DIR });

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
    notifyEntryCreated(payload && payload.id).catch(err => console.error('Notify entry:', err.message));
  }
});

const cache = createRedis({ url: process.env.REDIS_URL, prefix: process.env.REDIS_PREFIX });
const SETTINGS_TTL_MS = 30 * 1000;
const PUBLIC_TTL_MS = 60 * 1000;
const SHARE_TTL_MS = 60 * 1000;
const STATS_TTL_MS = 15 * 1000;
const SYSTEM_TTL_MS = 30 * 1000;
const SESSION_CACHE_TTL_MS = 30 * 1000;

async function cacheGet(key) {
  return cache.get(key);
}

async function cacheSet(key, value, ttlMs) {
  return cache.set(key, value, ttlMs);
}

function cacheDrop(keyPrefix) {
  cache.dropPrefix(keyPrefix).catch(err => console.error('Cache drop failed:', err.message));
}

async function cacheWrap(key, ttlMs, fn) {
  return cache.wrap(key, ttlMs, fn);
}

function scopeKey(user) {
  if (!user) return 'anon';
  const s = branchScope(user);
  if (s.admin) return 'all';
  return s.ids.length ? s.ids.slice().sort((a, b) => a - b).join('-') : 'none';
}

function invalidateSettings() { cacheDrop('setting:'); cacheDrop('share:payload:'); cacheDrop('public-settings'); }
function invalidateStudents() { cacheDrop('students:'); }
function invalidateGroups() { cacheDrop('groups:'); cacheDrop('students:'); cacheDrop('share:payload:'); }
function invalidateEntries() { cacheDrop('entries:'); cacheDrop('students:'); cacheDrop('share:payload:'); }
function invalidateLessonReports() {
  cacheDrop('lessons:'); cacheDrop('stats:'); cacheDrop('dashboard:');
  broadcastLessonChanged();
}
function invalidateFeedbacks() {
  cacheDrop('feedbacks:');
  broadcastFeedbackChanged();
}
function invalidateSessions() { cacheDrop('session:'); }
function invalidateApiKeys() { cacheDrop('apikey:'); cacheDrop('rl:apikey'); }

const EVENTS_CHANNEL = 'whatido:events';
const AI_WAKE_CHANNEL = 'whatido:wake:ai';
const PHOTO_WAKE_CHANNEL = 'whatido:wake:photo';
const LESSON_AI_WAKE_CHANNEL = 'whatido:wake:lesson-ai';
const FEEDBACK_WAKE_CHANNEL = 'whatido:wake:feedback';
const NOTE_AI_WAKE_CHANNEL = 'whatido:wake:note-ai';
const FAREWELL_WAKE_CHANNEL = 'whatido:wake:farewell';
const FACE_SCAN_WAKE_CHANNEL = 'whatido:wake:face-scan';
const QUIZ_AI_WAKE_CHANNEL = 'whatido:wake:quiz-ai';

function createWorkerBus(channel) {
  return {
    publish() {
      cache.publish(channel, { t: Date.now() }).catch(err => console.error('Publish failed:', err.message));
    },
    subscribe(fn) {
      return cache.on(channel, fn);
    },
  };
}

const sseClients = new Set();

function writeFrame(event, data, onlyUserId) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const uid = onlyUserId == null ? null : Number(onlyUserId);
  for (const client of sseClients) {
    if (uid != null && Number(client._sseUserId) !== uid) continue;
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
  if (payload && payload.type === 'farewell_status') {
    writeFrame('farewell_status', payload);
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
  if (payload && payload.type === 'quiz_ai_status') {
    writeFrame('quiz_ai_status', {
      job: payload.job,
      ts: Date.now(),
    }, payload.job && payload.job.user_id);
    return;
  }
  if (payload && (payload.type === 'entries_changed' || payload.type === 'lessons_changed' || payload.type === 'shorts_changed' || payload.type === 'notes_changed' || payload.type === 'quizzes_changed')) {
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

function broadcastQuizzesChanged() {
  cache.publish(EVENTS_CHANNEL, { type: 'quizzes_changed' })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastQuizAiStatus(job) {
  cache.publish(EVENTS_CHANNEL, { type: 'quiz_ai_status', job })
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

app.get('/api/events', async (req, res) => {
  let user = null;
  try {
    const token = req.headers['x-auth-token'] || req.query.token;
    user = await loadUserByToken(token);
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
  res._sseUserId = user.id;
  sseClients.add(res);
  const ping = setInterval(() => {
    try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); sseClients.delete(res); }
  }, 25000);
  req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
});
function invalidateShare() { cacheDrop('share:payload:'); }
function invalidateStats() { cacheDrop('stats:'); cacheDrop('dashboard:'); cacheDrop('system-info'); }
function invalidateAll() { cache.clear().catch(err => console.error('Cache clear failed:', err.message)); }

// --- Notifications ---
const NOTIFY_CHANNEL = 'whatido:notifications';
const NOTIFY_RETENTION_DEFAULT_DAYS = 30;

const NOTIFY_TYPES = {
  'entry.new': { label: 'Новая запись в журнале', hint: 'Ответ ученика отправлен через форму или запись добавлена вручную', icon: 'book-open', level: 'info', enabled: true, admin: false },
  'entry.ai.corrected': { label: 'ИИ исправил текст', hint: 'Автопроверка изменила текст записи', icon: 'sparkles', level: 'info', enabled: false, admin: false },
  'entry.ai.error': { label: 'Ошибка автопроверки текста', hint: 'ИИ не смог обработать запись после всех попыток', icon: 'bot', level: 'warning', enabled: true, admin: false },
  'photo.job.done': { label: 'Фото обработано', hint: 'Нейросеть или сервер улучшили фото в записи', icon: 'image', level: 'info', enabled: true, admin: false },
  'photo.job.error': { label: 'Ошибка обработки фото', hint: 'Очередь улучшения фото исчерпала попытки', icon: 'image-off', level: 'warning', enabled: true, admin: false },
  'ip.ban': { label: 'IP отправлен в бан', hint: 'Автоблокировка за спам или подбор пароля либо блокировка вручную', icon: 'shield-off', level: 'warning', enabled: true, admin: true },
  'backup.restore': { label: 'Восстановление из бэкапа', hint: 'Данные системы заменены содержимым архива', icon: 'database', level: 'critical', enabled: true, admin: true },
  'backup.create': { label: 'Создан архив бэкапа', hint: 'Архив данных скачан из админ-панели', icon: 'download', level: 'info', enabled: false, admin: true },
  'system.test': { label: 'Тестовое уведомление', hint: 'Проверка доставки уведомлений из настроек', icon: 'send', level: 'info', enabled: true, admin: true, hidden: true },
  'lesson.report': { label: 'Отчёт о занятии', hint: 'Тьютор сохранил отчёт о том, что прошли на занятии', icon: 'notebook-pen', level: 'info', enabled: true, admin: false },
  'lesson.ai.formatted': { label: 'Отчёт оформлен по шаблону', hint: 'ИИ привёл текст отчёта о занятии к деловому виду', icon: 'file-check', level: 'info', enabled: false, admin: false },
  'feedback.ai.ready': { label: 'Отзыв сгенерирован', hint: 'ИИ сформировал отзыв по результатам занятия', icon: 'message-square-heart', level: 'info', enabled: true, admin: false },
  'feedback.ai.error': { label: 'Ошибка генерации отзыва', hint: 'ИИ не смог обработать отзыв после всех попыток', icon: 'message-square-x', level: 'warning', enabled: true, admin: false },
  'farewell.ai.done': { label: 'Прощальное сообщение готово', hint: 'ИИ сформировал прощальное сообщение об ученике', icon: 'mail-x', level: 'info', enabled: true, admin: true },
  'farewell.ai.error': { label: 'Ошибка прощального сообщения', hint: 'ИИ не смог сформировать прощальное сообщение после всех попыток', icon: 'mail-warning', level: 'warning', enabled: true, admin: true },
  'face.scan.done': { label: 'Найдены лица на фото', hint: 'Фоновая проверка нашла лица на загруженном фото. Сколько именно — в тексте уведомления', icon: 'scan-face', level: 'info', enabled: false, admin: false },
  'face.recognized': { label: 'Ученики распознаны на фото', hint: 'Фоновая проверка сопоставила лица с эталонами и назвала учеников', icon: 'user-round-check', level: 'info', enabled: true, admin: false },
  'face.scan.error': { label: 'Ошибка проверки лиц', hint: 'Сервис face-id недоступен или очередь проверки исчерпала попытки', icon: 'scan-search', level: 'warning', enabled: true, admin: false },
  'photo.broken_link': { label: 'Битые ссылки на фото лиц', hint: 'В базе остались ссылки на фото, файлы которых удалены. Требуется очистка ссылок', icon: 'image-off', level: 'warning', enabled: true, admin: true },
  'chat.message': { label: 'Новое сообщение в чате', hint: 'Тьютор написал в личный чат администрации', icon: 'bell', level: 'info', enabled: true, admin: true },
  'digest.published': { label: 'Новый дайджест', hint: 'Опубликован новый дайджест с важными сообщениями', icon: 'newspaper', level: 'info', enabled: true, admin: false },
  'calendar.reminder': { label: 'Напоминание о событии', hint: 'За выбранное время до события в личном или общем календаре', icon: 'bell-ring', level: 'info', enabled: true, admin: false },
};

function notifySettingKey(type) {
  return 'notify_' + String(type).replace(/\./g, '_');
}

function notifyCatalog() {
  return Object.entries(NOTIFY_TYPES)
    .filter(([, spec]) => !spec.hidden)
    .map(([type, spec]) => ({
      type,
      key: notifySettingKey(type),
      label: spec.label,
      hint: spec.hint,
      icon: spec.icon,
      level: spec.level || 'info',
      admin_only: !!spec.admin,
      default_enabled: spec.enabled !== false,
    }));
}

async function notifyTypeEnabled(type) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return false;
  if (String(await getSetting('notify_enabled', 'true')) === 'false') return false;
  const def = spec.enabled !== false ? 'true' : 'false';
  return String(await getSetting(notifySettingKey(type), def)) !== 'false';
}

const notifyClients = new Set();

function notificationVisible(user, n) {
  if (!user) return false;
  if (n.user_id != null) return Number(user.id) === Number(n.user_id);
  if (user.role === 'admin') return true;
  if (n.admin_only) return false;
  if (n.branch_id === null || n.branch_id === undefined) return true;
  return (user.branch_ids || []).map(Number).includes(Number(n.branch_id));
}

function writeNotifyFrame(client, event, data) {
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function publishNotification(row) {
  cache.publish(NOTIFY_CHANNEL, row).catch(err => console.error('Notify publish failed:', err.message));
}

cache.on(NOTIFY_CHANNEL, message => {
  let payload = null;
  try { payload = JSON.parse(message); } catch (e) { return; }
  if (!payload || !payload.id) return;
  for (const client of [...notifyClients]) {
    if (!notificationVisible(client.user, payload)) continue;
    try { writeNotifyFrame(client, 'notification', payload); } catch (e) { notifyClients.delete(client); }
  }
});

async function pushNotification({ type, title, body, link, target, branchId, level, adminOnly, userId }) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return null;
  if (!(await notifyTypeEnabled(type))) return null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO notifications (type, level, title, body, link, target, admin_only, branch_id, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, type, level, title, body, link, target, admin_only, branch_id, user_id, created_at`,
      [
        type,
        level || spec.level || 'info',
        String(title || spec.label).slice(0, 200),
        body ? String(body).slice(0, 2000) : null,
        link || null,
        target && Object.keys(target).length ? JSON.stringify(target) : null,
        adminOnly === undefined ? !!spec.admin : !!adminOnly,
        branchId || null,
        Number.isInteger(Number(userId)) && Number(userId) > 0 ? Number(userId) : null,
      ]
    );
    const row = rows[0];
    publishNotification(row);
    return row;
  } catch (e) {
    console.error('Notification failed:', type, e.message);
    return null;
  }
}

async function notifyEntry(entryIdOrJob, { type, title, body, link, target, level }) {
  if (entryIdOrJob && typeof entryIdOrJob === 'object' && !Array.isArray(entryIdOrJob)) {
    const job = entryIdOrJob;
    if (job.group_photo_id) {
      return notifyGroupPhoto(job.group_photo_id, { type, title, body, link, target, level });
    }
    return notifyEntry(job.entry_id, { type, title, body, link, target, level });
  }
  const entryId = entryIdOrJob;
  const id = parseInt(entryId, 10);
  if (!Number.isInteger(id) || id < 1) return null;
  const { rows } = await pool.query(
    `SELECT e.id, e.student_name, e.group_id, g.name AS group_name, g.branch_id
     FROM entries e LEFT JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const ctx = rows[0];
  const fill = s => String(s === null || s === undefined ? '' : s)
    .replace(/\{student\}/g, ctx.student_name || '—')
    .replace(/\{group\}/g, ctx.group_name || '—');
  return pushNotification({
    type,
    level,
    title: fill(title),
    body: fill(body),
    link: link || 'journal.html',
    target: Object.assign({ entry_id: ctx.id, student_name: ctx.student_name, group_name: ctx.group_name }, target || {}),
    branchId: ctx.branch_id,
  });
}

async function notifyGroupPhoto(groupPhotoId, { type, title, body, link, target, level }) {
  const id = parseInt(groupPhotoId, 10);
  if (!Number.isInteger(id) || id < 1) return null;
  const { rows } = await pool.query(
    `SELECT gp.id, gp.group_id, g.name AS group_name, g.branch_id
     FROM group_photos gp LEFT JOIN groups g ON g.id = gp.group_id WHERE gp.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const ctx = rows[0];
  const fill = s => String(s === null || s === undefined ? '' : s)
    .replace(/\{student\}/g, '')
    .replace(/\{group\}/g, ctx.group_name || '—');
  return pushNotification({
    type,
    level,
    title: fill(title),
    body: fill(body),
    link: link || 'groups.html',
    target: Object.assign({ group_photo_id: ctx.id, group_id: ctx.group_id, group_name: ctx.group_name }, target || {}),
    branchId: ctx.branch_id,
  });
}

async function notifyEntryCreated(entryId) {
  return notifyEntry(entryId, {
    type: 'entry.new',
    title: 'Новая запись: {student}',
    body: 'Группа {group}',
  });
}

async function notifyEntryAi(payload) {
  const status = payload && payload.status;
  if (status !== 'done' && status !== 'error') return null;
  if (status === 'done' && String(payload.description ?? '') === String(payload.description_original ?? '')) return null;
  if (status === 'error') {
    const err = payload.error ? ' · ' + String(payload.error).slice(0, 300) : '';
    return notifyEntry(payload.id, {
      type: 'entry.ai.error',
      title: 'ИИ не смог проверить текст: {student}',
      body: `Группа {group}${err}`,
      target: { error: payload.error || null },
    });
  }
  return notifyEntry(payload.id, {
    type: 'entry.ai.corrected',
    title: 'ИИ исправил текст: {student}',
    body: 'Группа {group}',
  });
}

async function purgeOldNotifications() {
  const raw = parseInt(await getSetting('notify_retention_days', String(NOTIFY_RETENTION_DEFAULT_DAYS)), 10);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 365) : NOTIFY_RETENTION_DEFAULT_DAYS;
  const { rowCount } = await pool.query(
    `DELETE FROM notifications WHERE created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  if (rowCount) console.log(`Notifications pruned: ${rowCount} (older than ${days} days)`);
}

async function ensureNotificationsTable() {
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
    user_id INT REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE CASCADE`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_branch_id ON notifications(branch_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id) WHERE user_id IS NOT NULL`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notification_reads (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, notification_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('notify_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('notify_retention_days', $1) ON CONFLICT (key) DO NOTHING`,
    [String(NOTIFY_RETENTION_DEFAULT_DAYS)]
  );
  for (const [type, spec] of Object.entries(NOTIFY_TYPES)) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      [notifySettingKey(type), spec.enabled !== false ? 'true' : 'false']
    );
  }
}

const CHAT_RETENTION_DEFAULT_DAYS = 365;
const CHAT_BODY_MAX = 5000;
const CHAT_ATTACH_MAX = 10;
const CHAT_ALLOWED_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif',
  '.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.ods',
  '.xls', '.xlsx', '.csv', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.tar', '.gz',
]);

function chatUploadFilter(req, file, cb) {
  file.originalname = fixFilename(file.originalname);
  const ext = path.extname(file.originalname).toLowerCase();
  if (!CHAT_ALLOWED_EXT.has(ext)) return cb(new Error('Not allowed extension'));
  cb(null, true);
}

async function ensureChatTables() {
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_threads (
    id SERIAL PRIMARY KEY,
    tutor_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    peer_id INT REFERENCES users(id) ON DELETE CASCADE,
    last_message_at TIMESTAMPTZ DEFAULT now(),
    last_message_text VARCHAR(300),
    tutor_unread INT NOT NULL DEFAULT 0,
    admin_unread INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (tutor_id, peer_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_threads_last_message ON chat_threads(last_message_at DESC)`);
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_threads DROP CONSTRAINT IF EXISTS chat_threads_tutor_id_key');
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS peer_id INT REFERENCES users(id) ON DELETE CASCADE');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_threads_pair ON chat_threads (tutor_id, peer_id)');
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
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to_id INT REFERENCES chat_messages(id) ON DELETE SET NULL');
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_messages_reply ON chat_messages(reply_to_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_attachments (
    id SERIAL PRIMARY KEY,
    message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    token VARCHAR(64) UNIQUE NOT NULL,
    path VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    size INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_attachments_message ON chat_attachments(message_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_message_user_delete (
    message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deleted_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (message_id, user_id)
  )`);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('chat_retention_days', $1) ON CONFLICT (key) DO NOTHING`,
    [String(CHAT_RETENTION_DEFAULT_DAYS)]
  );
}

async function purgeOldChat() {
  const raw = parseInt(await getSetting('chat_retention_days', String(CHAT_RETENTION_DEFAULT_DAYS)), 10);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 3650) : CHAT_RETENTION_DEFAULT_DAYS;
  const { rows } = await pool.query(
    `SELECT a.path FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
      WHERE m.created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  const msgs = await pool.query(
    `DELETE FROM chat_messages WHERE created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  await pool.query(
    `DELETE FROM chat_threads t WHERE NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = t.id)`
  );
  rows.forEach(r => safeUnlink(r.path));
  if (msgs.rowCount) console.log(`Chat pruned: ${msgs.rowCount} messages, ${rows.length} files (older than ${days} days)`);
}

function notificationsScope(user) {
  const s = branchScope(user);
  if (s.admin) return { cond: '(n.user_id IS NULL OR n.user_id = $1)', params: [] };
  const params = [];
  let branch = 'n.admin_only = false';
  if (s.ids.length) {
    branch += ` AND (n.branch_id IS NULL OR n.branch_id IN (${s.ids.map(id => '$' + (params.push(id) + 1)).join(',')}))`;
  } else {
    branch += ' AND n.branch_id IS NULL';
  }
  return { cond: `(n.user_id = $1 OR (n.user_id IS NULL AND ${branch}))`, params };
}

async function notificationsCounts(user) {
  const scope = notificationsScope(user);
  const { rows } = await pool.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE r.user_id IS NULL)::int AS unread
     FROM notifications n
     LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $1
     ${scope.cond ? 'WHERE ' + scope.cond : ''}`,
    [user.id, ...scope.params]
  );
  return rows[0];
}

const BAN_TTL_MS = 24 * 60 * 60 * 1000;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const banKey = ip => 'ban:' + ip;
const failKey = (kind, ip) => 'fail:' + kind + ':' + ip;

function ipOf(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

async function banIP(req, reason, ms) {
  await banIpAddr(ipOf(req), reason, ms, req);
}

const BAN_REASON_LABELS = {
  honeypot: 'Антиспам-поле',
  'login-bruteforce': 'Подбор пароля входа',
  'share-password-bruteforce': 'Подбор пароля ссылки',
  'apikey-bruteforce': 'Подбор API-ключа',
  manual: 'Вручную',
};

async function banIpAddr(ip, reason, ms, actorReq) {
  const until = new Date(Date.now() + ms);
  await cache.set(banKey(ip), { reason, banned_until: until.toISOString() }, ms);
  await pool.query(
    'INSERT INTO banned_ips (ip, reason, banned_until) VALUES ($1, $2, $3) ON CONFLICT (ip) DO UPDATE SET reason = $2, banned_until = $3',
    [ip, reason, until.toISOString()]
  );
  await logAudit(actorReq, 'ip.ban', { ip, reason });
  const hours = Math.max(1, Math.round(ms / 3600000));
  await pushNotification({
    type: 'ip.ban',
    title: `IP отправлен в бан: ${ip}`,
    body: `${BAN_REASON_LABELS[reason] || reason} · блокировка на ${hours} ч.`,
    link: 'bans.html',
    target: { ip, reason },
    adminOnly: true,
  });
  console.log(`IP banned: ${ip} (${reason})`);
}

async function unbanIpAddr(ip) {
  await cache.del(banKey(ip));
  await cache.dropMatch('fail:*:' + ip);
}

async function ipGuard(req, res, next) {
  try {
    const entry = await cache.get(banKey(ipOf(req)));
    if (entry && new Date(entry.banned_until) > new Date()) {
      return res.status(403).json({ error: 'Доступ заблокирован' });
    }
  } catch (e) {
    console.error('IP guard failed:', e.message);
  }
  next();
}

function recordFailure(req, kind, limit, ms) {
  const ip = ipOf(req);
  return cache.incr(failKey(kind, ip), FAIL_WINDOW_MS)
    .then(count => {
      if (count >= limit) {
        return cache.del(failKey(kind, ip))
          .then(() => banIP(req, kind, ms))
          .catch(err => console.error('Ban error:', err));
      }
      return null;
    })
    .catch(err => {
      console.error('recordFailure failed:', err.message);
    });
}

let seededBans = new Set();

async function loadBans() {
  const { rows } = await pool.query('SELECT ip, reason, banned_until FROM banned_ips WHERE banned_until > now()');
  const active = new Set();
  for (const r of rows) {
    active.add(r.ip);
    const ttl = new Date(r.banned_until).getTime() - Date.now();
    if (ttl > 0) await cache.set(banKey(r.ip), { reason: r.reason, banned_until: r.banned_until }, ttl);
  }
  for (const ip of seededBans) {
    if (!active.has(ip)) await cache.del(banKey(ip));
  }
  seededBans = active;
}

app.set('trust proxy', 'loopback');

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('api', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Попробуйте позже.' },
});

const entryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('entry', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Подождите немного.' },
});

const fileLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Math.max(1, parseInt(process.env.FILE_LIMIT_MAX || '1200', 10) || 1200),
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('file', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Попробуйте позже.' },
});

const quizLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Math.max(1, parseInt(process.env.FILE_LIMIT_MAX || '1200', 10) || 1200),
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('quiz-lookup', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Попробуйте позже.' },
});

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase().trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  console.warn('ADMIN_PASSWORD не задан. Первый админ не будет создан автоматически.');
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      mediaSrc: ["'self'", "blob:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(ipGuard);
app.use((req, res, next) => {
  if (!storage.isRemote()) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const uploaded = [];
    if (req.file) uploaded.push(req.file);
    if (Array.isArray(req.files)) uploaded.push(...req.files);
    else if (req.files && typeof req.files === 'object') {
      for (const list of Object.values(req.files)) if (Array.isArray(list)) uploaded.push(...list);
    }
    for (const f of uploaded) {
      if (!f || !f.filename || typeof f.path !== 'string') continue;
      const abs = path.resolve(f.path);
      if (!abs.startsWith(UPLOADS_DIR + path.sep)) continue;
      storage.persist(f.filename, abs).catch(err => console.error('Upload persist failed:', f.filename, err.message));
    }
  });
  next();
});
const { THUMBS_DIR, thumbFileFor, thumbUnlinkFor, createFileTools } = require('./lib/files');
const { safeUnlink, unlinkMedia } = createFileTools(storage);
const ORIGINALS_DIR = path.join(UPLOADS_DIR, '.originals');
const THUMB_WIDTH = 480;
let sharp = null;
try { sharp = require('sharp'); } catch {}
if (sharp) {
  try { fs.mkdirSync(THUMBS_DIR, { recursive: true }); } catch {}
}
try { fs.mkdirSync(ORIGINALS_DIR, { recursive: true }); } catch {}
try { fs.mkdirSync(storage.cacheDir, { recursive: true }); } catch {}

async function sendImageThumb(res, key) {
  const tp = thumbFileFor(key);
  try {
    if (fs.existsSync(tp)) {
      // self-heal: if the original is gone, drop the stale thumb and 404
      const origExists = await storage.head(key);
      if (!origExists) {
        try { fs.unlinkSync(tp); } catch {}
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(tp);
    }
  } catch {}
  const local = await storage.localize(key);
  if (!local) return res.status(404).end();
  if (!sharp) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(local);
  }
  try {
    if (!fs.existsSync(tp)) {
      const tmp = tp + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      await sharp(local).rotate().resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 85 }).toFile(tmp);
      fs.renameSync(tmp, tp);
    }
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(tp);
  } catch {
    try { if (fs.existsSync(tp)) fs.unlinkSync(tp); } catch {}
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(local);
  }
}

app.get('/uploads/thumb/:name', async (req, res) => {
  const name = req.params.name;
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
  return sendImageThumb(res, name);
});

app.get('/uploads/.originals/:name', async (req, res) => {
  const name = req.params.name;
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
  return sendImageThumb(res, `.originals/${name}`);
});

app.use((req, res, next) => {
  const p = req.path;
  if (!p.startsWith('/uploads') && !p.startsWith('/vendor')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.get('/uploads/*', async (req, res) => {
  const key = storage.keyFromPath(req.params[0]);
  if (!key) return res.status(400).end();
  try {
    const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
    if (!ok && !res.headersSent) return res.status(404).end();
  } catch (e) {
    console.error('Upload stream failed:', key, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});
app.get('/favicon.ico', async (req, res) => {
  const p = await getSetting('system_favicon', '');
  const key = p && isSafeUploadPath(p) ? storage.keyFromPath(p) : null;
  if (!key) return res.status(404).end();
  try {
    const buf = await storage.getBuffer(key);
    if (!buf) return res.status(404).end();
    res.type(FAVICON_MIME[(path.extname(p) || '').toLowerCase()] || 'image/x-icon');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch (e) {
    console.error('Favicon serve failed:', key, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});

app.use((req, res, next) => {
  if (req.url.endsWith('.html') || req.url.endsWith('.htm')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
  }
  next();
});
app.use('/vendor', express.static(path.join(__dirname, 'public', 'vendor'), { maxAge: '30d' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/certs/cert.pem', (req, res) => {
  const certPath = path.join(__dirname, 'certs', 'cert.pem');
  if (fs.existsSync(certPath)) {
    res.download(certPath, 'cert.pem');
  } else {
    res.status(404).send('Certificate not found');
  }
});

app.get('/certs/root-ca.pem', (req, res) => {
  const certPath = path.join(__dirname, 'certs', 'root-ca.pem');
  if (fs.existsSync(certPath)) {
    res.download(certPath, 'whatido-root-ca.pem');
  } else {
    res.status(404).send('Root CA not found');
  }
});

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function getDiskInfo() {
  const totalDisk = fs.statfsSync ? fs.statfsSync(__dirname) : null;
  if (totalDisk) {
    const blockSize = totalDisk.bsize || 4096;
    const total = totalDisk.blocks * blockSize;
    const free = totalDisk.bfree * blockSize;
    const used = total - free;
    return {
      total: formatBytes(total),
      total_bytes: total,
      used: formatBytes(used),
      used_bytes: used,
      free: formatBytes(free),
      free_bytes: free,
      used_pct: Math.min(100, Math.max(0, Math.round((used / total) * 100))),
    };
  }
  try {
    const { execSync } = require('child_process');
    const out = execSync('df -B1 .', { encoding: 'utf8' });
    const lines = out.trim().split('\n');
    if (lines.length > 1) {
      const parts = lines[1].split(/\s+/);
      const total = parseInt(parts[1], 10);
      const used = parseInt(parts[2], 10);
      const free = parseInt(parts[3], 10);
      return {
        total: formatBytes(total),
        total_bytes: total,
        used: formatBytes(used),
        used_bytes: used,
        free: formatBytes(free),
        free_bytes: free,
        used_pct: Math.min(100, Math.max(0, Math.round((used / total) * 100))),
      };
    }
  } catch {}
  return null;
}

let appMeta = null;
function getAppMeta() {
  if (appMeta) return appMeta;
  appMeta = { name: 'WhatIDo', version: '', commit: '', commit_date: '' };
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    if (pkg.name) appMeta.name = pkg.name;
    if (pkg.version) appMeta.version = pkg.version;
  } catch {}
  try {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'version.json'), 'utf8'));
    appMeta.commit = v.short || v.full || '';
    appMeta.commit_date = v.date || '';
  } catch {}
  return appMeta;
}

function getDepVersion(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules', name, 'package.json'), 'utf8')).version || null;
  } catch {
    return null;
  }
}

const STACK_DEPS = ['express', 'pg', 'redis', 'sharp', 'multer', 'tar', 'helmet', 'bcrypt', '@aws-sdk/client-s3'];
let depVersions = null;
function getDepVersions() {
  if (!depVersions) {
    depVersions = {};
    for (const name of STACK_DEPS) depVersions[name] = getDepVersion(name);
  }
  return depVersions;
}

function hostOf(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return null;
  }
}

function getRuntimeInfo() {
  const cpus = os.cpus() || [];
  const release = {};
  try {
    for (const line of fs.readFileSync('/etc/os-release', 'utf8').split('\n')) {
      const sep = line.indexOf('=');
      if (sep > 0) release[line.slice(0, sep)] = line.slice(sep + 1).replace(/^"|"$/g, '');
    }
  } catch {}
  let container = null;
  try {
    if (fs.existsSync('/.dockerenv')) container = 'Docker';
    else if (/docker|containerd|kubepods/.test(fs.readFileSync('/proc/1/cgroup', 'utf8'))) container = 'Docker';
    else if (process.env.KUBERNETES_SERVICE_HOST) container = 'Kubernetes';
  } catch {}
  return {
    container,
    os: release.PRETTY_NAME || [release.NAME, release.VERSION_ID].filter(Boolean).join(' ') || os.platform(),
    os_version: release.VERSION_ID || null,
    kernel: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpus: cpus.length,
    cpu_model: cpus[0] ? String(cpus[0].model || '').trim() || null : null,
    cpu_load: os.loadavg().map(v => Math.round(v * 100) / 100),
    mem_total: formatBytes(os.totalmem()),
    mem_free: formatBytes(os.freemem()),
    mem_total_bytes: os.totalmem(),
    mem_free_bytes: os.freemem(),
    uptime_s: Math.round(os.uptime()),
  };
}

function parseCertSan(raw) {
  return String(raw || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => {
      const m = /^(DNS|IP Address|IP|email|URI)\s*:\s*(.+)$/i.exec(s);
      if (!m) return null;
      return { type: /^ip/i.test(m[1]) ? 'IP' : m[1].toUpperCase(), value: m[2].trim() };
    })
    .filter(Boolean);
}

function readTlsInfo() {
  const certFile = path.join(__dirname, 'certs', 'cert.pem');
  const rootFile = path.join(__dirname, 'certs', 'root-ca.pem');
  const base = {
    enabled: false,
    https_port: HTTPS_PORT,
    http_port: PORT,
    cert_path: 'certs/cert.pem',
    cert_url: '/certs/cert.pem',
    root_ca_url: '/certs/root-ca.pem',
    package_url: '/api/setup/tls-package',
    cert_found: fs.existsSync(certFile),
    key_found: fs.existsSync(path.join(__dirname, 'certs', 'key.pem')),
    root_ca_found: fs.existsSync(rootFile),
    root_ca: null,
    subject: null,
    issuer: null,
    self_signed: null,
    is_ca: null,
    valid_from: null,
    valid_to: null,
    valid_from_iso: null,
    valid_to_iso: null,
    days_left: null,
    fingerprint_sha256: null,
    san: [],
    san_count: 0,
    reason: null,
  };
  if (base.root_ca_found) {
    try {
      const rc = new crypto.X509Certificate(fs.readFileSync(rootFile));
      base.root_ca = {
        subject: rc.subject,
        issuer: rc.issuer,
        is_ca: !!rc.ca,
        valid_from: rc.validFrom,
        valid_to: rc.validTo,
        valid_from_iso: rc.validFromDate ? rc.validFromDate.toISOString() : null,
        valid_to_iso: rc.validToDate ? rc.validToDate.toISOString() : null,
        days_left: rc.validToDate ? Math.round((rc.validToDate.getTime() - Date.now()) / 86400000) : null,
        fingerprint_sha256: rc.fingerprint256,
      };
    } catch (err) {
      base.root_ca = { error: err.message };
    }
  }
  if (!base.cert_found) {
    base.reason = 'Файл certs/cert.pem не найден — HTTPS отключён, приложение отвечает только по HTTP';
    return base;
  }
  try {
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile));
    const san = parseCertSan(cert.subjectAltName);
    return {
      ...base,
      enabled: true,
      subject: cert.subject,
      issuer: cert.issuer,
      self_signed: cert.issuer === cert.subject,
      is_ca: !!cert.ca,
      valid_from: cert.validFrom,
      valid_to: cert.validTo,
      valid_from_iso: cert.validFromDate ? cert.validFromDate.toISOString() : null,
      valid_to_iso: cert.validToDate ? cert.validToDate.toISOString() : null,
      days_left: cert.validToDate ? Math.round((cert.validToDate.getTime() - Date.now()) / 86400000) : null,
      fingerprint_sha256: cert.fingerprint256,
      san,
      san_count: san.length,
    };
  } catch (err) {
    base.reason = 'Не удалось разобрать сертификат: ' + err.message;
    return base;
  }
}

async function getStackInfo(cacheStats) {
  const app = getAppMeta();
  const mem = process.memoryUsage();
  let dbVersion = null;
  try {
    const r = await pool.query('SHOW server_version');
    dbVersion = r.rows[0] ? String(r.rows[0].server_version) : null;
  } catch {}
  const remote = storage.isRemote();
  const photoAi = await photoAiHealth(2000);
  return {
    app: {
      name: app.name,
      version: app.version,
      commit: app.commit,
      commit_date: app.commit_date,
      node: process.version,
      pid: process.pid,
      uptime_s: Math.round(process.uptime()),
      rss: formatBytes(mem.rss),
      heap_used: formatBytes(mem.heapUsed),
    },
    deps: getDepVersions(),
    runtime: getRuntimeInfo(),
    database: {
      engine: 'PostgreSQL',
      version: dbVersion,
      host: hostOf(process.env.DATABASE_URL),
      pool_total: pool.totalCount,
      pool_idle: pool.idleCount,
      pool_waiting: pool.waitingCount,
    },
    cache: {
      engine: 'Redis',
      driver: (cacheStats && cacheStats.driver) || null,
      version: (cacheStats && cacheStats.version) || null,
      ready: !!(cacheStats && cacheStats.ready),
      enabled: cacheStats ? !!cacheStats.enabled : null,
      host: hostOf(process.env.REDIS_URL),
      keys: cacheStats ? cacheStats.keys : null,
      used_memory: (cacheStats && cacheStats.used_memory_human) || null,
      uptime_s: cacheStats ? cacheStats.server_uptime_s : null,
      hits: cacheStats ? cacheStats.hits : null,
      misses: cacheStats ? cacheStats.misses : null,
      fallback_ops: cacheStats ? cacheStats.fallbackOps : null,
      errors: cacheStats ? cacheStats.errors : null,
    },
    storage: {
      engine: remote ? 'S3' : 'Файловая система',
      driver: remote ? 's3' : 'local',
      endpoint: hostOf(process.env.S3_ENDPOINT),
      bucket: remote ? (process.env.S3_BUCKET || null) : null,
      region: remote ? (process.env.S3_REGION || null) : null,
      dir: remote ? null : UPLOADS_DIR,
      local_fallback: process.env.STORAGE_LOCAL_FALLBACK === '1',
      keep_local: process.env.STORAGE_KEEP_LOCAL === '1',
    },
    photo_ai: {
      engine: 'Real-ESRGAN + GFPGAN',
      host: hostOf(PHOTO_AI_URL),
      configured: !!photoAi.configured,
      reachable: !!photoAi.reachable,
      latency_ms: photoAi.latency_ms || 0,
      error: photoAi.error || null,
      ready: photoAi.ready ?? null,
      device: photoAi.device || null,
      device_name: photoAi.device_name || null,
      half: photoAi.half ?? null,
      tile: photoAi.tile ?? null,
      driver: photoAi.driver || null,
      cuda: photoAi.cuda || null,
      vram_total_mb: photoAi.vram_total_mb ?? null,
      vram_free_mb: photoAi.vram_free_mb ?? null,
      models: Array.isArray(photoAi.models) ? photoAi.models : [],
      face_models: Array.isArray(photoAi.face_models) ? photoAi.face_models : [],
      loaded: Array.isArray(photoAi.loaded) ? photoAi.loaded : [],
    },
    tls: readTlsInfo(),
  };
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

async function loadUserByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const key = 'session:' + token;
  const cached = await cache.get(key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE s.token = $1 AND s.expires_at > now()
     GROUP BY u.id`,
    [token]
  );
  if (!rows.length) return null;
  await cache.set(key, rows[0], SESSION_CACHE_TTL_MS);
  return rows[0];
}

async function requireAuth(req, res, next) {
  try {
    const token = req.headers['x-auth-token'];
    const user = await loadUserByToken(token);
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.user = user;
    req.authToken = token;
    next();
  } catch (e) {
    console.error('requireAuth error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
    return next();
  }
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
    next();
  });
}

function branchScope(user) {
  if (user.role === 'admin') return { admin: true, ids: null };
  return { admin: false, ids: user.branch_ids || [] };
}

async function optionalAuth(req, res, next) {
  try {
    const token = req.headers['x-auth-token'];
    if (token && typeof token === 'string') {
      const user = await loadUserByToken(token);
      if (user?.is_active) {
        req.user = user;
        req.authToken = token;
      }
    }
  } catch {}
  next();
}

// --- API keys (external access) ---
const API_KEY_PREFIX = 'wsk';
const API_KEY_SCOPES = { read: 'Чтение данных', write: 'Изменение данных' };
const API_KEY_TOUCH_MS = 5 * 60 * 1000;
const API_KEY_DEFAULT_RPM = 120;
const API_KEY_MAX_RPM = 10000;
const API_KEY_MAX_NAME = 150;

const apiKeyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: (req) => {
    const rpm = req.apiKey && req.apiKey.rpm;
    return Number.isInteger(rpm) && rpm > 0 ? Math.min(rpm, API_KEY_MAX_RPM) : API_KEY_DEFAULT_RPM;
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('apikey', 60 * 1000),
  keyGenerator: (req) => (req.apiKey ? 'k' + req.apiKey.id : 'ip' + ipKeyGenerator(ipOf(req))),
  message: { error: 'Превышен лимит запросов для API-ключа' },
});

function hashApiKey(raw) {
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

function apiKeyFromRequest(req) {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(\S+)$/i);
    if (m) return m[1];
  }
  return '';
}

function normalizeApiScopes(v) {
  const list = Array.isArray(v) ? v : (v === undefined || v === null ? [] : [v]);
  const out = [...new Set(list.map(x => String(x).trim().toLowerCase()).filter(x => Object.prototype.hasOwnProperty.call(API_KEY_SCOPES, x)))];
  return out.length ? out : ['read'];
}

function apiKeyPublic(row) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes || ['read'],
    branch_ids: row.branch_ids || [],
    rate_limit_per_min: row.rate_limit_per_min,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    last_used_ip: row.last_used_ip,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    user_id: row.user_id,
    username: row.username || undefined,
    user_name: row.user_name || undefined,
  };
}

function apiKeyUser(row) {
  const owner = {
    id: row.user_id,
    username: row.username,
    name: row.user_name,
    role: row.role,
    is_active: true,
    branch_ids: row.owner_branch_ids || [],
  };
  const limit = (row.branch_ids || []).map(Number).filter(Boolean);
  if (!limit.length) return owner;
  const ownerScope = branchScope(owner);
  const allowed = ownerScope.admin ? limit : limit.filter(id => ownerScope.ids.includes(id));
  return { ...owner, role: 'tutor', branch_ids: allowed };
}

async function loadApiKey(raw) {
  if (!raw || raw.length < 32 || raw.length > 200) return null;
  const key = 'apikey:' + hashApiKey(raw);
  const cached = await cache.get(key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query(
    `SELECT k.id, k.user_id, k.name, k.prefix, k.scopes, k.branch_ids, k.rate_limit_per_min,
            k.expires_at, k.revoked_at,
            u.username, u.name AS user_name, u.role, u.is_active,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS owner_branch_ids
     FROM api_keys k
     JOIN users u ON u.id = k.user_id
     LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE k.key_hash = $1
     GROUP BY k.id, u.id`,
    [hashApiKey(raw)]
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (row.revoked_at || !row.is_active) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
  const value = { id: row.id, name: row.name, scopes: row.scopes || ['read'], user: apiKeyUser(row), rpm: row.rate_limit_per_min };
  await cache.set(key, value, SESSION_CACHE_TTL_MS);
  return value;
}

async function touchApiKey(id, ip) {
  try {
    const marker = 'apikey:touch:' + id;
    const last = await cache.get(marker);
    if (last !== undefined && Date.now() - Number(last) < API_KEY_TOUCH_MS) return;
    await cache.set(marker, Date.now(), API_KEY_TOUCH_MS);
    await pool.query('UPDATE api_keys SET last_used_at = now(), last_used_ip = $1 WHERE id = $2', [ip, id]);
  } catch (e) {
    console.error('api key touch:', e.message);
  }
}

function requireApiKey(scope) {
  return async (req, res, next) => {
    let apiKey = null;
    try {
      const raw = apiKeyFromRequest(req);
      apiKey = await loadApiKey(raw);
      if (!apiKey) {
        if (raw) await recordFailure(req, 'apikey-bruteforce', 30, BAN_TTL_MS);
        return res.status(401).json({ error: 'Invalid or expired API key' });
      }
      if (scope && !apiKey.scopes.includes(scope)) {
        return res.status(403).json({ error: `API key lacks scope: ${scope}` });
      }
      req.apiKey = apiKey;
      req.user = apiKey.user;
      touchApiKey(apiKey.id, ipOf(req));
    } catch (e) {
      console.error('requireApiKey:', e);
      return res.status(500).json({ error: 'Internal server error' });
    }
    next();
  };
}

function apiAudit(req, action, target) {
  const merged = { ...(target || {}), via_api_key: req.apiKey ? req.apiKey.id : null };
  return logAudit(req, action, merged);
}

function branchWhere(user, alias) {
  const s = branchScope(user);
  if (s.admin) return { where: '', params: [] };
  const ids = s.ids;
  if (!ids.length) return { where: ` AND 1 = 0`, params: [] };
  return { where: ` AND ${alias}.branch_id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')})`, params: ids };
}

function assertAccessToGroup(user, groupId, res) {
  const s = branchScope(user);
  if (s.admin) return true;
  return s.ids.includes(Number(groupId));
}

async function groupBelongsToBranches(user, groupId) {
  const s = branchScope(user);
  if (s.admin) return true;
  if (!s.ids.length) return false;
  const { rows } = await pool.query(
    'SELECT 1 AS one FROM groups WHERE id = $1 AND branch_id = ANY($2::int[])',
    [groupId, s.ids]
  );
  return !!rows.length;
}

async function entryAccessible(user, entryId) {
  const { rows } = await pool.query(
    `SELECT e.group_id FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
    [entryId]
  );
  if (!rows.length) return { found: false };
  const groupId = rows[0].group_id;
  if (user.role === 'admin') return { found: true, group_id: groupId };
  const allowed = groupId && (await groupBelongsToBranches(user, groupId));
  if (!allowed) {
    console.warn(`[ACCESS DENIED] entryAccessible: user=${user.id} (${user.username}) branch_ids=${JSON.stringify(user.branch_ids)} entry=${entryId} group_id=${groupId}`);
  }
  return { found: true, group_id: groupId, allowed };
}

function fixFilename(str) {
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

const BLOCKED_EXT = /\.(?:svg|xml|json|map|wasm|php\d?|phtml|asp|aspx|jsp|sh|bat|cmd|cgi|exe|dll|com|msi|scr|hta|vbs|py|r|rb|htaccess)$/i;
const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.ico', '.heic', '.heif', '.jfif']);
const UPLOAD_FILE_LIMIT_MB = Math.max(1, parseInt(process.env.UPLOAD_FILE_LIMIT_MB || '50', 10) || 50);
const UPLOAD_TOTAL_LIMIT_MB = Math.max(UPLOAD_FILE_LIMIT_MB, parseInt(process.env.UPLOAD_TOTAL_LIMIT_MB || '200', 10) || 200);
const MAX_FILE_UPLOAD_BYTES = UPLOAD_FILE_LIMIT_MB * 1024 * 1024;
const MAX_TOTAL_UPLOAD_BYTES = UPLOAD_TOTAL_LIMIT_MB * 1024 * 1024;
const FILE_TOO_LARGE_ERROR = `Файл слишком большой (макс. ${UPLOAD_FILE_LIMIT_MB} МБ)`;
const TOTAL_TOO_LARGE_ERROR = `Суммарный размер файлов слишком велик (макс. ${UPLOAD_TOTAL_LIMIT_MB} МБ)`;
const UPLOAD_REQUEST_TIMEOUT_MS = Math.max(300000, parseInt(process.env.UPLOAD_REQUEST_TIMEOUT_MS || '0', 10) || UPLOAD_TOTAL_LIMIT_MB * 7500);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.jpg';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    const isImageExt = ALLOWED_IMAGE_EXT.has(ext);
    if (file.fieldname === 'photo') {
      if (!isImageExt) {
        return cb(new Error('Only images'));
      }
    }
    if (ext && BLOCKED_EXT.test(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

const ADMIN_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.html', '.htm', '.zip', '.rar', '.7z', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.heic', '.heif', '.jfif']);
const adminUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext && BLOCKED_EXT.test(ext) && !ADMIN_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Not allowed extension'));
    }
    cb(null, true);
  },
});

const DOC_FILE_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf', '.odt', '.ods', '.odp', '.zip', '.rar', '.7z', '.json', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif']);
const docFileUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const original = fixFilename(file.originalname);
      const ext = path.extname(original) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    file.originalname = fixFilename(file.originalname);
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ext || !DOC_FILE_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Not allowed extension'));
    }
    cb(null, true);
  },
});

async function getSetting(key, def) {
  const cached = await cacheGet('setting:' + key);
  if (cached !== undefined) return cached;
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  const value = rows.length ? rows[0].value : def;
  await cacheSet('setting:' + key, value, SETTINGS_TTL_MS);
  return value;
}

async function trashPurgeDays() {
  const v = parseInt(await getSetting('trash_purge_days', '30'), 10);
  return Number.isFinite(v) && v >= 1 && v <= 3650 ? v : 30;
}

const DEFAULT_TIMEZONE = (() => {
  const fromEnv = String(process.env.TZ || '').trim();
  return validTimezone(fromEnv) ? fromEnv : 'Europe/Moscow';
})();

function validTimezone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('ru-RU', { timeZone: tz }); return true; } catch { return false; }
}

async function appTimezone() {
  const v = String(await getSetting('timezone', DEFAULT_TIMEZONE) || '').trim();
  return validTimezone(v) ? v : DEFAULT_TIMEZONE;
}

async function appTodayIso() {
  const tz = await appTimezone();
  const { rows } = await pool.query('SELECT to_char(now() AT TIME ZONE $1, \'YYYY-MM-DD\') AS d', [tz]);
  return rows[0].d;
}

async function appHour12() {
  return (await getSetting('time_format', '24h')) === '12h';
}

function tzDayStart(idx) { return `($${idx}::date::timestamp AT TIME ZONE $TZ$)`; }
function tzDayEnd(idx) { return `($${idx}::date::timestamp + interval '1 day') AT TIME ZONE $TZ$`; }
function tzWall() { return `(now() AT TIME ZONE $TZ$)`; }

function bindTz(sql, params, tz) {
  if (!sql.includes('$TZ$')) return { sql, params };
  params.push(tz);
  return { sql: sql.replace(/\$TZ\$/g, '$' + params.length), params };
}

async function purgeScheduledDeletions() {
  const erefs = await pool.query('SELECT id FROM entries WHERE purge_at IS NOT NULL AND purge_at <= now()');
  for (const r of erefs.rows) {
    await removeEntryFiles(r.id);
    await pool.query('DELETE FROM entries WHERE id = $1', [r.id]);
  }
  const grefs = await pool.query('SELECT id FROM groups WHERE purge_at IS NOT NULL AND purge_at <= now()');
  let gcount = 0;
  for (const g of grefs.rows) {
    if (await hardDeleteGroup(g.id)) gcount++;
  }
  const crefs = await pool.query('SELECT id FROM chat_threads WHERE purge_at IS NOT NULL AND purge_at <= now()');
  let ccount = 0;
  for (const c of crefs.rows) {
    if (await hardDeleteChatThread(c.id)) {
      ccount++;
      publishChat({ type: 'thread_update', thread_id: c.id, tutor_id: null, deleted: true });
    }
  }
  const sres = await pool.query('DELETE FROM short_messages WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const scount = sres.rowCount;
  await pool.query('DELETE FROM user_notes WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const fbres = await pool.query('DELETE FROM feedbacks WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const fbcount = fbres.rowCount;
  const fwres = await pool.query('DELETE FROM farewell_messages WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const fwcount = fwres.rowCount;
  const calres = await pool.query('DELETE FROM calendar_events WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const calCount = calres.rowCount;
  const quizPurge = await purgeQuizzes(pool);
  quizPurge.paths.forEach(p => safeUnlink(p));
  const qcount = quizPurge.count;
  const bires = await pool.query('DELETE FROM broken_images WHERE purge_at IS NOT NULL AND purge_at <= now()');
  const bicount = bires.rowCount;
  const strefs = await pool.query('SELECT id FROM students WHERE purge_at IS NOT NULL AND purge_at <= now()');
  let stcount = 0;
  for (const s of strefs.rows) {
    const { rows: spRows } = await pool.query('SELECT photo_path AS p FROM student_photos WHERE student_id = $1', [s.id]);
    spRows.forEach(r => safeUnlink(r.p));
    await pool.query('DELETE FROM student_photos WHERE student_id = $1', [s.id]);
    const { rows: sRows } = await pool.query('SELECT photo_path AS p FROM students WHERE id = $1 AND photo_path IS NOT NULL', [s.id]);
    sRows.forEach(r => safeUnlink(r.p));
    await pool.query('DELETE FROM students WHERE id = $1', [s.id]);
    stcount++;
  }
  if (erefs.rowCount || gcount || ccount || scount || fbcount || stcount || bicount) {
    invalidateEntries();
    invalidateGroups();
    invalidateStats();
  }
  if (scount) invalidateShorts();
  if (fbcount) invalidateFeedbacks();
  if (stcount) invalidateStudents();
  if (bicount) invalidateAll();
  return { entries: erefs.rowCount, groups: gcount, chat_threads: ccount, short_messages: scount, feedbacks: fbcount, farewell_messages: fwcount, students: stcount, broken_images: bicount, calendar_events: calCount, quizzes: qcount };
}

async function hardDeleteChatThread(threadId) {
  const { rows } = await pool.query(
    `SELECT a.path FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
      WHERE m.thread_id = $1`,
    [threadId]
  );
  const r = await pool.query('DELETE FROM chat_threads WHERE id = $1', [threadId]);
  rows.forEach(x => safeUnlink(x.path));
  return r.rowCount > 0;
}

function removeUpload(file) {
  safeUnlink(file && file.path);
}

async function convertPhoto(file) {
  if (!file || !file.path) return;
  const ext = (path.extname(file.originalname || '') || '').toLowerCase();
  if (ext !== '.heic' && ext !== '.heif' && ext !== '.jfif') return;
  try {
    if (ext === '.jfif') {
      // JFIF is already JPEG, just rename to .jpg for consistency
      const outName = `${path.basename(file.path, path.extname(file.path))}.jpg`;
      const outPath = path.join(path.dirname(file.path), outName);
      fs.renameSync(file.path, outPath);
      file.path = outPath;
      file.filename = outName;
      file.originalname = outName;
      return;
    }
    // HEIC/HEIF conversion
    const outName = `${path.basename(file.path, path.extname(file.path))}.jpg`;
    const outPath = path.join(path.dirname(file.path), outName);
    const jpeg = await heicConvert({ buffer: fs.readFileSync(file.path), format: 'JPEG', quality: 0.92 });
    fs.writeFileSync(outPath, jpeg);
    safeUnlink(file.path);
    file.path = outPath;
    file.filename = outName;
    file.originalname = outName;
  } catch (e) {
    console.error('Photo convert failed:', e);
  }
}

async function removeEntryFiles(entryId) {
  const { rows } = await pool.query(
    `SELECT photo_path AS p FROM entries WHERE id = $1
     UNION ALL
     SELECT path AS p FROM project_files WHERE entry_id = $1
     UNION ALL
     SELECT photo_path AS p FROM entry_photos WHERE entry_id = $1`,
    [entryId]
  );
  rows.forEach(r => safeUnlink(r.p));
}

async function sweepOrphanedUploads() {
  const dir = UPLOADS_DIR;
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const [{ rows: photos }, { rows: files }, { rows: gphotos }, { rows: gporiginals }, { rows: ephotos }, { rows: pendingJobs }, { rows: mphotos }, { rows: sphotos }, { rows: logos }, { rows: studentAvatars }, { rows: userAvatars }, { rows: groupCovers }, { rows: originals }, { rows: jobBefore }, { rows: chatFiles }, { rows: bmarkPhotos }, { rows: faceRefs }, { rows: docPhotos }, { rows: docFiles }, { rows: digestImages }, { rows: digestPreviews }, { rows: quizAssets }, { rows: quizCovers }, { rows: gradeImages }] = await Promise.all([
    pool.query('SELECT photo_path AS p FROM entries WHERE photo_path IS NOT NULL'),
    pool.query('SELECT path AS p FROM project_files'),
    pool.query('SELECT photo_path AS p FROM group_photos'),
    pool.query('SELECT photo_original_path AS p FROM group_photos WHERE photo_original_path IS NOT NULL'),
    pool.query('SELECT photo_path AS p FROM entry_photos'),
    pool.query(`SELECT after_path AS p FROM photo_jobs WHERE status = 'done' AND applied = false AND after_path IS NOT NULL`),
    pool.query('SELECT photo_path AS p FROM modules WHERE photo_path IS NOT NULL'),
    pool.query('SELECT photo_path AS p FROM student_photos'),
    pool.query(`SELECT value AS p FROM settings WHERE key IN ('system_logo', 'system_favicon') AND value IS NOT NULL AND value <> ''`),
    pool.query('SELECT photo_path AS p FROM students WHERE photo_path IS NOT NULL'),
    pool.query('SELECT avatar AS p FROM users WHERE avatar IS NOT NULL'),
    pool.query('SELECT cover_path AS p FROM groups WHERE cover_path IS NOT NULL'),
    pool.query('SELECT photo_original_path AS p FROM entries WHERE photo_original_path IS NOT NULL'),
    pool.query('SELECT before_path AS p FROM photo_jobs WHERE before_path IS NOT NULL'),
    pool.query('SELECT path AS p FROM chat_attachments'),
    pool.query('SELECT photo_path AS p FROM bookmarks WHERE photo_path IS NOT NULL'),
    pool.query('SELECT photo_path AS p FROM student_face_refs'),
    pool.query('SELECT path AS p FROM doc_images'),
    pool.query('SELECT path AS p FROM doc_files'),
    pool.query('SELECT path AS p FROM digest_images'),
    pool.query('SELECT preview_path AS p FROM digests WHERE preview_path IS NOT NULL'),
    pool.query('SELECT path AS p FROM quiz_assets'),
    pool.query('SELECT cover_path AS p FROM quizzes WHERE cover_path IS NOT NULL'),
    pool.query('SELECT image_path AS p FROM quiz_grade_ranges WHERE image_path IS NOT NULL'),
  ]);
  const refs = new Set();
  [...photos, ...files, ...gphotos, ...gporiginals, ...ephotos, ...pendingJobs, ...mphotos, ...sphotos, ...logos, ...studentAvatars, ...userAvatars, ...groupCovers, ...originals, ...jobBefore, ...chatFiles, ...bmarkPhotos, ...faceRefs, ...docPhotos, ...docFiles, ...digestImages, ...digestPreviews, ...quizAssets, ...quizCovers, ...gradeImages].forEach(r => {
    const key = storage.keyFromPath(r.p);
    if (key) refs.add(key);
  });
  const remoteObjects = await storage.listAll('').catch(err => {
    console.error('Storage list failed:', err.message);
    return [];
  });
  for (const obj of remoteObjects) {
    if (!storage.normalizeKey(obj.key) || obj.key.includes('/')) continue;
    if (!refs.has(obj.key)) {
      try { await storage.del(obj.key); } catch (err) { console.error('Upload delete failed:', obj.key, err.message); }
    }
  }
  for (const f of fs.readdirSync(dir)) {
    const fp = path.join(dir, f);
    if (!fs.statSync(fp).isFile()) continue;
    if (!refs.has(f)) {
      try { fs.unlinkSync(fp); } catch {}
    }
  }
  storage.pruneCache();
}

const BROKEN_IMAGE_SOURCES = [
  { key: 'entries.photo_path', table: 'entries', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Главное фото записи' },
  { key: 'entries.photo_original_path', table: 'entries', column: 'photo_original_path', idColumn: 'id', kind: 'column', label: 'Оригинал фото записи' },
  { key: 'entry_photos.photo_path', table: 'entry_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фото записи' },
  { key: 'group_photos.photo_path', table: 'group_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фотохроника группы' },
  { key: 'group_photos.photo_original_path', table: 'group_photos', column: 'photo_original_path', idColumn: 'id', kind: 'column', label: 'Оригинал фото группы' },
  { key: 'student_photos.photo_path', table: 'student_photos', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Фото ученика' },
  { key: 'students.photo_path', table: 'students', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Аватар ученика' },
  { key: 'users.avatar', table: 'users', column: 'avatar', idColumn: 'id', kind: 'column', label: 'Аватар пользователя' },
  { key: 'groups.cover_path', table: 'groups', column: 'cover_path', idColumn: 'id', kind: 'column', label: 'Обложка группы' },
  { key: 'modules.photo_path', table: 'modules', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Фото темы' },
  { key: 'bookmarks.photo_path', table: 'bookmarks', column: 'photo_path', idColumn: 'id', kind: 'column', label: 'Картинка закладки' },
  { key: 'student_face_refs.photo_path', table: 'student_face_refs', column: 'photo_path', idColumn: 'id', kind: 'row', label: 'Эталон лица' },
  { key: 'doc_images.path', table: 'doc_images', column: 'path', idColumn: 'id', kind: 'row', label: 'Картинка документации' },
  { key: 'doc_files.path', table: 'doc_files', column: 'path', idColumn: 'id', kind: 'row', label: 'Вложение документации' },
  { key: 'digest_images.path', table: 'digest_images', column: 'path', idColumn: 'id', kind: 'row', label: 'Картинка дайджеста' },
  { key: 'digests.preview_path', table: 'digests', column: 'preview_path', idColumn: 'id', kind: 'column', label: 'Обложка дайджеста' },
  { key: 'quiz_assets.path', table: 'quiz_assets', column: 'path', idColumn: 'id', kind: 'row', label: 'Файл теста' },
  { key: 'quizzes.cover_path', table: 'quizzes', column: 'cover_path', idColumn: 'id', kind: 'column', label: 'Обложка теста' },
  { key: 'quiz_grade_ranges.image_path', table: 'quiz_grade_ranges', column: 'image_path', idColumn: 'id', kind: 'row', label: 'Картинка критерия оценки' },
  { key: 'project_files.path', table: 'project_files', column: 'path', idColumn: 'id', kind: 'row', label: 'Файл проекта' },
  { key: 'chat_attachments.path', table: 'chat_attachments', column: 'path', idColumn: 'id', kind: 'row', label: 'Вложение чата' },
  { key: 'photo_jobs.before_path', table: 'photo_jobs', column: 'before_path', idColumn: 'id', kind: 'column', label: 'Фото до обработки' },
  { key: 'photo_jobs.after_path', table: 'photo_jobs', column: 'after_path', idColumn: 'id', kind: 'column', label: 'Фото после обработки' },
  { key: 'settings.system_logo', table: 'settings', column: 'value', idColumn: null, kind: 'setting', label: 'Логотип системы', where: `key = 'system_logo'` },
  { key: 'settings.system_favicon', table: 'settings', column: 'value', idColumn: null, kind: 'setting', label: 'Favicon системы', where: `key = 'system_favicon'` },
];

function brokenImageSource(key) {
  return BROKEN_IMAGE_SOURCES.find(s => s.key === key) || null;
}

function brokenSourceRowsSql(src) {
  const where = src.kind === 'setting'
    ? `${src.where} AND ${src.column} IS NOT NULL AND ${src.column} <> ''`
    : `${src.column} IS NOT NULL`;
  const idExpr = src.kind === 'setting' ? 'NULL::int' : src.idColumn;
  return `SELECT ${idExpr} AS id, ${src.column} AS path FROM ${src.table} WHERE ${where}`;
}

async function scanBrokenImages() {
  const have = new Set();
  try {
    const objects = await storage.listAll('');
    for (const o of objects) have.add(o.key);
  } catch (err) {
    console.error('Broken images list failed:', err.message);
  }
  const candidates = [];
  let checked = 0;
  for (const src of BROKEN_IMAGE_SOURCES) {
    let rows;
    try {
      ({ rows } = await pool.query(brokenSourceRowsSql(src)));
    } catch (err) {
      console.error('Broken images scan failed:', src.key, err.message);
      continue;
    }
    for (const r of rows) {
      if (!r.path) continue;
      const key = storage.keyFromPath(r.path);
      if (!key) continue;
      checked++;
      if (have.has(key)) continue;
      candidates.push({ source_key: src.key, label: src.label, source_table: src.table, source_column: src.column, source_id: r.id == null ? null : Number(r.id), path: r.path, key });
    }
  }
  const items = [];
  const CONC = 8;
  for (let i = 0; i < candidates.length; i += CONC) {
    const batch = candidates.slice(i, i + CONC);
    const res = await Promise.all(batch.map(async c => {
      try { return (await storage.exists(c.key)) ? null : c; } catch { return c; }
    }));
    for (const r of res) {
      if (!r) continue;
      delete r.key;
      items.push(r);
    }
  }
  return { items, checked };
}

async function quarantineBrokenReference(src, id, req) {
  let path = null;
  if (src.kind === 'setting') {
    const { rows } = await pool.query(`SELECT ${src.column} AS path FROM ${src.table} WHERE ${src.where}`);
    if (!rows.length) return { error: 'not_found' };
    path = rows[0].path;
  } else {
    const { rows } = await pool.query(`SELECT ${src.column} AS path FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (!rows.length) return { error: 'not_found' };
    path = rows[0].path;
  }
  if (!path) return { error: 'empty' };
  const key = storage.keyFromPath(path);
  if (!key) return { error: 'bad_path' };
  if (await storage.exists(key)) return { error: 'exists' };

  if (src.kind === 'row') {
    const { rows } = await pool.query(`SELECT * FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (!rows.length) return { error: 'not_found' };
    const snapshot = rows[0];
    await pool.query(
      `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, row_snapshot, reason, deleted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
      [src.key, src.table, src.column, id, path, src.label, JSON.stringify(snapshot), 'missing', req.user.id]
    );
    await pool.query(`DELETE FROM ${src.table} WHERE ${src.idColumn} = $1`, [id]);
    if (src.table === 'group_photos') {
      await pool.query('UPDATE groups SET cover_path = NULL WHERE cover_path = $1', [path]);
      await pool.query(`DELETE FROM photo_faces WHERE source_type = 'group' AND source_id = $1`, [id]);
    } else if (src.table === 'entry_photos') {
      await pool.query(`DELETE FROM photo_faces WHERE source_type = 'entry' AND source_id = $1`, [id]);
    }
    return { ok: true, path };
  }

  if (src.kind === 'setting') {
    await pool.query(
      `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, column_value, reason, deleted_by)
       VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8)`,
      [src.key, src.table, src.column, path, src.label, path, 'missing', req.user.id]
    );
    await pool.query(`UPDATE ${src.table} SET ${src.column} = NULL WHERE ${src.where}`);
    return { ok: true, path };
  }

  await pool.query(
    `INSERT INTO broken_images (source_key, source_table, source_column, source_id, photo_path, label, column_value, reason, deleted_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [src.key, src.table, src.column, id, path, src.label, path, 'missing', req.user.id]
  );
  await pool.query(`UPDATE ${src.table} SET ${src.column} = NULL WHERE ${src.idColumn} = $1`, [id]);
  return { ok: true, path };
}

async function restoreBrokenImage(id) {
  const { rows } = await pool.query('SELECT * FROM broken_images WHERE id = $1', [id]);
  if (!rows.length) return { error: 'not_found' };
  const row = rows[0];
  const src = brokenImageSource(row.source_key);
  if (!src) return { error: 'bad_source' };

  if (row.row_snapshot) {
    const snap = row.row_snapshot;
    const { rows: cols } = await pool.query(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
      [src.table]
    );
    const names = [];
    const types = [];
    for (const c of cols) {
      if (!Object.prototype.hasOwnProperty.call(snap, c.column_name)) continue;
      names.push(c.column_name);
      types.push(c.data_type);
    }
    if (!names.length) return { error: 'bad_snapshot' };
    const vals = names.map((name, i) => {
      const v = snap[name];
      if (v == null) return null;
      if (types[i] === 'json' || types[i] === 'jsonb') return JSON.stringify(v);
      return v;
    });
    const ph = names.map((_, i) => `$${i + 1}`);
    await pool.query(
      `INSERT INTO ${src.table} (${names.map(n => `"${n}"`).join(', ')}) VALUES (${ph.join(', ')}) ON CONFLICT (id) DO NOTHING`,
      vals
    );
  } else if (src.kind === 'setting') {
    await pool.query(
      `UPDATE ${src.table} SET ${src.column} = $1 WHERE ${src.where} AND (${src.column} IS NULL OR ${src.column} = '')`,
      [row.column_value]
    );
  } else {
    await pool.query(
      `UPDATE ${src.table} SET ${src.column} = $1 WHERE ${src.idColumn} = $2 AND (${src.column} IS NULL OR ${src.column} = '')`,
      [row.column_value, row.source_id]
    );
  }
  await pool.query('DELETE FROM broken_images WHERE id = $1', [id]);
  return { ok: true };
}

async function ensureAuditTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY,
    action VARCHAR(100) NOT NULL,
    target JSONB,
    ip VARCHAR(45),
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC)');
  await pool.query('ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL');
}

async function ensureBranchesTable() {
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

async function ensureBannedIpsTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS banned_ips (
    ip VARCHAR(64) PRIMARY KEY,
    reason VARCHAR(100) NOT NULL,
    banned_until TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
}

async function ensureBrokenImagesTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS broken_images (
    id SERIAL PRIMARY KEY,
    source_key VARCHAR(80) NOT NULL,
    source_table VARCHAR(64) NOT NULL,
    source_column VARCHAR(64) NOT NULL,
    source_id INT,
    photo_path VARCHAR(255) NOT NULL,
    label VARCHAR(200),
    row_snapshot JSONB,
    column_value VARCHAR(255),
    reason VARCHAR(200),
    deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ DEFAULT now(),
    purge_at TIMESTAMPTZ
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_broken_images_purge ON broken_images(purge_at)');
}

async function ensureModulesTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS modules (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL UNIQUE,
    lessons_count INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    has_attachments BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true');
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT false');
  await pool.query('ALTER TABLE modules ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255)');
  await pool.query('ALTER TABLE entries ADD COLUMN IF NOT EXISTS module_id INT REFERENCES modules(id) ON DELETE SET NULL');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_entries_module_id ON entries(module_id)');
}

async function ensureEntryPhotosTable() {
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

async function ensureStudentPhotosTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS student_photos (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    photo_path VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_student_photos_student_id ON student_photos(student_id)');
}

async function ensureLessonReportsTable() {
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
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS author_id INT REFERENCES users(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS branch_id INT REFERENCES branches(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS lesson_time TIME');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS text_original TEXT');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS text_ai TEXT');
  await pool.query("ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'none'");
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS ai_error TEXT');
  await pool.query('ALTER TABLE lesson_reports ADD COLUMN IF NOT EXISTS topic TEXT');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_lesson_reports_group_date ON lesson_reports(group_id, lesson_date)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_lesson_reports_date ON lesson_reports(lesson_date DESC)');
  await pool.query(`CREATE TABLE IF NOT EXISTS lesson_report_versions (
    id SERIAL PRIMARY KEY,
    lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'manual',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_lesson_report_versions_report ON lesson_report_versions(lesson_report_id, id DESC)');
  await pool.query("INSERT INTO settings (key, value) VALUES ('lesson_ai_enabled', 'true') ON CONFLICT (key) DO NOTHING");
  await pool.query(
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
    ['lesson_ai_prompt', LESSON_AI_DEFAULT_PROMPT]
  );
}

async function ensurePhotoOriginalColumn() {
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS photo_original_path VARCHAR(255)`);
  await pool.query(`ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS photo_original_path VARCHAR(255)`);
}

async function ensureFaceTables() {
  await pool.query(`CREATE TABLE IF NOT EXISTS student_face_refs (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    photo_path VARCHAR(255) NOT NULL,
    embedding JSONB NOT NULL,
    det_score REAL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_student_face_refs_student ON student_face_refs(student_id)');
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
  await pool.query('ALTER TABLE photo_faces ADD COLUMN IF NOT EXISTS best_student_id INT REFERENCES students(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE photo_faces ADD COLUMN IF NOT EXISTS best_score REAL NOT NULL DEFAULT 0');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_source ON photo_faces(source_type, source_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_student ON photo_faces(student_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_source_student ON photo_faces(source_type, source_id, student_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_best ON photo_faces(best_student_id) WHERE student_id IS NULL');
  await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_width INT');
  await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_height INT');
  await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_width INT');
  await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_height INT');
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
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT \'\'');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS source_id INT NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255) NOT NULL DEFAULT \'\'');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT \'pending\'');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS faces_found INT NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS faces_matched INT NOT NULL DEFAULT 0');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS matched_names TEXT');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS error TEXT');
  await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS user_id INT');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_face_scan_jobs_status ON face_scan_jobs(status, id)');
  await pool.query('DROP INDEX IF EXISTS idx_face_scan_jobs_active');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_face_scan_jobs_active ON face_scan_jobs(source_type, source_id) WHERE status IN (\'pending\', \'processing\')');
}

function faceIdConfigured() {
  return Boolean(String(process.env.FACE_ID_URL || '').trim());
}

function faceIdUrl() {
  return String(process.env.FACE_ID_URL || '').trim().replace(/\/+$/, '');
}

async function faceIdDetect(key, refs) {
  if (!faceIdConfigured()) return null;
  const buf = await storage.getBuffer(key);
  if (!buf) return null;
  const form = new FormData();
  const name = String(key).split('/').pop() || 'photo.jpg';
  form.append('file', new Blob([buf]), name);
  const endpoint = refs && refs.length ? '/compare' : '/detect';
  if (refs && refs.length) form.append('refs', JSON.stringify(refs));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FACE_ID_TIMEOUT_MS);
  try {
    const r = await fetch(faceIdUrl() + endpoint, { method: 'POST', body: form, signal: ctrl.signal });
    if (!r.ok) throw new Error(`face-id ${endpoint}: HTTP ${r.status}`);
    const data = await r.json();
    return {
      faces: Array.isArray(data.faces) ? data.faces : [],
      width: Number(data.width) || 0,
      height: Number(data.height) || 0,
    };
  } finally {
    clearTimeout(t);
  }
}

async function faceIdHealth(timeoutMs = 3000) {
  if (!faceIdConfigured()) return { configured: false, reachable: false, latency_ms: 0, ready: false, error: 'FACE_ID_URL не настроен' };
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${faceIdUrl()}/health`, { signal: controller.signal });
    const latency_ms = Date.now() - startedAt;
    if (!r.ok) return { configured: true, reachable: false, latency_ms, ready: false, error: `HTTP ${r.status}` };
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    return { ...payload, configured: true, reachable: true, latency_ms, error: null };
  } catch (e) {
    const latency_ms = Date.now() - startedAt;
    const error = e && e.name === 'AbortError' ? 'timeout' : (e && e.message ? e.message : 'unreachable');
    return { configured: true, reachable: false, latency_ms, ready: false, error };
  } finally {
    clearTimeout(timer);
  }
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function faceThreshold(v) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 0.6;
  return Math.min(0.99, Math.max(0.3, n));
}

const FACE_CANDIDATE_MIN = 0.5;

const FACE_JOB_STATUSES = new Set(['pending', 'processing', 'done', 'error']);

const FACE_ACTIONS = [
  'face.scan.retry', 'face.scan.error',
  'student.face_ref.create', 'student.face_ref.delete',
  'photo.faces.rescan', 'faces.rematch', 'faces.queue.retry', 'faces.queue.wake', 'faces.queue.clear',
  'photo_face.assign', 'faces.scan_unscanned',
  'entry.photos.scan_faces', 'group.photos.scan_faces',
];

function safeId(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function loadFaceRefs() {
  try {
    const { rows } = await pool.query(
      `SELECT r.id, r.student_id, r.embedding, s.name AS student_name
         FROM student_face_refs r
         LEFT JOIN students s ON s.id = r.student_id
         WHERE s.deleted_at IS NULL`
    );
    return rows.filter(r => r.embedding && r.embedding.length)
      .map(r => ({ student_id: r.student_id, name: r.student_name || 'Ученик', emb: r.embedding }));
  } catch (e) {
    console.error('Face refs load failed:', e.message);
    return [];
  }
}

function matchFaceToStudent(embedding, refs, threshold) {
  let studentId = null;
  let best = 0;
  let bestId = null;
  let bestName = '';
  for (const ref of refs) {
    const score = cosineSimilarity(embedding, ref.emb);
    if (score > best) {
      best = score;
      bestId = ref.student_id;
      bestName = ref.name || '';
    }
  }
  if (bestId && best >= threshold) studentId = bestId;
  return { student_id: studentId, confidence: best, best_id: bestId, best_name: bestName };
}

async function photoFaceGroupId(sourceType, sourceId) {
  if (sourceType === 'entry') {
    const { rows } = await pool.query('SELECT e.group_id FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE ep.id = $1', [sourceId]);
    return rows.length ? rows[0].group_id : null;
  }
  const { rows } = await pool.query('SELECT group_id FROM group_photos WHERE id = $1', [sourceId]);
  return rows.length ? rows[0].group_id : null;
}

async function rematchFaces(opts = {}) {
  const threshold = faceThreshold(await getSetting('face_id_threshold', '0.6'));
  const refs = await loadFaceRefs();
  const batch = Math.min(2000, Math.max(100, safeId(opts.limit) || 1000));
  const client = await pool.connect();
  let scanned = 0;
  let matched = 0;
  try {
    await client.query('BEGIN');
    let lastId = 0;
    for (;;) {
      const { rows } = await client.query(
        'SELECT id, embedding FROM photo_faces WHERE student_id IS NULL AND id > $1 ORDER BY id LIMIT $2',
        [lastId, batch]
      );
      if (!rows.length) break;
      lastId = rows[rows.length - 1].id;
      scanned += rows.length;
      for (const r of rows) {
        const m = matchFaceToStudent(r.embedding, refs, threshold);
        if (!m.student_id) {
          await client.query(
            'UPDATE photo_faces SET best_student_id = $1, best_score = $2, updated_at = now() WHERE id = $3',
            [m.best_id || null, Number(m.confidence) || 0, r.id]
          );
          continue;
        }
        await client.query(
          'UPDATE photo_faces SET student_id = $1, confidence = $2, best_student_id = NULL, best_score = 0, updated_at = now() WHERE id = $3',
          [m.student_id, m.confidence, r.id]
        );
        matched++;
      }
      if (rows.length < batch) break;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Face rematch failed:', e.message);
    return { scanned, matched, threshold, error: e.message };
  } finally {
    client.release();
  }
  return { scanned, matched, threshold };
}

async function scanFacesForPhoto(sourceType, sourceId, photoPath, opts = {}) {
  if (!faceIdConfigured()) throw new Error('Face-ID сервис не настроен (FACE_ID_URL)');
  const key = storage.keyFromPath(photoPath);
  if (!key) throw new Error('Некорректный путь к фото');
  let detected;
  try {
    detected = await faceIdDetect(key, null);
  } catch (e) {
    throw new Error(`face-id /detect: ${e.message}`);
  }
  if (!detected) throw new Error('face-id не вернул результат');
  const faces = detected.faces;
  const imgW = Number(detected.width) || 0;
  const imgH = Number(detected.height) || 0;
  const threshold = faceThreshold(await getSetting('face_id_threshold', '0.6'));
  const refs = opts.noMatch ? [] : await loadFaceRefs();
  const client = await pool.connect();
  const names = new Set();
  let matched = 0;
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM photo_faces WHERE source_type = $1 AND source_id = $2', [sourceType, sourceId]);
    for (const f of faces) {
      if (!Array.isArray(f.embedding) || !f.embedding.length) continue;
      const m = matchFaceToStudent(f.embedding, refs, threshold);
      const b = Array.isArray(f.bbox) ? f.bbox : [];
      if (m.student_id) {
        matched++;
        const ref = refs.find(r => r.student_id === m.student_id);
        if (ref && ref.name) names.add(ref.name);
      }
      await client.query(
        `INSERT INTO photo_faces (source_type, source_id, photo_path, bbox, embedding, det_score, student_id, confidence, best_student_id, best_score)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [sourceType, sourceId, photoPath, JSON.stringify({ x: b[0] || 0, y: b[1] || 0, w: b[2] || 0, h: b[3] || 0 }),
          JSON.stringify(f.embedding), Number(f.det_score) || 0, m.student_id, m.confidence,
          m.student_id ? null : (m.best_id || null), m.student_id ? 0 : (Number(m.confidence) || 0)]
      );
    }
    await client.query(
      sourceType === 'entry'
        ? 'UPDATE entry_photos SET face_scanned_at = now(), face_img_width = $2, face_img_height = $3 WHERE id = $1'
        : 'UPDATE group_photos SET face_scanned_at = now(), face_img_width = $2, face_img_height = $3 WHERE id = $1',
      [sourceId, imgW || null, imgH || null]
    );
    await client.query('COMMIT');
    return { faces: faces.length, matched, names: [...names].join(', ') };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`Face scan failed (${sourceType} ${sourceId}):`, e.message);
    throw e;
  } finally {
    client.release();
  }
}

async function runFaceScanJob(job) {
  return scanFacesForPhoto(job.sourceType, job.sourceId, job.photoPath);
}

async function enqueueFaceScan(sourceType, sourceId, photoPath, userId) {
  const type = sourceType === 'entry' ? 'entry' : 'group';
  const id = safeId(sourceId);
  const path = String(photoPath || '');
  if (!id || !path) return 0;
  try {
    const { rows } = await pool.query(
      `INSERT INTO face_scan_jobs (source_type, source_id, photo_path, user_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (source_type, source_id) WHERE status IN ('pending', 'processing')
       DO UPDATE SET photo_path = EXCLUDED.photo_path, updated_at = now()
       RETURNING (xmax = 0) AS inserted`,
      [type, id, path, userId ? safeId(userId) : null]
    );
    if (!rows.length || !rows[0].inserted) return 0;
    wakeFaceScanWorker();
    return 1;
  } catch (e) {
    console.error('Face scan enqueue failed:', e.message);
    return 0;
  }
}

async function enqueueFaceScans(rows, sourceType, userId) {
  let queued = 0;
  for (const p of rows) queued += await enqueueFaceScan(sourceType, p.id, p.photo_path, userId);
  return queued;
}

function enqueueFaceScanBackground(sourceType, sourceId, photoPath, userId) {
  setImmediate(async () => {
    try {
      if (!faceIdConfigured()) return;
      if ((await getSetting('face_id_enabled', 'false')) !== 'true') return;
      if ((await getSetting('face_scan_on_upload', 'true')) === 'false') return;
      await enqueueFaceScan(sourceType, sourceId, photoPath, userId);
    } catch (e) {
      console.error('Face scan enqueue failed:', e.message);
    }
  });
}

async function notifyFaceScan(sourceType, sourceId, { type, title, body, link, target, level }) {
  const kind = sourceType === 'entry' ? 'entry' : 'group';
  const id = safeId(sourceId);
  if (!id) return null;
  const { rows } = kind === 'entry'
    ? await pool.query(
        `SELECT e.id AS entry_id, e.student_name, e.group_id, g.name AS group_name, g.branch_id
           FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id
           LEFT JOIN groups g ON g.id = e.group_id WHERE ep.id = $1`,
        [id]
      )
    : await pool.query(
        `SELECT gp.group_id, g.name AS group_name, g.branch_id
           FROM group_photos gp LEFT JOIN groups g ON g.id = gp.group_id WHERE gp.id = $1`,
        [id]
      );
  if (!rows.length) return null;
  const ctx = rows[0];
  const fill = s => String(s === null || s === undefined ? '' : s)
    .replace(/\{student\}/g, ctx.student_name || '')
    .replace(/\{group\}/g, ctx.group_name || '—');
  return pushNotification({
    type,
    level,
    title: fill(title),
    body: fill(body),
    link: link || (kind === 'entry' ? 'journal.html' : 'groups.html'),
    target: Object.assign({
      face_source_type: kind,
      face_source_id: id,
      entry_id: ctx.entry_id || null,
      group_id: ctx.group_id || null,
      group_name: ctx.group_name || null,
    }, target || {}),
    branchId: ctx.branch_id || null,
  });
}

async function onFaceScanDone({ row, status, faces, matched, names, error }) {
  try {
    cache.publish(EVENTS_CHANNEL, {
      type: 'face_scan_status',
      source_type: row.source_type,
      source_id: row.source_id,
      status,
      faces,
      matched,
      names,
      error: error || null,
    }).catch(err => console.error('Publish failed:', err.message));

    if (status === 'error') {
      await notifyFaceScan(row.source_type, row.source_id, {
        type: 'face.scan.error',
        title: 'Не удалось проверить лица: {group}',
        body: `${row.source_type === 'entry' ? '{student}' : 'Фото группы'} · ${String(error || '').slice(0, 200)}`,
        target: { error: String(error || '').slice(0, 300) },
      });
      return;
    }
    if (!faces) return;
    const where = row.source_type === 'entry' ? '{student} · группа {group}' : 'фото группы {group}';
    if (names) {
      await notifyFaceScan(row.source_type, row.source_id, {
        type: 'face.recognized',
        title: `Распознаны: ${names}`,
        body: `${where} · найдено лиц: ${faces}, привязано: ${matched}`,
      });
    }
    await notifyFaceScan(row.source_type, row.source_id, {
      type: 'face.scan.done',
      title: `Найдено лиц на фото: ${faces}`,
      body: `${where}${matched ? ` · распознано: ${matched}` : ''}${names ? ` (${names})` : ''}`,
    });
  } catch (e) {
    console.error('Face scan onDone error:', e.message);
  }
}

async function onDigestPublished(d) {
  try {
    await pushNotification({
      type: 'digest.published',
      title: 'Новый дайджест: ' + String(d.title || '').slice(0, 200),
      body: 'Опубликовано важное сообщение в разделе «Дайджест»',
      link: 'digest.html',
      target: { digest_id: d.id, title: String(d.title || '').slice(0, 200) },
      branchId: null,
    });
  } catch (e) {
    console.error('Digest published notification:', e.message);
  }
}

function rematchFacesBackground() {
  setImmediate(async () => {
    try {
      if ((await getSetting('face_id_enabled', 'false')) !== 'true') return;
      const out = await rematchFaces();
      if (out && !out.error && out.matched) {
        await pushNotification({
          type: 'face.recognized',
          title: `Пересчёт лиц: привязано ${out.matched}`,
          body: `Просмотрено лиц без привязки: ${out.scanned}, порог ${out.threshold}`,
          link: 'settings.html',
          target: { scanned: out.scanned, matched: out.matched, threshold: out.threshold },
        });
      }
    } catch (e) {
      console.error('Face background rematch failed:', e.message);
    }
  });
}

async function imagePixelSize(photoPath) {
  if (!sharp) return { w: 0, h: 0 };
  const key = photoPath ? storage.keyFromPath(photoPath) : null;
  if (!key) return { w: 0, h: 0 };
  try {
    const local = await storage.localize(key);
    if (!local) return { w: 0, h: 0 };
    const meta = await sharp(local).metadata();
    return { w: Number(meta.width) || 0, h: Number(meta.height) || 0 };
  } catch (e) {
    console.error('imagePixelSize failed:', e.message);
    return { w: 0, h: 0 };
  }
}

function facePhotoTable(sourceType) {
  return sourceType === 'entry' ? 'entry_photos' : 'group_photos';
}

async function rescalePhotoFaces(client, sourceType, sourceId, newPath, newW, newH) {
  const table = facePhotoTable(sourceType);
  const q = (sql, params) => (client || pool).query(sql, params);
  const { rows: cur } = await q(
    `SELECT face_img_width, face_img_height FROM ${table} WHERE id = $1`,
    [sourceId]
  );
  const oldW = Number(cur[0] && cur[0].face_img_width) || 0;
  const oldH = Number(cur[0] && cur[0].face_img_height) || 0;
  if (!newW || !newH) return 'skip';
  if (!oldW || !oldH) {
    await q('DELETE FROM photo_faces WHERE source_type = $1 AND source_id = $2', [sourceType, sourceId]);
    await q(
      `UPDATE ${table} SET face_scanned_at = NULL, face_img_width = $2, face_img_height = $3 WHERE id = $1`,
      [sourceId, newW, newH]
    );
    return 'rescan';
  }
  if (oldW === newW && oldH === newH) {
    await q(
      `UPDATE ${table} SET face_img_width = $2, face_img_height = $3 WHERE id = $1`,
      [sourceId, newW, newH]
    );
    await q(
      'UPDATE photo_faces SET photo_path = $1, updated_at = now() WHERE source_type = $2 AND source_id = $3',
      [newPath, sourceType, sourceId]
    );
    return 'same';
  }
  const kx = newW / oldW;
  const ky = newH / oldH;
  const { rows: faces } = await q(
    'SELECT id, bbox FROM photo_faces WHERE source_type = $1 AND source_id = $2',
    [sourceType, sourceId]
  );
  for (const f of faces) {
    const b = f.bbox || {};
    const box = {
      x: Math.round((Number(b.x) || 0) * kx),
      y: Math.round((Number(b.y) || 0) * ky),
      w: Math.max(1, Math.round((Number(b.w) || 0) * kx)),
      h: Math.max(1, Math.round((Number(b.h) || 0) * ky)),
    };
    await q('UPDATE photo_faces SET bbox = $1, photo_path = $2, updated_at = now() WHERE id = $3', [JSON.stringify(box), newPath, f.id]);
  }
  await q(
    `UPDATE ${table} SET face_img_width = $2, face_img_height = $3 WHERE id = $1`,
    [sourceId, newW, newH]
  );
  return 'scaled';
}


async function ensureEntryAiColumns() {
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_original TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_ai TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_error TEXT`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE entries ADD COLUMN IF NOT EXISTS client_id VARCHAR(64)`);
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

async function ensurePhotoJobsTable() {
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
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_ai_face_model', $1) ON CONFLICT (key) DO NOTHING`, [PHOTO_AI_FACE_MODEL]);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('photo_ai_device_pref', 'auto') ON CONFLICT (key) DO NOTHING`);
}

async function ensureUserTables() {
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

async function ensureUserNotesTable() {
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

async function ensureBookmarksTable() {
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

async function ensureAchievementsTables() {
  await pool.query(`CREATE TABLE IF NOT EXISTS achievement_types (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_achievement_types_name ON achievement_types(lower(name))');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_achievement_types_order ON achievement_types(sort_order, id)');
  await pool.query(`CREATE TABLE IF NOT EXISTS student_achievements (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    type_name VARCHAR(150) NOT NULL,
    value VARCHAR(200) NOT NULL DEFAULT '',
    achieved_at DATE,
    note TEXT NOT NULL DEFAULT '',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_student_achievements_student ON student_achievements(student_id)');
}

async function ensureApiKeysTable() {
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
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys(key_hash)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_api_keys_revoked_at ON api_keys(revoked_at)');
}

async function ensureFirstAdmin() {
  if (!ADMIN_PASSWORD) return;
  const { rows } = await pool.query('SELECT id FROM users WHERE role = \'admin\' LIMIT 1');
  if (rows.length) return;
  const exists = await pool.query('SELECT id FROM users WHERE username = $1', [ADMIN_USERNAME]);
  const username = exists.rows.length ? (ADMIN_USERNAME + '-' + Date.now()) : ADMIN_USERNAME;
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  await pool.query(
    'INSERT INTO users (username, password_hash, name, role) VALUES ($1, $2, $3, $4)',
    [username, hash, 'Администратор', 'admin']
  );
  console.log(`Создан первый администратор: ${username}`);
}

async function ensureUsersAndFirstAdmin() {
  await ensureUserTables();
  await ensureApiKeysTable();
  await ensureUserNotesTable();
  await ensureBookmarksTable();
  await ensureAchievementsTables();
  await ensureSidebarItemsTable(pool);
  await ensureDocsTables(pool);
  await ensureBackupTicketsTable(pool);
  await ensureDigestTable(pool);
  await ensureCalendarEventsTable(pool);
  await ensureFarewellTable(pool);
  await ensureQuizTables(pool);
  await ensureQuizAiJobsTable(pool);
  await ensureFirstAdmin();
}

async function logAudit(req, action, target) {
  try {
    await pool.query(
      'INSERT INTO audit_log (user_id, action, target, ip) VALUES ($1, $2, $3, $4)',
      [req?.user?.id || null, action, target ?? null, req?.ip?.slice(0, 45) || null]
    );
  } catch (e) {
    console.error('audit log failed:', e);
  }
}

// --- Auth ---
app.post('/api/auth/login', apiLimiter, async (req, res) => {
  const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  const password = String(req.body?.password || '');
  if (typeof req.body?.website === 'string' && req.body.website) {
    await recordFailure(req, 'honeypot', 1, BAN_TTL_MS);
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  if (!rawUsername || rawUsername.length > 100 || !password) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const username = rawUsername;
  const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
  const user = rows[0];
  if (!user || !user.is_active) {
    await recordFailure(req, 'login-bruteforce', 10, BAN_TTL_MS);
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const valid = await bcrypt.compare(password, user.password_hash || '');
  if (!valid) {
    await recordFailure(req, 'login-bruteforce', 10, BAN_TTL_MS);
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query('INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, $3)', [user.id, token, expiresAt.toISOString()]);
  await logAudit({ ip: req.ip, user: { id: user.id } }, 'auth.login', { username: user.username });
  res.json({ token, expires_at: expiresAt.toISOString() });
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  await pool.query('DELETE FROM sessions WHERE token = $1', [req.authToken]);
  await cache.del('session:' + req.authToken);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  res.json(safeUser(req.user));
});

app.get('/api/bans', requireAuth, requireAdmin, async (_, res) => {
  const { rows } = await pool.query(
    'SELECT ip, reason, banned_until, created_at FROM banned_ips WHERE banned_until > now() ORDER BY banned_until DESC'
  );
  res.json(rows);
});

app.post('/api/bans', requireAuth, requireAdmin, async (req, res) => {
  const ip = String(req.body?.ip || '').trim();
  if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
    return res.status(400).json({ error: 'Некорректный IP' });
  }
  const reason = (typeof req.body?.reason === 'string' && req.body.reason.trim())
    ? req.body.reason.trim().slice(0, 100)
    : 'manual';
  const hours = Math.min(Math.max(parseInt(req.body?.hours, 10) || 24, 1), 24 * 30);
  const bannedUntil = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  await banIpAddr(ip, reason, hours * 60 * 60 * 1000, req);
  res.json({ ok: true, ip, reason, banned_until: bannedUntil });
});

app.delete('/api/bans/:ip', requireAuth, requireAdmin, async (req, res) => {
  const ip = String(req.params.ip || '').trim();
  if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
    return res.status(400).json({ error: 'Некорректный IP' });
  }
  await pool.query('DELETE FROM banned_ips WHERE ip = $1', [ip]);
  await unbanIpAddr(ip);
  await logAudit(req, 'ip.unban', { ip });
  res.json({ ok: true });
});

// --- Notifications ---
const notificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('notify', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Попробуйте позже.' },
});

app.get('/api/notifications', requireAuth, notificationLimiter, async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const unreadOnly = req.query.unread === '1';
  const scope = notificationsScope(req.user);
  const params = [req.user.id, ...scope.params];
  const where = [];
  if (scope.cond) where.push(scope.cond);
  if (unreadOnly) where.push('r.user_id IS NULL');
  const { rows } = await pool.query(
    `SELECT n.id, n.type, n.level, n.title, n.body, n.link, n.target, n.admin_only, n.branch_id, n.user_id, n.created_at,
            (r.user_id IS NOT NULL) AS read
     FROM notifications n
     LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $1
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY n.id DESC LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`,
    params
  );
  const counts = await notificationsCounts(req.user);
  res.json({ items: rows, total: counts.total, unread: counts.unread });
});

app.get('/api/notifications/meta', requireAdmin, async (_, res) => {
  res.json({
    enabled: String(await getSetting('notify_enabled', 'true')) !== 'false',
    retention_days: parseInt(await getSetting('notify_retention_days', String(NOTIFY_RETENTION_DEFAULT_DAYS)), 10) || NOTIFY_RETENTION_DEFAULT_DAYS,
    types: notifyCatalog(),
  });
});

app.get('/api/notifications/stream', async (req, res) => {
  let user = null;
  try {
    const token = req.headers['x-auth-token'] || req.query.token;
    user = await loadUserByToken(token);
  } catch (e) {
    return res.status(500).end();
  }
  if (!user || !user.is_active) return res.status(401).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(':ok\n\n');
  const client = { res, user };
  notifyClients.add(client);
  notificationsCounts(user)
    .then(counts => writeNotifyFrame(client, 'ready', counts))
    .catch(err => console.error('Notify counts failed:', err.message));
  const ping = setInterval(() => {
    try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); notifyClients.delete(client); }
  }, 25000);
  req.on('close', () => { clearInterval(ping); notifyClients.delete(client); });
});

app.post('/api/notifications/read-all', requireAuth, notificationLimiter, async (req, res) => {
  const scope = notificationsScope(req.user);
  const { rowCount } = await pool.query(
    `INSERT INTO notification_reads (user_id, notification_id)
     SELECT $1, n.id FROM notifications n
     WHERE NOT EXISTS (
       SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = $1
     )${scope.cond ? ' AND (' + scope.cond + ')' : ''}
     ON CONFLICT DO NOTHING`,
    [req.user.id, ...scope.params]
  );
  const counts = await notificationsCounts(req.user);
  res.json({ ok: true, marked: rowCount, unread: counts.unread });
});

app.post('/api/notifications/:id/read', requireAuth, notificationLimiter, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const scope = notificationsScope(req.user);
  const params = [req.user.id, ...scope.params, id];
  const { rows } = await pool.query(
    `SELECT n.id FROM notifications n WHERE n.id = $${params.length}${scope.cond ? ' AND (' + scope.cond + ')' : ''}`,
    params
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await pool.query(
    `INSERT INTO notification_reads (user_id, notification_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.user.id, id]
  );
  res.json({ ok: true });
});

app.post('/api/notifications/test', requireAdmin, notificationLimiter, async (req, res) => {
  const row = await pushNotification({
    type: 'system.test',
    title: 'Тестовое уведомление',
    body: `Отправлено из настроек пользователем ${req.user.username}`,
    link: 'notifications.html',
    adminOnly: true,
  });
  res.json({ ok: true, id: row ? row.id : null, delivered: !!row });
});

app.delete('/api/notifications/:id', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const { rowCount } = await pool.query(
    'DELETE FROM notifications WHERE id = $1 AND (user_id IS NULL OR user_id = $2)',
    [id, req.user.id]
  );
  if (!rowCount) return res.status(404).json({ error: 'Not found' });
  await logAudit(req, 'notifications.delete', { id });
  res.json({ ok: true });
});

app.delete('/api/notifications', requireAdmin, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM notifications WHERE user_id IS NULL OR user_id = $1', [req.user.id]);
  await logAudit(req, 'notifications.clear', { deleted: rowCount });
  res.json({ ok: true, deleted: rowCount });
});

// --- Chat (тьютор ↔ админ) ---
const CHAT_CHANNEL = 'whatido:chat';
const chatClients = new Set();

function chatVisible(user, a, b) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const id = Number(user.id);
  return id === Number(a) || (b != null && id === Number(b));
}

function writeChatFrame(client, event, data) {
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function publishChat(payload) {
  cache.publish(CHAT_CHANNEL, payload).catch(err => console.error('Chat publish failed:', err.message));
}

function publishChatToUser(user, payload) {
  const target = Number(user && user.id);
  for (const client of [...chatClients]) {
    if (client.user && Number(client.user.id) === target) {
      try {
        writeChatFrame(client, payload.type || 'message', payload);
      } catch (e) { chatClients.delete(client); }
    }
  }
}

const CHAT_EVENTS = new Set(['message', 'message_update', 'message_delete', 'thread_update']);

cache.on(CHAT_CHANNEL, async message => {
  let payload = null;
  try { payload = JSON.parse(message); } catch (e) { return; }
  if (!payload || !payload.thread_id) return;
  const event = CHAT_EVENTS.has(payload.type) ? payload.type : 'message';
  let tutorId = payload.tutor_id;
  let peerId = payload.peer_id;
  if (tutorId === undefined || peerId === undefined) {
    const t = await chatThreadParticipants(payload.thread_id);
    tutorId = t ? t.tutor_id : null;
    peerId = t ? t.peer_id : null;
  }
  if (tutorId === null && peerId === null) return;
  for (const client of [...chatClients]) {
    if (!chatVisible(client.user, tutorId, peerId)) continue;
    try { writeChatFrame(client, event, payload); } catch (e) { chatClients.delete(client); }
  }
});

async function chatThreadParticipants(threadId) {
  try {
    const { rows } = await pool.query('SELECT tutor_id, peer_id FROM chat_threads WHERE id = $1', [threadId]);
    return rows.length ? { tutor_id: rows[0].tutor_id, peer_id: rows[0].peer_id } : null;
  } catch (e) {
    return null;
  }
}

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('chat', 60 * 1000),
  message: { error: 'Слишком много сообщений. Подождите минуту.' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('ai', 60 * 1000),
  message: { error: 'Слишком много запросов к ИИ. Подождите минуту.' },
});

async function chatThreadFor(user, threadId) {
  const id = parseInt(threadId, 10);
  if (!Number.isInteger(id) || id < 1) return { error: 400, message: 'Invalid thread' };
  const { rows } = await pool.query(
    `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.admin_unread, t.created_at,
            t.deleted_at,
            u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
            p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
       FROM chat_threads t JOIN users u ON u.id = t.tutor_id
       LEFT JOIN users p ON p.id = t.peer_id
      WHERE t.id = $1`,
    [id]
  );
  if (!rows.length) return { error: 404, message: 'Диалог не найден' };
  if (user.role !== 'admin' && rows[0].tutor_id !== user.id && rows[0].peer_id !== user.id) return { error: 403, message: 'Нет доступа к диалогу' };
  return { thread: rows[0] };
}

async function chatMessageFor(user, threadId, messageId) {
  const acc = await chatThreadFor(user, threadId);
  if (acc.error) return acc;
  const mid = parseInt(messageId, 10);
  if (!Number.isInteger(mid) || mid < 1) return { error: 400, message: 'Invalid message' };
  const { rows } = await pool.query(
    `SELECT id, thread_id, sender_id, body, edited_at, deleted_at, reply_to_id, created_at,
            (SELECT rm.body FROM chat_messages rm WHERE rm.id = chat_messages.reply_to_id) AS reply_body,
            (SELECT rm.deleted_at FROM chat_messages rm WHERE rm.id = chat_messages.reply_to_id) AS reply_deleted_at,
            (SELECT a.name FROM chat_attachments a
              WHERE a.message_id = chat_messages.reply_to_id ORDER BY a.id LIMIT 1) AS reply_file_name,
            (SELECT a.token FROM chat_attachments a
              WHERE a.message_id = chat_messages.reply_to_id ORDER BY a.id LIMIT 1) AS reply_file_token,
            (SELECT ru.name FROM chat_messages rm JOIN users ru ON ru.id = rm.sender_id
              WHERE rm.id = chat_messages.reply_to_id) AS reply_name,
            (SELECT ru.username FROM chat_messages rm JOIN users ru ON ru.id = rm.sender_id
              WHERE rm.id = chat_messages.reply_to_id) AS reply_username
       FROM chat_messages WHERE id = $1 AND thread_id = $2`,
    [mid, acc.thread.id]
  );
  if (!rows.length) return { error: 404, message: 'Сообщение не найдено' };
  return { thread: acc.thread, message: rows[0] };
}

function chatPreviewText(body, files) {
  const text = String(body || '').trim();
  if (text) return text.slice(0, 300);
  const first = (files || [])[0];
  return first ? `Вложение: ${String(first.name || '').slice(0, 280)}` : null;
}

async function refreshChatThreadPreview(threadId) {
  const { rows } = await pool.query(
    `SELECT m.id, m.body, m.created_at, m.deleted_at,
            (SELECT a.name FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_name
       FROM chat_messages m
      WHERE m.thread_id = $1 AND m.deleted_at IS NULL
      ORDER BY m.id DESC LIMIT 1`,
    [threadId]
  );
  const last = rows[0];
  const preview = last ? chatPreviewText(last.body, last.file_name ? [{ name: last.file_name }] : []) : null;
  await pool.query(
    'UPDATE chat_threads SET last_message_at = $2, last_message_text = $3 WHERE id = $1',
    [threadId, last ? last.created_at : null, preview]
  );
  return { last_message_at: last ? last.created_at : null, last_message_text: preview || '' };
}

function chatThreadJson(t, unread) {
  return {
    id: t.id,
    tutor_id: t.tutor_id,
    peer_id: t.peer_id || null,
    tutor_username: t.tutor_username,
    tutor_name: t.tutor_name || t.tutor_username,
    tutor_active: t.tutor_active !== false,
    peer_username: t.peer_username || null,
    peer_name: (t.peer_name || t.peer_username) || null,
    peer_active: t.peer_active !== false,
    last_message_at: t.last_message_at,
    last_message_text: t.last_message_text || '',
    unread: unread === undefined ? 0 : unread,
    created_at: t.created_at,
    deleted_at: t.deleted_at || null,
  };
}

async function chatUnread(user) {
  if (user.role === 'admin') {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN tutor_id = $1 THEN tutor_unread ELSE admin_unread END), 0)::int AS n
         FROM chat_threads WHERE deleted_at IS NULL AND (tutor_id = $1 OR peer_id = $1 OR peer_id IS NULL)`,
      [user.id]
    );
    return rows[0] ? rows[0].n : 0;
  }
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN tutor_id = $1 THEN tutor_unread ELSE admin_unread END), 0)::int AS n
       FROM chat_threads WHERE deleted_at IS NULL AND (tutor_id = $1 OR peer_id = $1)`,
    [user.id]
  );
  return rows[0] ? rows[0].n : 0;
}

app.get('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const showDeleted = isAdmin && (req.query.deleted === '1' || req.query.deleted === 'true');
    const peerJoin = `LEFT JOIN users p ON p.id = t.peer_id`;
    const { rows } = isAdmin
      ? await pool.query(
        `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.admin_unread, t.tutor_unread, t.created_at, t.deleted_at,
                u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
                p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
           FROM chat_threads t JOIN users u ON u.id = t.tutor_id
           ${peerJoin}
          WHERE t.deleted_at IS ${showDeleted ? 'NOT NULL' : 'NULL'}
          ORDER BY COALESCE(t.last_message_at, t.created_at) DESC`
      )
      : await pool.query(
        `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.admin_unread, t.created_at, t.deleted_at,
                u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
                p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
           FROM chat_threads t JOIN users u ON u.id = t.tutor_id
           ${peerJoin}
          WHERE (t.tutor_id = $1 OR t.peer_id = $1) AND t.deleted_at IS NULL`,
        [req.user.id]
      );
    const hidden = isAdmin && !showDeleted
      ? (await pool.query('SELECT COUNT(*)::int AS n FROM chat_threads WHERE deleted_at IS NOT NULL')).rows[0].n
      : 0;
    res.json({
      items: rows.map(t => {
        const unread = isAdmin
          ? t.admin_unread
          : (Number(req.user.id) === Number(t.tutor_id) ? t.tutor_unread : t.admin_unread);
        return chatThreadJson(t, unread);
      }),
      unread: await chatUnread(req.user),
      hidden,
      hidden_mode: !!showDeleted,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
  try {
    let recipientId = null;
    const wanted = req.body?.user_id;
    if (wanted !== undefined && wanted !== null && wanted !== '') {
      const w = parseInt(wanted, 10);
      if (!Number.isInteger(w) || w < 1) return res.status(400).json({ error: 'Некорректный пользователь' });
      const { rows } = await pool.query('SELECT id FROM users WHERE id = $1 AND is_active IS NOT FALSE', [w]);
      if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
      recipientId = w;
    } else {
      // default recipient: an admin (for tutors creating "chat with admins")
      const { rows } = await pool.query("SELECT id FROM users WHERE role = 'admin' AND is_active IS NOT FALSE ORDER BY id LIMIT 1");
      if (!rows.length) return res.status(404).json({ error: 'Нет доступного собеседника' });
      recipientId = rows[0].id;
      if (recipientId === req.user.id) {
        // self is the only admin; allow self-thread? reject instead
        const { rows: r2 } = await pool.query("SELECT id FROM users WHERE id <> $1 AND is_active IS NOT FALSE ORDER BY id LIMIT 1", [req.user.id]);
        if (!r2.length) return res.status(400).json({ error: 'Нет доступного собеседника' });
        recipientId = r2[0].id;
      }
    }
    const a = Math.min(req.user.id, recipientId);
    const b = Math.max(req.user.id, recipientId);
    // tutor_id = a (participant A), peer_id = b (participant B)
    const { rows: ins } = await pool.query(
      `INSERT INTO chat_threads (tutor_id, peer_id) VALUES ($1, $2)
       ON CONFLICT (tutor_id, peer_id) DO UPDATE SET tutor_id = EXCLUDED.tutor_id
       RETURNING id`,
      [a, b]
    );
    const acc = await chatThreadFor(req.user, ins[0].id);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    res.json({ thread: chatThreadJson(acc.thread, 0) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/chat/threads/:id/messages', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatThreadFor(req.user, req.params.id);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
    const before = parseInt(req.query.before, 10);
    const params = [acc.thread.id];
    let extra = '';
    if (Number.isInteger(before) && before > 0) {
      params.push(before);
      extra = ` AND m.id < $${params.length}`;
    }
    params.push(req.user.id);
    const { rows } = await pool.query(
      `SELECT m.id, m.sender_id, m.body, m.edited_at, m.deleted_at, m.created_at, u.username, u.name, u.role,
              m.reply_to_id, rm.body AS reply_body, rm.deleted_at AS reply_deleted_at,
              ru.name AS reply_name, ru.username AS reply_username,
              (SELECT a.name FROM chat_attachments a WHERE a.message_id = rm.id ORDER BY a.id LIMIT 1) AS reply_file_name,
              (SELECT a.token FROM chat_attachments a WHERE a.message_id = rm.id ORDER BY a.id LIMIT 1) AS reply_file_token
         FROM chat_messages m
         JOIN users u ON u.id = m.sender_id
         LEFT JOIN chat_messages rm ON rm.id = m.reply_to_id
         LEFT JOIN users ru ON ru.id = rm.sender_id
        WHERE m.thread_id = $1${extra}
          AND NOT EXISTS (
            SELECT 1 FROM chat_message_user_delete d
            WHERE d.message_id = m.id AND d.user_id = $${params.length}
          )
        ORDER BY m.id DESC
        LIMIT $${params.length + 1}`,
      [...params, limit]
    );
    const ids = rows.filter(m => !m.deleted_at).map(m => m.id);
    const byMessage = new Map();
    if (ids.length) {
      const fr = await pool.query(
        `SELECT a.id, a.message_id, a.token, a.name, a.size
           FROM chat_attachments a
          WHERE a.message_id = ANY($1::int[])
          ORDER BY a.id`,
        [ids]
      );
      for (const f of fr.rows) {
        if (!byMessage.has(f.message_id)) byMessage.set(f.message_id, []);
        byMessage.get(f.message_id).push({ id: f.id, token: f.token, name: f.name, size: f.size });
      }
    }
    const items = rows.reverse().map(m => ({
      id: m.id,
      sender_id: m.sender_id,
      mine: m.sender_id === req.user.id,
      sender_name: m.name || m.username,
      sender_role: m.role,
      body: m.deleted_at ? '' : m.body,
      edited_at: m.edited_at,
      deleted_at: m.deleted_at,
      created_at: m.created_at,
      reply_to_id: m.reply_to_id,
      reply_body: m.reply_deleted_at ? '' : m.reply_body || '',
      reply_deleted_at: m.reply_deleted_at,
      reply_sender_name: m.reply_deleted_at ? '' : (m.reply_name || m.reply_username || 'Тьютор'),
      reply_file_name: m.reply_deleted_at ? null : (m.reply_file_name || null),
      reply_file_token: m.reply_deleted_at ? null : (m.reply_file_token || null),
      files: m.deleted_at ? [] : (byMessage.get(m.id) || []),
    }));
    const unreadCol = (Number(req.user.id) === Number(acc.thread.tutor_id) && req.user.role !== 'admin') ? acc.thread.tutor_unread : acc.thread.admin_unread;
    res.json({ items, thread: chatThreadJson(acc.thread, unreadCol) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/chat/threads/:id', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const days = await trashPurgeDays();
  const r = await pool.query(
    `UPDATE chat_threads SET deleted_at = now(), purge_at = now() + ($1 || ' days')::interval
      WHERE id = $2 AND deleted_at IS NULL`,
    [String(days), acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог уже скрыт' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: '1' });
  await logAudit(req, 'chat.thread.hide', { id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, purge_days: days });
  res.json({ ok: true, thread: chatThreadJson({ ...acc.thread, deleted_at: 'now' }, acc.thread.admin_unread) });
});

app.put('/api/chat/threads/:id/restore', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    'UPDATE chat_threads SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
    [acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог не скрыт' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: null });
  await logAudit(req, 'chat.thread.restore', { id: acc.thread.id, tutor_id: acc.thread.tutor_id });
  res.json({ ok: true, thread: chatThreadJson({ ...acc.thread, deleted_at: null }, acc.thread.admin_unread) });
});

app.put('/api/chat/threads/:id/unschedule', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    'UPDATE chat_threads SET purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NOT NULL',
    [acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Удаление не запланировано' });
  await logAudit(req, 'chat.thread.unschedule', { id: acc.thread.id });
  res.json({ ok: true });
});

app.delete('/api/chat/threads/:id/permanent', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    `UPDATE chat_threads SET purge_at = now() + ($1 || ' days')::interval
      WHERE id = $2 AND deleted_at IS NOT NULL AND purge_at > now()`,
    [String(await trashPurgeDays()), acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог не скрыт или уже запланирован к удалению' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: '1' });
  await logAudit(req, 'chat.thread.schedule', { id: acc.thread.id, tutor_id: acc.thread.tutor_id });
  res.json({ ok: true });
});



const chatFilesUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const ext = path.extname(fixFilename(file.originalname)) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: chatUploadFilter,
}).array('files', CHAT_ATTACH_MAX);

app.post('/api/chat/threads/:id/messages', requireAuth, chatLimiter, (req, res, next) => {
  chatFilesUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
    if (err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: `Не больше ${CHAT_ATTACH_MAX} файлов` });
    if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
    return res.status(400).json({ error: 'Недопустимый файл' });
  });
}, asyncRoute(async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  const files = req.files || [];
  if (acc.error) {
    files.forEach(removeUpload);
    return res.status(acc.error).json({ error: acc.message });
  }
  const body = String(req.body?.body || '').trim().slice(0, CHAT_BODY_MAX);
  if (!body && !files.length) {
    files.forEach(removeUpload);
    return res.status(400).json({ error: 'Пустое сообщение' });
  }
  let replyToId = null;
  const rawReply = req.body?.reply_to_id;
  if (rawReply !== undefined && rawReply !== null && rawReply !== '') {
    replyToId = parseInt(rawReply, 10);
    if (!Number.isInteger(replyToId) || replyToId < 1) {
      files.forEach(removeUpload);
      return res.status(400).json({ error: 'Некорректное сообщение для ответа' });
    }
    const rr = await pool.query(
      'SELECT id FROM chat_messages WHERE id = $1 AND thread_id = $2 AND deleted_at IS NULL',
      [replyToId, acc.thread.id]
    );
    if (!rr.rows.length) {
      files.forEach(removeUpload);
      return res.status(404).json({ error: 'Сообщение для ответа не найдено' });
    }
  }
  const totalBytes = files.reduce((s, f) => s + (f.size || 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    files.forEach(removeUpload);
    return res.status(400).json({ error: TOTAL_TOO_LARGE_ERROR });
  }

  const client = await pool.connect();
  let created;
  const byTutor = req.user.role !== 'admin';
  const senderIsA = Number(req.user.id) === Number(acc.thread.tutor_id);
  const senderIsB = Number(req.user.id) === Number(acc.thread.peer_id);
  const selfThread = senderIsA && senderIsB;
  const incA = (!selfThread && senderIsB) ? 1 : 0;
  const incB = (!selfThread && senderIsA) ? 1 : 0;
  try {
    await client.query('BEGIN');
    const mr = await client.query(
      `INSERT INTO chat_messages (thread_id, sender_id, body, reply_to_id)
       VALUES ($1, $2, $3, $4) RETURNING id, sender_id, body, reply_to_id, created_at`,
      [acc.thread.id, req.user.id, body, replyToId]
    );
    created = mr.rows[0];
    for (const f of files) {
      await convertPhoto(f);
      await client.query(
        'INSERT INTO chat_attachments (message_id, token, path, name, size) VALUES ($1, $2, $3, $4, $5)',
        [created.id, crypto.randomBytes(16).toString('hex'), `/uploads/${f.filename}`, f.originalname, f.size || 0]
      );
    }
    await client.query(
      `UPDATE chat_threads
          SET last_message_at = now(),
              last_message_text = $2,
              tutor_unread = tutor_unread + $3,
              admin_unread = admin_unread + $4,
              deleted_at = CASE WHEN $5::boolean THEN NULL ELSE deleted_at END,
              purge_at = CASE WHEN $5::boolean THEN NULL ELSE purge_at END
        WHERE id = $1`,
      [acc.thread.id, chatPreviewText(body, files), incA, incB, byTutor]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    files.forEach(removeUpload);
    return res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
  if (byTutor && acc.thread.deleted_at) publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: null });

  const { rows: frows } = await pool.query(
    'SELECT id, token, name, size FROM chat_attachments WHERE message_id = $1 ORDER BY id',
    [created.id]
  );
  let replyBody = '';
  let replySenderName = '';
  let replyFileName = null;
  let replyFileToken = null;
  if (replyToId) {
    const { rows: rrows } = await pool.query(
      `SELECT m.body, m.deleted_at, u.name, u.username,
              (SELECT a.name FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_name,
              (SELECT a.token FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_token
         FROM chat_messages m JOIN users u ON u.id = m.sender_id
        WHERE m.id = $1`,
      [replyToId]
    );
    if (rrows.length && !rrows[0].deleted_at) {
      replyBody = rrows[0].body || '';
      replySenderName = rrows[0].name || rrows[0].username || 'Тьютор';
      replyFileName = rrows[0].file_name || null;
      replyFileToken = rrows[0].file_token || null;
    }
  }
  const message = {
    id: created.id,
    sender_id: created.sender_id,
    mine: true,
    sender_name: req.user.name || req.user.username,
    sender_role: req.user.role,
    body: created.body,
    edited_at: null,
    deleted_at: null,
    created_at: created.created_at,
    reply_to_id: created.reply_to_id,
    reply_body: replyBody,
    reply_deleted_at: null,
    reply_sender_name: replySenderName,
    reply_file_name: replyFileName,
    reply_file_token: replyFileToken,
    files: frows.map(f => ({ id: f.id, token: f.token, name: f.name, size: f.size })),
  };
  publishChat({ type: 'message', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, message });
  if (byTutor) {
    await pushNotification({
      type: 'chat.message',
      title: 'Новое сообщение в чате',
      body: `${req.user.name || req.user.username}: ${body}`,
      link: 'chat.html',
      target: { thread_id: acc.thread.id },
      adminOnly: true,
    });
  }
  await logAudit(req, 'chat.message.create', { thread_id: acc.thread.id, message_id: created.id, files: frows.length });
  res.json({ message });
}));

app.put('/api/chat/threads/:id/messages/:messageId', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatMessageFor(req.user, req.params.id, req.params.messageId);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const message = acc.message;
    if (message.deleted_at) return res.status(400).json({ error: 'Сообщение удалено' });
    if (Number(message.sender_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Можно редактировать только свои сообщения' });
    let body;
    try {
      body = reqStr(req.body?.body, CHAT_BODY_MAX);
    } catch {
      return res.status(400).json({ error: 'Пустое или слишком длинное сообщение' });
    }
    if (body === message.body) return res.json({ message: null, unchanged: true });

    const { rows } = await pool.query(
      `UPDATE chat_messages SET body = $1, edited_at = now()
        WHERE id = $2 AND deleted_at IS NULL
        RETURNING id, sender_id, body, edited_at, deleted_at, created_at`,
      [body, message.id]
    );
    if (!rows.length) return res.status(400).json({ error: 'Сообщение удалено' });
    const updated = rows[0];
    const { rows: frows } = await pool.query(
      'SELECT id, token, name, size FROM chat_attachments WHERE message_id = $1 ORDER BY id',
      [message.id]
    );
    const preview = await refreshChatThreadPreview(acc.thread.id);
    const payload = {
      id: updated.id,
      sender_id: updated.sender_id,
      mine: updated.sender_id === req.user.id,
      sender_name: req.user.name || req.user.username,
      sender_role: req.user.role,
      body: updated.body,
      edited_at: updated.edited_at,
      deleted_at: updated.deleted_at,
      created_at: updated.created_at,
      reply_to_id: updated.reply_to_id,
      reply_body: message.reply_body || '',
      reply_deleted_at: message.reply_deleted_at || null,
      reply_sender_name: message.reply_sender_name || '',
      reply_file_name: message.reply_file_name || null,
      reply_file_token: message.reply_file_token || null,
      files: frows.map(f => ({ id: f.id, token: f.token, name: f.name, size: f.size })),
    };
    publishChat({
      type: 'message_update',
      thread_id: acc.thread.id,
      tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
      message: payload,
      preview,
    });
    const d = textDiff(message.body, body);
    await logAudit(req, 'chat.message.update', {
      thread_id: acc.thread.id,
      message_id: message.id,
      changed: d.changed,
      fields: ['body'],
      changes: d.changed
        ? [{ field: 'body', label: 'Текст сообщения', stats: d.stats, diff: d.segments, truncated: d.truncated }]
        : [],
    });
    res.json({ message: payload });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/chat/threads/:id/messages/:messageId', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatMessageFor(req.user, req.params.id, req.params.messageId);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const message = acc.message;
    const forMe = String(req.query.for_me || '').toLowerCase() === '1';
    if (forMe) {
      const already = await pool.query(
        'SELECT 1 FROM chat_message_user_delete WHERE message_id = $1 AND user_id = $2',
        [message.id, req.user.id]
      );
      if (already.rows.length) return res.status(404).json({ error: 'Сообщение уже скрыто' });
      await pool.query(
        'INSERT INTO chat_message_user_delete (message_id, user_id, deleted_at) VALUES ($1, $2, now()) ON CONFLICT DO NOTHING',
        [message.id, req.user.id]
      );
      const preview = await refreshChatThreadPreview(acc.thread.id);
      publishChatToUser(req.user, {
        type: 'message_delete',
        for_me: true,
        thread_id: acc.thread.id,
        tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
        message: { id: message.id, sender_id: message.sender_id },
        preview,
      });
      await logAudit(req, 'chat.message.delete.for_me', {
        thread_id: acc.thread.id,
        message_id: message.id,
      });
      return res.json({ ok: true, id: message.id, for_me: true });
    }
    if (message.deleted_at) return res.status(404).json({ error: 'Сообщение уже удалено' });
    const isAuthor = Number(message.sender_id) === Number(req.user.id);
    if (!isAuthor && req.user.role !== 'admin') return res.status(403).json({ error: 'Можно удалять только свои сообщения' });

    const { rows: arows } = await pool.query(
      'SELECT path FROM chat_attachments WHERE message_id = $1',
      [message.id]
    );
    await pool.query('DELETE FROM chat_attachments WHERE message_id = $1', [message.id]);
    const { rows } = await pool.query(
      `UPDATE chat_messages
          SET body = '', deleted_at = now()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id, sender_id, deleted_at, created_at`,
      [message.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Сообщение уже удалено' });
    const unreadCol = Number(rows[0].sender_id) === Number(acc.thread.tutor_id) ? 'admin_unread' : 'tutor_unread';
    await pool.query(`UPDATE chat_threads SET ${unreadCol} = GREATEST(${unreadCol} - 1, 0) WHERE id = $1`, [acc.thread.id]);
    const preview = await refreshChatThreadPreview(acc.thread.id);
    arows.forEach(r => safeUnlink(r.path));
    publishChat({
      type: 'message_delete',
      thread_id: acc.thread.id,
      tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
      message: {
        id: rows[0].id,
        sender_id: rows[0].sender_id,
        body: '',
        edited_at: null,
        deleted_at: rows[0].deleted_at,
        created_at: rows[0].created_at,
        files: [],
      },
      preview,
    });
    await logAudit(req, 'chat.message.delete', {
      thread_id: acc.thread.id,
      message_id: message.id,
      by_admin: req.user.role === 'admin',
      files: arows.length,
    });
    res.json({ ok: true, id: message.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/chat/threads/:id/read', requireAuth, chatLimiter, asyncRoute(async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const col = Number(req.user.id) === Number(acc.thread.tutor_id) ? 'tutor_unread' : 'admin_unread';
  await pool.query(`UPDATE chat_threads SET ${col} = 0 WHERE id = $1`, [acc.thread.id]);
  res.json({ ok: true, unread: await chatUnread(req.user) });
}));

app.get('/api/chat/unread', requireAuth, chatLimiter, asyncRoute(async (req, res) => {
  res.json({ unread: await chatUnread(req.user) });
}));

app.get('/api/chat/stream', async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).end();
  }
  if (!user || !user.is_active) return res.status(401).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(':ok\n\n');
  const client = { res, user };
  chatClients.add(client);
  chatUnread(user)
    .then(unread => writeChatFrame(client, 'ready', { unread }))
    .catch(err => console.error('Chat unread failed:', err.message));
  const ping = setInterval(() => {
    try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); chatClients.delete(client); }
  }, 25000);
  req.on('close', () => { clearInterval(ping); chatClients.delete(client); });
});

app.get('/api/chat/files/:token', fileLimiter, async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
  const { rows } = await pool.query(
    `SELECT a.token, a.path, a.name, t.tutor_id, t.peer_id
       FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
       JOIN chat_threads t ON t.id = m.thread_id
      WHERE a.token = $1`,
    [req.params.token]
  );
  if (!rows.length) return res.status(404).json({ error: 'Файл не найден' });
  const r = rows[0];
  if (!chatVisible(user, r.tutor_id, r.peer_id)) return res.status(403).json({ error: 'Нет доступа к файлу' });
  const key = storage.keyFromPath(r.path);
  if (!key) return res.status(404).json({ error: 'Файл не найден' });
  if (isImageName(r.name)) {
    if (req.query.thumb) return sendImageThumb(res, key);
    const okImg = await storage.streamTo(res, key, { cacheControl: 'private, max-age=3600' });
    if (!okImg && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  if (isPlayableVideoName(r.name) && req.query.play) {
    const played = await sendPlayableFile(req, res, key, r.name);
    if (!played && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  if (!(await storage.streamTo(res, key, { download: true, name: r.name })) && !res.headersSent) {
    return res.status(404).json({ error: 'Файл не найден' });
  }
});

// --- Short messages (admin only) ---
const SHORTS_PAGE_SIZE = 50;

async function ensureShortMessagesTable() {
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

async function ensureStudentWorkMarksTable() {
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

function shortDateParam(v) {
  const s = v ? String(v).trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

function shortDeltaParam(v) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n) || n < -1 || n > 1) return null;
  return n;
}

async function shortMessageDelta(shortMessageId) {
  const { rows } = await pool.query(
    'SELECT COALESCE(MAX(delta), 0)::int AS d FROM student_work_marks WHERE short_message_id = $1',
    [shortMessageId]
  );
  return rows[0]?.d || 0;
}

async function syncShortMessageMark(shortMessageId, resident, delta, authorId) {
  await pool.query('DELETE FROM student_work_marks WHERE short_message_id = $1', [shortMessageId]);
  if ((delta !== 1 && delta !== -1) || !authorId) return;
  const { rows } = await pool.query(
    'SELECT id, group_id FROM students WHERE TRIM(name) = $1 LIMIT 1',
    [String(resident || '').trim()]
  );
  if (!rows.length) return;
  await pool.query(
    `INSERT INTO student_work_marks (student_id, group_id, author_id, short_message_id, delta)
     VALUES ($1, $2, $3, $4, $5)`,
    [rows[0].id, rows[0].group_id || null, authorId, shortMessageId, delta]
  );
}

async function ensureFeedbacksTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS feedbacks (
    id SERIAL PRIMARY KEY,
    feedback_date DATE NOT NULL,
    group_id INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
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
  await pool.query(`INSERT INTO settings (key,value) VALUES ('feedback_ai_prompt','${FEEDBACK_AI_DEFAULT_PROMPT.replace(/'/g,"''")}') ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO settings (key,value) VALUES ('notify_feedback_ai_ready','false') ON CONFLICT (key) DO NOTHING`);
}

function invalidateShorts() {
  cache.dropPrefix('shorts:');
  cache.publish(EVENTS_CHANNEL, { type: 'shorts_changed' }).catch(() => {});
}

async function parseShortMessagesFromLines(text) {
  const lines = String(text || '').split('\n');
  const messages = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(.+?)\s*[-—]\s*(.+)$/);
    if (match) {
      const resident = match[1].trim();
      let rest = match[2].trim();
      let delta = 0;
      const m2 = rest.match(/\s*([-+]?[01])\s*$/);
      if (m2 && (m2[1] === '+1' || m2[1] === '-1')) {
        delta = m2[1] === '+1' ? 1 : -1;
        rest = rest.slice(0, m2.index).replace(/[\s-—]+$/, '').trim();
      }
      if (rest) {
        messages.push({ resident, message: rest, delta });
      } else {
        messages.push({ resident, message: trimmed, delta: 0 });
      }
    } else {
      messages.push({ resident: '', message: trimmed, delta: 0 });
    }
  }
  return messages;
}

app.get('/api/shorts/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rows } = await pool.query(
      `SELECT sm.*, u.name AS author_name, u.username AS author_username,
              COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) AS delta
       FROM short_messages sm
       LEFT JOIN users u ON u.id = sm.author_id WHERE sm.id = $1`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/shorts', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || SHORTS_PAGE_SIZE, 1), 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const showDeleted = req.query.deleted === '1' || req.query.deleted === 'true';
    const search = req.query.search ? String(req.query.search).trim() : '';
    const usedFilter = req.query.used;
    const params = [];
    let where = showDeleted ? 'WHERE sm.deleted_at IS NOT NULL' : 'WHERE sm.deleted_at IS NULL';
    if (usedFilter === '0' || usedFilter === 'false') where += ' AND sm.used = false';
    else if (usedFilter === '1' || usedFilter === 'true') where += ' AND sm.used = true';
    if (search) {
      params.push(`%${search}%`);
      where += ` AND (sm.resident ILIKE $${params.length} OR sm.topic ILIKE $${params.length} OR sm.message ILIKE $${params.length})`;
    }
    const scope = branchScope(req.user);
    const dateFrom = shortDateParam(req.query.date_from);
    if (dateFrom) {
      params.push(dateFrom);
      where += ` AND sm.lesson_date >= $${params.length}::date`;
    }
    const dateTo = shortDateParam(req.query.date_to);
    if (dateTo) {
      params.push(dateTo);
      where += ` AND sm.lesson_date <= $${params.length}::date`;
    }
    const deltaFilter = shortDeltaParam(req.query.delta);
    if (deltaFilter !== null) {
      params.push(deltaFilter);
      where += ` AND COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) = $${params.length}`;
    }
    const groupId = Math.max(parseInt(req.query.group_id, 10) || 0, 0);
    if (groupId) {
      params.push(groupId);
      const groupParam = params.length;
      if (!scope.admin && !scope.ids.length) {
        where += ' AND FALSE';
      } else if (!scope.admin) {
        params.push(scope.ids);
        const branchParam = params.length;
        where += ` AND EXISTS (SELECT 1 FROM students s2 LEFT JOIN groups g2 ON g2.id = s2.group_id
                      WHERE TRIM(s2.name) = TRIM(sm.resident) AND s2.deleted_at IS NULL
                        AND s2.group_id = $${groupParam} AND g2.branch_id = ANY($${branchParam}::int[]))`;
      } else {
        where += ` AND EXISTS (SELECT 1 FROM students s2 WHERE TRIM(s2.name) = TRIM(sm.resident)
                      AND s2.deleted_at IS NULL AND s2.group_id = $${groupParam})`;
      }
    }
    const countParams = params.slice();
    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;
    params.push(limit, offset);
    const orderAsc = req.query.order === 'asc';
    let studentIdSql;
    if (scope.admin) {
      studentIdSql = `(SELECT s.id FROM students s WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL LIMIT 1)`;
    } else if (scope.ids.length) {
      params.push(scope.ids);
      const branchParam = params.length;
      studentIdSql = `(SELECT s.id FROM students s LEFT JOIN groups g ON g.id = s.group_id
                       WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL
                         AND (s.group_id IS NULL OR g.branch_id = ANY($${branchParam}::int[])) LIMIT 1)`;
    } else {
      studentIdSql = `(SELECT s.id FROM students s WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL AND s.group_id IS NULL LIMIT 1)`;
    }
    const { rows } = await pool.query(
      `SELECT sm.id, sm.resident, sm.lesson_date, sm.topic, sm.message, sm.used, sm.used_at, sm.author_id,
              u.name AS author_name, u.username AS author_username, sm.deleted_at, sm.created_at,
              COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) AS delta,
              ${studentIdSql} AS student_id
       FROM short_messages sm LEFT JOIN users u ON u.id = sm.author_id
       ${where} ORDER BY sm.lesson_date ${orderAsc ? 'ASC' : 'DESC'}, sm.id ${orderAsc ? 'ASC' : 'DESC'} LIMIT $${limitParam} OFFSET $${offsetParam}`,
      params
    );
    const { rows: cnt } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM short_messages sm ${where}`,
      countParams
    );
    res.json({ items: rows, total: cnt[0]?.n || 0 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/shorts', requireAuth, async (req, res) => {
  try {
    const lessonDate = req.body?.lesson_date ? String(req.body.lesson_date).trim() : null;
    const topic = req.body?.topic ? String(req.body.topic).trim() : null;
    const linesText = req.body?.lines ? String(req.body.lines) : '';
    if (!lessonDate || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
      return res.status(400).json({ error: 'lesson_date обязателен в формате YYYY-MM-DD' });
    }
    const messages = await parseShortMessagesFromLines(linesText);
    if (!messages.length) return res.status(400).json({ error: 'Нет сообщений для добавления' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = [];
      const authorId = req.user.id || null;
      for (const m of messages) {
        const residentRaw = m.resident || req.body?.resident || '';
        const resident = String(residentRaw).trim() || 'Не указан';
        const { rows } = await client.query(
          `INSERT INTO short_messages (resident, lesson_date, topic, message, author_id)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [resident, lessonDate, topic, m.message, authorId]
        );
        const sm = rows[0];
        created.push(sm);
        if (m.delta === -1 || m.delta === 1) {
          try {
            const st = await client.query(
              `SELECT id, group_id FROM students WHERE TRIM(name) = $1 LIMIT 1`,
              [resident]
            );
            if (st.rows.length) {
              const sid = st.rows[0].id;
              const gid = st.rows[0].group_id || null;
              await client.query(
                `INSERT INTO student_work_marks (student_id, group_id, author_id, short_message_id, delta)
                 VALUES ($1, $2, $3, $4, $5)`,
                [sid, gid, authorId, sm.id, m.delta]
              );
            }
          } catch (e2) {
            console.warn('student_work_marks insert skipped:', e2.message);
          }
        }
      }
      await client.query('COMMIT');
      await logAudit(req, 'shorts.create', { count: created.length, lesson_date: lessonDate, topic });
      invalidateShorts();
      invalidateStats();
      res.status(201).json({ items: created });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/shorts/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const current = await pool.query('SELECT * FROM short_messages WHERE id = $1', [id]);
    if (!current.rows.length) return res.status(404).json({ error: 'Not found' });
    const target = current.rows[0];
    const resident = req.body?.resident !== undefined ? String(req.body.resident).trim() : target.resident;
    const lessonDate = req.body?.lesson_date !== undefined ? String(req.body.lesson_date).trim() : target.lesson_date;
    const topic = req.body?.topic !== undefined ? String(req.body.topic).trim() : target.topic;
    const message = req.body?.message !== undefined ? String(req.body.message).trim() : target.message;
    let used = req.body?.used !== undefined ? Boolean(req.body.used) : Boolean(target.used);
    let usedAt = req.body?.used_at !== undefined
      ? (req.body.used_at ? String(req.body.used_at).slice(0, 10) : null)
      : (target.used_at ? String(target.used_at).slice(0, 10) : null);
    if (usedAt && !/^\d{4}-\d{2}-\d{2}$/.test(usedAt)) {
      return res.status(400).json({ error: 'used_at должен быть в формате YYYY-MM-DD' });
    }
    if (used && !usedAt) usedAt = await appTodayIso();
    if (usedAt) used = true;
    if (!used) usedAt = null;
    if (lessonDate && !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
      return res.status(400).json({ error: 'lesson_date должен быть в формате YYYY-MM-DD' });
    }
    if (!resident) return res.status(400).json({ error: 'Резидент обязателен' });
    if (!message) return res.status(400).json({ error: 'Сообщение обязательно' });
    let delta;
    if (req.body?.delta !== undefined && req.body.delta !== null && req.body.delta !== '') {
      const d = parseInt(req.body.delta, 10);
      if (![-1, 0, 1].includes(d)) return res.status(400).json({ error: 'delta должен быть -1, 0 или 1' });
      delta = d;
    }
    const { rows } = await pool.query(
      `UPDATE short_messages SET resident = $1, lesson_date = $2, topic = $3, message = $4, used = $5, used_at = $6, updated_at = now() WHERE id = $7 RETURNING *`,
      [resident, lessonDate, topic, message, used, usedAt, id]
    );
    if (delta !== undefined) await syncShortMessageMark(id, resident, delta, req.user.id);
    await logAudit(req, 'shorts.update', { id, resident, lesson_date: lessonDate, topic, used, used_at: usedAt, ...(delta !== undefined ? { delta } : {}) });
    invalidateShorts();
    if (delta !== undefined) invalidateStats();
    res.json({ ...rows[0], delta: delta !== undefined ? delta : await shortMessageDelta(id) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/shorts/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rowCount } = await pool.query(
      `UPDATE short_messages SET deleted_at = now(), purge_at = now() + (COALESCE((SELECT value FROM settings WHERE key='short_messages_retention_days'), '365') || ' days')::interval WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Not found or already deleted' });
    await logAudit(req, 'shorts.delete', { id });
    invalidateShorts();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/shorts/:id/restore', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rowCount } = await pool.query(
      'UPDATE short_messages SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
      [id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Not found or not deleted' });
    await logAudit(req, 'shorts.restore', { id });
    invalidateShorts();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/shorts/:id/permanent', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rowCount } = await pool.query(
      'DELETE FROM short_messages WHERE id = $1 AND deleted_at IS NOT NULL',
      [id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Not found or not deleted' });
    await logAudit(req, 'shorts.permanent-delete', { id });
    invalidateShorts();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Feedbacks
async function feedbackById(user, id) {
  const { rows } = await pool.query(
    `SELECT f.*, g.name AS group_name, g.branch_id AS group_branch_id
     FROM feedbacks f
     LEFT JOIN groups g ON g.id = f.group_id
     WHERE f.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (user.role !== 'admin') {
    const bid = row.branch_id ?? row.group_branch_id ?? null;
    if (bid != null) {
      const ub = user.branch_ids || [];
      if (!ub.includes(bid)) return { forbidden: true };
    } else {
      return { forbidden: true };
    }
  }
  row.branch_id = row.branch_id ?? row.group_branch_id ?? null;
  return row;
}

const FEEDBACK_AI_READONLY_ERROR = 'Отзыв переписан ИИ: изменять его может только автор';

function feedbackWritable(fb, user) {
  if (!fb || fb.forbidden) return false;
  if (user.role === 'admin') return true;
  if (fb.ai_status !== 'done') return true;
  if (fb.author_id == null) return true;
  return Number(fb.author_id) === Number(user.id);
}

function feedbackWriteBlocked(res, fb, user) {
  if (feedbackWritable(fb, user)) return false;
  res.status(403).json({ error: FEEDBACK_AI_READONLY_ERROR });
  return true;
}

const SHORTS_MARK_USED_SQL = `UPDATE short_messages SET used = true, used_at = ${tzWall()}::date WHERE id = ANY($1::int[]) AND deleted_at IS NULL`;
const SHORTS_RELEASE_SQL = `UPDATE short_messages sm SET used = false, used_at = NULL
  WHERE sm.id = ANY($1::int[]) AND sm.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM feedbacks f WHERE f.id <> $2 AND f.deleted_at IS NULL AND f.sent_at IS NOT NULL AND sm.id = ANY(f.short_message_ids))`;

function feedbackShortIds(fb) {
  return Array.isArray(fb?.short_message_ids) ? fb.short_message_ids : [];
}

async function shortsMarkUsed(q, ids) {
  if (!ids.length) return false;
  const { sql, params } = bindTz(SHORTS_MARK_USED_SQL, [ids], await appTimezone());
  await q.query(sql, params);
  return true;
}

async function shortsRelease(q, ids, fbId) {
  if (!ids.length) return false;
  await q.query(SHORTS_RELEASE_SQL, [ids, fbId]);
  return true;
}

function parseFeedbackDate(s) {
  const str = typeof s === 'string' ? s.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  return str;
}

app.get('/api/feedbacks/last', requireAuth, async (req, res) => {
  try {
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
    const key = ['feedbacks:last:', scopeKey(req.user), resident.toLowerCase()].join(':');
    const payload = await cacheWrap(key, FEEDBACK_LIST_TTL_MS, async () => {
      const bs = branchScope(req.user);
      if (bs.ids && !bs.ids.length) return null;
      const params = [`%${resident}%`];
      let cond = 'f.deleted_at IS NULL AND f.sent_at IS NOT NULL AND f.resident ILIKE $1';
      if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
      const { rows } = await pool.query(
        `SELECT f.id, f.feedback_date, f.group_id, f.resident, f.topic, f.past_review, f.text, f.ai_status, f.sent_at, f.branch_id, f.deleted_at, g.name AS group_name
         FROM feedbacks f
         LEFT JOIN groups g ON g.id = f.group_id
         WHERE ${cond}
         ORDER BY f.feedback_date DESC NULLS LAST, f.id DESC
         LIMIT 1`,
        params
      );
      return rows[0] || null;
    });
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks/prev-date', requireAuth, async (req, res) => {
  try {
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
    const before = parseFeedbackDate(req.query.before) || await appTodayIso();
    const exclude = parseInt(req.query.exclude, 10) || 0;
    const bs = branchScope(req.user);
    if (bs.ids && !bs.ids.length) return res.json({ date: null });
    const params = [resident, before, exclude];
    let cond = `f.deleted_at IS NULL AND f.sent_at IS NOT NULL
      AND lower(regexp_replace(trim(f.resident), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($1), '\\s+', ' ', 'g'))
      AND f.feedback_date < $2 AND f.id <> $3`;
    if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
    const { rows } = await pool.query(
      `SELECT max(f.feedback_date) AS prev_date FROM feedbacks f WHERE ${cond}`,
      params
    );
    res.json({ date: rows[0] && rows[0].prev_date || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const dateFrom = parseFeedbackDate(req.query.date_from);
    const dateTo = parseFeedbackDate(req.query.date_to);
    const groupId = parseInt(req.query.group_id, 10);
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const deleted = req.query.deleted === '1';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    const key = ['feedbacks:list:', scopeKey(req.user), dateFrom || '', dateTo || '', groupId || '', status || '', deleted ? '1' : '', search || '', resident || '', limit || '', offset || ''].join(':');
    const payload = await cacheWrap(key, FEEDBACK_LIST_TTL_MS, async () => {
      const params = [];
      const cond = [];
      if (deleted) cond.push('f.deleted_at IS NOT NULL');
      else {
        cond.push('f.deleted_at IS NULL');
        if (status === 'sent') cond.push('f.sent_at IS NOT NULL');
        else cond.push('f.sent_at IS NULL');
      }
      if (dateFrom) { params.push(dateFrom); cond.push(`f.feedback_date >= $${params.length}`); }
      if (dateTo) { params.push(dateTo); cond.push(`f.feedback_date <= $${params.length}`); }
      if (Number.isInteger(groupId) && groupId > 0) { params.push(groupId); cond.push(`f.group_id = $${params.length}`); }
      if (resident) { params.push(`%${resident}%`); cond.push(`f.resident ILIKE $${params.length}`); }
      if (status && status !== 'sent') { params.push(status); cond.push(`f.ai_status = $${params.length}`); }
      if (search) {
        params.push(`%${search}%`);
        cond.push(`(f.resident ILIKE $${params.length} OR f.topic ILIKE $${params.length} OR f.text ILIKE $${params.length})`);
      }
      const bs = branchScope(req.user);
      if (bs.ids) { params.push(bs.ids); cond.push(`f.branch_id = ANY($${params.length}::int[])`); }
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const countParams = params.slice();
      params.push(limit, offset);
      const count = await pool.query(`SELECT COUNT(*) FROM feedbacks f ${where}`, countParams);
      const items = await pool.query(
        `SELECT f.id, f.feedback_date, f.group_id, f.resident, f.topic, f.past_review, f.short_message_ids, f.text, f.ai_status, f.ai_checked_at, f.ai_error, f.ai_profile, f.ai_prompt, f.ai_model, f.ai_duration_ms, f.sent_at, f.author_id, f.branch_id, f.deleted_at, f.purge_at, f.created_at, f.updated_at, g.name AS group_name, u.name AS author_name, u.username AS author_username, u.avatar AS author_avatar
         FROM feedbacks f
         LEFT JOIN groups g ON g.id = f.group_id
         LEFT JOIN users u ON u.id = f.author_id
         ${where}
         ORDER BY f.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return { items: items.rows, total: parseInt(count.rows[0].count, 10) };
    });
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks/work-marks', requireAuth, async (req, res) => {
  try {
    const payload = await cacheWrap('stats:feedback-work-marks:' + scopeKey(req.user), STATS_TTL_MS, async () => {
      const bs = branchScope(req.user);
      const params = [];
      let scope = ' AND 1 = 0';
      if (bs.admin) scope = '';
      else if (bs.ids.length) { params.push(bs.ids); scope = ' AND (s.group_id IS NULL OR g.branch_id = ANY($1::int[]))'; }
      const { rows } = await pool.query(
        `SELECT s.name, COALESCE(SUM(swm.delta), 0)::int AS total, count(*)::int AS marks
         FROM student_work_marks swm
         JOIN students s ON s.id = swm.student_id
         LEFT JOIN groups g ON g.id = s.group_id
         WHERE s.deleted_at IS NULL${scope}
         GROUP BY s.id, s.name
         ORDER BY s.id`,
        params
      );
      return { items: rows };
    });
    res.json(payload);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/feedbacks/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  res.json(fb);
});

app.post('/api/feedbacks', requireAuth, asyncRoute(async (req, res) => {
  const feedbackDate = parseFeedbackDate(req.body?.feedback_date);
  if (!feedbackDate) return res.status(400).json({ error: 'Некорректная дата' });
  const resident = reqStr(req.body?.resident, FEEDBACK_RESIDENT_MAX);
  const topic = optStr(req.body?.topic, FEEDBACK_TOPIC_MAX);
  const text = optStr(req.body?.text, FEEDBACK_TEXT_MAX);
  const groupId = parseInt(req.body?.group_id, 10);
  if (!Number.isInteger(groupId) || groupId < 1) return res.status(400).json({ error: 'Некорректная группа' });
  const pastReview = optStr(req.body?.past_review, 2000);
  let shortIds = Array.isArray(req.body?.short_message_ids) ? req.body.short_message_ids.map(Number).filter(v => Number.isInteger(v) && v > 0) : [];
  shortIds = [...new Set(shortIds)];
  const aiCheck = !!req.body?.ai_check;
  const aiProfile = optStr(req.body?.ai_profile, 100);
  if (req.user.role !== 'admin') {
    const ok = await groupBelongsToBranches(req.user, groupId);
    if (!ok) return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [groupId]);
  if (!g.rows.length) return res.status(400).json({ error: 'Группа не найдена' });
  const branchId = g.rows[0].branch_id;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const insert = await client.query(
      `INSERT INTO feedbacks (feedback_date, group_id, resident, topic, past_review, short_message_ids, text, ai_status, ai_profile, author_id, branch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [feedbackDate, groupId, resident, topic, pastReview, shortIds, text || '', aiCheck ? 'pending' : 'none', aiProfile || null, req.user.id, branchId]
    );
    const fb = insert.rows[0];
    await client.query('COMMIT');
    await saveFeedbackVersion(pool, fb.id, text || '', 'manual', req.user.id);
    await logAudit(req, 'feedback.create', { id: fb.id, group_id: groupId, resident, ai_check: aiCheck, ai_profile: aiProfile || null, ai_status: fb.ai_status, short_count: shortIds.length });
    invalidateFeedbacks();
    invalidateStats();
    if (aiCheck) wakeFeedbackWorker();
    res.status(201).json(fb);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

const imgbbUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_UPLOAD_BYTES } });

app.post('/api/feedback/imgbb-upload', requireAuth, imgbbUpload.single('image'), asyncRoute(async (req, res) => {
  const { rows } = await pool.query("SELECT key, value FROM settings WHERE key IN ('feedback_imgbb_url','feedback_imgbb_key')");
  const s = {};
  rows.forEach(r => { s[r.key] = r.value; });
  if (!s.feedback_imgbb_url || !s.feedback_imgbb_key) {
    return res.status(400).json({ error: 'Загрузка картинок не настроена: укажите URL и ключ API в настройках системы' });
  }
  if (!req.file) return res.status(400).json({ error: 'Нет файла для загрузки' });
  let target;
  try {
    target = resolveImgbbEndpoint(s.feedback_imgbb_url);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const form = new FormData();
  form.append('key', s.feedback_imgbb_key);
  if (target.field === 'source') form.append('action', 'upload');
  form.append(target.field, new Blob([req.file.buffer], { type: req.file.mimetype || 'application/octet-stream' }), req.file.originalname || 'image.jpg');
  try {
    const r = await fetch(target.url, { method: 'POST', body: form });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      const msg = friendlyApiError(r.status, t);
      return res.status(r.status).json({ error: 'Сервер загрузки вернул ' + r.status + (msg ? ': ' + msg : '') });
    }
    const j = await r.json().catch(() => ({}));
    const img = (j && j.image) ? j.image : (j.data || {});
    if (!img || !img.url) {
      return res.status(502).json({ error: 'Некорректный ответ сервера загрузки', detail: JSON.stringify(j).slice(0, 500) });
    }
    res.json({
      url: img.url,
      deleteUrl: img.delete_url || '',
      size: img.size || 0,
      name: img.name || img.original_filename || req.file.originalname || 'image.jpg'
    });
  } catch (e) {
    console.error('Image upload error:', e);
    return res.status(502).json({ error: 'Ошибка загрузки на сервер картинок: ' + e.message });
  }
}));

app.post('/api/shorts/ai-correct', requireAuth, aiLimiter, async (req, res) => {
  try {
    const text = reqStr(req.body?.text, 5000);
    if (!text) return res.status(400).json({ error: 'Текст не указан' });
    const profileId = req.body?.profile ? String(req.body.profile) : (req.body?.model ? String(req.body.model) : null);
    const profile = await resolveUserAiProfile(profileId, req.user.id);
    if (profileId && profileId !== 'native' && !profile) return res.status(400).json({ error: 'Профиль ИИ не найден' });
    const corrected = await aiCorrectText(text, profile);
    res.json({ suggestion: corrected });
  } catch (e) {
    res.status(502).json({ error: 'Сервис ИИ недоступен: ' + e.message });
  }
});

// --- Users (admin only) ---
app.get('/api/users', requireAuth, requireAdmin, async (_, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active, u.created_at,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
     FROM users u
     LEFT JOIN user_branches ub ON ub.user_id = u.id
     WHERE u.role = 'tutor'
     GROUP BY u.id
     ORDER BY u.id`
  );
  res.json(rows.map(r => ({ ...r, branch_ids: r.branch_ids || [] })));
});

app.get('/api/users/tutors', requireAuth, async (_, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, username FROM users WHERE role = 'tutor' AND is_active = true ORDER BY COALESCE(NULLIF(name, ''), username)`
  );
  res.json(rows);
});

app.get('/api/users/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  const params = [];
  let where = 'is_active IS NOT FALSE';
  if (q) {
    params.push('%' + q + '%');
    where += ` AND (name ILIKE $${params.length} OR username ILIKE $${params.length})`;
  }
  params.push(req.user.id);
  where += ` AND id <> $${params.length}`;
  const { rows } = await pool.query(
    `SELECT id, name, username, role FROM users WHERE ${where} ORDER BY COALESCE(NULLIF(name, ''), username) LIMIT 20`,
    params
  );
  res.json(rows);
});

app.get('/api/users/branches', requireAuth, async (req, res) => {
  const s = branchScope(req.user);
  const params = [];
  let where = '';
  if (!s.admin) {
    if (!s.ids.length) return res.json([]);
    where = `WHERE id = ANY($1::int[])`;
    params.push(s.ids);
  }
  const { rows } = await pool.query(`SELECT * FROM branches ${where} ORDER BY id`, params);
  res.json(rows);
});

app.post('/api/users', requireAuth, requireAdmin, async (req, res) => {
  const username = reqStr(req.body?.username, 100).toLowerCase();
  const password = String(req.body?.password || '');
  const name = optStr(req.body?.name, 150);
  const role = req.body?.role === 'admin' ? 'admin' : 'tutor';
  const isActive = req.body?.is_active !== false;
  const color = normalizeUserColor(req.body?.color, randomUserColor());
  let branchIds = Array.isArray(req.body?.branch_ids) ?
    [...new Set(req.body.branch_ids.map(Number).filter(Boolean))] : [];
  if (role === 'admin') branchIds = [];
  if (password.length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
  const hash = await bcrypt.hash(password, 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'INSERT INTO users (username, password_hash, name, role, is_active, color) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [username, hash, name, role, isActive, color]
    );
    const user = rows[0];
    for (const b of branchIds) {
      await client.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [user.id, b]);
    }
    await client.query('COMMIT');
    await logAudit(req, 'user.create', { id: user.id, username: user.username, role, color });
    res.status(201).json(safeUser({ ...user, branch_ids: branchIds }));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return res.status(409).json({ error: 'Логин уже занят' });
    throw e;
  } finally {
    client.release();
  }
});

app.put('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = req.params.id;
  const current = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  if (!current.rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
  const target = current.rows[0];
  if (target.id === req.user.id && req.body?.is_active === false) {
    return res.status(400).json({ error: 'Нельзя деактивировать самого себя' });
  }
  if (target.id === req.user.id && req.body?.role && req.body.role !== 'admin') {
    return res.status(400).json({ error: 'Нельзя снять роль администратора с самого себя' });
  }
  const name = req.body?.name !== undefined ? optStr(req.body.name, 150) : target.name;
  const newRole = req.body?.role ? (req.body.role === 'admin' ? 'admin' : 'tutor') : target.role;
  const isActive = req.body?.is_active !== undefined ? req.body.is_active !== false : target.is_active;
  const color = req.body?.color !== undefined ? normalizeUserColor(req.body.color, target.color) : normalizeUserColor(target.color);
  let branchIds = null;
  if (Array.isArray(req.body?.branch_ids)) {
    branchIds = [...new Set(req.body.branch_ids.map(Number).filter(Boolean))];
  }
  let hash = null;
  if (req.body?.password) {
    if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
    hash = await bcrypt.hash(String(req.body.password), 10);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (hash) {
      await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id]);
    }
    await client.query(
      'UPDATE users SET name = $1, role = $2, is_active = $3, color = $4 WHERE id = $5',
      [name, newRole, isActive, color, id]
    );
    if (branchIds !== null) {
      await client.query('DELETE FROM user_branches WHERE user_id = $1', [id]);
      if (newRole === 'tutor') {
        for (const b of branchIds) {
          await client.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [id, b]);
        }
      }
    }
    if (!isActive) {
      await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    }
    await client.query('COMMIT');
    invalidateSessions();
    invalidateApiKeys();
    await logAudit(req, 'user.update', { id, role: newRole, is_active: isActive, color });
    const fresh = await pool.query(
      `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active, u.created_at,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
       FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
      [id]
    );
    res.json(safeUser({ ...fresh.rows[0], branch_ids: fresh.rows[0].branch_ids || [] }));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return res.status(409).json({ error: 'Логин уже занят' });
    throw e;
  } finally {
    client.release();
  }
});

// --- Own profile (any authenticated user) ---
app.get('/api/users/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
  const isOwn = req.user.id === id;
  if (!isOwn && req.user.role !== 'admin') return res.status(403).json({ error: 'Для просмотра чужого профиля нужны права администратора' });
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.color, u.role, u.is_active, u.created_at,
            COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
     FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
  res.json(safeUser({ ...rows[0], branch_ids: rows[0].branch_ids || [] }));
});

// --- Own profile counters (own data only, not branch-scoped: a tutor sees their own work) ---
app.get('/api/users/:id/stats', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
  if (req.user.id !== id && req.user.role !== 'admin') return res.status(403).json({ error: 'Для просмотра чужой статистики нужны права администратора' });
  const [entries, shorts, feedbacks, lessons, groupsList] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE g.tutor_id = $1 AND e.deleted_at IS NULL`,
      [id]
    ),
    pool.query('SELECT count(*)::int AS n FROM short_messages WHERE author_id = $1 AND deleted_at IS NULL', [id]),
    pool.query('SELECT count(*)::int AS n FROM feedbacks WHERE author_id = $1 AND deleted_at IS NULL', [id]),
    pool.query('SELECT count(*)::int AS n FROM lesson_reports WHERE author_id = $1', [id]),
    pool.query(
      `SELECT g.id, g.name, g.day_of_week, g.time_start, g.time_end, g.hidden, g.deleted_at,
              b.name AS branch_name
       FROM groups g
       LEFT JOIN branches b ON b.id = g.branch_id
       WHERE g.tutor_id = $1 AND g.deleted_at IS NULL
       ORDER BY g.id`,
      [id]
    ),
  ]);
  res.json({
    entries: entries.rows[0].n,
    shorts: shorts.rows[0].n,
    feedbacks: feedbacks.rows[0].n,
    lessons: lessons.rows[0].n,
    groups: groupsList.rows.length,
    group_list: groupsList.rows,
  });
});

// --- Update own profile fields (name, email, phone, password) ---
app.put('/api/users/:id/profile', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
  if (req.user.id !== id) return res.status(403).json({ error: 'Можно редактировать только свой профиль' });

  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
  const target = rows[0];

  const name = req.body?.name !== undefined ? optStr(req.body.name, 150) : target.name;
  const email = req.body?.email !== undefined ? (req.body.email === '' ? null : optStr(req.body.email, 255)) : target.email;
  const phone = req.body?.phone !== undefined ? (req.body.phone === '' ? null : optStr(req.body.phone, 50)) : target.phone;
  let hash = null;
  if (req.body?.password) {
    if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
    const oldPassword = String(req.body?.old_password || '');
    if (!oldPassword) return res.status(400).json({ error: 'Введите текущий пароль' });
    const oldOk = await bcrypt.compare(oldPassword, target.password_hash);
    if (!oldOk) return res.status(400).json({ error: 'Неверный текущий пароль' });
    hash = await bcrypt.hash(String(req.body.password), 10);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (hash) await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id]);
    await client.query('UPDATE users SET name = $1, email = $2, phone = $3 WHERE id = $4', [name, email, phone, id]);
    await client.query('COMMIT');
    await logAudit(req, 'user.profile.update', { id });
    const fresh = await pool.query(
      `SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.color, u.role, u.is_active, u.created_at,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
       FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
      [id]
    );
    res.json(safeUser({ ...fresh.rows[0], branch_ids: fresh.rows[0].branch_ids || [] }));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

const avatarUpload = upload.single('photo');
app.post('/api/users/:id/avatar', requireAuth, avatarUpload, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
  if (req.user.id !== id) return res.status(403).json({ error: 'Можно загружать аватар только для своего профиля' });
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  try {
    await convertPhoto(req.file);
    const photoPath = '/uploads/' + req.file.filename;
    const { rows } = await pool.query(
      'UPDATE users SET avatar = $1 WHERE id = $2 RETURNING id, avatar',
      [photoPath, id]
    );
    if (!rows.length) {
      removeUpload(req.file);
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    await logAudit(req, 'user.avatar.update', { id, avatar: photoPath });
    invalidateSessions();
    res.json({ id, avatar: photoPath });
  } catch (e) {
    removeUpload(req.file);
    console.error('POST /api/users/:id/avatar:', e);
    res.status(500).json({ error: 'Не удалось загрузить аватар' });
  }
});

// --- Notes (per-user, private) ---
const NOTE_TITLE_MAX = 200;
const NOTE_TEXT_MAX = 100000;
const NOTE_TAGS_MAX = 10;
const NOTES_AI_DEFAULT_PROMPT = 'Ты придумываешь короткий заголовок для личной заметки пользователя. Тебе дадут текст заметки и, возможно, теги.\n' +
  'Требования к заголовку:\n' +
  '- 2–6 слов, максимум 60 символов\n' +
  '- отражает суть заметки, без воды и общих слов\n' +
  '- пишется с большой буквы, без кавычек, без точки в конце\n' +
  '- язык заголовка совпадает с языком заметки\n' +
  'Верни только сам заголовок, ничего больше.';

async function findNote(user, id) {
  const { rows } = await pool.query(
    `SELECT id, user_id, title, note, tags, color, ai_status, created_at, updated_at, deleted_at, purge_at
     FROM user_notes WHERE id = $1`, [id]
  );
  const note = rows[0];
  if (!note) return null;
  if (note.user_id !== user.id) {
    const e = new Error('Forbidden');
    e.forbidden = true;
    throw e;
  }
  return note;
}

app.get('/api/notes', requireAuth, async (req, res) => {
  try {
    const showDeleted = req.query.deleted === '1' || req.query.deleted === 'true';
    const where = showDeleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL';
    const { rows } = await pool.query(
      `SELECT id, user_id, title, note, tags, color, sort_order, ai_status, created_at, updated_at, deleted_at, purge_at
       FROM user_notes
       WHERE user_id = $1 AND ${where}
       ORDER BY sort_order ASC, updated_at DESC`,
      [req.user.id]
    );
    res.json({ items: rows });
  } catch (e) {
    console.error('notes list:', e);
    res.status(500).json({ error: 'Не удалось получить заметки' });
  }
});

app.post('/api/notes', requireAuth, async (req, res) => {
  try {
    const title = optText(req.body?.title, NOTE_TITLE_MAX);
    const note = optText(req.body?.note, NOTE_TEXT_MAX);
    if (!title && !note) return res.status(400).json({ error: 'Заполните текст заметки' });
    let tags = '';
    if (req.body?.tags !== undefined && req.body.tags !== null) {
      const list = String(req.body.tags).split(',').map(t => t.trim()).filter(Boolean);
      tags = list.slice(0, NOTE_TAGS_MAX).join(', ');
    }
    let color = String(req.body?.color || '#2563eb').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = '#2563eb';
    const aiWanted = !title && (await getSetting('notes_ai_enabled', 'true')) !== 'false';
    const { rows } = await pool.query(
      `INSERT INTO user_notes (user_id, title, note, tags, color, sort_order, ai_status)
       VALUES ($1, $2, $3, $4, $5,
         COALESCE((SELECT MIN(sort_order) FROM user_notes WHERE user_id = $1), 1) - 1, $6)
       RETURNING id, user_id, title, note, tags, color, sort_order, ai_status, created_at, updated_at`,
      [req.user.id, title, note, tags, color, aiWanted ? 'pending' : 'none']
    );
    if (aiWanted) wakeNoteAiWorker();
    res.json({ item: rows[0] });
  } catch (e) {
    if (e.message === 'Invalid string length') return res.status(400).json({ error: 'Неверная длина поля' });
    console.error('notes create:', e);
    res.status(500).json({ error: 'Не удалось создать заметку' });
  }
});

app.put('/api/notes/reorder', requireAuth, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!raw || raw.some(id => !Number.isInteger(Number(id)))) {
      return res.status(400).json({ error: 'Некорректный порядок заметок' });
    }
    const ids = raw.map(id => Number(id));
    if (ids.some(id => id < 1)) return res.status(400).json({ error: 'Некорректный порядок заметок' });
    if (new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Порядок заметок содержит дубликаты' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 0; i < ids.length; i++) {
        const { rowCount } = await client.query(
          'UPDATE user_notes SET sort_order = $1 WHERE id = $2 AND user_id = $3 AND deleted_at IS NULL',
          [i + 1, ids[i], req.user.id]
        );
        if (!rowCount) throw { http: 404, message: 'Заметка не найдена' };
      }
      await client.query('COMMIT');
      await logAudit(req, 'note.reorder', { order: ids });
      res.json({ ok: true });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.http) return res.status(e.http).json({ error: e.message });
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('notes reorder:', e);
    res.status(500).json({ error: 'Не удалось сохранить порядок заметок' });
  }
});

app.put('/api/notes/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const note = await findNote(req.user, id);
    if (!note) return res.status(404).json({ error: 'Not found' });
    if (note.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    if (note.deleted_at) return res.status(400).json({ error: 'Заметка удалена' });
    const title = optText(req.body?.title, NOTE_TITLE_MAX);
    const text = optText(req.body?.note, NOTE_TEXT_MAX);
    if (!title && !text) return res.status(400).json({ error: 'Заполните текст заметки' });
    let tags = '';
    if (req.body?.tags !== undefined && req.body.tags !== null) {
      const list = String(req.body.tags).split(',').map(t => t.trim()).filter(Boolean);
      tags = list.slice(0, NOTE_TAGS_MAX).join(', ');
    }
    let color = String(req.body?.color || note.color).trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = note.color;
    const aiWanted = !title && (await getSetting('notes_ai_enabled', 'true')) !== 'false';
    const { rows } = await pool.query(
      `UPDATE user_notes SET title=$1, note=$2, tags=$3, color=$4, ai_status=$6, updated_at=now()
       WHERE id=$5 AND user_id=$7
       RETURNING id, user_id, title, note, tags, color, ai_status, created_at, updated_at`,
      [title, text, tags, color, id, title ? 'none' : (aiWanted ? 'pending' : 'none'), req.user.id]
    );
    if (aiWanted) wakeNoteAiWorker();
    res.json({ item: rows[0] });
  } catch (e) {
    if (e.message === 'Invalid string length') return res.status(400).json({ error: 'Неверная длина поля' });
    if (e.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    console.error('notes update:', e);
    res.status(500).json({ error: 'Не удалось обновить заметку' });
  }
});

app.delete('/api/notes/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const note = await findNote(req.user, id);
    if (!note) return res.status(404).json({ error: 'Not found' });
    if (note.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const days = await trashPurgeDays();
    const { rowCount } = await pool.query(
      `UPDATE user_notes SET deleted_at = now(), purge_at = now() + ($1 || ' days')::interval
       WHERE id = $2 AND user_id = $3 AND deleted_at IS NULL`,
      [String(days), id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена или уже удалена' });
    await logAudit(req, 'note.delete', { id, purge_days: days });
    res.json({ ok: true });
  } catch (e) {
    if (e.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    console.error('notes delete:', e);
    res.status(500).json({ error: 'Не удалось удалить заметку' });
  }
});

app.put('/api/notes/:id/restore', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const note = await findNote(req.user, id);
    if (!note) return res.status(404).json({ error: 'Not found' });
    if (note.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const { rowCount } = await pool.query(
      'UPDATE user_notes SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL',
      [id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена или не удалена' });
    await logAudit(req, 'note.restore', { id });
    res.json({ ok: true });
  } catch (e) {
    if (e.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    console.error('notes restore:', e);
    res.status(500).json({ error: 'Не удалось восстановить заметку' });
  }
});

app.delete('/api/notes/:id/permanent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const note = await findNote(req.user, id);
    if (!note) return res.status(404).json({ error: 'Not found' });
    if (note.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const { rowCount } = await pool.query(
      'DELETE FROM user_notes WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL',
      [id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена или не удалена' });
    await logAudit(req, 'note.permanent-delete', { id });
    res.json({ ok: true });
  } catch (e) {
    if (e.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    console.error('notes permanent delete:', e);
    res.status(500).json({ error: 'Не удалось удалить заметку' });
  }
});

// --- Bookmarks (закладки: admin + tutors) ---
const BOOKMARK_TITLE_MAX = 200;
const BOOKMARK_DESC_MAX = 500;

function bookmarkImageMode(v) {
  return v === 'cover' ? 'cover' : 'logo';
}

function bookmarkUrl(v) {
  const s = parseShareLinkUrl(v);
  if (!s) throw new Error('Ссылка обязательна');
  return s;
}

app.get('/api/bookmarks', apiLimiter, optionalAuth, async (req, res) => {
  try {
    const admin = !!(req.user && req.user.role === 'admin');
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const params = [];
    let where = 'WHERE 1 = 1';
    if (!admin) where += ' AND is_active = true';
    if (search) {
      const ph = `$${params.push(`%${search}%`)}`;
      where += ` AND (title ILIKE ${ph} OR description ILIKE ${ph} OR url ILIKE ${ph})`;
    }
    const { rows } = await pool.query(
      `SELECT id, title, url, description, photo_path, image_mode, open_new_tab, is_active, sort_order, created_at, updated_at
       FROM bookmarks ${where}
       ORDER BY sort_order ASC, id ASC`,
      params
    );
    res.json({ items: rows });
  } catch (e) {
    console.error('bookmarks list:', e);
    res.status(500).json({ error: 'Не удалось получить закладки' });
  }
});

app.post('/api/bookmarks', requireAdmin, async (req, res) => {
  try {
    const title = reqStr(req.body?.title, BOOKMARK_TITLE_MAX);
    const url = bookmarkUrl(req.body?.url);
    const description = optText(req.body?.description, BOOKMARK_DESC_MAX);
    const image_mode = bookmarkImageMode(req.body?.image_mode);
    const open_new_tab = req.body?.open_new_tab !== false;
    const { rows } = await pool.query(
      `INSERT INTO bookmarks (title, url, description, image_mode, open_new_tab, sort_order)
       VALUES ($1, $2, $3, $4, $5, COALESCE((SELECT MIN(sort_order) FROM bookmarks), 1) - 1)
       RETURNING id, title, url, description, photo_path, image_mode, open_new_tab, is_active, sort_order, created_at, updated_at`,
      [title, url, description, image_mode, open_new_tab]
    );
    await logAudit(req, 'bookmark.create', { id: rows[0].id, url });
    res.json({ item: rows[0] });
  } catch (e) {
    if (e.message === 'Invalid string' || e.message === 'Invalid string length') return res.status(400).json({ error: 'Неверная длина поля' });
    if (e.message === 'Ссылка обязательна' || e.message === 'Ссылка слишком длинная (макс. 500 символов)' || e.message === 'Некорректная ссылка' || e.message === 'Ссылка должна начинаться с http:// или https://') {
      return res.status(400).json({ error: e.message });
    }
    console.error('bookmarks create:', e);
    res.status(500).json({ error: 'Не удалось создать закладку' });
  }
});

app.put('/api/bookmarks/reorder', requireAdmin, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!raw || raw.some(id => !Number.isInteger(Number(id)))) {
      return res.status(400).json({ error: 'Некорректный порядок закладок' });
    }
    const ids = raw.map(id => Number(id));
    if (ids.some(id => id < 1)) return res.status(400).json({ error: 'Некорректный порядок закладок' });
    if (new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Порядок закладок содержит дубликаты' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 0; i < ids.length; i++) {
        const { rowCount } = await client.query('UPDATE bookmarks SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
        if (!rowCount) throw { http: 404, message: 'Закладка не найдена' };
      }
      await client.query('COMMIT');
      await logAudit(req, 'bookmark.reorder', { order: ids });
      res.json({ ok: true });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.http) return res.status(e.http).json({ error: e.message });
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('bookmarks reorder:', e);
    res.status(500).json({ error: 'Не удалось сохранить порядок закладок' });
  }
});

app.put('/api/bookmarks/:id', requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const title = reqStr(req.body?.title, BOOKMARK_TITLE_MAX);
    const url = bookmarkUrl(req.body?.url);
    const description = optText(req.body?.description, BOOKMARK_DESC_MAX);
    const image_mode = bookmarkImageMode(req.body?.image_mode);
    const open_new_tab = req.body?.open_new_tab !== false;
    const is_active = req.body?.is_active !== false;
    const { rows } = await pool.query(
      `UPDATE bookmarks SET title=$1, url=$2, description=$3, image_mode=$4, open_new_tab=$5, is_active=$6, updated_at=now()
       WHERE id=$7
       RETURNING id, title, url, description, photo_path, image_mode, open_new_tab, is_active, sort_order, created_at, updated_at`,
      [title, url, description, image_mode, open_new_tab, is_active, id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    await logAudit(req, 'bookmark.update', { id, url });
    res.json({ item: rows[0] });
  } catch (e) {
    if (e.message === 'Invalid string' || e.message === 'Invalid string length') return res.status(400).json({ error: 'Неверная длина поля' });
    if (e.message === 'Ссылка обязательна' || e.message === 'Ссылка слишком длинная (макс. 500 символов)' || e.message === 'Некорректная ссылка' || e.message === 'Ссылка должна начинаться с http:// или https://') {
      return res.status(400).json({ error: e.message });
    }
    console.error('bookmarks update:', e);
    res.status(500).json({ error: 'Не удалось обновить закладку' });
  }
});

app.delete('/api/bookmarks/:id', requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rows } = await pool.query('DELETE FROM bookmarks WHERE id = $1 RETURNING photo_path', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (rows[0].photo_path) safeUnlink(rows[0].photo_path);
    thumbUnlinkFor(rows[0].photo_path);
    await logAudit(req, 'bookmark.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    console.error('bookmarks delete:', e);
    res.status(500).json({ error: 'Не удалось удалить закладку' });
  }
});

const bookmarkPhotoUpload = upload.single('photo');
app.post('/api/bookmarks/:id/photo', requireAdmin, (req, res) => {
  bookmarkPhotoUpload(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Картинка: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      const bm = await pool.query('SELECT photo_path FROM bookmarks WHERE id = $1', [req.params.id]);
      if (!bm.rows.length) {
        removeUpload(req.file);
        return res.status(404).json({ error: 'Не найдено' });
      }
      await convertPhoto(req.file);
      const oldPath = bm.rows[0].photo_path;
      const { rows } = await pool.query(
        'UPDATE bookmarks SET photo_path = $1, updated_at = now() WHERE id = $2 RETURNING id, title, url, description, photo_path, image_mode, open_new_tab, is_active, sort_order',
        [`/uploads/${req.file.filename}`, req.params.id]
      );
      if (oldPath) safeUnlink(oldPath);
      thumbUnlinkFor(oldPath);
      await logAudit(req, 'bookmark.photo.create', { id: req.params.id, photo_path: rows[0].photo_path });
      res.json(rows[0]);
    } catch (e) {
      removeUpload(req.file);
      console.error('POST /api/bookmarks/:id/photo:', e);
      res.status(500).json({ error: e.message });
    }
  });
});

app.delete('/api/bookmarks/:id/photo', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT id, photo_path FROM bookmarks WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  if (rows[0].photo_path) safeUnlink(rows[0].photo_path);
  thumbUnlinkFor(rows[0].photo_path);
  await pool.query('UPDATE bookmarks SET photo_path = NULL, updated_at = now() WHERE id = $1', [req.params.id]);
  await logAudit(req, 'bookmark.photo.delete', { id: req.params.id, photo_path: rows[0].photo_path });
  res.json({ ok: true });
});

// --- Digest (important messages) ---

app.get('/api/digests', requireAuth, async (req, res) => {
  try {
    const deleted = req.query.deleted === '1' || req.query.deleted === 'true';
    const items = await listDigests(pool, { admin: req.user.role === 'admin', userId: req.user.id, deleted });
    res.json({ items });
  } catch (e) {
    console.error('digests list:', e);
    res.status(500).json({ error: 'Не удалось получить дайджест' });
  }
});

app.post('/api/digests', requireAuth, async (req, res) => {
  try {
    const item = await createDigest(pool, req.body, req.user.id);
    await logAudit(req, 'digest.create', { id: item.id, title: item.title });
    if (item.published_at) {
      await onDigestPublished(item).catch(() => {});
    }
    res.json({ item });
  } catch (e) {
    if (e.message === 'Неверная длина заголовка' || e.message === 'Неверная длина текста') {
      return res.status(400).json({ error: e.message });
    }
    console.error('digest create:', e);
    res.status(500).json({ error: 'Не удалось создать дайджест' });
  }
});

app.put('/api/digests/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const item = await updateDigest(pool, id, req.body, req.user.id, req.user.role === 'admin');
    await logAudit(req, 'digest.update', { id, title: item.title });
    res.json({ item });
  } catch (e) {
    if (e.http === 404) return res.status(404).json({ error: e.message });
    if (e.message === 'Неверная длина заголовка' || e.message === 'Неверная длина текста') {
      return res.status(400).json({ error: e.message });
    }
    console.error('digest update:', e);
    res.status(500).json({ error: 'Не удалось обновить дайджест' });
  }
});

app.delete('/api/digests/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await softDeleteDigest(pool, id, req.user.id, req.user.role === 'admin');
    await logAudit(req, 'digest.delete', { id, soft: true });
    res.json({ ok: true });
  } catch (e) {
    if (e.http === 404) return res.status(404).json({ error: e.message });
    console.error('digest delete:', e);
    res.status(500).json({ error: 'Не удалось удалить дайджест' });
  }
});

app.put('/api/digests/:id/restore', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await restoreDigest(pool, id, req.user.id, req.user.role === 'admin');
    await logAudit(req, 'digest.restore', { id });
    res.json({ ok: true });
  } catch (e) {
    if (e.http === 404) return res.status(404).json({ error: e.message });
    console.error('digest restore:', e);
    res.status(500).json({ error: 'Не удалось восстановить дайджест' });
  }
});

app.delete('/api/digests/:id/permanent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await deleteDigestPermanent(pool, id, req.user.id, req.user.role === 'admin', safeUnlink);
    await logAudit(req, 'digest.permanent-delete', { id });
    res.json({ ok: true });
  } catch (e) {
    if (e.http === 404) return res.status(404).json({ error: e.message });
    console.error('digest permanent delete:', e);
    res.status(500).json({ error: 'Не удалось удалить дайджест навсегда' });
  }
});

app.put('/api/digests/:id/pin', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const item = await toggleDigestPin(pool, id, req.user.role === 'admin');
    await logAudit(req, 'digest.pin', { id, is_pinned: item.is_pinned });
    res.json({ item });
  } catch (e) {
    if (e.http === 403) return res.status(403).json({ error: e.message });
    if (e.http === 404) return res.status(404).json({ error: e.message });
    console.error('digest pin:', e);
    res.status(500).json({ error: 'Не удалось изменить закрепление' });
  }
});

app.get('/api/digests/:id/images', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const items = await listDigestImages(pool, id);
    res.json({ items });
  } catch (e) {
    console.error('digest images list:', e);
    res.status(500).json({ error: 'Не удалось загрузить вложения' });
  }
});

const digestImageUpload = upload.single('image');
app.post('/api/digests/:id/images', requireAuth, (req, res) => {
  digestImageUpload(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      removeUpload(req.file);
      return res.status(400).json({ error: 'Invalid id' });
    }
    try {
      await convertPhoto(req.file);
      const item = await addDigestImage(pool, id, `/uploads/${req.file.filename}`, req.file.originalname, req.file.size, req.user.id, req.user.role === 'admin');
      await logAudit(req, 'digest.image.create', { id: item.id, digest_id: id, path: item.path });
      res.json({ item });
    } catch (e) {
      removeUpload(req.file);
      if (e.http === 400 || e.http === 403 || e.http === 404) return res.status(e.http).json({ error: e.message });
      console.error('digest image upload:', e);
      res.status(500).json({ error: 'Не удалось загрузить картинку' });
    }
  });
});

app.delete('/api/digests/images/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const item = await deleteDigestImage(pool, id, req.user.id, req.user.role === 'admin', safeUnlink);
    await logAudit(req, 'digest.image.delete', { id, path: item.path });
    res.json({ ok: true });
  } catch (e) {
    if (e.http === 400 || e.http === 403 || e.http === 404) return res.status(e.http).json({ error: e.message });
    console.error('digest image delete:', e);
    res.status(500).json({ error: 'Не удалось удалить вложение' });
  }
});

app.post('/api/digests/:id/preview', requireAuth, (req, res) => {
  digestImageUpload(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      removeUpload(req.file);
      return res.status(400).json({ error: 'Invalid id' });
    }
    try {
      await convertPhoto(req.file);
      const path = `/uploads/${req.file.filename}`;
      const { rows: oldRows } = await pool.query(
        'SELECT preview_path FROM digests WHERE id = $1 AND deleted_at IS NULL AND ($2::boolean OR author_id = $3)',
        [id, req.user.role === 'admin', req.user.id]
      );
      if (!oldRows.length) {
        removeUpload(req.file);
        return res.status(404).json({ error: 'Дайджест не найден или нет прав' });
      }
      const { rows } = await pool.query(
        `UPDATE digests SET preview_path = $1, updated_at = now() WHERE id = $2 AND deleted_at IS NULL RETURNING id, preview_path`,
        [path, id]
      );
      const old = oldRows[0].preview_path;
      if (old && old !== path) safeUnlink(old);
      await logAudit(req, 'digest.preview.set', { id, path });
      res.json({ item: rows[0] });
    } catch (e) {
      removeUpload(req.file);
      if (e.http === 400 || e.http === 403 || e.http === 404) return res.status(e.http).json({ error: e.message });
      console.error('digest preview upload:', e);
      res.status(500).json({ error: 'Не удалось установить превью' });
    }
  });
});

app.delete('/api/digests/:id/preview', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { rows } = await pool.query(
      `SELECT preview_path FROM digests WHERE id = $1 AND deleted_at IS NULL AND ($2::boolean OR author_id = $3)`,
      [id, req.user.role === 'admin', req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Дайджест не найден или нет прав' });
    const old = rows[0].preview_path;
    await pool.query('UPDATE digests SET preview_path = NULL, updated_at = now() WHERE id = $1', [id]);
    if (old) safeUnlink(old);
    await logAudit(req, 'digest.preview.clear', { id, path: old });
    res.json({ ok: true });
  } catch (e) {
    console.error('digest preview clear:', e);
    res.status(500).json({ error: 'Не удалось убрать превью' });
  }
});

// --- Calendar ---

app.get('/api/calendar/users', apiLimiter, requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json({ items: await listCalendarAssignableUsers(pool) });
  } catch (e) {
    console.error('calendar users:', e);
    res.status(500).json({ error: 'Не удалось получить пользователей' });
  }
});

app.get('/api/calendar/history', apiLimiter, requireAuth, requireAdmin, async (req, res) => {
  try {
    const limit = req.query.limit == null ? 10 : parseInt(req.query.limit, 10);
    const offset = req.query.offset == null ? 0 : parseInt(req.query.offset, 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
      return res.status(400).json({ error: 'Invalid pagination' });
    }
    let userId = null;
    if (req.query.user_id != null && req.query.user_id !== '') {
      userId = parseInt(req.query.user_id, 10);
      if (!Number.isInteger(userId) || userId < 1) return res.status(400).json({ error: 'Invalid user_id' });
    }
    res.json(await listCalendarActions(pool, { limit, offset, userId }));
  } catch (e) {
    console.error('calendar history:', e);
    res.status(500).json({ error: 'Не удалось получить историю календаря' });
  }
});

app.get('/api/calendar/history/:id', apiLimiter, requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const item = await getCalendarAction(pool, id);
    if (!item) return res.status(404).json({ error: 'Запись истории не найдена' });
    res.json(item);
  } catch (e) {
    console.error('calendar history item:', e);
    res.status(500).json({ error: 'Не удалось получить действие' });
  }
});

app.post('/api/calendar/history/:id/undo', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await undoCalendarAction(pool, { id, purgeDays: await trashPurgeDays(), actor: req.user });
    await logAudit(req, 'calendar.history.undo', { id });
    res.json({ ok: true });
  } catch (e) {
    if ([400, 403, 404, 409].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar history undo:', e);
    res.status(500).json({ error: 'Не удалось отменить действие' });
  }
});

app.get('/api/calendar/events', apiLimiter, requireAuth, async (req, res) => {
  try {
    const tz = await appTimezone();
    const range = normalizeCalendarRange({ from: req.query.from, to: req.query.to, today: await appTodayIso() });
    const scope = branchScope(req.user);
    const target = await calendarTarget(pool, req.user, req.query.user_id);
    const [items, sources] = await Promise.all([
      listCalendarEvents(pool, { userId: req.user.id, isAdmin: target.isAdmin, targetUser: target.user, ...range, tz }),
      listWorkspaceSources(pool, { admin: scope.admin, branchIds: scope.ids, ...range, tz }),
    ]);
    res.json({ items, sources });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar list:', e);
    res.status(500).json({ error: 'Не удалось получить календарь' });
  }
});

app.post('/api/calendar/events', requireAuth, async (req, res) => {
  try {
    const audience = await calendarAudience(pool, req.user, req.body);
    const items = await createCalendarEvents(pool, {
      userId: req.user.id, actor: req.user, audience, data: req.body, tz: await appTimezone(),
    });
    await logAudit(req, 'calendar.event.create', {
      count: items.length, user_ids: items.map(x => x.user_id),
      is_common: audience.isCommon, title: items[0].title, starts_at: items[0].starts_at,
    });
    res.json({ items, item: items[0] });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar create:', e);
    res.status(500).json({ error: 'Не удалось создать событие' });
  }
});

app.put('/api/calendar/events/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const audience = await calendarAudience(pool, req.user, req.body);
    const item = await updateCalendarEvent(pool, {
      userId: req.user.id, actor: req.user, audience, id, data: req.body, tz: await appTimezone(),
    });
    await logAudit(req, 'calendar.event.update', { id, title: item.title, starts_at: item.starts_at, user_id: item.user_id, is_common: item.is_common });
    res.json({ item });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar update:', e);
    res.status(500).json({ error: 'Не удалось обновить событие' });
  }
});

app.delete('/api/calendar/events/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await softDeleteCalendarEvent(pool, { userId: req.user.id, actor: req.user, isAdmin: req.user.role === 'admin', id, purgeDays: await trashPurgeDays() });
    await logAudit(req, 'calendar.event.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar delete:', e);
    res.status(500).json({ error: 'Не удалось удалить событие' });
  }
});

app.put('/api/calendar/events/:id/restore', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await restoreCalendarEvent(pool, { userId: req.user.id, actor: req.user, isAdmin: req.user.role === 'admin', id });
    await logAudit(req, 'calendar.event.restore', { id });
    res.json({ ok: true });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar restore:', e);
    res.status(500).json({ error: 'Не удалось восстановить событие' });
  }
});

app.delete('/api/calendar/events/:id/permanent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    await deleteCalendarEventPermanent(pool, { userId: req.user.id, actor: req.user, isAdmin: req.user.role === 'admin', id });
    await logAudit(req, 'calendar.event.permanent-delete', { id });
    res.json({ ok: true });
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) return res.status(e.status).json({ error: e.message });
    console.error('calendar permanent delete:', e);
    res.status(500).json({ error: 'Не удалось удалить событие навсегда' });
  }
});

app.get('/api/achievement-types', requireAuth, async (req, res) => {
  try {
    res.json({ items: await achListTypes(pool) });
  } catch (e) {
    achError(res, e, 'Не удалось получить типы достижений', 'achievement types list');
  }
});

app.post('/api/achievement-types', requireAdmin, async (req, res) => {
  try {
    const name = reqStr(req.body?.name, ACH_TYPE_NAME_MAX);
    const item = await achCreateType(pool, name);
    await logAudit(req, 'achievement.type.create', { id: item.id, name: item.name });
    res.json({ item });
  } catch (e) {
    achError(res, e, 'Не удалось создать тип достижения', 'achievement type create');
  }
});

app.put('/api/achievement-types/reorder', requireAdmin, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!raw || raw.some(id => !Number.isInteger(Number(id)))) {
      return res.status(400).json({ error: 'Некорректный порядок типов' });
    }
    const ids = raw.map(id => Number(id));
    if (ids.some(id => id < 1)) return res.status(400).json({ error: 'Некорректный порядок типов' });
    if (new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Порядок содержит дубликаты' });
    }
    await achReorderTypes(pool, ids);
    await logAudit(req, 'achievement.type.reorder', { order: ids });
    res.json({ ok: true });
  } catch (e) {
    achError(res, e, 'Не удалось сохранить порядок типов', 'achievement type reorder');
  }
});

app.put('/api/achievement-types/:id', requireAdmin, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const name = reqStr(req.body?.name, ACH_TYPE_NAME_MAX);
    const isActive = typeof req.body?.is_active === 'boolean' ? req.body.is_active : undefined;
    const { item, renamed } = await achUpdateType(pool, id, name, isActive);
    await logAudit(req, 'achievement.type.update', { id, name: item.name, is_active: item.is_active, renamed });
    res.json({ item });
  } catch (e) {
    achError(res, e, 'Не удалось обновить тип достижения', 'achievement type update');
  }
});

app.delete('/api/achievement-types/:id', requireAdmin, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const gone = await achDeleteType(pool, id);
    await logAudit(req, 'achievement.type.delete', { id, name: gone.name });
    res.json({ ok: true });
  } catch (e) {
    achError(res, e, 'Не удалось удалить тип достижения', 'achievement type delete');
  }
});

app.get('/api/docs/tree', requireAuth, async (req, res) => {
  try {
    res.json(await docsTree(pool, req.user));
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить документацию', 'docs tree');
  }
});

app.get('/api/docs/search', requireAuth, async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    res.json({ items: await searchDocArticles(pool, req.user, q) });
  } catch (e) {
    docsError(res, e, 'Не удалось выполнить поиск', 'docs search');
  }
});

app.get('/api/docs/articles/:key', requireAuth, async (req, res) => {
  try {
    res.json({ item: await getDocArticle(pool, req.user, req.params.key) });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить статью', 'docs article');
  }
});

app.post('/api/docs/sections', requireAdmin, async (req, res) => {
  try {
    const item = await createDocSection(pool, {
      title: req.body?.title,
      parent_id: req.body?.parent_id,
      tutor_edit: req.body?.tutor_edit === true,
      is_public: req.body?.is_public === true,
    });
    await logAudit(req, 'docs.section.create', { id: item.id, title: item.title, parent_id: item.parent_id });
    res.json({ item });
  } catch (e) {
    docsError(res, e, 'Не удалось создать раздел', 'docs section create');
  }
});

app.put('/api/docs/sections/reorder', requireAdmin, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!raw || raw.some(id => !Number.isInteger(Number(id)) || Number(id) < 1)) {
      return res.status(400).json({ error: 'Некорректный порядок разделов' });
    }
    const ids = raw.map(Number);
    if (new Set(ids).size !== ids.length) return res.status(400).json({ error: 'Порядок разделов содержит дубликаты' });
    await reorderDocSections(pool, ids);
    await logAudit(req, 'docs.section.reorder', { order: ids });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось сохранить порядок разделов', 'docs section reorder');
  }
});

app.put('/api/docs/sections/:id', requireAdmin, async (req, res) => {
  try {
    const item = await updateDocSection(pool, reqInt(req.params.id), {
      title: req.body?.title,
      parent_id: req.body?.parent_id,
      tutor_edit: req.body?.tutor_edit === true,
      is_public: req.body?.is_public === true,
    });
    await logAudit(req, 'docs.section.update', { id: item.id, title: item.title, tutor_edit: item.tutor_edit, is_public: item.is_public });
    res.json({ item });
  } catch (e) {
    docsError(res, e, 'Не удалось сохранить раздел', 'docs section update');
  }
});

app.delete('/api/docs/sections/:id', requireAdmin, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const images = await deleteDocSection(pool, id);
    images.forEach(p => { safeUnlink(p); thumbUnlinkFor(p); });
    await logAudit(req, 'docs.section.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось удалить раздел', 'docs section delete');
  }
});

app.post('/api/docs/articles', requireAuth, async (req, res) => {
  try {
    const item = await createDocArticle(pool, req.user, {
      section_id: req.body?.section_id,
      title: req.body?.title,
      body: req.body?.body,
      is_published: req.body?.is_published,
      is_public: req.body?.is_public,
    });
    await logAudit(req, 'docs.article.create', { id: item.id, title: item.title, section_id: item.section_id });
    res.json({ item });
  } catch (e) {
    docsError(res, e, 'Не удалось создать статью', 'docs article create');
  }
});

app.put('/api/docs/articles/reorder', requireAdmin, async (req, res) => {
  try {
    const sectionId = reqInt(req.body?.section_id);
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!raw || raw.some(id => !Number.isInteger(Number(id)) || Number(id) < 1)) {
      return res.status(400).json({ error: 'Некорректный порядок статей' });
    }
    const ids = raw.map(Number);
    if (new Set(ids).size !== ids.length) return res.status(400).json({ error: 'Порядок статей содержит дубликаты' });
    await reorderDocArticles(pool, sectionId, ids);
    await logAudit(req, 'docs.article.reorder', { section_id: sectionId, order: ids });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось сохранить порядок статей', 'docs article reorder');
  }
});

app.put('/api/docs/articles/:id', requireAuth, async (req, res) => {
  try {
    const { item, staleImages } = await updateDocArticle(pool, req.user, reqInt(req.params.id), {
      section_id: req.body?.section_id,
      title: req.body?.title,
      body: req.body?.body,
      is_published: req.body?.is_published,
      is_public: req.body?.is_public,
    });
    staleImages.forEach(p => { safeUnlink(p); thumbUnlinkFor(p); });
    await logAudit(req, 'docs.article.update', {
      id: item.id,
      title: item.title,
      section_id: item.section_id,
      is_published: item.is_published,
      is_public: item.is_public,
    });
    res.json({ item });
  } catch (e) {
    docsError(res, e, 'Не удалось сохранить статью', 'docs article update');
  }
});

app.delete('/api/docs/articles/:id', requireAuth, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const images = await deleteDocArticle(pool, req.user, id);
    await Promise.all(images.map(async p => {
      safeUnlink(p);
      thumbUnlinkFor(p);
      const key = storage.keyFromPath(p);
      if (key && storage.isRemote()) { try { await storage.del(key); } catch (e) { console.error('Upload delete failed:', key, e.message); } }
    }));
    await logAudit(req, 'docs.article.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось удалить статью', 'docs article delete');
  }
});

const docImageUpload = upload.single('image');
app.post('/api/docs/images', requireAuth, (req, res) => {
  docImageUpload(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      const articleId = req.body && req.body.article_id ? req.body.article_id : null;
      const item = await registerDocImage(pool, { path: `/uploads/${req.file.filename}`, userId: req.user.id, articleId });
      await logAudit(req, 'docs.image.create', { id: item.id, path: item.path });
      res.json({ item: { id: item.id, path: item.path, url: item.path } });
    } catch (e) {
      removeUpload(req.file);
      docsError(res, e, 'Не удалось загрузить картинку', 'docs image upload');
    }
  });
});

app.get('/api/docs/articles/:id/files', requireAuth, async (req, res) => {
  try {
    const items = await listDocFiles(pool, req.user, reqInt(req.params.id));
    res.json({ items });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить вложения', 'docs files list');
  }
});

app.get('/api/docs/files/unattached', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listUnattachedDocFiles(pool, req.user) });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить файлы', 'docs files unattached');
  }
});

app.post('/api/docs/files', requireAuth, (req, res) => {
  docFileUpload.single('file')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      const item = await registerFile(pool, {
        path: `/uploads/${req.file.filename}`,
        name: req.file.originalname,
        size: req.file.size,
        mime: req.file.mimetype,
        userId: req.user.id,
        articleId: req.body?.article_id ? reqInt(req.body.article_id) : null,
      });
      await logAudit(req, 'docs.file.create', { id: item.id, path: item.path, article_id: item.article_id });
      res.json({ item });
    } catch (e) {
      removeUpload(req.file);
      docsError(res, e, 'Не удалось загрузить файл', 'docs file upload');
    }
  });
});

app.put('/api/docs/files/:id/attach', requireAuth, async (req, res) => {
  try {
    const item = await attachDocFile(pool, req.user, reqInt(req.params.id), req.body?.article_id == null ? null : reqInt(req.body.article_id));
    await logAudit(req, 'docs.file.attach', { id: item.id, article_id: item.article_id });
    res.json({ item });
  } catch (e) {
    docsError(res, e, 'Не удалось изменить привязку файла', 'docs file attach');
  }
});

app.post('/api/docs/files/:id/replace', requireAuth, (req, res) => {
  docFileUpload.single('file')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      const { item, oldPath } = await replaceDocFile(pool, req.user, reqInt(req.params.id), {
        path: `/uploads/${req.file.filename}`,
        name: req.file.originalname,
        size: req.file.size,
        mime: req.file.mimetype,
      });
      safeUnlink(oldPath);
      thumbUnlinkFor(oldPath);
      const oldKey = storage.keyFromPath(oldPath);
      if (oldKey && storage.isRemote()) { try { await storage.del(oldKey); } catch (e) { console.error('Upload delete failed:', oldKey, e.message); } }
      await logAudit(req, 'docs.file.replace', { id: item.id, old: oldPath, new: item.path });
      res.json({ item });
    } catch (e) {
      removeUpload(req.file);
      docsError(res, e, 'Не удалось заменить файл', 'docs file replace');
    }
  });
});

app.delete('/api/docs/files/:id', requireAuth, async (req, res) => {
  try {
    const path = await deleteDocFile(pool, req.user, reqInt(req.params.id));
    safeUnlink(path);
    thumbUnlinkFor(path);
    const key = storage.keyFromPath(path);
    if (key && storage.isRemote()) { try { await storage.del(key); } catch (e) { console.error('Upload delete failed:', key, e.message); } }
    await logAudit(req, 'docs.file.delete', { path });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось удалить файл', 'docs file delete');
  }
});

app.get('/api/docs/images', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listAllDocImages(pool, req.user) });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить изображения', 'docs images all');
  }
});

app.get('/api/docs/files', requireAuth, async (req, res) => {
  try {
    const articleId = req.query.article_id ? reqInt(req.query.article_id) : null;
    if (articleId) {
      res.json({ items: await listDocFiles(pool, req.user, articleId) });
    } else {
      res.json({ items: await listAllDocFiles(pool, req.user) });
    }
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить файлы', 'docs files all');
  }
});

app.get('/api/docs/articles/:id/images', requireAuth, async (req, res) => {
  try {
    const items = await listDocImages(pool, req.user, reqInt(req.params.id));
    res.json({ items });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить изображения', 'docs images list');
  }
});

app.get('/api/docs/images/unattached', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listDocImages(pool, req.user, null) });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить изображения', 'docs images unattached');
  }
});

app.put('/api/docs/images/:id', requireAuth, async (req, res) => {
  try {
    const result = await updateDocImageCaption(pool, req.user, reqInt(req.params.id), req.body?.caption);
    await logAudit(req, 'docs.image.caption', { path: result.path, caption: result.caption });
    res.json({ item: result });
  } catch (e) {
    docsError(res, e, 'Не удалось сохранить подпись', 'docs image caption');
  }
});

app.delete('/api/docs/images/:id', requireAuth, async (req, res) => {
  try {
    const path = await deleteDocImage(pool, req.user, reqInt(req.params.id));
    safeUnlink(path);
    thumbUnlinkFor(path);
    const key = storage.keyFromPath(path);
    if (key && storage.isRemote()) { try { await storage.del(key); } catch (e) { console.error('Upload delete failed:', key, e.message); } }
    await logAudit(req, 'docs.image.delete', { path });
    res.json({ ok: true });
  } catch (e) {
    docsError(res, e, 'Не удалось удалить изображение', 'docs image delete');
  }
});

app.get('/api/docs/public/tree', apiLimiter, async (req, res) => {
  try {
    res.json(await publicDocTree(pool));
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить документацию', 'docs public tree');
  }
});

app.get('/api/docs/public/articles/:slug', apiLimiter, async (req, res) => {
  try {
    res.json({ item: await publicDocArticle(pool, req.params.slug) });
  } catch (e) {
    docsError(res, e, 'Не удалось загрузить статью', 'docs public article');
  }
});

app.put('/api/feedbacks/:id', requireAuth, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const feedbackDate = parseFeedbackDate(req.body?.feedback_date);
  if (!feedbackDate) return res.status(400).json({ error: 'Некорректная дата' });
  const resident = reqStr(req.body?.resident, FEEDBACK_RESIDENT_MAX);
  const topic = optStr(req.body?.topic, FEEDBACK_TOPIC_MAX);
  const text = optStr(req.body?.text, FEEDBACK_TEXT_MAX);
  const groupId = parseInt(req.body?.group_id, 10);
  if (!Number.isInteger(groupId) || groupId < 1) return res.status(400).json({ error: 'Некорректная группа' });
  const pastReview = optStr(req.body?.past_review, 2000);
  let shortIds = Array.isArray(req.body?.short_message_ids) ? req.body.short_message_ids.map(Number).filter(v => Number.isInteger(v) && v > 0) : [];
  shortIds = [...new Set(shortIds)];
  if (req.user.role !== 'admin') {
    const ok = await groupBelongsToBranches(req.user, groupId);
    if (!ok) return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const aiCheck = !!req.body?.ai_check;
  const aiProfile = optStr(req.body?.ai_profile, 100);
  const prevShortIds = feedbackShortIds(fb);
  const addedShorts = shortIds.filter(sid => !prevShortIds.includes(sid));
  const removedShorts = prevShortIds.filter(sid => !shortIds.includes(sid));
  const wasSent = !!fb.sent_at;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE feedbacks SET feedback_date=$1, group_id=$2, resident=$3, topic=$4, past_review=$5, short_message_ids=$6, text=$7, ai_profile=$8,
         ai_status = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN 'pending' ELSE ai_status END,
         ai_error = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN NULL ELSE ai_error END,
         ai_checked_at = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN NULL ELSE ai_checked_at END,
         updated_at=now() WHERE id=$10`,
      [feedbackDate, groupId, resident, topic, pastReview, shortIds, text || '', aiProfile || null, aiCheck, id]
    );
    if (wasSent) {
      shortsTouched = (await shortsMarkUsed(client, addedShorts)) || shortsTouched;
      shortsTouched = (await shortsRelease(client, removedShorts, id)) || shortsTouched;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await saveFeedbackVersion(pool, id, text || '', 'manual', req.user.id);
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  if (aiCheck) wakeFeedbackWorker();
  await logAudit(req, 'feedback.update', { id, ai_check: aiCheck, ai_profile: aiProfile || null });
  res.json({ ok: true });
}));

app.delete('/api/feedbacks/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const d = await pool.query('SELECT COALESCE((SELECT value::int FROM settings WHERE key=\'trash_purge_days\'),30) AS d');
  const days = d.rows[0]?.d || 30;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const upd = await client.query('UPDATE feedbacks SET deleted_at=now(), purge_at = now() + ($1 || \' days\')::interval WHERE id=$2 AND deleted_at IS NULL', [days, id]);
    if (!upd.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Уже удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsRelease(client, feedbackShortIds(fb), id);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.delete', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.put('/api/feedbacks/:id/restore', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const upd = await client.query('UPDATE feedbacks SET deleted_at=NULL, purge_at=NULL WHERE id=$1 AND deleted_at IS NOT NULL', [id]);
    if (!upd.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Не удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsMarkUsed(client, feedbackShortIds(fb));
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.restore', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.delete('/api/feedbacks/:id/permanent', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const del = await client.query('DELETE FROM feedbacks WHERE id=$1 AND deleted_at IS NOT NULL', [id]);
    if (!del.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Не удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsRelease(client, feedbackShortIds(fb), id);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.permanent-delete', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.put('/api/feedbacks/:id/sent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const fb = await feedbackById(req.user, id);
    if (!fb) return res.status(404).json({ error: 'Not found' });
    if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    if (feedbackWriteBlocked(res, fb, req.user)) return;
    const sent = typeof req.body?.sent === 'boolean' ? req.body.sent : null;
    if (sent === null) return res.status(400).json({ error: 'Некорректный статус' });
    const shortIds = feedbackShortIds(fb);
    const client = await pool.connect();
    let shortsTouched = false;
    try {
      await client.query('BEGIN');
      await client.query('UPDATE feedbacks SET sent_at = $1, updated_at = now() WHERE id = $2 AND deleted_at IS NULL', [sent ? new Date() : null, id]);
      if (sent) shortsTouched = await shortsMarkUsed(client, shortIds);
      else shortsTouched = await shortsRelease(client, shortIds, id);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    await logAudit(req, 'feedback.sent', { id, sent, short_count: shortIds.length });
    invalidateFeedbacks();
    invalidateStats();
    if (shortsTouched) invalidateShorts();
    res.json({ ok: true, sent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.post('/api/feedbacks/:id/ai/retry', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  await pool.query(`UPDATE feedbacks SET ai_status='pending', ai_error=NULL, ai_checked_at=NULL, updated_at=now() WHERE id=$1 AND deleted_at IS NULL`, [id]);
  wakeFeedbackWorker();
  invalidateFeedbacks();
  res.json({ ok: true });
});

app.post('/api/feedbacks/requeue-failed', requireAuth, requireAdmin, async (req, res) => {
  await pool.query(`UPDATE feedbacks SET ai_status='pending', ai_error=NULL, ai_checked_at=NULL, updated_at=now() WHERE ai_status='error' AND deleted_at IS NULL`);
  wakeFeedbackWorker();
  invalidateFeedbacks();
  res.json({ ok: true });
});

app.get('/api/farewells/templates', requireAuth, async (req, res) => {
  try {
    const items = await listFarewellTemplates(pool, {
      userId: req.user.id,
      limit: 10,
    });
    res.json({ items });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/farewells', requireAuth, async (req, res) => {
  try {
    const { items, total } = await listFarewells(pool, {
      isAdmin: req.user.role === 'admin',
      userId: req.user.id,
      limit: req.query.limit,
      offset: req.query.offset,
      resident: req.query.resident,
      deleted: req.query.deleted === '1' || req.query.deleted === 'true',
      sent: req.query.sent === '1' || req.query.sent === 'true' ? true : (req.query.sent === '0' || req.query.sent === 'false' ? false : null),
    });
    res.json({ items, total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.post('/api/farewells', requireAuth, async (req, res) => {
  try {
    const bs = branchScope(req.user);
    const row = await createFarewell(pool, {
      resident: req.body?.resident,
      topic: req.body?.topic,
      messageDate: req.body?.message_date,
      sourceFeedbackIds: req.body?.source_feedback_ids,
      templateId: req.body?.template_id,
      prompt: req.body?.prompt,
      aiProfile: req.body?.ai_profile,
      aiCheck: req.body?.ai_check,
      text: req.body?.text,
      pastReview: req.body?.past_review,
      authorId: req.user.id,
      isAdmin: req.user.role === 'admin',
      branchIds: bs.ids || null,
    });
    logAudit(req, 'farewell.create', { farewell_id: row.id, resident: row.resident, sources: (row.source_feedback_ids || []).length });
    wakeFarewellWorker();
    res.status(201).json(row);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Internal error' });
  }
});

app.post('/api/farewells/:id/ai/retry', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const row = await findFarewell(pool, id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (req.user.role !== 'admin' && row.author_id !== req.user.id) return res.status(403).json({ error: 'Нет доступа' });
  if (row.deleted_at) return res.status(400).json({ error: 'Прощальное сообщение удалено' });
  await setFarewellStatus(pool, id, 'pending', { aiError: null, clearPrompt: row.ai_status === 'error' });
  logAudit(req, 'farewell.ai.retry', { farewell_id: id });
  wakeFarewellWorker();
  res.json({ ok: true });
});

app.put('/api/farewells/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { row, notFound, forbidden } = await farewellForUser(pool, id, req.user);
    if (notFound) return res.status(404).json({ error: 'Not found' });
    if (forbidden) return res.status(403).json({ error: 'Нет доступа' });
    if (row.deleted_at) return res.status(400).json({ error: 'Прощальное сообщение удалено' });
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 100000) : null;
    if (text == null) return res.status(400).json({ error: 'Некорректный текст' });
    if (!text.trim()) return res.status(400).json({ error: 'Введите текст сообщения' });
    const upd = await updateFarewellText(pool, id, text.trim());
    if (!upd) return res.status(400).json({ error: 'Прощальное сообщение удалено' });
    logAudit(req, 'farewell.update', { farewell_id: id });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.put('/api/farewells/:id/sent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { row, notFound, forbidden } = await farewellForUser(pool, id, req.user);
    if (notFound) return res.status(404).json({ error: 'Not found' });
    if (forbidden) return res.status(403).json({ error: 'Нет доступа' });
    if (row.deleted_at) return res.status(400).json({ error: 'Прощальное сообщение удалено' });
    const sent = typeof req.body?.sent === 'boolean' ? req.body.sent : null;
    if (sent === null) return res.status(400).json({ error: 'Некорректный статус' });
    const upd = await setFarewellSent(pool, id, sent);
    if (!upd) return res.status(400).json({ error: 'Прощальное сообщение удалено' });
    logAudit(req, 'farewell.sent', { farewell_id: id, sent });
    res.json({ ok: true, sent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.delete('/api/farewells/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { notFound, forbidden } = await farewellForUser(pool, id, req.user);
    if (notFound) return res.status(404).json({ error: 'Not found' });
    if (forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const days = await trashPurgeDays();
    const ok = await deleteFarewell(pool, id, days);
    if (!ok) return res.status(404).json({ error: 'Уже удалено' });
    logAudit(req, 'farewell.delete', { farewell_id: id });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.put('/api/farewells/:id/restore', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { notFound, forbidden } = await farewellForUser(pool, id, req.user);
    if (notFound) return res.status(404).json({ error: 'Not found' });
    if (forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const ok = await restoreFarewell(pool, id);
    if (!ok) return res.status(404).json({ error: 'Не удалено' });
    logAudit(req, 'farewell.restore', { farewell_id: id });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.delete('/api/farewells/:id/permanent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const { notFound, forbidden } = await farewellForUser(pool, id, req.user);
    if (notFound) return res.status(404).json({ error: 'Not found' });
    if (forbidden) return res.status(403).json({ error: 'Нет доступа' });
    const ok = await deleteFarewellPermanent(pool, id);
    if (!ok) return res.status(404).json({ error: 'Не удалено' });
    logAudit(req, 'farewell.permanent-delete', { farewell_id: id });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});


app.delete('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
  if (req.params.id === String(req.user.id)) {
    return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  }
  await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
  invalidateSessions();
  invalidateApiKeys();
  await logAudit(req, 'user.delete', { id: req.params.id });
  res.json({ ok: true });
});

// --- API keys (admin) ---
function apiKeyOwnerScope(req) {
  if (req.user.role === 'admin') return { where: '', params: [] };
  return { where: ' AND k.user_id = $1', params: [req.user.id] };
}

async function apiKeyAllowedBranches(user, value) {
  const ids = [...new Set((Array.isArray(value) ? value : []).map(Number).filter(Boolean))];
  if (!ids.length) return [];
  const s = branchScope(user);
  const allowed = s.admin ? ids : ids.filter(id => s.ids.includes(id));
  if (allowed.length !== ids.length) return null;
  const { rows } = await pool.query('SELECT id FROM branches WHERE id = ANY($1::int[])', [allowed]);
  return rows.length === allowed.length ? allowed : null;
}

function apiKeyExpiry(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

function apiKeyRateValue(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > API_KEY_MAX_RPM) return { ok: false, value: null };
  return { ok: true, value: n };
}

app.get('/api/api-keys/meta', requireAdmin, async (_, res) => {
  res.json({ scopes: API_KEY_SCOPES, default_rpm: API_KEY_DEFAULT_RPM });
});

app.get('/api/api-keys', requireAuth, requireAdmin, async (req, res) => {
  const scope = apiKeyOwnerScope(req);
  const { rows } = await pool.query(
    `SELECT k.*, u.username, u.name AS user_name FROM api_keys k
     JOIN users u ON u.id = k.user_id
     WHERE 1=1${scope.where}
     ORDER BY k.id DESC`,
    scope.params
  );
  res.json(rows.map(apiKeyPublic));
});

app.post('/api/api-keys', requireAuth, requireAdmin, async (req, res) => {
  const name = reqStr(req.body?.name, API_KEY_MAX_NAME);
  const scopes = normalizeApiScopes(req.body?.scopes);
  const expiresAt = apiKeyExpiry(req.body?.expires_at);
  if (expiresAt === undefined) return res.status(400).json({ error: 'Некорректная дата окончания' });
  const branchIds = await apiKeyAllowedBranches(req.user, req.body?.branch_ids);
  if (!branchIds) return res.status(400).json({ error: 'Недопустимый список филиалов' });
  const rate = apiKeyRateValue(req.body?.rate_limit_per_min);
  if (!rate.ok) return res.status(400).json({ error: 'Некорректный лимит запросов' });
  const secret = crypto.randomBytes(32).toString('hex');
  const raw = `${API_KEY_PREFIX}_${secret}`;
  const { rows } = await pool.query(
    `INSERT INTO api_keys (user_id, name, prefix, key_hash, scopes, branch_ids, rate_limit_per_min, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [req.user.id, name, raw.slice(0, 12), hashApiKey(raw), scopes, branchIds, rate.value, expiresAt ? expiresAt.toISOString() : null]
  );
  invalidateApiKeys();
  await logAudit(req, 'api_key.create', { id: rows[0].id, name, scopes, branch_ids: branchIds, expires_at: rows[0].expires_at });
  res.status(201).json({ ...apiKeyPublic(rows[0]), key: raw });
});

app.put('/api/api-keys/:id', requireAuth, requireAdmin, async (req, res) => {
  const current = await pool.query('SELECT * FROM api_keys WHERE id = $1', [req.params.id]);
  if (!current.rows.length) return res.status(404).json({ error: 'Ключ не найден' });
  if (req.user.role !== 'admin' && current.rows[0].user_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const target = current.rows[0];
  const name = req.body?.name !== undefined ? reqStr(req.body.name, API_KEY_MAX_NAME) : target.name;
  const scopes = req.body?.scopes !== undefined ? normalizeApiScopes(req.body.scopes) : target.scopes;
  let branchIds = target.branch_ids || [];
  if (req.body?.branch_ids !== undefined) {
    const allowed = await apiKeyAllowedBranches(req.user, req.body.branch_ids);
    if (!allowed) return res.status(400).json({ error: 'Недопустимый список филиалов' });
    branchIds = allowed;
  }
  let expiresAt = target.expires_at;
  if (req.body?.expires_at !== undefined) {
    const parsed = apiKeyExpiry(req.body.expires_at);
    if (parsed === undefined) return res.status(400).json({ error: 'Некорректная дата окончания' });
    expiresAt = parsed ? parsed.toISOString() : null;
  }
  let rateValue = target.rate_limit_per_min;
  if (req.body?.rate_limit_per_min !== undefined) {
    const rate = apiKeyRateValue(req.body.rate_limit_per_min);
    if (!rate.ok) return res.status(400).json({ error: 'Некорректный лимит запросов' });
    rateValue = rate.value;
  }
  const { rows } = await pool.query(
    `UPDATE api_keys SET name = $1, scopes = $2, branch_ids = $3, rate_limit_per_min = $4, expires_at = $5
     WHERE id = $6 RETURNING *`,
    [name, scopes, branchIds, rateValue, expiresAt, req.params.id]
  );
  invalidateApiKeys();
  await logAudit(req, 'api_key.update', { id: rows[0].id, name, scopes, branch_ids: branchIds, expires_at: expiresAt });
  res.json(apiKeyPublic(rows[0]));
});

app.delete('/api/api-keys/:id', requireAuth, requireAdmin, async (req, res) => {
  const current = await pool.query('SELECT * FROM api_keys WHERE id = $1', [req.params.id]);
  if (!current.rows.length) return res.status(404).json({ error: 'Ключ не найден' });
  if (req.user.role !== 'admin' && current.rows[0].user_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  await pool.query('DELETE FROM api_keys WHERE id = $1', [req.params.id]);
  invalidateApiKeys();
  await logAudit(req, 'api_key.delete', { id: req.params.id, name: current.rows[0].name });
  res.json({ ok: true });
});

app.post('/api/api-keys/:id/rotate', requireAuth, requireAdmin, async (req, res) => {
  const current = await pool.query('SELECT * FROM api_keys WHERE id = $1', [req.params.id]);
  if (!current.rows.length) return res.status(404).json({ error: 'Ключ не найден' });
  if (req.user.role !== 'admin' && current.rows[0].user_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const secret = crypto.randomBytes(32).toString('hex');
  const raw = `${API_KEY_PREFIX}_${secret}`;
  const { rows } = await pool.query(
    'UPDATE api_keys SET prefix = $1, key_hash = $2, revoked_at = NULL, last_used_at = NULL WHERE id = $3 RETURNING *',
    [raw.slice(0, 12), hashApiKey(raw), req.params.id]
  );
  invalidateApiKeys();
  await logAudit(req, 'api_key.rotate', { id: rows[0].id, name: rows[0].name });
  res.json({ ...apiKeyPublic(rows[0]), key: raw });
});

// --- Sidebar menu ---
app.get('/api/sidebar', requireAuth, async (req, res) => {
  const isAdminUser = req.user && req.user.role === 'admin';
  const items = await listSidebarItems(pool);
  let out = items;
  if (!isAdminUser) {
    out = items.filter(i => i.section === 'base' && i.enabled && i.tutor_visible);
  }
  out = out.map(i => ({
    id: i.id,
    kind: i.kind || 'item',
    page: i.page,
    label: i.label,
    icon: i.icon,
    section: i.section,
    sort_order: i.sort_order,
    tutor_visible: i.tutor_visible,
    enabled: i.enabled,
  }));
  res.json({ items: out });
});

app.put('/api/sidebar', requireAdmin, async (req, res) => {
  const body = req.body || {};
  let normalized;
  try {
    normalized = normalizeSidebarPayload(body.items);
  } catch (e) {
    return res.status(400).json({ error: e.message || 'bad payload' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM sidebar_items');
    const existingIds = new Set(existing.rows.map(r => r.id));
    const submittedIds = [];
    for (const it of normalized) {
      if (it.id && existingIds.has(it.id)) {
        await client.query(
          `UPDATE sidebar_items SET kind=$1, page=$2, label=$3, icon=$4, section=$5, sort_order=$6, tutor_visible=$7, enabled=$8, updated_at=now()
           WHERE id=$9`,
          [it.kind, it.page, it.label, it.icon, it.section, it.sort_order, it.tutor_visible, it.enabled, it.id]
        );
        submittedIds.push(it.id);
      } else {
        const ins = await client.query(
          `INSERT INTO sidebar_items (kind, page, label, icon, section, sort_order, tutor_visible, enabled)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [it.kind, it.page, it.label, it.icon, it.section, it.sort_order, it.tutor_visible, it.enabled]
        );
        submittedIds.push(ins.rows[0].id);
      }
    }
    if (submittedIds.length) {
      await client.query('DELETE FROM sidebar_items WHERE NOT (id = ANY($1::int[]))', [submittedIds]);
    } else {
      await client.query('DELETE FROM sidebar_items');
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(500).json({ error: 'save failed' });
  } finally {
    client.release();
  }
  await logAudit(req, 'sidebar.update', { count: normalized.length });
  res.json({ ok: true });
});

// --- Settings ---
app.get('/api/settings', requireAdmin, async (_, res) => {
  const { rows } = await pool.query('SELECT key, value FROM settings ORDER BY key');
  const out = {};
  rows.forEach(r => { out[r.key] = r.value; });
  res.json(out);
});

app.get('/api/public-settings', apiLimiter, async (_, res) => {
  const out = await cacheWrap('public-settings', PUBLIC_TTL_MS, async () => {
    const keys = ['system_name', 'system_logo', 'system_favicon', 'footer_left', 'footer_right', 'share_show_student_message', 'share_show_entry_date', 'share_show_student_names', 'share_show_group_photos', 'cookie_notice_text', 'spam_interval_min', 'photo_capture_resolution', 'photo_capture_quality', 'photo_enhance_engine', 'camera_enabled', 'photo_ai_face_mode', 'photo_ai_face_model', 'photo_ai_device_pref', 'timezone', 'time_format', 'calendar_week_start', 'calendar_day_start', 'calendar_day_end', 'feedback_imgbb_url', 'feedback_imgbb_key'];
    const defaults = { system_name: 'WhatIDo', system_logo: '', system_favicon: '', spam_interval_min: '30', photo_capture_resolution: '640x480', photo_capture_quality: '0.92', photo_enhance_engine: 'auto', camera_enabled: 'true', photo_ai_face_mode: PHOTO_AI_DEFAULT_FACE_MODE, photo_ai_face_model: PHOTO_AI_FACE_MODEL, photo_ai_device_pref: 'auto', timezone: DEFAULT_TIMEZONE, time_format: '24h', calendar_week_start: CALENDAR_WEEK_START_DEFAULT, calendar_day_start: CALENDAR_DAY_START_DEFAULT, calendar_day_end: CALENDAR_DAY_END_DEFAULT };
    const result = {};
    for (const k of keys) result[k] = await getSetting(k, defaults[k] || '');
    const rm = /^(\d{2,5})x(\d{2,5})$/.exec(result.photo_capture_resolution);
    if (rm) {
      result.photo_capture_width = rm[1];
      result.photo_capture_height = rm[2];
    } else {
      result.photo_capture_width = '640';
      result.photo_capture_height = '480';
    }
    const q = parseFloat(result.photo_capture_quality);
    result.photo_capture_quality = Number.isFinite(q) && q >= 0.5 && q <= 1 ? String(q) : '0.92';
    return result;
  });
  out.photo_ai_enabled = PHOTO_AI_URL ? 'true' : 'false';
  out.upload_file_limit_mb = String(UPLOAD_FILE_LIMIT_MB);
  out.upload_total_limit_mb = String(UPLOAD_TOTAL_LIMIT_MB);
  out.backup_upload_limit_mb = String(BACKUP_UPLOAD_LIMIT_MB);
  res.json(out);
});

app.put('/api/settings', requireAdmin, async (req, res) => {
  const { settings } = req.body;
  if (!settings || typeof settings !== 'object') return res.status(400).json({ error: 'settings required' });
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'spam_interval_min') {
      const n = parseInt(String(value), 10);
      if (!Number.isFinite(n) || n < 1 || n > 10080) {
        return res.status(400).json({ error: 'spam_interval_min должен быть целым числом от 1 до 10080 (7 дней)' });
      }
    }
    if (key === 'trash_purge_days') {
      const n = parseInt(String(value), 10);
      if (!Number.isFinite(n) || n < 1 || n > 3650) {
        return res.status(400).json({ error: 'trash_purge_days должен быть целым числом от 1 до 3650' });
      }
    }
    if (key === 'photo_capture_resolution') {
      if (!/^\d{2,5}x\d{2,5}$/.test(String(value))) {
        return res.status(400).json({ error: 'photo_capture_resolution должен быть в формате ШИРИНАxВЫСОТА, например 640x480' });
      }
    }
    if (key === 'photo_capture_quality') {
      const q = parseFloat(String(value));
      if (!Number.isFinite(q) || q < 0.5 || q > 1) {
        return res.status(400).json({ error: 'photo_capture_quality должен быть числом от 0.5 до 1' });
      }
    }
    if (key === 'photo_enhance_engine' && !['auto', 'server', 'client'].includes(String(value))) {
      return res.status(400).json({ error: 'photo_enhance_engine должен быть auto, server или client' });
    }
    if (key === 'photo_ai_face_mode' && !PHOTO_AI_FACE_MODES.includes(String(value))) {
      return res.status(400).json({ error: `photo_ai_face_mode должен быть одним из: ${PHOTO_AI_FACE_MODES.join(', ')}` });
    }
    if (key === 'photo_ai_face_model' && !PHOTO_AI_FACE_MODELS.includes(String(value))) {
      return res.status(400).json({ error: `photo_ai_face_model должен быть одним из: ${PHOTO_AI_FACE_MODELS.join(', ')}` });
    }
    if (key === 'photo_ai_device_pref' && !PHOTO_AI_DEVICE_PREFS.includes(String(value))) {
      return res.status(400).json({ error: `photo_ai_device_pref должен быть одним из: ${PHOTO_AI_DEVICE_PREFS.join(', ')}` });
    }
    if (key === 'system_name' && String(value).trim().length > 60) {
      return res.status(400).json({ error: 'system_name не может быть длиннее 60 символов' });
    }
    if (key === 'system_logo' && String(value) !== '' && !isSafeUploadPath(String(value))) {
      return res.status(400).json({ error: 'system_logo — некорректный путь' });
    }
    if (key === 'system_favicon' && String(value) !== '' && !isSafeUploadPath(String(value))) {
      return res.status(400).json({ error: 'system_favicon — некорректный путь' });
    }
    if (key === 'notify_retention_days') {
      const n = parseInt(String(value), 10);
      if (!Number.isFinite(n) || n < 1 || n > 365) {
        return res.status(400).json({ error: 'notify_retention_days должен быть целым числом от 1 до 365' });
      }
    }
    if (key === 'face_id_threshold') {
      const n = parseFloat(String(value));
      if (!Number.isFinite(n) || n < 0.3 || n > 0.99) {
        return res.status(400).json({ error: 'Порог совпадения должен быть числом от 0.3 до 0.99' });
      }
    }
    if (key === 'lesson_ai_enabled' && !['true', 'false'].includes(String(value))) {
      return res.status(400).json({ error: 'lesson_ai_enabled должен быть true или false' });
    }
    if (key === 'notes_ai_enabled' && !['true', 'false'].includes(String(value))) {
      return res.status(400).json({ error: 'notes_ai_enabled должен быть true или false' });
    }
    if (key === 'quiz_ai_enabled' && !['true', 'false'].includes(String(value))) {
      return res.status(400).json({ error: 'quiz_ai_enabled должен быть true или false' });
    }
    if (key === 'feedback_imgbb_url' && String(value).trim() !== '') {
      try {
        const u = new URL(String(value));
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad');
      } catch (e) {
        return res.status(400).json({ error: 'feedback_imgbb_url должен быть http(s) URL' });
      }
    }
    if (key === 'feedback_imgbb_key' && String(value).length > 256) {
      return res.status(400).json({ error: 'feedback_imgbb_key не может быть длиннее 256 символов' });
    }
    if (key === 'lesson_ai_prompt' && String(value).length > 8000) {
      return res.status(400).json({ error: 'lesson_ai_prompt длиннее 8000 символов' });
    }
    if (key === 'feedback_ai_prompt' && String(value).length > 15000) {
      return res.status(400).json({ error: 'feedback_ai_prompt длиннее 15000 символов' });
    }
    if (key === 'calendar_week_start' && !normalizeCalendarWeekStart(value)) {
      return res.status(400).json({ error: 'calendar_week_start должен быть числом от 0 (воскресенье) до 6 (суббота)' });
    }
    if ((key === 'calendar_day_start' || key === 'calendar_day_end') && !normalizeCalendarDayTime(value)) {
      return res.status(400).json({ error: `${key} должен быть временем в формате ЧЧ:ММ` });
    }
    if (key === 'timezone' && !validTimezone(String(value).trim())) {
      return res.status(400).json({ error: 'timezone должен быть корректным часовым поясом IANA, например Europe/Moscow' });
    }
    if (key === 'time_format' && !['24h', '12h'].includes(String(value))) {
      return res.status(400).json({ error: 'time_format должен быть 24h или 12h' });
    }
    if (key.startsWith('notify_') && key !== 'notify_retention_days' && !['true', 'false'].includes(String(value))) {
      return res.status(400).json({ error: `${key} должен быть true или false` });
    }
  }
  if ('calendar_day_start' in settings || 'calendar_day_end' in settings) {
    const start = settings.calendar_day_start ?? await getSetting('calendar_day_start', CALENDAR_DAY_START_DEFAULT);
    const end = settings.calendar_day_end ?? await getSetting('calendar_day_end', CALENDAR_DAY_END_DEFAULT);
    if (!calendarDayRange(start, end)) {
      return res.status(400).json({ error: 'Время начала календаря должно быть раньше времени окончания' });
    }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [key, value] of Object.entries(settings)) {
      await client.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, String(value ?? '')]
      );
    }
    await client.query('COMMIT');
    await logAudit(req, 'settings.update', { settings });
    invalidateSettings();
    const { rows } = await pool.query('SELECT key, value FROM settings ORDER BY key');
    const out = {};
    rows.forEach(r => { out[r.key] = r.value; });
    res.json(out);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

// --- User settings (персональные настройки пользователя) ---
const USER_SETTINGS_KEYS = new Set(['feedback_prompt', 'feedback_profile', 'feedback_models', 'feedback_prompts', 'farewell_prompt', 'farewell_profile', 'farewell_prompts', 'sidebar_marks', 'quiz_pins']);
const USER_SETTINGS_LIMITS = { feedback_prompt: 15000, feedback_profile: 100, feedback_models: 16000, feedback_prompts: 320000, farewell_prompt: 15000, farewell_profile: 100, farewell_prompts: 320000, sidebar_marks: 8000, quiz_pins: 8000 };

function normalizeFeedbackModels(value) {
  let arr;
  try { arr = JSON.parse(value); } catch (e) { throw new Error('Некорректный JSON моделей'); }
  if (!Array.isArray(arr)) throw new Error('Ожидался список моделей');
  if (arr.length > 10) throw new Error('Не больше 10 моделей');
  const out = [];
  const seen = new Set();
  for (const m of arr) {
    if (!m || typeof m !== 'object') throw new Error('Некорректная модель');
    const id = String(m.id || '').trim();
    const name = String(m.name || '').trim();
    const baseUrl = String(m.base_url || '').trim();
    const model = String(m.model || '').trim();
    const apiKey = String(m.api_key || '').trim();
    if (!id || id.length > 40 || !/^[\w-]+$/.test(id)) throw new Error('Некорректный id модели');
    if (!name || name.length > 64) throw new Error('Название модели: 1–64 символов');
    if (!model || model.length > 100) throw new Error('Имя модели: 1–100 символов');
    if (apiKey.length > 256) throw new Error('Ключ длиннее 256 символов');
    if (baseUrl.length > 300) throw new Error('URL длиннее 300 символов');
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad');
    } catch (e) { throw new Error('Некорректный base_url (нужен http/https)'); }
    let maxTokens = null;
    if (m.max_tokens != null && m.max_tokens !== '') {
      maxTokens = parseInt(m.max_tokens, 10);
      if (!Number.isFinite(maxTokens) || maxTokens < 16 || maxTokens > 131072) throw new Error('max_tokens: 16–131072');
    }
    if (seen.has(id)) throw new Error('Дублирующийся id модели');
    seen.add(id);
    out.push({ id, name, base_url: baseUrl, model, api_key: apiKey, max_tokens: maxTokens });
  }
  return JSON.stringify(out);
}

function normalizePromptTemplates(value) {
  let data;
  try { data = JSON.parse(value); } catch (e) { throw new Error('Некорректный JSON шаблонов'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Ожидался объект шаблонов');
  if (!Array.isArray(data.items)) throw new Error('Ожидался список шаблонов');
  if (data.items.length > 20) throw new Error('Не больше 20 шаблонов');
  const out = [];
  const seen = new Set();
  for (const t of data.items) {
    if (!t || typeof t !== 'object') throw new Error('Некорректный шаблон');
    const id = String(t.id || '').trim();
    const name = String(t.name || '').trim();
    const text = String(t.text == null ? '' : t.text).trim();
    if (!id || id.length > 40 || !/^[\w-]+$/.test(id)) throw new Error('Некорректный id шаблона');
    if (!name || name.length > 100) throw new Error('Название шаблона: 1–100 символов');
    if (text.length > 15000) throw new Error('Текст шаблона длиннее 15000 символов');
    if (seen.has(id)) throw new Error('Дублирующийся id шаблона');
    seen.add(id);
    out.push({ id, name, text });
  }
  let active = String(data.active || '').trim();
  if (!seen.has(active)) active = out.length ? out[0].id : '';
  return JSON.stringify({ active, items: out });
}

async function userSettingsPayload(userId) {
  const { rows } = await pool.query('SELECT key, value FROM user_settings WHERE user_id = $1', [userId]);
  const settings = {};
  rows.forEach(r => { if (USER_SETTINGS_KEYS.has(r.key)) settings[r.key] = r.value; });
  const globalPrompt = await getSetting('feedback_ai_prompt', FEEDBACK_AI_DEFAULT_PROMPT);
  return { settings, defaults: { feedback_prompt: globalPrompt || FEEDBACK_AI_DEFAULT_PROMPT, farewell_prompt: FAREWELL_AI_DEFAULT_PROMPT } };
}

app.get('/api/user-settings', requireAuth, async (req, res) => {
  res.json(await userSettingsPayload(req.user.id));
});

app.put('/api/user-settings', requireAuth, async (req, res) => {
  const incoming = req.body && req.body.settings;
  if (!incoming || typeof incoming !== 'object') return res.status(400).json({ error: 'settings required' });
  const entries = [];
  for (const [key, raw] of Object.entries(incoming)) {
    if (!USER_SETTINGS_KEYS.has(key)) return res.status(400).json({ error: `Неизвестный ключ: ${key}` });
    const value = raw == null ? '' : String(raw).trim();
    if (value.length > USER_SETTINGS_LIMITS[key]) {
      return res.status(400).json({ error: `${key} длиннее ${USER_SETTINGS_LIMITS[key]} символов` });
    }
    if (key === 'feedback_models' && value) {
      try {
        entries.push([key, normalizeFeedbackModels(value)]);
      } catch (e) {
        return res.status(400).json({ error: e.message || 'Некорректный список моделей' });
      }
      continue;
    }
    if ((key === 'feedback_prompts' || key === 'farewell_prompts')) {
      if (value) {
        try {
          entries.push([key, normalizePromptTemplates(value)]);
        } catch (e) {
          return res.status(400).json({ error: e.message || 'Некорректный список шаблонов' });
        }
      } else {
        entries.push([key, '']);
      }
      continue;
    }
    if (key === 'sidebar_marks') {
      if (!value) {
        entries.push([key, '']);
      } else {
        try {
          entries.push([key, normalizeSidebarMarks(value)]);
        } catch (e) {
          return res.status(400).json({ error: e.message || 'Некорректный список меток' });
        }
      }
      continue;
    }
    if (key === 'quiz_pins') {
      if (!value) {
        entries.push([key, '']);
      } else {
        try {
          entries.push([key, normalizeQuizPins(value)]);
        } catch (e) {
          return res.status(400).json({ error: e.message || 'Некорректный список закреплённых тестов' });
        }
      }
      continue;
    }
    entries.push([key, value]);
  }
  const tplIdx = entries.findIndex(e => e[0] === 'feedback_prompts');
  if (tplIdx !== -1) {
    let mirror = '';
    if (entries[tplIdx][1]) {
      const parsed = JSON.parse(entries[tplIdx][1]);
      const act = parsed.items.find(t => t.id === parsed.active);
      mirror = act ? act.text : '';
    }
    const prev = entries.findIndex(e => e[0] === 'feedback_prompt');
    if (prev !== -1) entries[prev][1] = mirror;
    else entries.push(['feedback_prompt', mirror]);
  }
  const fwTplIdx = entries.findIndex(e => e[0] === 'farewell_prompts');
  if (fwTplIdx !== -1) {
    let mirror = '';
    if (entries[fwTplIdx][1]) {
      const parsed = JSON.parse(entries[fwTplIdx][1]);
      const act = parsed.items.find(t => t.id === parsed.active);
      mirror = act ? act.text : '';
    }
    const prev = entries.findIndex(e => e[0] === 'farewell_prompt');
    if (prev !== -1) entries[prev][1] = mirror;
    else entries.push(['farewell_prompt', mirror]);
  }
  try {
    for (const [key, value] of entries) {
      if (value === '') {
        await pool.query('DELETE FROM user_settings WHERE user_id = $1 AND key = $2', [req.user.id, key]);
      } else {
        await pool.query(
          `INSERT INTO user_settings (user_id, key, value) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [req.user.id, key, value]
        );
      }
    }
    await logAudit(req, 'user_settings.update', { keys: entries.map(e => e[0]) });
    res.json(await userSettingsPayload(req.user.id));
  } catch (e) {
    res.status(500).json({ error: 'Не удалось сохранить настройки' });
  }
});

app.post('/api/user-settings/models/test', requireAuth, aiLimiter, async (req, res) => {
  const raw = req.body && req.body.model;
  if (!raw || typeof raw !== 'object') return res.status(400).json({ error: 'model required' });
  let model;
  try {
    const list = JSON.parse(normalizeFeedbackModels(JSON.stringify([{
      id: 'probe', name: 'probe',
      base_url: raw.base_url, model: raw.model,
      api_key: raw.api_key, max_tokens: raw.max_tokens
    }])));
    model = list[0];
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Некорректные данные модели' });
  }
  res.json(await probeAiModel(model));
});

const logoUpload = upload.single('logo');
app.post('/api/settings/logo', requireAdmin, (req, res, next) => {
  logoUpload(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Логотип: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  const ext = (path.extname(req.file.originalname || '') || '').toLowerCase();
  if (!ALLOWED_IMAGE_EXT.has(ext)) {
    removeUpload(req.file);
    return res.status(400).json({ error: 'Логотип: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
  }
  try {
    await convertPhoto(req.file);
    const finalPath = `/uploads/${req.file.filename}`;
    const old = await getSetting('system_logo', '');
    if (old && isSafeUploadPath(old) && old !== finalPath) safeUnlink(old);
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ('system_logo', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [finalPath]
    );
    await logAudit(req, 'settings.logo.upload', { path: finalPath });
    invalidateSettings();
    res.json({ system_logo: finalPath });
  } catch (e) {
    removeUpload(req.file);
    throw e;
  }
});

app.delete('/api/settings/logo', requireAdmin, async (req, res) => {
  const old = await getSetting('system_logo', '');
  if (old) {
    await pool.query(`UPDATE settings SET value = '' WHERE key = 'system_logo'`);
    if (isSafeUploadPath(old)) safeUnlink(old);
  }
  await logAudit(req, 'settings.logo.remove', {});
  invalidateSettings();
  res.json({ ok: true, system_logo: '' });
});

const FAVICON_MIME = { '.ico': 'image/x-icon', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif' };
const faviconUpload = upload.single('favicon');
app.post('/api/settings/favicon', requireAdmin, (req, res, next) => {
  faviconUpload(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Favicon: допустимы только изображения (ico, png, jpg, gif, webp, bmp, avif, heic, heif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  const ext = (path.extname(req.file.originalname || '') || '').toLowerCase();
  if (!ALLOWED_IMAGE_EXT.has(ext)) {
    removeUpload(req.file);
    return res.status(400).json({ error: 'Favicon: допустимы только изображения (ico, png, jpg, gif, webp, bmp, avif, heic, heif, jfif)' });
  }
  try {
    if (['.heic', '.heif', '.jfif'].includes(ext)) await convertPhoto(req.file);
    const finalPath = `/uploads/${req.file.filename}`;
    const old = await getSetting('system_favicon', '');
    if (old && isSafeUploadPath(old) && old !== finalPath) safeUnlink(old);
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ('system_favicon', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [finalPath]
    );
    await logAudit(req, 'settings.favicon.upload', { path: finalPath });
    invalidateSettings();
    res.json({ system_favicon: finalPath });
  } catch (e) {
    removeUpload(req.file);
    throw e;
  }
});

app.delete('/api/settings/favicon', requireAdmin, async (req, res) => {
  const old = await getSetting('system_favicon', '');
  if (old) {
    await pool.query(`UPDATE settings SET value = '' WHERE key = 'system_favicon'`);
    if (isSafeUploadPath(old)) safeUnlink(old);
  }
  await logAudit(req, 'settings.favicon.remove', {});
  invalidateSettings();
  res.json({ ok: true, system_favicon: '' });
});

app.get('/api/audit', requireAdmin, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 1000);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  let where = '';
  const params = [];
  const action = typeof req.query.action === 'string' && req.query.action.trim() ? req.query.action.trim() : null;
  if (action) {
    where = 'WHERE a.action = $1';
    params.push(action);
  }
  params.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT a.id, a.action, a.target, a.ip, a.created_at, a.user_id, u.username AS user_name
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     ${where} ORDER BY a.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  res.json(rows.map(r => ({ ...r, target: stripDiffs(r.target) })));
});

app.get('/api/audit/:id', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const { rows } = await pool.query(
    `SELECT a.id, a.action, a.target, a.ip, a.created_at, a.user_id, u.username AS user_name
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.id = $1`,
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
  res.json(rows[0]);
});

// --- Backup / Restore ---
const gunzipAsync = require('util').promisify(require('zlib').gunzip);
const zlib = require('zlib');
const tar = require('tar');
const os = require('os');
const AI_URL = process.env.AI_URL || 'http://text-corrector:8080';
const PHOTO_AI_URL = process.env.PHOTO_AI_URL || '';
const FACE_ID_TIMEOUT_MS = Math.max(1000, parseInt(process.env.FACE_ID_TIMEOUT_MS || '30000', 10) || 30000);
const PHOTO_AI_FACE_MODEL = process.env.PHOTO_AI_FACE_MODEL || 'gfpgan';
const PHOTO_AI_FACE_TIMEOUT_MS = Math.max(1000, parseInt(process.env.PHOTO_AI_FACE_TIMEOUT_MS || '600000', 10) || 600000);
const PHOTO_AI_DEFAULT_MODEL = 'x2plus';
const PHOTO_AI_DEFAULT_FACE_MODE = process.env.PHOTO_AI_FACE_MODE || 'off';
const PHOTO_AI_MODELS = ['x2plus', 'general-x4v3', 'animevideo-v3'];
const PHOTO_AI_FACE_MODELS = ['gfpgan', 'codeformer'];
const PHOTO_AI_FACE_MODES = ['off', 'face', 'all'];
const PHOTO_AI_DEVICE_PREFS = ['auto', 'cuda', 'cpu'];
const PHOTO_AI_DEFAULT_STRENGTH = 0.7;
const AI_MODEL = process.env.AI_MODEL || 'qwen2.5-1.5b-instruct-q4_k_m.gguf';
const AI_CALL_TIMEOUT_MS = Math.max(5000, parseInt(process.env.AI_REQUEST_TIMEOUT_MS || '120000', 10) || 120000);
const AI_MODEL_TEST_TIMEOUT_MS = Math.max(3000, parseInt(process.env.AI_MODEL_TEST_TIMEOUT_MS || '15000', 10) || 15000);
const AI_DEFAULT_PROMPT = process.env.AI_PROMPT || 'Ты — редактор текстов. Исправь ТОЛЬКО грамматические, орфографические и пунктуационные ошибки в тексте. Приведи к правильному регистру буквы. НЕ меняй слова, структуру предложений, стиль или смысл текста. Верни ТОЛЬКО исправленный текст без пояснений.';
let entryAutoChecker = null;
let photoWorker = null;
let lessonAiChecker = null;
let feedbackWorker = null;
let noteAiWorker = null;
let faceScanWorker = null;
let digestPublisher = null;
let farewellWorker = null;
let quizAiWorker = null;

function wakeFarewellWorker() {
  if (farewellWorker) farewellWorker.notify();
}

function wakeFaceScanWorker() {
  if (faceScanWorker) faceScanWorker.notify();
}

function wakeLessonAiWorker() {
  if (lessonAiChecker) lessonAiChecker.notify();
}

function wakeFeedbackWorker() {
  if (feedbackWorker) feedbackWorker.notify();
}

function wakeNoteAiWorker() {
  if (noteAiWorker) noteAiWorker.notify();
}

function wakeQuizAiWorker() {
  if (quizAiWorker) quizAiWorker.notify();
}

async function runQuizAiJob(job) {
  if (String(await getSetting('quiz_ai_enabled', 'true')) === 'false') {
    throw new Error('ИИ-генерация тестов отключена в настройках');
  }
  return generateQuizDraft(pool, { id: job.user_id, role: 'tutor' }, {
    prompt: job.prompt,
    kind: job.kind,
    count: job.question_count,
    difficulty: job.difficulty,
    profile: job.profile,
  }, {
    complete: aiComplete,
    resolveProfile: resolveUserAiProfile,
  });
}

async function onQuizAiDone({ row, result, status, error }) {
  try {
    if (status === 'done') {
      if (logAudit) {
        await logAudit(null, 'quiz.ai.generate', {
          id: result.quiz.id,
          job_id: row.id,
          kind: result.quiz.kind,
          title: result.quiz.title,
          questions: result.questions,
          model: result.model,
          prompt: String(row.prompt || '').slice(0, 500),
        });
      }
      broadcastQuizzesChanged();
      broadcastQuizAiStatus({
        id: row.id,
        user_id: row.user_id,
        status: 'done',
        quiz_id: result.quiz.id,
        questions: result.questions,
        model: result.model,
        error: null,
      });
    } else {
      if (logAudit) {
        await logAudit(null, 'quiz.ai.error', {
          id: row.id,
          error: String(error || '').slice(0, 500),
          prompt: String(row.prompt || '').slice(0, 500),
        });
      }
      broadcastQuizAiStatus({
        id: row.id,
        user_id: row.user_id,
        status: 'error',
        quiz_id: null,
        questions: null,
        model: null,
        error: error || null,
      });
    }
  } catch (e) {
    console.error('Quiz AI onDone error:', e.message);
  }
}

async function onNoteAiDone({ row, status, title, error }) {
  try {
    broadcastNotesChanged();
    if (!logAudit) return;
    if (status === 'done') {
      await logAudit(null, 'note.ai.title', { id: row.id, title: String(title || '').slice(0, 200) });
    } else if (status === 'error') {
      await logAudit(null, 'note.ai.error', { id: row.id, error: String(error || '').slice(0, 500) });
    }
  } catch (e) {
    console.error('Note AI onDone error:', e.message);
  }
}

async function onLessonAiDone({ row, status, text, aiText, error }) {
  invalidateLessonReports();
  cache.publish(EVENTS_CHANNEL, {
    type: 'lesson_report_status',
    id: row.id,
    status,
    error: error || null,
    text,
    text_ai: aiText || null,
  }).catch(err => console.error('Publish failed:', err.message));
  const original = String(row.text_original || row.text || '').trim();
  if (status === 'done' && aiText) {
    const d = textDiff(original, text || '');
    if (logAudit) {
      await logAudit(null, 'lesson_report.ai.format', {
        id: row.id,
        source: 'ai',
        changed: d.changed,
        fields: ['text'],
        changes: d.changed
          ? [{ field: 'description', label: 'Текст отчёта', stats: d.stats, diff: d.segments, truncated: d.truncated }]
          : []
      });
    }
    await saveLessonReportVersion(row.id, text, 'ai', row.author_id || null);
    await pushNotification({
      type: 'lesson.ai.formatted',
      title: `Отчёт оформлен по шаблону: ${row.group_name}`,
      body: String(text || '').slice(0, 300),
      link: 'lessons.html',
      target: { lesson_report_id: row.id, lesson_date: String(row.lesson_date).slice(0, 10) },
      branchId: row.branch_id,
    });
  }
}

async function getAiPrompt() {
  const prompt = await getSetting('ai_prompt', AI_DEFAULT_PROMPT);
  return prompt;
}

async function getAiProfiles() {
  try {
    const raw = await getSetting('ai_profiles', '[]');
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter(p => p && p.id && p.base_url && p.model) : [];
  } catch (e) {
    return [];
  }
}

async function getActiveAiProfile() {
  const active = await getSetting('ai_active_profile', 'native');
  if (!active || active === 'native') return null;
  const profiles = await getAiProfiles();
  return profiles.find(p => p.id === active) || null;
}

async function getPersonalAiModels(userId) {
  if (!userId) return [];
  try {
    const { rows } = await pool.query(`SELECT value FROM user_settings WHERE user_id = $1 AND key = 'feedback_models'`, [userId]);
    const raw = rows[0] && rows[0].value;
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(m => m && m.id && m.base_url && m.model) : [];
  } catch (e) {
    return [];
  }
}

async function resolveUserAiProfile(profileId, userId) {
  const id = profileId ? String(profileId) : '';
  if (!id || id === 'native') return null;
  const own = (await getPersonalAiModels(userId)).find(m => String(m.id) === id);
  if (own) return own;
  return (await getAiProfiles()).find(p => String(p.id) === id) || null;
}

function normalizeOpenAiBase(base) {
  let b = String(base || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(b)) return null;
  if (!/\/v1$/i.test(b)) b += '/v1';
  return b;
}

async function probeAiModel(model) {
  const base = normalizeOpenAiBase(model.base_url);
  if (!base) return { ok: false, latency_ms: 0, error: 'Некорректный base_url (нужен http/https)' };
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_MODEL_TEST_TIMEOUT_MS);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (model.api_key) headers.Authorization = `Bearer ${model.api_key}`;
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: model.model,
        messages: [{ role: 'user', content: 'Ответь одним словом: ок' }],
        max_tokens: 8,
        temperature: 0,
      }),
    });
    const latency_ms = Date.now() - startedAt;
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      return { ok: false, latency_ms, error: aiHttpErrorText(r.status, aiHttpErrorDetail(t)) };
    }
    const d = await r.json();
    const sample = (d.choices?.[0]?.message?.content || '').trim();
    return { ok: true, latency_ms, sample: sample.slice(0, 120) };
  } catch (e) {
    const latency_ms = Date.now() - startedAt;
    const timeout = `Таймаут ${Math.round(AI_MODEL_TEST_TIMEOUT_MS / 1000)} с`;
    return { ok: false, latency_ms, error: e.name === 'AbortError' ? timeout : (e.message || 'unreachable') };
  } finally {
    clearTimeout(timer);
  }
}

async function aiComplete(systemPrompt, userText, maxTokensOverride, profileOverride, timeoutMs) {
  const profile = profileOverride || await getActiveAiProfile();
  let url = `${AI_URL.replace(/\/+$/, '')}/v1/chat/completions`;
  let model = AI_MODEL;
  const headers = { 'Content-Type': 'application/json' };
  let maxTokens = Math.min(256, Math.max(128, userText.length + 64));
  if (profile) {
    const base = normalizeOpenAiBase(profile.base_url);
    if (!base) throw new Error('Некорректный base_url профиля ИИ');
    url = `${base}/chat/completions`;
    model = profile.model;
    if (profile.api_key) headers.Authorization = `Bearer ${profile.api_key}`;
    maxTokens = parseInt(profile.max_tokens, 10) || Math.min(4096, Math.max(1024, userText.length * 2 + 512));
  }
  if (maxTokensOverride) maxTokens = Math.max(maxTokens, maxTokensOverride);
  const controller = new AbortController();
  const limitMs = Math.max(5000, Number(timeoutMs) || AI_CALL_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), limitMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText }
        ],
        temperature: 0.1,
        max_tokens: maxTokens
      })
    });
    if (!res.ok) throw await aiHttpErrorFromResponse(res);
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || '';
  } finally {
    clearTimeout(timer);
  }
}

async function onFeedbackDone({ row, status, text, aiText, error }) {
  invalidateFeedbacks();
  cache.publish(EVENTS_CHANNEL, {
    type: 'feedback_status',
    id: row.id,
    ai_status: status,
    status,
    error: error || null,
    text,
    ts: Date.now()
  }).catch(() => {});
  if (status === 'done') {
    try {
      await pushNotification({
        type: 'feedback.ai.ready',
        title: `Отзыв сгенерирован: ${row.resident || row.group_name || 'занятие'}`,
        body: String(text || aiText || '').slice(0, 300),
        link: 'feedback.html',
        target: { feedback_id: row.id, resident: row.resident || null },
        branchId: row.branch_id,
      });
    } catch (e) {}
  }
  if (status === 'error') {
    try {
      await pushNotification({
        type: 'feedback.ai.error',
        title: `Не удалось сгенерировать отзыв: ${row.resident || row.group_name || 'занятие'}`,
        body: String(error || 'Ошибка обработки').slice(0, 300),
        link: 'feedback.html',
        target: { feedback_id: row.id, resident: row.resident || null },
        branchId: row.branch_id,
      });
    } catch (e) {}
  }
}

async function onFarewellDone({ row, status, text, error }) {
  cache.publish(EVENTS_CHANNEL, {
    type: 'farewell_status',
    id: row.id,
    ai_status: status,
    status,
    error: error || null,
    text: text === undefined ? null : text,
    ts: Date.now()
  }).catch(() => {});
  if (status === 'done') {
    try {
      await pushNotification({
        type: 'farewell.ai.done',
        title: `Прощальное сообщение готово: ${row.resident || 'ученик'}`,
        body: String(text || '').slice(0, 300),
        link: 'feedback.html',
        target: { farewell_id: row.id, resident: row.resident || null },
        adminOnly: true,
      });
    } catch (e) {}
  }
  if (status === 'error') {
    try {
      await pushNotification({
        type: 'farewell.ai.error',
        title: `Не удалось создать прощальное сообщение: ${row.resident || 'ученик'}`,
        body: String(error || 'Ошибка обработки').slice(0, 300),
        link: 'feedback.html',
        target: { farewell_id: row.id, resident: row.resident || null },
        adminOnly: true,
      });
    } catch (e) {}
  }
}

async function aiCorrectText(text, profileOverride) {
  try {
    const systemPrompt = await getAiPrompt();
    const out = await aiComplete(systemPrompt, text, undefined, profileOverride);
    return out || text;
  } catch (e) {
    console.error('AI correct error:', e);
    throw e;
  }
}

const BACKUP_UPLOAD_LIMIT_MB = parseBackupLimitMb(process.env.BACKUP_UPLOAD_LIMIT_MB);
const BACKUP_UPLOAD_LIMIT_BYTES = BACKUP_UPLOAD_LIMIT_MB > 0 ? BACKUP_UPLOAD_LIMIT_MB * 1024 * 1024 : 0;
const BACKUP_ARCHIVE_EXT = /\.(?:tar\.gz|tgz|gz)$/i;

function backupTooLargeError() {
  return `Архив больше допустимых ${BACKUP_UPLOAD_LIMIT_MB} МБ. Увеличьте BACKUP_UPLOAD_LIMIT_MB (0 — без ограничения) или восстанавливайте большой архив на самом сервере, минуя прокси.`;
}

const uploadBackup = multer({
  storage: multer.diskStorage({
    destination: (req, __, cb) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wido-up-'));
      req._uploadDir = dir;
      cb(null, dir);
    },
    filename: (_, file, cb) => {
      const ext = path.extname(file.originalname) || '.bin';
      cb(null, `backup-${Date.now()}${ext}`);
    },
  }),
  ...(BACKUP_UPLOAD_LIMIT_BYTES ? { limits: { fileSize: BACKUP_UPLOAD_LIMIT_BYTES } } : {}),
  fileFilter: (_, file, cb) => {
    if (!BACKUP_ARCHIVE_EXT.test(file.originalname || '')) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

function backupUploadGuard(req, res, next) {
  const declared = Number(req.headers['content-length']);
  if (!Number.isFinite(declared) || declared <= 0) return next();
  if (BACKUP_UPLOAD_LIMIT_BYTES && declared > BACKUP_UPLOAD_LIMIT_BYTES + 1024 * 1024) {
    return res.status(413).json({ error: backupTooLargeError() });
  }
  try {
    assertRestoreUploadSpace(os.tmpdir(), declared);
  } catch (e) {
    if (e && e.code === 'RESTORE_NO_SPACE') {
      return res.status(507).json({ error: e.message + '. Освободите место на сервере и повторите восстановление.' });
    }
    return next(e);
  }
  next();
}


async function buildBackupArchive() {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'wido-bk-'));
  try {
    const [g, s, e, st, pf, br, us, ub, gp, ep, md, sp, sl, pj, lr, lrv, al, nt, nr, bi, ct, cm, ca, sm, fb, uss, un, bm, sfr, pfcs, swm, ds, da, di, df, si, atr, sar, dg, dgi, fm, ce, cal, qgs, qgr, qz, qq, qo, qa, qat, qaa] = await Promise.all([
      pool.query('SELECT * FROM groups ORDER BY id'),
      pool.query('SELECT * FROM students ORDER BY id'),
      pool.query('SELECT * FROM entries ORDER BY id'),
      pool.query('SELECT key, value FROM settings'),
      pool.query('SELECT * FROM project_files ORDER BY id'),
      pool.query('SELECT * FROM branches ORDER BY id'),
      pool.query('SELECT * FROM users ORDER BY id'),
      pool.query('SELECT * FROM user_branches ORDER BY user_id, branch_id'),
      pool.query('SELECT * FROM group_photos ORDER BY id'),
      pool.query('SELECT * FROM entry_photos ORDER BY id'),
      pool.query('SELECT * FROM modules ORDER BY id'),
      pool.query('SELECT * FROM student_photos ORDER BY id'),
      pool.query('SELECT * FROM share_links ORDER BY id'),
      pool.query('SELECT * FROM photo_jobs ORDER BY id'),
      pool.query('SELECT * FROM lesson_reports ORDER BY id'),
      pool.query('SELECT * FROM lesson_report_versions ORDER BY id'),
      pool.query('SELECT * FROM audit_log ORDER BY id'),
      pool.query('SELECT * FROM notifications ORDER BY id'),
      pool.query('SELECT * FROM notification_reads ORDER BY user_id, notification_id'),
      pool.query('SELECT * FROM banned_ips ORDER BY ip'),
      pool.query('SELECT * FROM chat_threads ORDER BY id'),
      pool.query('SELECT * FROM chat_messages ORDER BY id'),
      pool.query('SELECT * FROM chat_attachments ORDER BY id'),
      pool.query('SELECT * FROM short_messages ORDER BY id'),
      pool.query('SELECT * FROM feedbacks ORDER BY id'),
      pool.query('SELECT * FROM user_settings ORDER BY user_id, key'),
      pool.query('SELECT * FROM user_notes ORDER BY id'),
      pool.query('SELECT * FROM bookmarks ORDER BY id'),
      pool.query('SELECT * FROM student_face_refs ORDER BY id'),
      pool.query('SELECT * FROM photo_faces ORDER BY id'),
      pool.query('SELECT * FROM student_work_marks ORDER BY id'),
      pool.query('SELECT * FROM doc_sections ORDER BY id'),
      pool.query('SELECT * FROM doc_articles ORDER BY id'),
      pool.query('SELECT * FROM doc_images ORDER BY id'),
      pool.query('SELECT * FROM doc_files ORDER BY id'),
      pool.query('SELECT * FROM sidebar_items ORDER BY id'),
      pool.query('SELECT * FROM achievement_types ORDER BY id'),
      pool.query('SELECT * FROM student_achievements ORDER BY id'),
      pool.query('SELECT * FROM digests ORDER BY id'),
      pool.query('SELECT * FROM digest_images ORDER BY id'),
      pool.query('SELECT * FROM farewell_messages ORDER BY id'),
      pool.query('SELECT * FROM calendar_events ORDER BY id'),
      pool.query('SELECT * FROM calendar_action_log ORDER BY id'),
      pool.query('SELECT * FROM quiz_grade_scales ORDER BY id'),
      pool.query('SELECT * FROM quiz_grade_ranges ORDER BY id'),
      pool.query('SELECT * FROM quizzes ORDER BY id'),
      pool.query('SELECT * FROM quiz_questions ORDER BY id'),
      pool.query('SELECT * FROM quiz_options ORDER BY id'),
      pool.query('SELECT * FROM quiz_assets ORDER BY id'),
      pool.query('SELECT * FROM quiz_attempts ORDER BY id'),
      pool.query('SELECT * FROM quiz_attempt_answers ORDER BY id'),
    ]);
    const settings = {};
    st.rows.forEach(r => { settings[r.key] = r.value; });
    const payload = {
      version: BACKUP_FORMAT_VERSION,
      created_at: new Date().toISOString(),
      app: { version: getAppMeta().version, commit: getAppMeta().commit },
      counts: {
        groups: g.rowCount, students: s.rowCount, entries: e.rowCount, settings: st.rowCount,
        project_files: pf.rowCount, branches: br.rowCount, users: us.rowCount, user_branches: ub.rowCount,
        group_photos: gp.rowCount, entry_photos: ep.rowCount, modules: md.rowCount, student_photos: sp.rowCount,
        share_links: sl.rowCount, photo_jobs: pj.rowCount, lesson_reports: lr.rowCount,
        lesson_report_versions: lrv.rowCount, audit_log: al.rowCount, notifications: nt.rowCount,
        notification_reads: nr.rowCount, banned_ips: bi.rowCount,
        chat_threads: ct.rowCount, chat_messages: cm.rowCount, chat_attachments: ca.rowCount,
        short_messages: sm.rowCount, feedbacks: fb.rowCount, user_settings: uss.rowCount, user_notes: un.rowCount,
        bookmarks: bm.rowCount,
        student_face_refs: sfr.rowCount, photo_faces: pfcs.rowCount, student_work_marks: swm.rowCount,
        achievement_types: atr.rowCount, student_achievements: sar.rowCount,
        doc_sections: ds.rowCount, doc_articles: da.rowCount, doc_images: di.rowCount,
        doc_files: df.rowCount, sidebar_items: si.rowCount,
        digests: dg.rowCount, digest_images: dgi.rowCount, farewell_messages: fm.rowCount,
        calendar_events: ce.rowCount,
        calendar_action_log: cal.rowCount,
        quiz_grade_scales: qgs.rowCount, quiz_grade_ranges: qgr.rowCount,
        quizzes: qz.rowCount, quiz_questions: qq.rowCount, quiz_options: qo.rowCount,
        quiz_assets: qa.rowCount, quiz_attempts: qat.rowCount, quiz_attempt_answers: qaa.rowCount,
      },
      groups: g.rows, students: s.rows, entries: e.rows, settings, project_files: pf.rows, branches: br.rows, users: us.rows, user_branches: ub.rows, group_photos: gp.rows, entry_photos: ep.rows, modules: md.rows, student_photos: sp.rows, share_links: sl.rows, photo_jobs: pj.rows, lesson_reports: lr.rows, lesson_report_versions: lrv.rows, audit_log: al.rows, notifications: nt.rows, notification_reads: nr.rows, banned_ips: bi.rows, chat_threads: ct.rows, chat_messages: cm.rows, chat_attachments: ca.rows, short_messages: sm.rows, feedbacks: fb.rows, user_settings: uss.rows, user_notes: un.rows, bookmarks: bm.rows, student_face_refs: sfr.rows, photo_faces: pfcs.rows, student_work_marks: swm.rows,
      achievement_types: atr.rows, student_achievements: sar.rows,
      doc_sections: ds.rows, doc_articles: da.rows, doc_images: di.rows,
      doc_files: df.rows, sidebar_items: si.rows,
      digests: dg.rows, digest_images: dgi.rows, farewell_messages: fm.rows,
      calendar_events: ce.rows,
      calendar_action_log: cal.rows,
      quiz_grade_scales: qgs.rows, quiz_grade_ranges: qgr.rows,
      quizzes: qz.rows, quiz_questions: qq.rows, quiz_options: qo.rows,
      quiz_assets: qa.rows, quiz_attempts: qat.rows, quiz_attempt_answers: qaa.rows,
    };
    fs.writeFileSync(path.join(staging, 'data.json'), JSON.stringify(payload));
    const files = await storage.downloadAll(path.join(staging, 'uploads'));
    payload.counts.files = files;
    fs.writeFileSync(path.join(staging, 'data.json'), JSON.stringify(payload));
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const outPath = path.join(BACKUP_DIR, `whatido-backup-${stamp}-${crypto.randomBytes(4).toString('hex')}.tar.gz`);
    await tar.c({ gzip: { level: 1 }, file: outPath, cwd: staging }, ['data.json', 'uploads']);
    const { size } = fs.statSync(outPath);
    return { file: outPath, name: `whatido-backup-${stamp}.tar.gz`, size, counts: payload.counts };
  } finally {
    removeTempDir(staging);
  }
}

function sendBackupArchive(res, archive, onDone) {
  res.setHeader('Cache-Control', 'no-store');
  res.download(archive.file, archive.name, (err) => {
    if (typeof onDone === 'function') onDone();
    if (err && !res.headersSent) res.status(500).json({ error: 'Не удалось отправить бэкап' });
  });
}

app.post('/api/backup', requireAdmin, async (req, res) => {
  try {
    if (await hasBuildingJob(pool)) {
      return res.status(409).json({ error: 'Архив уже формируется, дождитесь завершения' });
    }
    const name = `whatido-backup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.tar.gz`;
    const created = await createBackupJob(pool, name);
    if (!created) {
      return res.status(409).json({ error: 'Архив уже формируется, дождитесь завершения' });
    }
    await pruneBackupTickets(pool);
    await logAudit(req, 'backup.download', { token: created.token });
    res.json({ token: created.token, status: 'building', format_version: BACKUP_FORMAT_VERSION });
    setImmediate(() => {
      runBackupJob(pool, created.token, {
        build: buildBackupArchive,
        audit: (action, target) => logAudit(req, action, target),
        notify: pushNotification,
      }).catch(err => console.error('backup job failed:', err.message));
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/backup/tickets', requireAdmin, async (req, res) => {
  try {
    const items = await listBackupTickets(pool, BACKUP_HISTORY_LIMIT);
    const now = Date.now();
    const active = items.filter(t => t.pinned || new Date(t.expires_at).getTime() > now).length;
    res.json({ items, active, ttl_ms: BACKUP_TTL_MS });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/tickets/:token/pin', requireAdmin, async (req, res) => {
  const token = typeof req.params.token === 'string' ? req.params.token : '';
  try {
    const ticket = await getBackupTicket(pool, token);
    if (!ticket) return res.status(404).json({ error: 'Запись о бэкапе не найдена' });
    const pinned = !(req.body && req.body.pinned === false);
    const updated = await setBackupTicketPinned(pool, token, pinned);
    await logAudit(req, pinned ? 'backup.pin' : 'backup.unpin', { name: updated.name, size: Number(updated.size) });
    res.json({ token, pinned: updated.pinned });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/backup/tickets/:token', requireAdmin, async (req, res) => {
  const token = typeof req.params.token === 'string' ? req.params.token : '';
  try {
    const ticket = await getBackupTicket(pool, token);
    if (!ticket) return res.status(404).json({ error: 'Запись о бэкапе не найдена' });
    if (ticket.status === 'building') return res.status(409).json({ error: 'Архив ещё формируется, дождитесь завершения' });
    await deleteBackupTicket(pool, token);
    await logAudit(req, 'backup.ticket.delete', { name: ticket.name, size: Number(ticket.size) });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/backup/:token', apiLimiter, async (req, res) => {
  const token = typeof req.params.token === 'string' ? req.params.token : '';
  try {
    const ticket = await getBackupTicket(pool, token);
    if (!ticket) {
      return res.status(404).json({ error: 'Ссылка на бэкап не найдена. Сформируйте архив заново.' });
    }
    if (ticket.status === 'building') {
      return res.status(409).json({ error: 'Архив ещё формируется, попробуйте позже' });
    }
    if (ticket.status === 'error') {
      return res.status(500).json({ error: 'Не удалось сформировать архив' + (ticket.error ? `: ${ticket.error}` : '') });
    }
    if (!ticket.pinned && new Date(ticket.expires_at).getTime() <= Date.now()) {
      await deleteBackupTicket(pool, token);
      return res.status(404).json({ error: 'Ссылка на бэкап устарела. Сформируйте архив заново.' });
    }
    if (!fs.existsSync(ticket.file)) {
      if (!ticket.pinned) await deleteBackupTicket(pool, token);
      return res.status(410).json({ error: 'Файл бэкапа больше недоступен. Сформируйте архив заново.' });
    }
    sendBackupArchive(res, ticket);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/backup', requireAdmin, async (req, res) => {
  try {
    const archive = await buildBackupArchive();
    await logAudit(req, 'backup.download', { size: archive.size, counts: archive.counts });
    await pushNotification({
      type: 'backup.create',
      title: 'Создан архив бэкапа',
      body: `${archive.name} · ${(archive.size / 1024 / 1024).toFixed(1)} МБ`,
      link: 'settings.html#sec-backup',
      adminOnly: true,
    });
    sendBackupArchive(res, archive);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

sweepBackupStorage(pool);
setInterval(() => { pruneBackupTickets(pool); sweepBackupStorage(pool); }, 60 * 1000).unref();

function cleanupUpload(req) {
  removeTempDir(req?.file?.destination || req?._uploadDir);
}

function peekGunzip(filePath, n) {
  return new Promise((resolve) => {
    const src = fs.createReadStream(filePath);
    const gunz = zlib.createGunzip();
    const bufs = [];
    let total = 0;
    let done = false;
    gunz.on('data', (c) => {
      if (done) return;
      const need = n - total;
      bufs.push(c.length > need ? c.subarray(0, need) : c);
      total += Math.min(c.length, need);
      if (total >= n) {
        done = true;
        src.destroy();
        gunz.destroy();
      }
    });
    gunz.on('error', () => resolve(done ? Buffer.concat(bufs) : null));
    gunz.on('close', () => resolve(Buffer.concat(bufs)));
    src.on('error', () => {
      gunz.destroy();
      resolve(null);
    });
    src.pipe(gunz);
  });
}

app.post('/api/restore', requireAdmin, backupUploadGuard, uploadBackup.single('backup'), async (req, res) => {
  if (!req.file) {
    cleanupUpload(req);
    return res.status(400).json({ error: 'backup file required' });
  }
  res.on('finish', () => {
    cleanupUpload(req);
    removeTempDir(req._restoreStaging);
  });
  let data;
  let legacyPhotos = [];
  let staging;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'wido-rst-'));
    req._restoreStaging = staging;
    const head = await peekGunzip(req.file.path, 8);
    if (head && head[0] === 0x7b) {
      const buf = await fs.promises.readFile(req.file.path);
      const gunz = await gunzipAsync(buf);
      data = JSON.parse(gunz.toString('utf8'));
      legacyPhotos = data.photos || [];
    } else {
      assertRestoreSpace(staging, req.file.size);
      await tar.x({ file: req.file.path, cwd: staging, filter: tarEntryFilter(staging) });
      if (!fs.existsSync(path.join(staging, 'data.json')) && fs.existsSync(path.join(staging, 'db.sql.gz'))) {
        removeTempDir(staging);
        cleanupUpload(req);
        return res.status(400).json({ error: 'Это архив скрипта scripts/backup.sh (db.sql.gz + _uploads) — восстанавливайте его через scripts/restore.sh. Для веб-восстановления скачайте архив в Настройках админки.' });
      }
      if (!fs.existsSync(path.join(staging, 'data.json'))) {
        removeTempDir(staging);
        cleanupUpload(req);
        return res.status(400).json({ error: 'В архиве нет data.json — это не архив веб-бэкапа из админки.' });
      }
      data = JSON.parse(fs.readFileSync(path.join(staging, 'data.json'), 'utf8'));
    }
  } catch (e) {
    if (staging) removeTempDir(staging);
    cleanupUpload(req);
    console.error('Restore unpack failed:', e);
    if (e && e.code === 'RESTORE_NO_SPACE') {
      return res.status(507).json({ error: e.message + '. Освободите место на сервере и повторите восстановление.' });
    }
    if (isDiskFullError(e)) {
      return res.status(507).json({ error: 'Не хватает свободного места на сервере для распаковки архива. Освободите место и повторите восстановление.' });
    }
    return res.status(400).json({ error: 'Неверный файл бэкапа: архив повреждён или скачался не полностью' });
  }
  const formatVersion = Number(data && data.version);
  if (!isSupportedBackupVersion(data)) {
    removeTempDir(staging);
    cleanupUpload(req);
    return res.status(400).json({ error: 'Неверный формат бэкапа' });
  }
  let ndata;
  try {
    ndata = normalizeRestoreData(data);
  } catch (e) {
    removeTempDir(staging);
    cleanupUpload(req);
    return res.status(400).json({ error: 'Неверный формат бэкапа: ' + e.message });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (e) {
    removeTempDir(staging);
    cleanupUpload(req);
    console.error('Restore connect failed:', e);
    return res.status(503).json({ error: 'Не удалось подключиться к базе данных: ' + e.message });
  }
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM notification_reads');
    await client.query('DELETE FROM notifications');
    await client.query('DELETE FROM banned_ips');
    await client.query('DELETE FROM chat_attachments');
    await client.query('DELETE FROM chat_messages');
    await client.query('DELETE FROM chat_threads');
    await client.query('DELETE FROM short_messages');
    await client.query('DELETE FROM farewell_messages');
    await client.query('DELETE FROM student_work_marks');
    await client.query('DELETE FROM project_files');
    await client.query('DELETE FROM lesson_report_versions');
    await client.query('DELETE FROM feedback_versions');
    await client.query('DELETE FROM lesson_reports');
    await client.query('DELETE FROM feedbacks');
    await client.query('DELETE FROM entries');
    await client.query('DELETE FROM modules');
    await client.query('DELETE FROM student_achievements');
    await client.query('DELETE FROM students');
    await client.query('DELETE FROM share_links');
    await client.query('DELETE FROM groups');
    await client.query('DELETE FROM user_branches');
    await client.query('DELETE FROM sessions');
    await client.query('DELETE FROM api_keys');
    await client.query('DELETE FROM broken_images');
    await client.query('DELETE FROM audit_log');
    await client.query('DELETE FROM user_settings');
    await client.query('DELETE FROM user_notes');
    await client.query('DELETE FROM calendar_events');
    await client.query('DELETE FROM calendar_action_log');
    await client.query('DELETE FROM bookmarks');
    await client.query('DELETE FROM achievement_types');
    await client.query('DELETE FROM photo_faces');
    await client.query('DELETE FROM student_face_refs');
    await client.query('DELETE FROM doc_images');
    await client.query('DELETE FROM doc_files');
    await client.query('DELETE FROM doc_articles');
    await client.query('DELETE FROM doc_sections');
    await client.query('DELETE FROM sidebar_items');
    await client.query('DELETE FROM digest_images');
    await client.query('DELETE FROM quiz_attempt_answers');
    await client.query('DELETE FROM quiz_attempts');
    await client.query('DELETE FROM quiz_assets');
    await client.query('DELETE FROM quiz_options');
    await client.query('DELETE FROM quiz_questions');
    await client.query('DELETE FROM quizzes');
    await client.query('DELETE FROM quiz_grade_ranges');
    await client.query('DELETE FROM quiz_grade_scales');
    await client.query('DELETE FROM users');
    await client.query('DELETE FROM branches');
    for (const x of ndata.branches) {
      await client.query(
        'INSERT INTO branches (id, name, address, phone, color, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [x.id, x.name, x.address, x.phone, normalizeUserColor(x.color, DEFAULT_USER_COLOR), x.created_at]
      );
    }
    for (const x of ndata.users) {
      await client.query(
        'INSERT INTO users (id, username, password_hash, name, avatar, color, role, is_active, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [x.id, x.username, x.password_hash, x.name, x.avatar, normalizeUserColor(x.color, DEFAULT_USER_COLOR), x.role, x.is_active, x.created_at]
      );
    }
    for (const x of (ndata.user_settings || [])) {
      const okUser = (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      if (!okUser) continue;
      await client.query(
        'INSERT INTO user_settings (user_id, key, value, updated_at) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
        [x.user_id, x.key, x.value, x.updated_at || null]
      );
    }
    for (const x of (ndata.user_notes || [])) {
      const okUser = (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      if (!okUser) continue;
      await client.query(
        'INSERT INTO user_notes (id, user_id, title, note, tags, color, sort_order, ai_status, created_at, updated_at, deleted_at, purge_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [x.id, x.user_id, x.title, x.note, x.tags, x.color, x.sort_order, x.ai_status || 'none', x.created_at || null, x.updated_at || null, x.deleted_at || null, x.purge_at || null]
      );
    }
    for (const x of (ndata.bookmarks || [])) {
      await client.query(
        'INSERT INTO bookmarks (id, title, url, description, photo_path, image_mode, open_new_tab, is_active, sort_order, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [x.id, x.title, x.url, x.description, x.photo_path || null, x.image_mode === 'cover' ? 'cover' : 'logo', x.open_new_tab !== false, x.is_active !== false, x.sort_order, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.calendar_events || [])) {
      const okUser = (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      if (!okUser) continue;
      await client.query(
        'INSERT INTO calendar_events (id, user_id, is_common, title, notes, location, color, starts_at, ends_at, all_day, repeat_rule, repeat_until, reminder_minutes, created_at, updated_at, deleted_at, purge_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)',
        [x.id, x.user_id, x.is_common === true, x.title, x.notes, x.location, x.color, x.starts_at, x.ends_at, x.all_day === true, x.repeat_rule, x.repeat_until || null, x.reminder_minutes || [], x.created_at || null, x.updated_at || null, x.deleted_at || null, x.purge_at || null]
      );
    }
    for (const x of (ndata.calendar_action_log || [])) {
      const okUser = x.user_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      if (!okUser) continue;
      await client.query(
        'INSERT INTO calendar_action_log (id, event_ids, user_id, user_name, action, title, before_state, after_state, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)',
        [x.id, x.event_ids || [], x.user_id || null, x.user_name || '', x.action, x.title || '',
          JSON.stringify(Array.isArray(x.before_state) ? x.before_state : []),
          JSON.stringify(Array.isArray(x.after_state) ? x.after_state : []), x.created_at || null]
      );
    }
    for (const x of (ndata.achievement_types || [])) {
      await client.query(
        'INSERT INTO achievement_types (id, name, sort_order, is_active, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [x.id, x.name, x.sort_order, x.is_active !== false, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.doc_sections || [])) {
      await client.query(
        'INSERT INTO doc_sections (id, parent_id, title, sort_order, tutor_edit, is_public, created_at, updated_at) VALUES ($1, NULL, $2, $3, $4, $5, $6, $7)',
        [x.id, x.title, x.sort_order, x.tutor_edit === true, x.is_public === true, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.doc_sections || [])) {
      if (x.parent_id == null) continue;
      await client.query('UPDATE doc_sections SET parent_id = $1 WHERE id = $2', [x.parent_id, x.id]);
    }
    for (const x of (ndata.sidebar_items || [])) {
      await client.query(
        'INSERT INTO sidebar_items (id, kind, page, label, icon, section, sort_order, tutor_visible, enabled, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [x.id, x.kind || 'item', x.page, x.label, x.icon, x.section, x.sort_order, x.tutor_visible, x.enabled, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.doc_articles || [])) {
      await client.query(
        `INSERT INTO doc_articles (id, section_id, slug, title, body, sort_order, is_published, is_public, author_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT id FROM users WHERE id = $9), $10, $11)`,
        [x.id, x.section_id, x.slug, x.title, x.body, x.sort_order, x.is_published !== false, x.is_public === true, x.author_id, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.doc_images || [])) {
      await client.query(
        'INSERT INTO doc_images (id, article_id, path, caption, uploaded_by, created_at) VALUES ($1, (SELECT id FROM doc_articles WHERE id = $2), $3, $4, (SELECT id FROM users WHERE id = $5), $6)',
        [x.id, x.article_id, x.path, x.caption || null, x.uploaded_by, x.created_at || null]
      );
    }
    for (const x of (ndata.doc_files || [])) {
      await client.query(
        'INSERT INTO doc_files (id, article_id, name, path, size_bytes, mime, uploaded_by, created_at) VALUES ($1, (SELECT id FROM doc_articles WHERE id = $2), $3, $4, $5, $6, (SELECT id FROM users WHERE id = $7), $8)',
        [x.id, x.article_id, x.name, x.path, x.size_bytes, x.mime, x.uploaded_by, x.created_at || null]
      );
    }
    for (const x of (ndata.digests || [])) {
      await client.query(
        'INSERT INTO digests (id, title, body, author_id, is_pinned, preview_path, post_at, hide_at, created_at, updated_at, deleted_at) VALUES ($1, $2, $3, (SELECT id FROM users WHERE id = $4), $5, $6, $7, $8, $9, $10, $11)',
        [x.id, x.title, x.body, x.author_id, x.is_pinned !== false, x.preview_path, x.post_at || null, x.hide_at || null, x.created_at || null, x.updated_at || null, x.deleted_at || null]
      );
    }
    for (const x of (ndata.digest_images || [])) {
      await client.query(
        'INSERT INTO digest_images (id, digest_id, path, name, size, created_at) VALUES ($1, (SELECT id FROM digests WHERE id = $2), $3, $4, $5, $6)',
        [x.id, x.digest_id, x.path, x.name || '', x.size || 0, x.created_at || null]
      );
    }
    for (const x of (ndata.quiz_grade_scales || [])) {
      await client.query(
        'INSERT INTO quiz_grade_scales (id, name, description, sort_order, is_shared, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,(SELECT id FROM users WHERE id = $6),$7,$8)',
        [x.id, x.name, x.description, x.sort_order, x.is_shared === true, x.created_by, x.created_at || null, x.updated_at || null]
      );
    }
    const restoredScaleIds = new Set((ndata.quiz_grade_scales || []).map(x => x.id));
    for (const x of (ndata.quiz_grade_ranges || [])) {
      if (!restoredScaleIds.has(x.scale_id)) continue;
      await client.query(
        'INSERT INTO quiz_grade_ranges (id, scale_id, min_score, max_score, label, image_path, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [x.id, x.scale_id, x.min_score, x.max_score, x.label, x.image_path, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of (ndata.quizzes || [])) {
      await client.query(
        'INSERT INTO quizzes (id, title, description, kind, is_published, shuffle_questions, shuffle_options, show_results, max_attempts, time_limit_min, pass_percent, cover_path, allow_anonymous, author_id, created_at, updated_at, deleted_at, purge_at, show_answers, grade_scale_id, access_code, retry_cooldown_min, stats_public, public_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,(SELECT id FROM users WHERE id = $14),$15,$16,$17,$18,$19,(SELECT id FROM quiz_grade_scales WHERE id = $20),$21,$22,$23,$24)',
        [x.id, x.title, x.description, x.kind, x.is_published === true, x.shuffle_questions === true,
          x.shuffle_options === true, x.show_results !== false, x.max_attempts, x.time_limit_min,
          x.pass_percent, x.cover_path, x.allow_anonymous === true, x.author_id,
          x.created_at || null, x.updated_at || null,
          x.deleted_at || null, x.purge_at || null,
          x.show_answers !== false, x.grade_scale_id, x.access_code || null, x.retry_cooldown_min || 0,
          x.stats_public === true, x.public_token]
      );
    }
    const restoredQuizIds = new Set((ndata.quizzes || []).map(x => x.id));
    for (const x of (ndata.quiz_questions || [])) {
      if (!restoredQuizIds.has(x.quiz_id)) continue;
      await client.query(
        'INSERT INTO quiz_questions (id, quiz_id, sort_order, kind, text, description, weight, partial_credit, required, text_match, accepted_answers, min_length, options_inline, no_shuffle, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],$12,$13,$14,$15,$16)',
        [x.id, x.quiz_id, x.sort_order, x.kind, x.text, x.description, x.weight,
          x.partial_credit === true, x.required !== false, x.text_match,
          Array.isArray(x.accepted_answers) ? x.accepted_answers : [],
          x.min_length || 0, x.options_inline === true, x.no_shuffle === true,
          x.created_at || null, x.updated_at || null]
      );
    }
    const restoredQuestionIds = new Set((ndata.quiz_questions || [])
      .filter(x => restoredQuizIds.has(x.quiz_id)).map(x => x.id));
    for (const x of (ndata.quiz_options || [])) {
      if (!restoredQuestionIds.has(x.question_id)) continue;
      await client.query(
        'INSERT INTO quiz_options (id, question_id, sort_order, text, description, is_correct, weight, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [x.id, x.question_id, x.sort_order, x.text, x.description, x.is_correct === true, x.weight,
          x.created_at || null, x.updated_at || null]
      );
    }
    const restoredOptionIds = new Set((ndata.quiz_options || [])
      .filter(x => restoredQuestionIds.has(x.question_id)).map(x => x.id));
    for (const x of (ndata.quiz_assets || [])) {
      const quizOk = x.quiz_id != null && restoredQuizIds.has(x.quiz_id);
      const questionOk = x.question_id != null && restoredQuestionIds.has(x.question_id);
      const optionOk = x.option_id != null && restoredOptionIds.has(x.option_id);
      if (!quizOk && !questionOk && !optionOk) continue;
      await client.query(
        'INSERT INTO quiz_assets (id, quiz_id, question_id, option_id, kind, path, original_name, mime, size_bytes, caption, sort_order, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,(SELECT id FROM users WHERE id = $12),$13)',
        [x.id, quizOk ? x.quiz_id : null, questionOk ? x.question_id : null, optionOk ? x.option_id : null,
          x.kind, x.path, x.original_name, x.mime, x.size_bytes, x.caption, x.sort_order,
          x.created_by, x.created_at || null]
      );
    }
    const restoredAttemptIds = new Set();
    for (const x of (ndata.quiz_attempts || [])) {
      if (!restoredQuizIds.has(x.quiz_id)) continue;
      const ins = await client.query(
        'INSERT INTO quiz_attempts (id, quiz_id, user_id, status, score, max_score, percent, passed, guest_name, started_at, finished_at) VALUES ($1,$2,(SELECT id FROM users WHERE id = $3),$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
        [x.id, x.quiz_id, x.user_id, x.status, x.score, x.max_score, x.percent, x.passed,
          x.guest_name || null, x.started_at || null, x.finished_at || null]
      );
      if (ins.rowCount) restoredAttemptIds.add(x.id);
    }
    for (const x of (ndata.quiz_attempt_answers || [])) {
      if (!restoredAttemptIds.has(x.attempt_id)) continue;
      const questionOk = x.question_id != null && restoredQuestionIds.has(x.question_id);
      await client.query(
        'INSERT INTO quiz_attempt_answers (id, attempt_id, question_id, question_text, option_ids, answer_snapshot, text_answer, answer_id, is_correct, score, max_score) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)',
        [x.id, x.attempt_id, questionOk ? x.question_id : null, x.question_text, x.option_ids,
          JSON.stringify(x.answer_snapshot || {}), x.text_answer, x.answer_id || null, x.is_correct, x.score, x.max_score]
      );
    }
    for (const x of ndata.user_branches) {
      await client.query(
        'INSERT INTO user_branches (user_id, branch_id) VALUES ($1,$2)',
        [x.user_id, x.branch_id]
      );
    }
    for (const x of ndata.groups) {
      await client.query(
        'INSERT INTO groups (id, name, created_at, day_of_week, time_start, time_end, branch_id, tutor_id, cover_path, deleted_at, purge_at, hidden) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [x.id, x.name, x.created_at, x.day_of_week, x.time_start, x.time_end, x.branch_id, x.tutor_id, x.cover_path, x.deleted_at || null, x.purge_at || null, !!x.hidden]
      );
    }
    for (const x of ndata.share_links) {
      await client.query(
        'INSERT INTO share_links (id, token, name, group_id, student_name, date_from, date_to, show_student_names, expires_at, access_password_hash, message, link_url, show_student_message, show_entry_date, show_group_photos, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',
        [x.id, x.token, x.name, x.group_id, x.student_name, x.date_from, x.date_to, x.show_student_names, x.expires_at, x.access_password_hash, x.message, x.link_url, x.show_student_message, x.show_entry_date, x.show_group_photos, x.created_at]
      );
    }
    for (const x of ndata.students) {
      await client.query(
        'INSERT INTO students (id, name, created_at, group_id, photo_path, profile, status, deleted_at, purge_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [x.id, x.name, x.created_at, x.group_id, x.photo_path, x.profile ? JSON.stringify(x.profile) : null, x.status || 'active', x.deleted_at, x.purge_at]
      );
    }
    for (const x of (ndata.student_face_refs || [])) {
      const ex = await client.query('SELECT 1 FROM students WHERE id = $1', [x.student_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO student_face_refs (id, student_id, photo_path, embedding, det_score, created_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6)',
        [x.id, x.student_id, x.photo_path, JSON.stringify(x.embedding || []), x.det_score || 0, x.created_at || null]
      );
    }
    for (const x of (ndata.student_achievements || [])) {
      const ex = await client.query('SELECT 1 FROM students WHERE id = $1', [x.student_id]);
      if (!ex.rowCount) continue;
      await client.query(
        `INSERT INTO student_achievements (id, student_id, type_name, value, achieved_at, note, author_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,(SELECT id FROM users WHERE id = $7),$8,$9)`,
        [x.id, x.student_id, x.type_name, x.value, x.achieved_at || null, x.note, x.author_id, x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of ndata.modules) {
      await client.query(
        'INSERT INTO modules (id, name, lessons_count, is_active, has_attachments, photo_path, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [x.id, x.name, x.lessons_count, x.is_active, x.has_attachments, x.photo_path, x.created_at]
      );
    }
    for (const x of ndata.entries) {
      await client.query(
        'INSERT INTO entries (id, student_name, group_id, module_id, description, description_original, description_ai, ai_status, ai_checked_at, ai_error, photo_path, photo_original_path, deleted_at, purge_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
        [x.id, x.student_name, x.group_id, x.module_id, x.description, x.description_original, x.description_ai, x.ai_status, x.ai_checked_at, x.ai_error, x.photo_path, x.photo_original_path, x.deleted_at, x.purge_at || null, x.created_at]
      );
    }
    for (const x of ndata.lesson_reports) {
      const ex = await client.query('SELECT 1 FROM groups WHERE id = $1', [x.group_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO lesson_reports (id, group_id, lesson_date, lesson_time, topic, text, text_original, text_ai, ai_status, ai_checked_at, ai_error, author_id, branch_id, created_at, updated_at) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
        [x.id, x.group_id, x.lesson_date, x.lesson_time, x.topic, x.text, x.text_original, x.text_ai, x.ai_status || 'none', x.ai_checked_at, x.ai_error, x.author_id, x.branch_id, x.created_at, x.updated_at]
      );
    }
    for (const x of ndata.lesson_report_versions) {
      const ex = await client.query('SELECT 1 FROM lesson_reports WHERE id = $1', [x.lesson_report_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO lesson_report_versions (id, lesson_report_id, text, source, author_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [x.id, x.lesson_report_id, x.text, x.source || 'manual', x.author_id, x.created_at]
      );
    }
    for (const x of ndata.project_files) {
      await client.query(
        'INSERT INTO project_files (id, entry_id, token, path, name, detached_at, created_at, size) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [x.id, x.entry_id, x.token, x.path, x.name, x.detached_at, x.created_at, x.size]
      );
    }
    for (const x of ndata.group_photos) {
      await client.query(
        'INSERT INTO group_photos (id, group_id, photo_path, photo_original_path, caption, taken_at, sort_order, face_scanned_at, face_img_width, face_img_height, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [x.id, x.group_id, x.photo_path, x.photo_original_path || null, x.caption, x.taken_at, x.sort_order, x.face_scanned_at || null, x.face_img_width || null, x.face_img_height || null, x.created_at]
      );
    }
    for (const x of ndata.entry_photos) {
      await client.query(
        'INSERT INTO entry_photos (id, entry_id, photo_path, caption, sort_order, face_scanned_at, face_img_width, face_img_height, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [x.id, x.entry_id, x.photo_path, x.caption, x.sort_order, x.face_scanned_at || null, x.face_img_width || null, x.face_img_height || null, x.created_at]
      );
    }
    for (const x of ndata.photo_jobs) {
      let ok = false;
      if (x.group_photo_id) {
        const gpx = await client.query('SELECT 1 FROM group_photos WHERE id = $1', [x.group_photo_id]);
        ok = !!gpx.rowCount;
      } else if (x.entry_id) {
        const ex = await client.query('SELECT 1 FROM entries WHERE id = $1', [x.entry_id]);
        ok = !!ex.rowCount;
      }
      if (!ok) continue;
      await client.query(
        'INSERT INTO photo_jobs (id, entry_id, group_photo_id, action, params, before_path, after_path, status, applied, attempts, error, created_at, finished_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
        [x.id, x.entry_id || null, x.group_photo_id || null, x.action, x.params, x.before_path, x.after_path, x.status, x.applied, x.attempts, x.error, x.created_at, x.finished_at]
      );
    }
    for (const x of (ndata.photo_faces || [])) {
      const tbl = x.source_type === 'entry' ? 'entry_photos' : 'group_photos';
      const ex = await client.query(`SELECT 1 FROM ${tbl} WHERE id = $1`, [x.source_id]);
      if (!ex.rowCount) continue;
      if (x.student_id != null) {
        const st = await client.query('SELECT 1 FROM students WHERE id = $1', [x.student_id]);
        if (!st.rowCount) continue;
      }
      if (x.best_student_id != null) {
        const bs = await client.query('SELECT 1 FROM students WHERE id = $1', [x.best_student_id]);
        if (!bs.rowCount) continue;
      }
      await client.query(
        `INSERT INTO photo_faces (id, source_type, source_id, photo_path, bbox, embedding, det_score, student_id, confidence, best_student_id, best_score, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13)`,
        [x.id, x.source_type, x.source_id, x.photo_path, JSON.stringify(x.bbox || {}), JSON.stringify(x.embedding || []),
          x.det_score || 0, x.student_id, x.confidence || 0, x.best_student_id || null, x.best_score || 0,
          x.created_at || null, x.updated_at || null]
      );
    }
    for (const x of ndata.student_photos) {
      const ex = await client.query('SELECT 1 FROM students WHERE id = $1', [x.student_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO student_photos (id, student_id, photo_path, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
        [x.id, x.student_id, x.photo_path, x.created_at]
      );
    }
    for (const x of ndata.notifications) {
      const okBranch = x.branch_id == null || (await client.query('SELECT 1 FROM branches WHERE id = $1', [x.branch_id])).rowCount;
      const okUser = x.user_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      await client.query(
        'INSERT INTO notifications (id, type, level, title, body, link, target, admin_only, branch_id, user_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [x.id, x.type, x.level, x.title, x.body, x.link, x.target, x.admin_only, okBranch ? x.branch_id : null, okUser ? x.user_id : null, x.created_at]
      );
    }
    for (const x of ndata.notification_reads) {
      const ex = await client.query('SELECT 1 FROM notifications WHERE id = $1', [x.notification_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO notification_reads (user_id, notification_id, read_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [x.user_id, x.notification_id, x.read_at]
      );
    }
    for (const x of ndata.chat_threads) {
      const ex = await client.query('SELECT 1 FROM users WHERE id = $1', [x.tutor_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO chat_threads (id, tutor_id, peer_id, last_message_at, last_message_text, tutor_unread, admin_unread, deleted_at, purge_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [x.id, x.tutor_id, x.peer_id || null, x.last_message_at, x.last_message_text, x.tutor_unread || 0, x.admin_unread || 0, x.deleted_at || null, x.purge_at || null, x.created_at]
      );
    }
    const restoredMsgIds = new Set();
    for (const x of ndata.chat_messages) {
      const ex = await client.query('SELECT 1 FROM chat_threads WHERE id = $1', [x.thread_id]);
      if (!ex.rowCount) continue;
      const eu = await client.query('SELECT 1 FROM users WHERE id = $1', [x.sender_id]);
      if (!eu.rowCount) continue;
      const replyTo = x.reply_to_id && restoredMsgIds.has(x.reply_to_id) ? x.reply_to_id : null;
      await client.query(
        'INSERT INTO chat_messages (id, thread_id, sender_id, body, edited_at, deleted_at, reply_to_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [x.id, x.thread_id, x.sender_id, x.body, x.edited_at, x.deleted_at, replyTo, x.created_at]
      );
      restoredMsgIds.add(x.id);
    }
    for (const x of ndata.chat_attachments) {
      const ex = await client.query('SELECT 1 FROM chat_messages WHERE id = $1', [x.message_id]);
      if (!ex.rowCount) continue;
      await client.query(
        'INSERT INTO chat_attachments (id, message_id, token, path, name, size, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [x.id, x.message_id, x.token, x.path, x.name, x.size || 0, x.created_at]
      );
    }
    for (const x of ndata.short_messages) {
      const okUser = x.author_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.author_id])).rowCount;
      await client.query(
        'INSERT INTO short_messages (id, resident, lesson_date, topic, message, used, used_at, author_id, deleted_at, purge_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [x.id, x.resident, x.lesson_date, x.topic, x.message, x.used, x.used_at, okUser ? x.author_id : null, x.deleted_at, x.purge_at, x.created_at, x.updated_at]
      );
    }
    for (const x of (ndata.student_work_marks || [])) {
      const okStudent = (await client.query('SELECT 1 FROM students WHERE id = $1', [x.student_id])).rowCount;
      const okShort = (await client.query('SELECT 1 FROM short_messages WHERE id = $1', [x.short_message_id])).rowCount;
      const okUser = x.author_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.author_id])).rowCount;
      if (!okStudent || !okShort || !okUser) continue;
      const okGroup = x.group_id == null || (await client.query('SELECT 1 FROM groups WHERE id = $1', [x.group_id])).rowCount;
      await client.query(
        'INSERT INTO student_work_marks (id, student_id, group_id, author_id, short_message_id, delta, created_at) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, now()))',
        [x.id, x.student_id, okGroup ? x.group_id : null, okUser ? x.author_id : null, x.short_message_id, x.delta, x.created_at]
      );
    }
    for (const x of (ndata.feedbacks || [])) {
      const okGroup = x.group_id == null || (await client.query('SELECT 1 FROM groups WHERE id = $1', [x.group_id])).rowCount;
      const okUser = x.author_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.author_id])).rowCount;
      const okBranch = x.branch_id == null || (await client.query('SELECT 1 FROM branches WHERE id = $1', [x.branch_id])).rowCount;
      await client.query(
        'INSERT INTO feedbacks (id, feedback_date, group_id, resident, topic, past_review, short_message_ids, text, ai_status, ai_checked_at, ai_error, ai_profile, ai_prompt, ai_model, ai_duration_ms, sent_at, author_id, branch_id, deleted_at, purge_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)',
        [x.id, x.feedback_date, okGroup ? x.group_id : null, x.resident, x.topic, x.past_review, Array.isArray(x.short_message_ids) ? x.short_message_ids : [], x.text || '', x.ai_status || 'none', x.ai_checked_at, x.ai_error, x.ai_profile, x.ai_prompt, x.ai_model, x.ai_duration_ms, x.sent_at, okUser ? x.author_id : null, okBranch ? x.branch_id : null, x.deleted_at, x.purge_at, x.created_at, x.updated_at]
      );
    }
    for (const x of (ndata.feedback_versions || [])) {
      const okFb = (await client.query('SELECT 1 FROM feedbacks WHERE id = $1', [x.feedback_id])).rowCount;
      const okUser = x.author_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.author_id])).rowCount;
      if (!okFb) continue;
      await client.query(
        'INSERT INTO feedback_versions (id, feedback_id, text, source, author_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [x.id, okFb ? x.feedback_id : null, x.text || '', x.source || 'manual', okUser ? x.author_id : null, x.created_at]
      );
    }
    for (const x of (ndata.farewell_messages || [])) {
      const okUser = x.author_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.author_id])).rowCount;
      const okTpl = x.template_id == null || x.template_id === x.id || (await client.query('SELECT 1 FROM farewell_messages WHERE id = $1', [x.template_id])).rowCount;
      await client.query(
        'INSERT INTO farewell_messages (id, resident, topic, message_date, source_feedback_ids, template_id, template_text, prompt, ai_profile, ai_status, text, ai_error, ai_prompt, ai_model, ai_duration_ms, author_id, sent_at, deleted_at, purge_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,COALESCE($20, now()),COALESCE($21, now()))',
        [x.id, x.resident, x.topic, x.message_date, Array.isArray(x.source_feedback_ids) ? x.source_feedback_ids : [], okTpl ? x.template_id : null, x.template_text, x.prompt, x.ai_profile, x.ai_status || 'pending', x.text, x.ai_error, x.ai_prompt, x.ai_model, x.ai_duration_ms, okUser ? x.author_id : null, x.sent_at, x.deleted_at, x.purge_at, x.created_at, x.updated_at]
      );
    }
    for (const x of ndata.audit_log) {
      const okUser = x.user_id == null || (await client.query('SELECT 1 FROM users WHERE id = $1', [x.user_id])).rowCount;
      await client.query(
        'INSERT INTO audit_log (id, user_id, action, target, ip, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [x.id, okUser ? x.user_id : null, x.action, x.target, x.ip, x.created_at]
      );
    }
    for (const x of ndata.banned_ips) {
      await client.query(
        'INSERT INTO banned_ips (ip, reason, banned_until, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, banned_until = EXCLUDED.banned_until',
        [x.ip, x.reason, x.banned_until, x.created_at]
      );
    }
    for (const [k, v] of Object.entries(ndata.settings)) {
      await client.query(
        'INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        [k, String(v ?? '')]
      );
    }
    for (const tbl of BACKUP_SEQUENCE_TABLES) {
      const r = await client.query('SELECT COALESCE(MAX(id), 1) AS m FROM ' + tbl);
      try {
        await client.query('SELECT setval(pg_get_serial_sequence($1, $2), $3)', [tbl, 'id', r.rows[0].m]);
      } catch (e) {}
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    removeTempDir(staging);
    cleanupUpload(req);
    console.error('Restore failed:', e);
    if (isDiskFullError(e)) {
      return res.status(507).json({ error: 'Не хватает свободного места для записи данных (база данных или диск сервера). Освободите место и повторите восстановление.' });
    }
    return res.status(500).json({ error: 'Ошибка восстановления: ' + e.message });
  } finally {
    client.release();
  }
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    if (legacyPhotos.length) {
      for (const p of legacyPhotos) {
        if (!p.path || !SAFE_NAME.test(p.path)) continue;
        await storage.put(p.path, Buffer.from(p.data, 'base64'));
      }
    } else {
      await storage.uploadTree(path.join(staging, 'uploads'));
    }
  } catch (e) {
    removeTempDir(staging);
    cleanupUpload(req);
    console.error('Restore files failed:', e);
    const reason = isDiskFullError(e)
      ? 'на сервере закончилось свободное место'
      : e.message;
    return res.status(500).json({
      error: `Данные в базе восстановлены, но файлы из архива загрузить не удалось: ${reason}. Устраните причину и повторите восстановление тем же архивом.`,
      data_restored: true,
    });
  }
  removeTempDir(staging);
  cleanupUpload(req);
  try {
    await sweepOrphanedUploads().catch(err => console.error('Upload sweep:', err));
    await backfillProjectFileSizes(pool, storage).catch(err => console.error('Project file sizes:', err));
    await loadBans().catch(err => console.error('Bans reload:', err));
    await ensureFirstAdmin().catch(err => console.error('First admin:', err));
    await logAudit(req, 'backup.restore', { format_version: formatVersion });
    await pushNotification({
      type: 'backup.restore',
      title: 'Восстановление из бэкапа завершено',
      body: `Данные заменены архивом · пользователь ${req.user.username}`,
      link: 'settings.html',
      adminOnly: true,
    });
  } catch (e) {
    console.error('Restore post-processing failed:', e);
  }
  invalidateAll();
  res.json({ ok: true, format_version: formatVersion, restored: restoredCounts(ndata) });
});

app.use('/api/restore', (err, req, res, next) => {
  cleanupUpload(req);
  if (isDiskFullError(err)) {
    return res.status(507).json({ error: 'Не хватает свободного места на сервере для загрузки архива. Освободите место и повторите восстановление.' });
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: backupTooLargeError() });
    }
    return res.status(400).json({ error: 'Не удалось загрузить архив: ' + err.message });
  }
  if (err && /Not allowed extension/i.test(err.message || '')) {
    return res.status(400).json({ error: 'Неверный тип файла: нужен архив .tar.gz, .tgz или .gz' });
  }
  console.error('Restore upload failed:', err);
  next(err);
});

// --- Share links ---
function normDates(o) {
  if (o && o.date_from) o.date_from = o.date_from instanceof Date ? o.date_from.toISOString().slice(0, 10) : String(o.date_from).slice(0, 10);
  if (o && o.date_to) o.date_to = o.date_to instanceof Date ? o.date_to.toISOString().slice(0, 10) : String(o.date_to).slice(0, 10);
  return o;
}

function parseShareMessage(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 2000) throw new Error('Сообщение слишком длинное (макс. 2000 символов)');
  return s || null;
}

function parseShareLinkUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  if (s.length > 500) throw new Error('Ссылка слишком длинная (макс. 500 символов)');
  let u;
  try { u = new URL(s); } catch { throw new Error('Некорректная ссылка'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Ссылка должна начинаться с http:// или https://');
  return s;
}

app.get('/api/links', requireAuth, async (req, res) => {
  const s = branchScope(req.user);
  let where = '';
  const params = [];
  if (!s.admin) {
    if (s.ids.length) {
      const ph = s.ids.map(id => `$${params.push(id)}`).join(',');
      where = `WHERE l.group_id IN (${ph})`;
    } else {
      where = `WHERE l.group_id IS NULL AND 1 = 0`;
    }
  }
  const limit = optInt(req.query.limit, 1, 200);
  const offset = optInt(req.query.offset, 0, Infinity) || 0;
  if (limit != null) {
    params.push(limit);
    params.push(offset);
    const { rows: totalRows } = await pool.query(
      `SELECT COUNT(*)::int AS total FROM share_links l
       LEFT JOIN groups g ON g.id = l.group_id ${where}`,
      params.slice(0, params.length - 2)
    );
    const { rows } = await pool.query(
      `SELECT l.*, g.name AS group_name FROM share_links l
       LEFT JOIN groups g ON g.id = l.group_id ${where} ORDER BY l.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    rows.forEach(normDates);
    return res.json({ items: rows, total: totalRows[0].total });
  }
  const { rows } = await pool.query(
    `SELECT l.*, g.name AS group_name FROM share_links l
     LEFT JOIN groups g ON g.id = l.group_id ${where} ORDER BY l.created_at DESC`,
    params
  );
  rows.forEach(normDates);
  res.json(rows);
});

app.post('/api/links', requireAuth, async (req, res) => {
  const { name, group_id, student_name, date_from, date_to, expires_at, access_password } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  let message, linkUrl;
  try {
    message = parseShareMessage(req.body.message);
    linkUrl = parseShareLinkUrl(req.body.link_url);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (req.user.role !== 'admin' && group_id && !(await groupBelongsToBranches(req.user, group_id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const token = crypto.randomBytes(20).toString('hex');
  let passwordHash = null;
  if (access_password && access_password.trim()) {
    passwordHash = await bcrypt.hash(access_password.trim(), 10);
  }
  let expiresAt = null;
  if (expires_at) {
    const parsed = new Date(expires_at);
    if (isNaN(parsed.getTime())) {
      return res.status(400).json({ error: 'Неверный формат даты истечения' });
    }
    expiresAt = parsed.toISOString();
  } else {
    // Default 7 days from now
    const defaultExp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    expiresAt = defaultExp.toISOString();
  }
  const { rows } = await pool.query(
    `INSERT INTO share_links (token, name, group_id, student_name, date_from, date_to, show_student_names, expires_at, access_password_hash, message, link_url, show_student_message, show_entry_date, show_group_photos)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [token, name.trim(), group_id || null, student_name || null, date_from || null, date_to || null, req.body.show_student_names == null ? null : !!req.body.show_student_names, expiresAt, passwordHash, message, linkUrl, req.body.show_student_message == null ? null : !!req.body.show_student_message, req.body.show_entry_date == null ? null : !!req.body.show_entry_date, req.body.show_group_photos == null ? null : !!req.body.show_group_photos]
  );
  await logAudit(req, 'link.create', { id: rows[0].id, name: name.trim() });
  invalidateShare();
  res.status(201).json(normDates(rows[0]));
});

app.put('/api/links/:id', requireAuth, async (req, res) => {
  const { name, group_id, student_name, date_from, date_to, expires_at, access_password } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  let message, linkUrl;
  try {
    message = parseShareMessage(req.body.message);
    linkUrl = parseShareLinkUrl(req.body.link_url);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (req.user.role !== 'admin') {
    const { rows: lr } = await pool.query('SELECT group_id FROM share_links WHERE id = $1', [req.params.id]);
    if (!lr.length) return res.status(404).json({ error: 'Не найдено' });
    const curGid = lr[0].group_id;
    if (curGid && !(await groupBelongsToBranches(req.user, curGid))) {
      return res.status(403).json({ error: 'Нет доступа к этой ссылке' });
    }
    if (group_id && !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
  }
  let passwordHash = undefined;
  if (access_password !== undefined) {
    if (access_password && access_password.trim()) {
      passwordHash = await bcrypt.hash(access_password.trim(), 10);
    } else {
      passwordHash = null; // Clear password if empty string sent
    }
  }
  let expiresAt = undefined;
  if (expires_at !== undefined) {
    if (expires_at) {
      const parsed = new Date(expires_at);
      if (isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'Неверный формат даты истечения' });
      }
      expiresAt = parsed.toISOString();
    } else {
      expiresAt = null; // Clear expiry if null sent
    }
  }
  const fields = ['name = $1', 'group_id = $2', 'student_name = $3', 'date_from = $4', 'date_to = $5', 'show_student_names = $6', 'message = $7', 'link_url = $8', 'show_student_message = $9', 'show_entry_date = $10', 'show_group_photos = $11'];
  const values = [name.trim(), group_id || null, student_name || null, date_from || null, date_to || null, req.body.show_student_names == null ? null : !!req.body.show_student_names, message, linkUrl, req.body.show_student_message == null ? null : !!req.body.show_student_message, req.body.show_entry_date == null ? null : !!req.body.show_entry_date, req.body.show_group_photos == null ? null : !!req.body.show_group_photos];
  let paramIdx = 12;
  if (passwordHash !== undefined) {
    fields.push(`access_password_hash = $${paramIdx++}`);
    values.push(passwordHash);
  }
  if (expiresAt !== undefined) {
    fields.push(`expires_at = $${paramIdx++}`);
    values.push(expiresAt);
  }
  values.push(req.params.id);
  const { rows } = await pool.query(
    `UPDATE share_links SET ${fields.join(', ')} WHERE id = $${paramIdx} RETURNING *`,
    values
  );
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'link.update', { id: req.params.id, name: name.trim() });
  invalidateShare();
  res.json(normDates(rows[0]));
});

app.delete('/api/links/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows: lr } = await pool.query('SELECT group_id FROM share_links WHERE id = $1', [req.params.id]);
    if (!lr.length) return res.status(404).json({ error: 'Не найдено' });
    if (lr[0].group_id && !(await groupBelongsToBranches(req.user, lr[0].group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой ссылке' });
    }
  }
  await pool.query('DELETE FROM share_links WHERE id = $1', [req.params.id]);
  await logAudit(req, 'link.delete', { id: req.params.id });
  invalidateShare();
  res.json({ ok: true });
});

app.get('/api/share/:token', fileLimiter, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT l.*, g.name AS group_name FROM share_links l
     LEFT JOIN groups g ON g.id = l.group_id WHERE l.token = $1`,
    [req.params.token]
  );
  if (!rows.length) return res.status(404).json({ error: 'Ссылка не найдена' });
  normDates(rows[0]);
  const l = rows[0];

  // Check expiry
  if (l.expires_at && new Date(l.expires_at) < new Date()) {
    return res.status(410).json({ error: 'Срок действия ссылки истёк' });
  }

  // Check password
  if (l.access_password_hash) {
    const providedPassword = req.headers['x-share-password'] || req.query.password;
    if (!providedPassword) {
      return res.status(401).json({ error: 'Требуется пароль', passwordRequired: true });
    }
    const valid = await bcrypt.compare(providedPassword, l.access_password_hash);
    if (!valid) {
      await recordFailure(req, 'share-password-bruteforce', 10, BAN_TTL_MS);
      return res.status(401).json({ error: 'Неверный пароль' });
    }
  }

  const payload = await cacheWrap('share:payload:' + req.params.token, SHARE_TTL_MS, async () => {
    const conditions = [];
    const params = [];
    if (l.group_id) { params.push(l.group_id); conditions.push(`e.group_id = $${params.length}`); }
    if (l.student_name) { params.push(l.student_name); conditions.push(`e.student_name = $${params.length}`); }
    if (l.date_from) { params.push(l.date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
    if (l.date_to) { params.push(l.date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
    conditions.push('e.deleted_at IS NULL');
    const where = conditions.length ? ' WHERE ' + bindTz(conditions.join(' AND '), params, await appTimezone()).sql : '';
    const { rows: entries } = await pool.query(
      `SELECT e.*, g.name AS group_name FROM entries e
       JOIN groups g ON g.id = e.group_id${where} ORDER BY e.created_at DESC`,
      params
    );
    let files = {};
    if (entries.length) {
      const fRes = await pool.query(
        'SELECT entry_id, token, name FROM project_files WHERE entry_id = ANY($1) ORDER BY id',
        [entries.map(r => r.id)]
      );
      fRes.rows.forEach(f => { (files[f.entry_id] = files[f.entry_id] || []).push({ token: f.token, name: f.name }); });
    }
    entries.forEach(r => { r.files = files[r.id] || []; });

    const showStudentNames = l.show_student_names != null ? l.show_student_names : (await getSetting('share_show_student_names', 'true')) !== 'false';

    if (!showStudentNames) {
      const nameMap = new Map();
      let counter = 1;
      entries.forEach(e => {
        if (!nameMap.has(e.student_name)) {
          nameMap.set(e.student_name, `Ученик ${counter++}`);
        }
        e.student_name = nameMap.get(e.student_name);
      });
    }

    let photos = [];
    if (l.group_id) {
      const pRes = await pool.query(
        `SELECT id, photo_path, caption, taken_at, created_at FROM group_photos
         WHERE group_id = $1 ORDER BY sort_order ASC, taken_at DESC NULLS LAST, created_at DESC LIMIT 12`,
        [l.group_id]
      );
      photos = pRes.rows.map(r => ({ id: r.id, photo_path: r.photo_path, caption: r.caption, taken_at: r.taken_at, created_at: r.created_at }));
    }
    return {
      name: l.name,
      group_name: l.group_name,
      student_name: l.student_name,
      group_id: l.group_id,
      date_from: l.date_from,
      date_to: l.date_to,
      message: l.message,
      link_url: l.link_url,
      created_at: l.created_at,
      expires_at: l.expires_at,
      show_student_names: showStudentNames,
      show_student_message: l.show_student_message != null ? l.show_student_message : (await getSetting('share_show_student_message', 'false')) === 'true',
      show_entry_date: l.show_entry_date != null ? l.show_entry_date : (await getSetting('share_show_entry_date', 'false')) === 'true',
      show_group_photos: l.show_group_photos != null ? l.show_group_photos : (await getSetting('share_show_group_photos', 'true')) !== 'false',
      entries,
      photos: (l.show_group_photos != null ? l.show_group_photos : (await getSetting('share_show_group_photos', 'true')) !== 'false') ? photos : [],
    };
  });
  res.json(payload);
});

app.get('/api/share/:shareToken/files/:fileToken', fileLimiter, async (req, res) => {
  const { shareToken, fileToken } = req.params;
  const { rows: shareRows } = await pool.query(
    `SELECT l.* FROM share_links l WHERE l.token = $1`, [shareToken]
  );
  if (!shareRows.length) return res.status(404).json({ error: 'Ссылка не найдена' });
  const l = shareRows[0];
  if (l.expires_at && new Date(l.expires_at) < new Date()) {
    return res.status(410).json({ error: 'Срок действия ссылки истёк' });
  }
  if (l.access_password_hash) {
    const providedPassword = req.headers['x-share-password'] || req.query.password;
    if (!providedPassword) return res.status(401).json({ error: 'Требуется пароль' });
    const valid = await bcrypt.compare(providedPassword, l.access_password_hash);
    if (!valid) {
      await recordFailure(req, 'share-password-bruteforce', 10, BAN_TTL_MS);
      return res.status(401).json({ error: 'Неверный пароль' });
    }
  }
  const conditions = ['e.deleted_at IS NULL'];
  const params = [];
  if (l.group_id) { params.push(l.group_id); conditions.push(`e.group_id = $${params.length}`); }
  if (l.student_name) { params.push(l.student_name); conditions.push(`e.student_name = $${params.length}`); }
  if (l.date_from) { params.push(l.date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
  if (l.date_to) { params.push(l.date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
  params.push(fileToken);
  const bound = bindTz(conditions.join(' AND '), params, await appTimezone());
  const { rows } = await pool.query(
    `SELECT pf.path, pf.name FROM project_files pf
     JOIN entries e ON e.id = pf.entry_id
     WHERE pf.token = $${params.length - 1} AND ${bound.sql}`,
    bound.params
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const r = rows[0];
  const key = storage.keyFromPath(r.path);
  if (!key) return res.status(404).json({ error: 'File missing' });
  if (isImageName(r.name)) {
    if (req.query.thumb) return sendImageThumb(res, key);
    const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
    if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
    return;
  }
  if (!(await storage.streamTo(res, key, { download: true, name: r.name })) && !res.headersSent) {
    return res.status(404).json({ error: 'File missing' });
  }
});

app.get('/s/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'share.html'));
});

app.get('/r/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'report.html'));
});

// --- Groups CRUD ---
app.get('/api/groups', apiLimiter, optionalAuth, async (req, res) => {
  const includeHidden = req.query.include_hidden === '1' || req.query.include_hidden === 'true';
  const rows = await cacheWrap('groups:list:' + scopeKey(req.user) + (includeHidden ? ':h' : ''), PUBLIC_TTL_MS, async () => {
    const bw = req.user ? branchWhere(req.user, 'g') : { where: '', params: [] };
    const { rows } = await pool.query(
      `SELECT g.*,
         COALESCE(g.cover_path,
           (SELECT photo_path FROM group_photos
            WHERE group_id = g.id
            ORDER BY sort_order ASC, taken_at DESC NULLS LAST, created_at DESC
            LIMIT 1)) AS cover_path,
         b.name AS branch_name
       FROM groups g
       LEFT JOIN branches b ON b.id = g.branch_id
       WHERE 1=1 AND g.deleted_at IS NULL${includeHidden ? '' : ' AND g.hidden = false'}${bw.where}
       ORDER BY g.id`,
      bw.params
    );
    return rows;
  });
  res.json(rows);
});

app.get('/api/groups/active', apiLimiter, async (_, res) => {
  const rows = await cacheWrap('groups:active', PUBLIC_TTL_MS, async () => {
    const { rows } = await pool.query(`
      SELECT * FROM groups
      WHERE deleted_at IS NULL
        AND hidden = false
        AND day_of_week IS NOT NULL
        AND time_start IS NOT NULL
        AND time_end IS NOT NULL
        AND day_of_week = EXTRACT(DOW FROM (now() AT TIME ZONE $1))::int
        AND (now() AT TIME ZONE $1)::time BETWEEN time_start AND time_end
      ORDER BY id
    `, [await appTimezone()]);
    return rows;
  });
  res.json(rows);
});

app.get('/api/public/lesson-topic', apiLimiter, async (req, res) => {
  let groupId;
  try {
    groupId = reqInt(req.query.group_id);
    if (groupId <= 0) throw new Error('Invalid group_id');
  } catch (e) {
    res.status(400).json({ error: 'Некорректный group_id' });
    return;
  }
  try {
    const topic = await findCurrentLessonTopic(pool, { groupId, timezone: await appTimezone() });
    res.json({ topic });
  } catch (e) {
    console.error('Public lesson topic failed:', e.message);
    res.status(500).json({ error: 'Не удалось получить тему занятия' });
  }
});

app.put('/api/groups/:id', requireAuth, async (req, res) => {
  const { name, day_of_week, time_start, time_end, branch_id, tutor_id } = req.body;
  if (!(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const isAdmin = req.user.role === 'admin';
  const tutorProvided = isAdmin && tutor_id !== undefined;
  let effectiveTutor = null;
  if (tutorProvided && tutor_id !== null && tutor_id !== '') {
    const t = await pool.query(`SELECT id FROM users WHERE id = $1 AND role = 'tutor'`, [tutor_id]);
    if (!t.rows.length) return res.status(400).json({ error: 'Пользователь не найден или не является тутором' });
    effectiveTutor = t.rows[0].id;
  }
  try {
    const { rows } = isAdmin
      ? await pool.query(
          `UPDATE groups SET
            name = COALESCE($1, name),
            day_of_week = $2,
            time_start = $3,
            time_end = $4,
            branch_id = $5,
            tutor_id = CASE WHEN $6::boolean THEN $7::int ELSE tutor_id END
           WHERE id = $8 RETURNING *`,
          [name,
           day_of_week === undefined || day_of_week === null || day_of_week === '' ? null : day_of_week,
           time_start || null, time_end || null,
           branch_id === undefined || branch_id === null || branch_id === '' ? null : branch_id,
           tutorProvided,
           tutorProvided ? effectiveTutor : null,
           req.params.id]
        )
      : await pool.query(
          `UPDATE groups SET
            name = COALESCE($1, name),
            day_of_week = $2,
            time_start = $3,
            time_end = $4
           WHERE id = $5 RETURNING *`,
          [name,
           day_of_week === undefined || day_of_week === null || day_of_week === '' ? null : day_of_week,
           time_start || null, time_end || null,
           req.params.id]
        );
    await logAudit(req, 'group.update', isAdmin
      ? { id: req.params.id, ...req.body }
      : { id: req.params.id, name, day_of_week, time_start, time_end });
    invalidateGroups();
    invalidateStats();
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Duplicate name' });
    throw e;
  }
});

app.post('/api/groups', requireAuth, async (req, res) => {
  const { name, branch_id, tutor_id } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const isAdmin = req.user.role === 'admin';
  const branchProvided = branch_id !== undefined && branch_id !== null && branch_id !== '';
  const requestedBranch = branchProvided ? Number(branch_id) : null;
  if (branchProvided && (!Number.isInteger(requestedBranch) || requestedBranch <= 0)) {
    return res.status(400).json({ error: 'Некорректный филиал' });
  }
  const ownBranches = (req.user.branch_ids || []).map(Number);
  let effectiveBranch = null;
  let effectiveTutor = null;
  if (isAdmin) {
    effectiveBranch = requestedBranch;
  } else {
    effectiveTutor = req.user.id;
    if (requestedBranch !== null) {
      if (!ownBranches.includes(requestedBranch)) {
        return res.status(403).json({ error: 'Можно выбрать только свой филиал' });
      }
      effectiveBranch = requestedBranch;
    } else {
      effectiveBranch = ownBranches.length ? ownBranches[0] : null;
    }
  }
  if (isAdmin && tutor_id !== undefined && tutor_id !== null && tutor_id !== '') {
    const t = await pool.query(`SELECT id FROM users WHERE id = $1 AND role = 'tutor'`, [tutor_id]);
    if (!t.rows.length) return res.status(400).json({ error: 'Пользователь не найден или не является тутором' });
    effectiveTutor = t.rows[0].id;
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO groups (name, branch_id, tutor_id) VALUES ($1, $2, $3) RETURNING *',
      [name.trim(), effectiveBranch, effectiveTutor]
    );
    await logAudit(req, 'group.create', { id: rows[0].id, name: name.trim(), branch_id: effectiveBranch, tutor_id: effectiveTutor });
    invalidateGroups();
    invalidateStats();
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Duplicate' });
    throw e;
  }
});

async function hardDeleteGroup(groupId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const g = await client.query('SELECT id FROM groups WHERE id = $1', [groupId]);
    if (!g.rowCount) { await client.query('ROLLBACK'); return null; }
    const gres = await client.query(`SELECT photo_path AS p FROM group_photos WHERE group_id = $1
      UNION ALL
      SELECT photo_original_path AS p FROM group_photos WHERE group_id = $1 AND photo_original_path IS NOT NULL`, [groupId]);
    const eres = await client.query(
      `SELECT photo_path AS p FROM entries WHERE group_id = $1
       UNION ALL
       SELECT pf.path AS p FROM project_files pf JOIN entries e ON e.id = pf.entry_id WHERE e.group_id = $1
       UNION ALL
       SELECT ep.photo_path AS p FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE e.group_id = $1`,
      [groupId]
    );
    const files = eres.rows.concat(gres.rows);
    await client.query(
      `DELETE FROM photo_faces WHERE source_type = 'group' AND source_id IN (SELECT id FROM group_photos WHERE group_id = $1)`,
      [groupId]
    );
    await client.query(
      `DELETE FROM photo_faces WHERE source_type = 'entry' AND source_id IN (SELECT ep.id FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE e.group_id = $1)`,
      [groupId]
    );
    await client.query('DELETE FROM group_photos WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM lesson_reports WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM entries WHERE group_id = $1', [groupId]);
    await client.query('UPDATE students SET group_id = NULL WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM share_links WHERE group_id = $1', [groupId]);
    const d = await client.query('DELETE FROM groups WHERE id = $1', [groupId]);
    await client.query('COMMIT');
    files.forEach(r => safeUnlink(r.p));
    invalidateLessonReports();
    return { entries: eres.rowCount, photos: gres.rowCount };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

app.put('/api/groups/:id/hidden', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    if (!(await groupBelongsToBranches(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    if (!(await groupOwnedBy(pool, req.user.id, req.params.id))) {
      return res.status(403).json({ error: 'Управлять можно только своими группами' });
    }
  }
  const hidden = req.body && req.body.hidden;
  if (typeof hidden !== 'boolean') {
    return res.status(400).json({ error: 'hidden должен быть boolean' });
  }
  const result = await pool.query(
    'UPDATE groups SET hidden = $1 WHERE id = $2 AND deleted_at IS NULL RETURNING *',
    [hidden, req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Группа не найдена' });
  }
  await logAudit(req, hidden ? 'group.hide' : 'group.show', { id: req.params.id });
  invalidateGroups();
  invalidateStats();
  res.json(result.rows[0]);
});

app.delete('/api/groups/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    if (!(await groupBelongsToBranches(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    if (!(await groupOwnedBy(pool, req.user.id, req.params.id))) {
      return res.status(403).json({ error: 'Удалять можно только свои группы' });
    }
  }
  const result = await pool.query(
    'UPDATE groups SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
    [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Группа не найдена или уже в корзине' });
  }
  await logAudit(req, 'group.soft-delete', { id: req.params.id });
  invalidateGroups();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/groups/:id/restore', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    if (!(await groupBelongsToBranches(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    if (!(await groupOwnedBy(pool, req.user.id, req.params.id))) {
      return res.status(403).json({ error: 'Восстанавливать можно только свои группы' });
    }
  }
  const result = await pool.query(
    'UPDATE groups SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
    [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Группа не найдена или не в корзине' });
  }
  await logAudit(req, 'group.restore', { id: req.params.id });
  invalidateGroups();
  invalidateStats();
  res.json({ ok: true });
});

app.delete('/api/groups/:id/permanent', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    if (!(await groupBelongsToBranches(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    if (!(await groupOwnedBy(pool, req.user.id, req.params.id))) {
      return res.status(403).json({ error: 'Удалять навсегда можно только свои группы' });
    }
  }
  const days = await trashPurgeDays();
  const result = await pool.query(
    `UPDATE groups SET purge_at = now() + ($2 || ' days')::interval WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NULL`,
    [req.params.id, days]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Группа не найдена, не в корзине или уже помечена на удаление' });
  }
  await logAudit(req, 'group.schedule-delete', { id: req.params.id, days });
  invalidateGroups();
  invalidateStats();
  res.json({ ok: true, purge_at: (await pool.query('SELECT purge_at FROM groups WHERE id = $1', [req.params.id])).rows[0].purge_at });
});

app.put('/api/groups/:id/unschedule', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    if (!(await groupBelongsToBranches(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    if (!(await groupOwnedBy(pool, req.user.id, req.params.id))) {
      return res.status(403).json({ error: 'Управлять корзиной можно только для своих групп' });
    }
  }
  const result = await pool.query(
    'UPDATE groups SET purge_at = NULL WHERE id = $1 AND purge_at IS NOT NULL',
    [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Группа не найдена или не помечена на удаление' });
  }
  await logAudit(req, 'group.unschedule', { id: req.params.id });
  invalidateGroups();
  invalidateStats();
  res.json({ ok: true });
});

// --- Branches CRUD ---
app.get('/api/branches', requireAuth, async (req, res) => {
  const bw = branchScope(req.user);
  let where = '';
  const params = [];
  if (!bw.admin) {
    if (bw.ids.length) {
      where = ` WHERE b.id IN (${bw.ids.map(id => `$${params.push(id)}`).join(',')})`;
    } else {
      where = ' WHERE 1 = 0';
    }
  }
  const { rows } = await pool.query(
    `SELECT b.*, count(g.id)::int AS groups_count
     FROM branches b
     LEFT JOIN groups g ON g.branch_id = b.id
     ${where}
     GROUP BY b.id
     ORDER BY b.id`,
    params
  );
  res.json(rows);
});

app.post('/api/branches', requireAdmin, async (req, res) => {
  const { name, address, phone } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  const color = normalizeUserColor(req.body?.color, randomUserColor());
  try {
    const { rows } = await pool.query(
      'INSERT INTO branches (name, address, phone, color) VALUES ($1, $2, $3, $4) RETURNING *',
      [name.trim(), address?.trim() || null, phone?.trim() || null, color]
    );
    await logAudit(req, 'branch.create', { id: rows[0].id, name: name.trim(), color });
    invalidateGroups();
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Филиал с таким названием уже существует' });
    throw e;
  }
});

app.put('/api/branches/:id', requireAdmin, async (req, res) => {
  const { name, address, phone } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  const color = req.body?.color === undefined ? null : normalizeUserColor(req.body.color);
  try {
    const { rows } = await pool.query(
      `UPDATE branches SET
        name = $1,
        address = $2,
        phone = $3,
        color = COALESCE($4, color)
       WHERE id = $5 RETURNING *`,
      [name.trim(), address?.trim() || null, phone?.trim() || null, color, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
    await logAudit(req, 'branch.update', { id: req.params.id, ...req.body, color: color || undefined });
    invalidateGroups();
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Филиал с таким названием уже существует' });
    throw e;
  }
});

app.delete('/api/branches/:id', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT id FROM groups WHERE branch_id = $1', [req.params.id]);
  if (rows.length) return res.status(400).json({ error: 'Нельзя удалить филиал: есть привязанные группы' });
  await pool.query('DELETE FROM branches WHERE id = $1', [req.params.id]);
  await logAudit(req, 'branch.delete', { id: req.params.id });
  invalidateGroups();
  res.json({ ok: true });
});

app.get('/api/groups/:id/photos', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { limit, offset, student_id, unassigned_faces } = req.query;
  try {
    const conds = ['gp.group_id = $1'];
    const fparams = [req.params.id];
    if (student_id) {
      fparams.push(safeId(student_id));
      conds.push(`EXISTS (SELECT 1 FROM photo_faces pf WHERE pf.source_type = 'group' AND pf.source_id = gp.id AND pf.student_id = $${fparams.length})`);
    }
    if (unassigned_faces === '1') {
      conds.push(`EXISTS (SELECT 1 FROM photo_faces pf WHERE pf.source_type = 'group' AND pf.source_id = gp.id AND pf.student_id IS NULL)`);
    }
    const where = ` WHERE ${conds.join(' AND ')}`;
    const { rows: crows } = await pool.query(
      `SELECT count(*)::int AS n FROM group_photos gp${where}`,
      fparams
    );
    const total = crows[0].n;
    let q = `SELECT gp.* FROM group_photos gp${where}
             ORDER BY gp.sort_order ASC, gp.taken_at DESC NULLS LAST, gp.created_at DESC`;
    const qparams = fparams.slice();
    const lim = parseInt(limit, 10);
    if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
    const off = parseInt(offset, 10);
    if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
    const { rows } = await pool.query(q, qparams);
    const withFaces = await pool.query(
      `SELECT pf.source_id, count(*)::int AS faces,
              count(*) FILTER (WHERE pf.student_id IS NULL)::int AS unassigned
         FROM photo_faces pf
        WHERE pf.source_type = 'group' AND pf.source_id = ANY($1::int[])
        GROUP BY pf.source_id`,
      [rows.length ? rows.map(r => r.id) : [0]]
    );
    const faceMap = {};
    withFaces.rows.forEach(r => { faceMap[r.source_id] = { faces: r.faces, unassigned: r.unassigned }; });
    res.json({
      photos: rows.map(r => ({
        ...r,
        face_count: faceMap[r.id] ? faceMap[r.id].faces : 0,
        face_unassigned: faceMap[r.id] ? faceMap[r.id].unassigned : 0,
      })),
      total,
    });
  } catch (e) {
    console.error('GET /api/groups/:id/photos:', e);
    res.status(500).json({ error: e.message });
  }
});

const groupPhotoUpload = upload.single('photo');
app.post('/api/groups/:id/photos', requireAuth, (req, res, next) => {
  groupPhotoUpload(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Фото: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    try {
      if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
        removeUpload(req.file);
        return res.status(403).json({ error: 'Нет доступа к этой группе' });
      }
      next();
    } catch (e) {
      removeUpload(req.file);
      res.status(500).json({ error: e.message });
    }
  });
}, async (req, res) => {
  const { caption, taken_at } = req.body;
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  try {
    await convertPhoto(req.file);
    const { rows } = await pool.query(
      `INSERT INTO group_photos (group_id, photo_path, caption, taken_at, sort_order)
       VALUES ($1, $2, $3, $4,
         COALESCE((SELECT MIN(sort_order) - 1 FROM group_photos WHERE group_id = $1), 0))
       RETURNING *`,
      [req.params.id, `/uploads/${req.file.filename}`, caption?.trim() || null, taken_at || null]
    );
    await logAudit(req, 'group.photo.create', { group_id: req.params.id, photo_path: rows[0].photo_path });
    invalidateShare();
    invalidateGroups();
    invalidateStats();
    res.status(201).json(rows[0]);
    enqueueFaceScanBackground('group', rows[0].id, rows[0].photo_path, req.user.id);
  } catch (e) {
    safeUnlink(`uploads/${req.file.filename}`);
    console.error('POST /api/groups/:id/photos:', e);
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/groups/:id/photos/reorder', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { order } = req.body;
  if (!Array.isArray(order) || order.some(id => !Number.isInteger(Number(id)))) {
    return res.status(400).json({ error: 'Некорректный порядок фото' });
  }
  const ids = order.map(id => Number(id));
  if (new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Порядок фото содержит дубликаты' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: owned } = await client.query(
      'SELECT id FROM group_photos WHERE group_id = $1 ORDER BY sort_order ASC, taken_at DESC NULLS LAST, created_at DESC',
      [req.params.id]
    );
    const ownedIds = owned.map(r => r.id);
    if (ids.some(id => !ownedIds.includes(id))) {
      throw { http: 404, message: 'Фото не найдено' };
    }
    const rest = ownedIds.filter(id => !ids.includes(id));
    const allIds = [...ids, ...rest];
    for (let i = 0; i < allIds.length; i++) {
      await client.query(
        'UPDATE group_photos SET sort_order = $1 WHERE id = $2',
        [i + 1, allIds[i]]
      );
    }
    await client.query('COMMIT');
    await logAudit(req, 'group.photo.reorder', { group_id: req.params.id, order: ids });
    invalidateShare();
    invalidateGroups();
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.http) return res.status(e.http).json({ error: e.message });
    throw e;
  } finally {
    client.release();
  }
});

app.put('/api/groups/:id/photos/:photoId', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { caption, taken_at } = req.body;
  const { rows } = await pool.query(
    `UPDATE group_photos SET
       caption = $1,
       taken_at = $2
     WHERE id = $3 AND group_id = $4 RETURNING *`,
    [caption?.trim() || null, taken_at || null, req.params.photoId, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'group.photo.update', { group_id: req.params.id, photo_id: req.params.photoId });
  invalidateShare();
  res.json(rows[0]);
});

app.delete('/api/groups/:id/photos/:photoId', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { rows } = await pool.query(
    'SELECT photo_path, photo_original_path FROM group_photos WHERE id = $1 AND group_id = $2',
    [req.params.photoId, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  safeUnlink(rows[0].photo_path);
  if (rows[0].photo_original_path) safeUnlink(rows[0].photo_original_path);
  await pool.query('UPDATE groups SET cover_path = NULL WHERE id = $1 AND cover_path = $2', [req.params.id, rows[0].photo_path]);
  await pool.query("DELETE FROM photo_faces WHERE source_type = 'group' AND source_id = $1", [req.params.photoId]);
  await pool.query('DELETE FROM group_photos WHERE id = $1', [req.params.photoId]);
  await logAudit(req, 'group.photo.delete', { group_id: req.params.id, photo_id: req.params.photoId });
  invalidateShare();
  invalidateGroups();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/groups/:id/photos/:photoId/cover', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { rows } = await pool.query(
    'SELECT photo_path FROM group_photos WHERE id = $1 AND group_id = $2',
    [req.params.photoId, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  await pool.query('UPDATE groups SET cover_path = $1 WHERE id = $2', [rows[0].photo_path, req.params.id]);
  await logAudit(req, 'group.photo.set_cover', { group_id: req.params.id, photo_id: req.params.photoId });
  invalidateShare();
  invalidateGroups();
  const { rows: gRows } = await pool.query('SELECT * FROM groups WHERE id = $1', [req.params.id]);
  res.json(gRows[0]);
});

app.post('/api/groups/:id/photos/:photoId/enhance-ai', requireAuth, async (req, res) => {
  if (!PHOTO_AI_URL) return res.status(503).json({ error: 'ИИ-обработка фото не настроена' });
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const photoId = parseInt(req.params.photoId, 10);
  if (!Number.isFinite(photoId)) return res.status(404).json({ error: 'Фото не найдено' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const hasParams = Object.keys(body).some((k) => body[k] !== undefined && body[k] !== null && body[k] !== '');
  const parsed = hasParams ? parsePhotoAiRequest(body) : { action: 'ai', params: null };
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const { rows: cur } = await pool.query('SELECT photo_path FROM group_photos WHERE id = $1 AND group_id = $2', [photoId, req.params.id]);
  if (!cur.length) return res.status(404).json({ error: 'Фото не найдено' });
  if (!cur[0].photo_path) return res.status(400).json({ error: 'У фото нет изображения' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO photo_jobs (group_photo_id, action, status, params) VALUES ($1, $2, 'pending', $3) RETURNING id`,
      [photoId, parsed.action, parsed.params ? JSON.stringify(parsed.params) : null]
    );
    if (photoWorker) photoWorker.notify();
    await logAudit(req, 'group.photo.enhance-ai.queue', {
      group_id: req.params.id,
      photo_id: photoId,
      job_id: rows[0].id,
      action: parsed.action,
      params: parsed.params,
    });
    res.json({ jobId: rows[0].id, action: parsed.action, params: parsed.params });
  } catch (e) {
    console.error('POST /api/groups/:id/photos/:photoId/enhance-ai:', e);
    res.status(500).json({ error: 'Ошибка постановки задания в очередь' });
  }
});

app.get('/api/groups/:id/photos/:photoId/enhance-ai/:jobId', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  try {
    const jobId = parseInt(req.params.jobId, 10);
    const photoId = parseInt(req.params.photoId, 10);
    if (!Number.isFinite(jobId) || !Number.isFinite(photoId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows } = await pool.query(
      'SELECT id, status, error, after_path, applied FROM photo_jobs WHERE id = $1 AND group_photo_id = $2',
      [jobId, photoId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Задание не найдено' });
    const job = rows[0];
    const out = { status: job.status, applied: job.applied, job_id: job.id };
    if (job.status === 'error') out.error = job.error;
    if (job.status === 'done') out.photo_path = job.after_path;
    res.json(out);
  } catch (e) {
    console.error('GET /api/groups/:id/photos/:photoId/enhance-ai/:jobId:', e);
    res.status(500).json({ error: 'Ошибка получения статуса задания' });
  }
});

app.post('/api/groups/:id/photos/:photoId/jobs/:jobId/apply', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const client = await pool.connect();
  try {
    const jobId = parseInt(req.params.jobId, 10);
    const photoId = parseInt(req.params.photoId, 10);
    if (!Number.isFinite(jobId) || !Number.isFinite(photoId)) return res.status(404).json({ error: 'Задание не найдено' });
    await client.query('BEGIN');
    const { rows: jobRows } = await client.query(
      `SELECT id, group_photo_id, action, status, applied, after_path FROM photo_jobs
       WHERE id = $1 AND group_photo_id = $2 FOR UPDATE`,
      [jobId, photoId]
    );
    const job = jobRows[0];
    if (!job) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Задание не найдено' }); }
    if (job.status !== 'done') { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Результат ещё не готов' }); }
    if (job.applied) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Результат уже применён' }); }
    if (!job.after_path || !isSafeUploadPath(job.after_path)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Некорректный путь результата' });
    }
    if (!(await storage.exists(job.after_path))) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Файл результата не найден' });
    }
    const { rows: photoRows } = await client.query(
      'SELECT group_id, photo_path, photo_original_path FROM group_photos WHERE id = $1 AND group_id = $2 FOR UPDATE',
      [photoId, req.params.id]
    );
    if (!photoRows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Фото не найдено' }); }
    const oldPath = photoRows[0].photo_path;
    if (oldPath === job.after_path) {
      await client.query('UPDATE photo_jobs SET applied = true WHERE id = $1', [jobId]);
      await client.query('COMMIT');
      await logAudit(req, 'group.photo.apply', { group_id: req.params.id, photo_id: photoId, job_id: jobId, after_path: job.after_path });
      invalidateShare();
      invalidateGroups();
      invalidateStats();
      return res.json({ ok: true, photo_path: job.after_path });
    }
    let originalPath = photoRows[0].photo_original_path;
    let beforePath = originalPath;
    const oldKey = oldPath ? storage.keyFromPath(oldPath) : null;
    if (oldKey && (await storage.exists(oldKey))) {
      try {
        const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
        if (await storage.copyObject(oldKey, backupKey)) {
          beforePath = `/uploads/${backupKey}`;
          if (!originalPath) originalPath = beforePath;
          safeUnlink(oldKey);
        }
      } catch (e) {
        console.error('group photo apply backup failed:', e);
      }
    }
    await client.query('UPDATE group_photos SET photo_path = $1, photo_original_path = $2 WHERE id = $3 AND group_id = $4', [job.after_path, originalPath, photoId, req.params.id]);
    await client.query('UPDATE groups SET cover_path = $1 WHERE id = $2 AND cover_path = $3', [job.after_path, req.params.id, oldPath]);
    const faceDims = await imagePixelSize(job.after_path);
    const faceMode = await rescalePhotoFaces(client, 'group', photoId, job.after_path, faceDims.w, faceDims.h);
    thumbUnlinkFor(oldPath);
    await client.query(`UPDATE photo_jobs SET applied = true, before_path = COALESCE(before_path, $1) WHERE id = $2`, [beforePath, jobId]);
    await client.query('COMMIT');
    if (faceMode === 'rescan') enqueueFaceScanBackground('group', photoId, job.after_path, req.user.id);
    await logAudit(req, 'group.photo.apply', { group_id: req.params.id, photo_id: photoId, job_id: jobId, before_path: beforePath, after_path: job.after_path, faces: faceMode });
    invalidateShare();
    invalidateGroups();
    invalidateStats();
    res.json({ ok: true, photo_path: job.after_path });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('POST /api/groups/:id/photos/:photoId/jobs/:jobId/apply:', e);
    res.status(500).json({ error: 'Ошибка применения фотографии' });
  } finally {
    client.release();
  }
});

app.post('/api/groups/:id/photos/:photoId/jobs/:jobId/reject', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  try {
    const jobId = parseInt(req.params.jobId, 10);
    const photoId = parseInt(req.params.photoId, 10);
    if (!Number.isFinite(jobId) || !Number.isFinite(photoId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows } = await pool.query(
      `SELECT id, status, applied, after_path FROM photo_jobs WHERE id = $1 AND group_photo_id = $2`,
      [jobId, photoId]
    );
    const job = rows[0];
    if (!job) return res.status(404).json({ error: 'Задание не найдено' });
    if (job.applied) return res.status(400).json({ error: 'Результат уже применён' });
    if (job.status === 'done' && job.after_path && isSafeUploadPath(job.after_path)) safeUnlink(job.after_path);
    await pool.query(
      `UPDATE photo_jobs SET status = 'rejected', error = 'Отклонено пользователем', finished_at = now()
       WHERE id = $1 AND applied = false`,
      [jobId]
    );
    await logAudit(req, 'group.photo.reject', { group_id: req.params.id, photo_id: photoId, job_id: jobId });
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /api/groups/:id/photos/:photoId/jobs/:jobId/reject:', e);
    res.status(500).json({ error: 'Ошибка отклонения результата' });
  }
});

app.put('/api/groups/:id/photos/:photoId/enhance', requireAuth, (req, res, next) => {
  if (req.is('json')) return next();
  upload.single('photo')(req, res, next);
}, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  try {
    const photoId = parseInt(req.params.photoId, 10);
    if (!Number.isFinite(photoId)) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(404).json({ error: 'Фото не найдено' });
    }
    const { rows: cur } = await pool.query('SELECT photo_path FROM group_photos WHERE id = $1 AND group_id = $2', [photoId, req.params.id]);
    if (!cur.length) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(404).json({ error: 'Фото не найдено' });
    }
    const oldPath = cur[0].photo_path;
    if (!oldPath) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(400).json({ error: 'У фото нет изображения' });
    }
    let newPath;
    let engine = 'client';
    if (req.is('json')) {
      if (!sharp) return res.status(503).json({ error: 'sharp недоступен на сервере' });
      const p = req.body.params || {};
      const brightness = clampEnhanceParam(p.brightness, 10, 300, 100);
      const contrast = clampEnhanceParam(p.contrast, 10, 300, 100);
      const saturate = clampEnhanceParam(p.saturate, 0, 300, 100);
      const sharpAmt = clampEnhanceParam(p.sharp, 0, 100, 0);
      const denoise = clampEnhanceParam(p.denoise, 0, 100, 0);
      const srcKey = storage.keyFromPath(oldPath);
      const srcPath = srcKey ? await storage.localize(srcKey) : null;
      if (!srcPath) return res.status(400).json({ error: 'Файл фото не найден' });
      let pipeline = sharp(srcPath).rotate();
      if (denoise > 0) pipeline = pipeline.median(denoise > 70 ? 5 : 3);
      pipeline = pipeline.modulate({ brightness: brightness / 100, saturation: saturate / 100 });
      if (contrast !== 100) {
        const a = contrast / 100;
        pipeline = pipeline.linear(a, 128 * (1 - a));
      }
      if (sharpAmt > 0) {
        pipeline = pipeline.sharpen({ sigma: 0.5 + (sharpAmt / 100) * 1.5, m1: 0, m2: 1 + sharpAmt / 50 });
      }
      const newName = crypto.randomBytes(12).toString('hex') + '.jpg';
      const outPath = path.join(UPLOADS_DIR, newName);
      await pipeline.jpeg({ quality: 92, mozjpeg: true }).toFile(outPath);
      await storage.persist(newName, outPath);
      newPath = `/uploads/${newName}`;
      engine = 'sharp';
    } else {
      if (!req.file) return res.status(400).json({ error: 'Нет файла' });
      await convertPhoto(req.file);
      newPath = `/uploads/${req.file.filename}`;
    }
    await swapGroupPhotoFiles(req, req.params.id, photoId, oldPath, newPath, { action: 'enhance' });
    res.json({ ok: true, photo_path: newPath, engine });
  } catch (e) {
    if (req.file) safeUnlink(req.file.path);
    console.error('PUT /api/groups/:id/photos/:photoId/enhance:', e);
    res.status(500).json({ error: 'Ошибка замены фото' });
  }
});

app.get('/api/groups/:id/photos/:photoId/jobs', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const photoId = parseInt(req.params.photoId, 10);
  if (!Number.isFinite(photoId)) return res.status(404).json({ error: 'Фото не найдено' });
  const { rows } = await pool.query(
    `SELECT j.id, j.action, j.status, j.applied, j.params, j.before_path, j.after_path, j.error, j.created_at, j.finished_at
     FROM photo_jobs j
     JOIN group_photos p ON p.id = j.group_photo_id
     WHERE j.group_photo_id = $1 AND p.group_id = $2
     ORDER BY j.id DESC LIMIT 50`,
    [photoId, req.params.id]
  );
  res.json(rows);
});

app.post('/api/groups/:id/photos/:photoId/jobs/:jobId/rollback', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  try {
    const jobId = parseInt(req.params.jobId, 10);
    const photoId = parseInt(req.params.photoId, 10);
    if (!Number.isFinite(jobId) || !Number.isFinite(photoId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows: jobRows } = await pool.query(
      `SELECT id, before_path FROM photo_jobs WHERE id = $1 AND group_photo_id = $2 AND status = 'done'`,
      [jobId, photoId]
    );
    if (!jobRows.length) return res.status(404).json({ error: 'Задание не найдено' });
    const job = jobRows[0];
    if (!job.before_path || !job.before_path.startsWith('/uploads/.originals/')) {
      return res.status(400).json({ error: 'Нет сохранённой версии для отката' });
    }
    const beforeName = path.basename(job.before_path);
    if (!/^[A-Za-z0-9._-]+$/.test(beforeName)) return res.status(400).json({ error: 'Некорректный путь' });
    const beforeKey = `.originals/${beforeName}`;
    if (!(await storage.exists(beforeKey))) return res.status(400).json({ error: 'Файл версии не найден' });
    const { rows: cur } = await pool.query('SELECT photo_path FROM group_photos WHERE id = $1 AND group_id = $2', [photoId, req.params.id]);
    if (!cur.length) return res.status(404).json({ error: 'Фото не найдено' });
    const oldPath = cur[0].photo_path;
    if (!oldPath) return res.status(400).json({ error: 'У фото нет изображения' });
    const ext = path.extname(beforeName) || '.jpg';
    const newKey = `${crypto.randomBytes(12).toString('hex')}${ext}`;
    const newPath = `/uploads/${newKey}`;
    if (!(await storage.copyObject(beforeKey, newKey))) {
      return res.status(400).json({ error: 'Файл версии не найден' });
    }
    const oldKey = storage.keyFromPath(oldPath);
    let rollbackBefore = null;
    if (oldKey && (await storage.exists(oldKey))) {
      try {
        const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
        if (await storage.copyObject(oldKey, backupKey)) {
          rollbackBefore = `/uploads/${backupKey}`;
          safeUnlink(oldKey);
        }
      } catch (e) {
        console.error('group photo rollback backup failed:', e);
      }
    }
    thumbUnlinkFor(oldPath);
    await pool.query('UPDATE group_photos SET photo_path = $1 WHERE id = $2 AND group_id = $3', [newPath, photoId, req.params.id]);
    await pool.query('UPDATE groups SET cover_path = $1 WHERE id = $2 AND cover_path = $3', [newPath, req.params.id, oldPath]);
    const faceDims = await imagePixelSize(newPath);
    const faceMode = await rescalePhotoFaces(null, 'group', photoId, newPath, faceDims.w, faceDims.h);
    if (faceMode === 'rescan') enqueueFaceScanBackground('group', photoId, newPath, req.user.id);
    await pool.query(
      'INSERT INTO photo_jobs (group_photo_id, action, status, before_path, after_path, finished_at) VALUES ($1, $2, $3, $4, $5, now())',
      [photoId, 'rollback', 'done', rollbackBefore, newPath]
    );
    await logAudit(req, 'group.photo.rollback', { group_id: req.params.id, photo_id: photoId, job_id: jobId, restored_path: newPath, faces: faceMode });
    invalidateShare();
    invalidateGroups();
    invalidateStats();
    res.json({ ok: true, photo_path: newPath });
  } catch (e) {
    console.error('POST /api/groups/:id/photos/:photoId/jobs/:jobId/rollback:', e);
    res.status(500).json({ error: 'Ошибка отката фотографии' });
  }
});

// --- Modules (темы модулей) ---
app.get('/api/modules', apiLimiter, async (req, res) => {
  const { limit, offset, search, active } = req.query;
  const conditions = [];
  const params = [];
  if (search?.trim()) { params.push(`%${search.trim()}%`); conditions.push(`m.name ILIKE $${params.length}`); }
  if (active === '1' || active === 'true') conditions.push('m.is_active = true');
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const { rows: crows } = await pool.query(`SELECT count(*)::int AS n FROM modules m${where}`, params);
  const total = crows[0].n;
  let q = `SELECT m.*, count(e.id)::int AS entries_count
           FROM modules m
           LEFT JOIN entries e ON e.module_id = m.id${where}
           GROUP BY m.id ORDER BY m.is_active DESC, m.id`;
  const qparams = params.slice();
  const lim = parseInt(limit, 10);
  if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
  const off = parseInt(offset, 10);
  if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  res.json({ modules: rows, total });
});

function parseLessonsCount(v) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 10000) throw new Error('Количество занятий — целое число от 0 до 10000');
  return n;
}

app.post('/api/modules', requireAdmin, async (req, res) => {
  const { name, lessons_count, has_attachments } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  let lessons;
  try { lessons = parseLessonsCount(lessons_count); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const attach = has_attachments === true;
  try {
    const { rows } = await pool.query(
      'INSERT INTO modules (name, lessons_count, has_attachments) VALUES ($1, $2, $3) RETURNING *',
      [name.trim(), lessons, attach]
    );
    await logAudit(req, 'module.create', { id: rows[0].id, name: name.trim(), lessons_count: lessons, has_attachments: attach });
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Модуль с таким названием уже существует' });
    throw e;
  }
});

app.put('/api/modules/:id', requireAdmin, async (req, res) => {
  const { name, lessons_count, has_attachments } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Название обязательно' });
  let lessons;
  try { lessons = parseLessonsCount(lessons_count); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const attach = has_attachments === true;
  try {
    const { rows } = await pool.query(
      'UPDATE modules SET name = $1, lessons_count = $2, has_attachments = $3 WHERE id = $4 RETURNING *',
      [name.trim(), lessons, attach, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
    await logAudit(req, 'module.update', { id: req.params.id, name: name.trim(), lessons_count: lessons, has_attachments: attach });
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Модуль с таким названием уже существует' });
    throw e;
  }
});

app.delete('/api/modules/:id', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('UPDATE modules SET is_active = false WHERE id = $1 RETURNING id', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'module.delete', { id: req.params.id });
  res.json({ ok: true });
});

app.put('/api/modules/:id/restore', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('UPDATE modules SET is_active = true WHERE id = $1 RETURNING *', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'module.restore', { id: req.params.id });
  res.json(rows[0]);
});

const modulePhotoUpload = upload.single('photo');
app.post('/api/modules/:id/photo', requireAdmin, (req, res) => {
  modulePhotoUpload(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Картинка: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      const mod = await pool.query('SELECT photo_path FROM modules WHERE id = $1', [req.params.id]);
      if (!mod.rows.length) {
        removeUpload(req.file);
        return res.status(404).json({ error: 'Не найдено' });
      }
      await convertPhoto(req.file);
      const oldPath = mod.rows[0].photo_path;
      const { rows } = await pool.query(
        'UPDATE modules SET photo_path = $1 WHERE id = $2 RETURNING *',
        [`/uploads/${req.file.filename}`, req.params.id]
      );
      if (oldPath) safeUnlink(oldPath);
      await logAudit(req, 'module.photo.create', { id: req.params.id, photo_path: rows[0].photo_path });
      res.json(rows[0]);
    } catch (e) {
      removeUpload(req.file);
      console.error('POST /api/modules/:id/photo:', e);
      res.status(500).json({ error: e.message });
    }
  });
});

app.delete('/api/modules/:id/photo', requireAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT id, photo_path FROM modules WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  if (rows[0].photo_path) safeUnlink(rows[0].photo_path);
  await pool.query('UPDATE modules SET photo_path = NULL WHERE id = $1', [req.params.id]);
  await logAudit(req, 'module.photo.delete', { id: req.params.id, photo_path: rows[0].photo_path });
  res.json({ ok: true });
});

// --- Lesson reports (отчёт о занятии) ---
const LESSON_REPORT_LIST_TTL_MS = 30 * 1000;
const LESSON_AI_VERSION_LIMIT = 50;
const LESSON_AI_TIMEOUT_MS = 120000;

const { saveFeedbackVersion, FEEDBACK_VERSIONS_LIMIT } = require('./lib/feedback-versions');
const FEEDBACK_AI_VERSION_LIMIT = FEEDBACK_VERSIONS_LIMIT;
const FEEDBACK_AI_TIMEOUT_MS = 120000;
const FEEDBACK_LIST_TTL_MS = 30 * 1000;
const FEEDBACK_TEXT_MAX = 5000;
const FEEDBACK_TOPIC_MAX = 500;
const FEEDBACK_RESIDENT_MAX = 200;
const FEEDBACK_AI_DEFAULT_PROMPT = [
  'Ты — помощник по написанию коротких деловых отзывов тьютора детской IT-школы.',
  '',
  'ЗАДАЧА: Сформируй короткий, ёмкий, деловой отзыв по итогам занятия. По стилю он должен быть близок к «короткому сообщению для обратной связи»: 1–3 предложения, без воды, конкретно по делу.',
  '',
  'КОНТЕКСТ, КОТОРЫЙ ТЫ ПОЛУЧИШЬ:',
  '- Группа: ...',
  '- Дата занятия: ...',
  '- Резидент: ...',
  '- Тема занятия: ...',
  '- Позиция темы: ... (если есть)',
  '- Прошлый отзыв: ... (если есть)',
  '- Короткие сообщения (выбраны): список в формате "дата – тема – сообщение"',
  '',
  'ПРАВИЛА:',
  '- Пиши только отзыв. Без заголовков, списков, markdown, подписей и пояснений.',
  '- Не упоминай группу, дату, время занятия в тексте отзыва.',
  '- Не начинай со слов «Сегодня», «Вчера», «На занятии», «В ходе занятия», если они избыточны.',
  '- Опирайся на факты из контекста: тема занятия, выбранные короткие сообщения и прошлый отзыв (если есть).',
  '- Сохраняй деловой, спокойный тон. Без оценок типа «отлично», «замечательно», избегай шаблонных «молодец».',
  '- Максимально кратко: 1–2 предложения. Если хватает одного — лучше одно.',
  '- Не оборачивай ответ в кавычки.',
  '- Не придумывай факты, которых нет в контексте.',
  '',
  'ФОРМАТ ОТВЕТА: только текст отзыва, без лишних элементов.'
].join('\n');

const LESSON_AI_DEFAULT_PROMPT = [
  'Ты — редактор сообщений тьютора детской IT-школы.',
  '',
  'Переработай исходный текст занятия так, чтобы он звучал естественно и грамотно, как будто его написал живой тьютор родителю, а не нейросеть.',
  '',
  'ГЛАВНОЕ:',
  '- Не добавляй информацию, которой нет в исходном тексте. Сохрани все факты и смысл.',
  '- Исправь ошибки, повторы и неудачные формулировки. Убери канцелярит, шаблонные фразы и «ИИ-язык».',
  '- Не используй чрезмерную похвалу и не превращай обычное занятие в достижение мирового масштала.',
  '',
  'СТИЛЬ И СТРУКТУРА:',
  '- Один цельный абзац, 2–4 предложения, от третьего лица.',
  '- Первое предложение всегда начинай со слов «На занятии ребята …». Чем занимались в начале занятия — начало модуля, продолжение или завершение — определяй по правилу НАЧАЛО ФРАЗЫ.',
  '- Если в исходном тексте описана практическая часть, начни её со слов «В конце занятия …» или «Затем …». Нет практики в исходнике — не придумывай её.',
  '- Вместо «они» пиши «каждый». Обращение на «вы» не используй.',
  '- Коротко скажи, с чем познакомились или что изучали; затем — что конкретно делали; в конце — что сделал самостоятельно.',
  '- Сократи перечисления, объединяй их через «и», «а также», не повторяй одно и то же разными словами.',
  '- Убери разговорные и оценочные обороты: «было весело», «очень», «классно».',
  '',
  'НАЧАЛО ФРАЗЫ (определяется номером темы):',
  'Система присылает готовую подсказку строкой «Позиция темы: …». Если такой строки нет, смотри номер вида N/M в конце строки «Тема занятия: …», где N — номер занятия в модуле, M — сколько занятий в модуле всего. Пользуйся только одной из этих подсказок и всегда проверяй, что N не больше M.',
  '- «последнее занятие модуля» (N = M, например 2/2 или 7/7): занятие завершает модуль. Первое предложение обязательно начни с «завершили» или «закончили»: «На занятии ребята завершили изучение …», «На занятии ребята закончили знакомство с …».',
  '- «промежуточное занятие модуля» (1 < N < M, например 2/4, 3/5, 6/7): изучение продолжается. Первое предложение обязательно начни с «продолжили», «продолжали», «закрепили» или «углубили»: «На занятии ребята продолжили изучение …», «На занятии ребята закрепили …».',
  '- «первое занятие модуля» (N = 1 и N < M, например 1/4 или 1/7): модуль начинается. Первое предложение обязательно начни с «начали» или «приступили»: «На занятии ребята начали знакомство с …», «На занятии ребята начали изучение …».',
  '- Если подсказки нет или номер нечитаем — характер занятия не выбирай и не додумывай. Начни нейтрально, прямо с сути: «На занятии ребята разобрались …», «На занятии ребята отработали …», «На занятии ребята попробовали …».',
  '- Это требование сильнее всего остального: даже если начало исходного текста уже хорошо звучит, перепиши его по правилу выше. Слово «модуль», цифры номера и любые оценки в текст отчёта не переноси: номер темы — внутренний признак для выбора формулировки.',
  '',
  'ФОРМАТ:',
  '- Без заголовков, списков, markdown, подписей и пояснений.',
  '- Не начинай со слов «Сегодня», «Вчера», «Дата», «Группа», «Время», «Позиция» и вообще не упоминай группу, дату, время и номер занятия.',
  '- Не начинай с «На данном занятии» или «В рамках занятия».',
  '- Не оборачивай ответ в кавычки.',
  '- Не добавляй лишних предложений: если исходный текст уже написан нормально, не переписывай его ради переписывания.',
  '',
  'ПРИМЕР ПРЕОБРАЗОВАНИЯ (бери отсюда только формулировки, тему и факты примера в свой текст не переноси):',
  'Исходный текст:',
  '«Ребята познакомились с программой Scratch Jr, научились выбирать фон, добавлять, изменять и создавать своих персонажей. В завершении занятия они выполнили практическое индивидуальное задание по созданию собственной анимации и небольшой программы».',
  'Тема занятия: «Анимация 1/3»',
  'Позиция темы: первое занятие модуля (1 из 3)',
  'Хороший результат:',
  '«На занятии ребята начали знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей, а также создавать своих героев. В конце занятия каждый самостоятельно выполнил небольшое практическое задание — придумал свою анимацию и собрал простую программу».',
  'Тот же исходный текст, но «Позиция темы: промежуточное занятие модуля (2 из 3)» — меняется только начало:',
  '«На занятии ребята продолжили знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей…».',
  'Тот же исходный текст, но «Позиция темы: последнее занятие модуля (3 из 3)»:',
  '«На занятии ребята завершили знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей…».',
  '',
  'ГЛАВНОЕ ПРАВИЛО:',
  'Отрабатывай ровно по этому исходному тексту. Ничего из примера выше в свой текст не переноси: тема, программа, персонажи и детали из примера не твои.',
].join('\n');

async function lessonReportGroup(user, groupId) {
  const gid = Number(groupId);
  if (!Number.isInteger(gid) || gid < 1) return { error: 'Группа не выбрана', code: 400 };
  const { rows } = await pool.query(
    'SELECT id, name, branch_id FROM groups WHERE id = $1 AND deleted_at IS NULL',
    [gid]
  );
  if (!rows.length) return { error: 'Группа не найдена', code: 404 };
  if (user.role !== 'admin' && !(await groupBelongsToBranches(user, gid))) {
    return { error: 'Нет доступа к этой группе', code: 403 };
  }
  return { group: rows[0] };
}

async function lessonReportById(user, id) {
  const rid = Number(id);
  if (!Number.isInteger(rid) || rid < 1) return { error: 'Не найдено', code: 404 };
  const { rows } = await pool.query(
    `SELECT lr.*, g.name AS group_name, u.name AS author_name, u.username AS author_username
     FROM lesson_reports lr
     JOIN groups g ON g.id = lr.group_id
     LEFT JOIN users u ON u.id = lr.author_id
     WHERE lr.id = $1`,
    [rid]
  );
  if (!rows.length) return { error: 'Не найдено', code: 404 };
  if (user.role !== 'admin' && !(await groupBelongsToBranches(user, rows[0].group_id))) {
    return { error: 'Нет доступа к этому отчёту', code: 403 };
  }
  return { report: rows[0] };
}

function parseLessonReportDate(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  return s;
}

function parseLessonReportTime(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(s)) return undefined;
  return s.length === 5 ? s + ':00' : s;
}

async function saveLessonReportVersion(reportId, text, source, userId) {
  if (!text || !text.trim()) return null;
  const { rows } = await pool.query(
    `INSERT INTO lesson_report_versions (lesson_report_id, text, source, author_id)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [reportId, text, source, userId || null]
  );
  await pool.query(
    `DELETE FROM lesson_report_versions WHERE lesson_report_id = $1 AND id NOT IN (
       SELECT id FROM lesson_report_versions WHERE lesson_report_id = $1 ORDER BY id DESC LIMIT $2
     )`,
    [reportId, LESSON_AI_VERSION_LIMIT]
  );
  return rows[0];
}

app.get('/api/lesson-reports', requireAuth, async (req, res) => {
  const { date_from, date_to, group_id, search, limit, offset } = req.query;
  const conditions = [];
  const params = [];
  if (group_id) { params.push(group_id); conditions.push(`lr.group_id = $${params.length}`); }
  if (date_from) { params.push(date_from); conditions.push(`lr.lesson_date >= $${params.length}::date`); }
  if (date_to) { params.push(date_to); conditions.push(`lr.lesson_date <= $${params.length}::date`); }
  if (search?.trim()) { params.push(`%${search.trim()}%`); conditions.push(`lr.text ILIKE $${params.length}`); }
  const s = branchScope(req.user);
  if (!s.admin) {
    if (!s.ids.length) conditions.push('1 = 0');
    else conditions.push(`g.branch_id IN (${s.ids.map(id => `$${params.push(id)}`).join(',')})`);
  }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const from = `FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id LEFT JOIN users u ON u.id = lr.author_id${where}`;
  const { rows: crows } = await pool.query(`SELECT count(*)::int AS n ${from}`, params);
  const total = crows[0].n;
  const key = ['lessons:list:', scopeKey(req.user), date_from || '', date_to || '', group_id || '', search || '', limit || '', offset || ''].join(':');
  const rows = await cacheWrap(key, LESSON_REPORT_LIST_TTL_MS, async () => {
    const qparams = params.slice();
    let q = `SELECT lr.id, lr.group_id, lr.lesson_date, lr.lesson_time, lr.topic, lr.text, lr.author_id,
                    lr.text_original, lr.text_ai, lr.ai_status, lr.ai_checked_at, lr.ai_error,
                    lr.created_at, lr.updated_at, g.name AS group_name,
                    u.name AS author_name, u.username AS author_username
             ${from}
             ORDER BY lr.lesson_date DESC, lr.lesson_time DESC NULLS LAST, lr.id DESC`;
    const lim = parseInt(limit, 10);
    if (lim > 0) q += ` LIMIT $${qparams.push(lim)}`;
    const off = parseInt(offset, 10);
    if (off > 0) q += ` OFFSET $${qparams.push(off)}`;
    const r = await pool.query(q, qparams);
    return r.rows;
  });
  res.json({ items: rows, total });
});

app.get('/api/lesson-reports/topics', requireAuth, async (req, res) => {
  const bw = branchWhere(req.user, 'g');
  const { rows } = await pool.query(
    `SELECT DISTINCT lr.topic FROM lesson_reports lr
     JOIN groups g ON g.id = lr.group_id
     WHERE lr.topic IS NOT NULL AND lr.topic <> ''${bw.where}
     ORDER BY lr.topic`,
    bw.params
  );
  res.json(rows.map(r => r.topic));
});

app.get('/api/lesson-reports/by-topic', requireAuth, async (req, res) => {
  try {
    const topic = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
    if (!topic) return res.status(400).json({ error: 'Укажите тему' });
    const cond = ['lr.topic = $1'];
    const params = [topic];
    const s = branchScope(req.user);
    if (!s.admin) {
      if (!s.ids.length) cond.push('1 = 0');
      else { params.push(s.ids); cond.push(`g.branch_id = ANY($${params.length}::int[])`); }
    }
    const { rows } = await pool.query(
      `SELECT lr.id, lr.group_id, lr.lesson_date, lr.topic, lr.text, g.name AS group_name
       FROM lesson_reports lr
       JOIN groups g ON g.id = lr.group_id
       WHERE ${cond.join(' AND ')}
       ORDER BY lr.lesson_date DESC, lr.id DESC
       LIMIT 1`,
      params
    );
    res.json({ report: rows.length ? rows[0] : null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/lesson-reports/:id', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  res.json(report);
});

app.post('/api/lesson-reports', requireAuth, async (req, res) => {
  const { group_id, lesson_date, lesson_time, topic, text, ai_check } = req.body || {};
  const grp = await lessonReportGroup(req.user, group_id);
  if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
  const date = parseLessonReportDate(lesson_date);
  if (!date) return res.status(400).json({ error: 'Некорректная дата занятия' });
  const time = parseLessonReportTime(lesson_time);
  if (time === undefined) return res.status(400).json({ error: 'Некорректное время занятия' });
  const topicText = typeof topic === 'string' ? topic.trim() : '';
  if (topicText.length > LESSON_REPORT_TOPIC_MAX) return res.status(400).json({ error: `Тема занятия длиннее ${LESSON_REPORT_TOPIC_MAX} символов` });
  const body = typeof text === 'string' ? text.trim() : '';
  if (!body) return res.status(400).json({ error: 'Введите текст отчёта' });
  if (body.length > LESSON_REPORT_TEXT_MAX) return res.status(400).json({ error: `Текст отчёта длиннее ${LESSON_REPORT_TEXT_MAX} символов` });
  const { rows: existing } = await pool.query(
    'SELECT id FROM lesson_reports WHERE group_id = $1 AND lesson_date = $2',
    [grp.group.id, date]
  );
  if (existing.length) {
    return res.status(409).json({ error: 'За эту группу и дату отчёт уже есть — откройте его для редактирования', id: existing[0].id });
  }
  const aiWanted = ai_check === true && (await getSetting('lesson_ai_enabled', 'true')) !== 'false';
  const { rows } = await pool.query(
    `INSERT INTO lesson_reports (group_id, lesson_date, lesson_time, topic, text, text_original, text_ai, ai_status, ai_checked_at, ai_error, author_id, branch_id)
     VALUES ($1, $2::date, $3, $4, $5, $6, NULL, $7::text, CASE WHEN $7::text = 'none' THEN NULL ELSE now() END, NULL, $8, $9) RETURNING *`,
    [
      grp.group.id, date, time, topicText || null, body,
      aiWanted ? body : null,
      aiWanted ? 'pending' : 'none',
      req.user.id || null,
      grp.group.branch_id || null,
    ]
  );
  const created = rows[0];
  await saveLessonReportVersion(created.id, body, 'manual', req.user.id);
  await logAudit(req, 'lesson_report.create', { id: created.id, group_id: grp.group.id, lesson_date: date, ai_status: created.ai_status });
  invalidateLessonReports();
  invalidateStats();
  if (aiWanted) wakeLessonAiWorker();
  await pushNotification({
    type: 'lesson.report',
    title: `Отчёт о занятии: ${grp.group.name}`,
    body: body.slice(0, 300),
    link: 'lessons.html',
    target: { lesson_report_id: created.id, group_id: grp.group.id, lesson_date: date },
    branchId: grp.group.branch_id,
  });
  res.status(201).json(created);
});

app.put('/api/lesson-reports/:id', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  const { group_id, lesson_date, lesson_time, topic, text, ai_check } = req.body || {};
  let nextGroup = report.group_id;
  let nextBranch = report.branch_id;
  if (group_id !== undefined && group_id !== null && Number(group_id) !== report.group_id) {
    const grp = await lessonReportGroup(req.user, group_id);
    if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
    nextGroup = grp.group.id;
    nextBranch = grp.group.branch_id || null;
  }
  const curDate = String(report.lesson_date).slice(0, 10);
  let date = curDate;
  if (lesson_date !== undefined && lesson_date !== null && lesson_date !== '') {
    date = parseLessonReportDate(lesson_date);
    if (!date) return res.status(400).json({ error: 'Некорректная дата занятия' });
  }
  let time;
  if (lesson_time !== undefined) {
    time = parseLessonReportTime(lesson_time);
    if (time === undefined) return res.status(400).json({ error: 'Некорректное время занятия' });
  }
  const body = text === undefined ? null : (typeof text === 'string' ? text.trim() : '');
  if (text !== undefined && !body) return res.status(400).json({ error: 'Введите текст отчёта' });
  if (body && body.length > LESSON_REPORT_TEXT_MAX) return res.status(400).json({ error: `Текст отчёта длиннее ${LESSON_REPORT_TEXT_MAX} символов` });
  let topicText;
  if (topic !== undefined) {
    topicText = typeof topic === 'string' ? topic.trim() : '';
    if (topicText.length > LESSON_REPORT_TOPIC_MAX) return res.status(400).json({ error: `Тема занятия длиннее ${LESSON_REPORT_TOPIC_MAX} символов` });
  }
  if (date !== curDate || nextGroup !== report.group_id) {
    const { rows: clash } = await pool.query(
      'SELECT id FROM lesson_reports WHERE group_id = $1 AND lesson_date = $2 AND id <> $3',
      [nextGroup, date, report.id]
    );
    if (clash.length) return res.status(409).json({ error: 'За эту группу и дату уже есть другой отчёт', id: clash[0].id });
  }
  const nextTime = time === undefined ? report.lesson_time : time;
  const aiWanted = !!body && ai_check === true && (await getSetting('lesson_ai_enabled', 'true')) !== 'false';
  const { rows } = await pool.query(
    `UPDATE lesson_reports SET
       group_id = $8,
       branch_id = $9,
       lesson_date = $1::date,
       lesson_time = $2,
       topic = CASE WHEN $6::boolean THEN $3::text ELSE topic END,
       text = COALESCE($4, text),
       text_original = CASE WHEN $5::boolean THEN $4::text ELSE text_original END,
       text_ai = CASE WHEN $5::boolean THEN NULL ELSE text_ai END,
       ai_status = CASE WHEN $5::boolean THEN 'pending'::varchar ELSE ai_status END,
       ai_checked_at = CASE WHEN $5::boolean THEN now() ELSE ai_checked_at END,
       ai_error = CASE WHEN $5::boolean THEN NULL ELSE ai_error END,
       updated_at = now()
     WHERE id = $7 RETURNING *`,
    [date, nextTime, topicText === undefined ? null : (topicText || null), body, aiWanted, topic !== undefined, report.id, nextGroup, nextBranch]
  );
  const updated = rows[0];
  if (body) await saveLessonReportVersion(report.id, body, 'manual', req.user.id);
  await logAudit(req, 'lesson_report.update', { id: report.id, group_id: nextGroup, lesson_date: date, ai_status: updated.ai_status });
  invalidateLessonReports();
  invalidateStats();
  if (aiWanted) wakeLessonAiWorker();
  res.json(updated);
});

app.get('/api/lesson-reports/:id/versions', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  const { rows } = await pool.query(
    `SELECT v.id, v.lesson_report_id, v.text, v.source, v.created_at, u.name AS author_name, u.username AS author_username
     FROM lesson_report_versions v
     LEFT JOIN users u ON u.id = v.author_id
     WHERE v.lesson_report_id = $1
     ORDER BY v.id DESC LIMIT $2`,
    [report.id, LESSON_AI_VERSION_LIMIT]
  );
  res.json({ items: rows, current: report.text, author_id: report.author_id });
});

app.post('/api/lesson-reports/:id/versions/:versionId/restore', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  const vid = Number(req.params.versionId);
  if (!Number.isInteger(vid) || vid < 1) return res.status(400).json({ error: 'Некорректный идентификатор версии' });
  const { rows: vrows } = await pool.query(
    'SELECT * FROM lesson_report_versions WHERE id = $1 AND lesson_report_id = $2',
    [vid, report.id]
  );
  if (!vrows.length) return res.status(404).json({ error: 'Версия не найдена' });
  const version = vrows[0];
  const { rows } = await pool.query(
    `UPDATE lesson_reports SET text = $1, text_ai = NULL, ai_status = 'reverted', ai_error = NULL,
       ai_checked_at = now(), updated_at = now()
     WHERE id = $2 RETURNING *`,
    [version.text, report.id]
  );
  const d = textDiff(report.text || '', version.text);
  await saveLessonReportVersion(report.id, version.text, 'restore', req.user.id);
  await logAudit(req, 'lesson_report.version.restore', {
    id: report.id,
    source: 'ai_revert',
    changed: d.changed,
    fields: d.changed ? ['text'] : [],
    changes: d.changed
      ? [{ field: 'description', label: 'Текст отчёта', stats: d.stats, diff: d.segments, truncated: d.truncated }]
      : []
  });
  invalidateLessonReports();
  res.json(rows[0]);
});

app.get('/api/feedbacks/:id/versions', requireAuth, async (req, res) => {
  const fb = await feedbackById(req.user, req.params.id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  const { rows } = await pool.query(
    `SELECT v.id, v.feedback_id, v.text, v.source, v.created_at, u.name AS author_name, u.username AS author_username
     FROM feedback_versions v
     LEFT JOIN users u ON u.id = v.author_id
     WHERE v.feedback_id = $1
     ORDER BY v.id DESC LIMIT $2`,
    [fb.id, FEEDBACK_AI_VERSION_LIMIT]
  );
  res.json({ items: rows, current: fb.text, author_id: fb.author_id });
});

app.post('/api/feedbacks/:id/versions/:versionId/restore', requireAuth, async (req, res) => {
  const { fb, error, code } = await feedbackById(req.user, req.params.id);
  if (!fb) return res.status(code || 404).json({ error });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const vid = Number(req.params.versionId);
  if (!Number.isInteger(vid) || vid < 1) return res.status(400).json({ error: 'Некорректный идентификатор версии' });
  const { rows: vrows } = await pool.query(
    'SELECT * FROM feedback_versions WHERE id = $1 AND feedback_id = $2',
    [vid, fb.id]
  );
  if (!vrows.length) return res.status(404).json({ error: 'Версия не найдена' });
  const version = vrows[0];
  const { rows } = await pool.query(
    `UPDATE feedbacks SET text = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [version.text, fb.id]
  );
  const d = textDiff(fb.text || '', version.text);
  await saveFeedbackVersion(pool, fb.id, version.text, 'restore', req.user.id);
  await logAudit(req, 'feedback.version.restore', {
    id: fb.id,
    changed: d.changed,
    fields: d.changed ? ['text'] : [],
    changes: d.changed
      ? [{ field: 'description', label: 'Текст отзыва', stats: d.stats, diff: d.segments, truncated: d.truncated }]
      : []
  });
  invalidateFeedbacks();
  res.json(rows[0]);
});

app.post('/api/lesson-reports/:id/ai/revert', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  if (!report.text_original) return res.status(400).json({ error: 'Оригинал текста недоступен' });
  const { rows } = await pool.query(
    `UPDATE lesson_reports SET text = text_original, text_ai = NULL, ai_status = 'reverted',
       ai_error = NULL, ai_checked_at = now(), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [report.id]
  );
  const d = textDiff(report.text || '', rows[0].text || '');
  await saveLessonReportVersion(report.id, rows[0].text, 'restore', req.user.id);
  await logAudit(req, 'lesson_report.ai.revert', {
    id: report.id,
    source: 'ai_revert',
    changed: d.changed,
    fields: d.changed ? ['text'] : [],
    changes: d.changed
      ? [{ field: 'description', label: 'Текст отчёта', stats: d.stats, diff: d.segments, truncated: d.truncated }]
      : []
  });
  invalidateLessonReports();
  res.json(rows[0]);
});

app.delete('/api/lesson-reports/:id', requireAuth, async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  await pool.query('DELETE FROM lesson_reports WHERE id = $1', [report.id]);
  await logAudit(req, 'lesson_report.delete', { id: report.id, group_id: report.group_id, lesson_date: report.lesson_date });
  invalidateLessonReports();
  invalidateStats();
  res.json({ ok: true });
});

// --- Students CRUD ---
app.get('/api/students', apiLimiter, optionalAuth, async (req, res) => {
  const rows = await cacheWrap('students:list:' + scopeKey(req.user), PUBLIC_TTL_MS, async () => {
    const bw = req.user ? branchWhere(req.user, 'g') : { where: '', params: [] };
    const { rows } = await pool.query(
      `SELECT s.*, g.name AS group_name FROM students s
       LEFT JOIN groups g ON g.id = s.group_id
       WHERE s.deleted_at IS NULL${bw.where} ORDER BY s.name`,
      bw.params
    );
    return rows;
  });
  res.json(rows);
});

app.get('/api/students/names', requireAuth, async (req, res) => {
  const bw = branchWhere(req.user, 'g');
  const { rows } = await pool.query(
    `SELECT DISTINCT e.student_name AS name FROM entries e
     JOIN groups g ON g.id = e.group_id
     WHERE e.student_name IS NOT NULL AND e.student_name <> ''
       AND e.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM students s
         WHERE TRIM(s.name) = TRIM(e.student_name) AND s.deleted_at IS NOT NULL
       )${bw.where}
     ORDER BY name`,
    bw.params
  );
  res.json(rows.map(r => r.name));
});

app.get('/api/students/names-with-groups', requireAuth, async (req, res) => {
  const bw = branchWhere(req.user, 'g');
  const params = bw.params.slice();
  const q = bindTz(
    `SELECT DISTINCT ON (e.student_name) e.student_name AS name, e.group_id, g.name AS group_name,
            to_char(e.created_at AT TIME ZONE $TZ$, 'YYYY-MM-DD') AS last_date
     FROM entries e
     JOIN groups g ON g.id = e.group_id
     WHERE e.student_name IS NOT NULL AND e.student_name <> '' AND e.deleted_at IS NULL${bw.where}
     ORDER BY e.student_name, e.created_at DESC NULLS LAST, e.id DESC`,
    params, await appTimezone()
  );
  const { rows } = await pool.query(q.sql, q.params);
  res.json(rows);
});

app.get('/api/students/works-by-name', requireAuth, async (req, res) => {
  const name = String(req.query.name || '').trim().slice(0, 150);
  if (!name) return res.json({ photos: [] });
  let limit = 3;
  let excludeEntry = null;
  try {
    limit = optInt(req.query.limit, 1, 24) ?? 3;
    excludeEntry = optInt(req.query.exclude_entry, 1, Infinity);
  } catch {
    return res.status(400).json({ error: 'Неверный limit' });
  }
  const bs = branchScope(req.user);
  const params = [name];
  let branch = '';
  if (!bs.admin) {
    if (!bs.ids.length) return res.json({ photos: [] });
    params.push(bs.ids);
    branch = ` AND g.branch_id = ANY($${params.length}::int[])`;
  }
  let excl = '';
  if (excludeEntry) {
    params.push(excludeEntry);
    excl = ` AND e.id <> $${params.length}`;
  }
  params.push(limit);
  const { rows } = await pool.query(
    `SELECT path FROM (
       SELECT e.photo_path AS path, e.created_at AS ca
         FROM entries e JOIN groups g ON g.id = e.group_id
        WHERE e.student_name = $1 AND e.deleted_at IS NULL AND e.photo_path IS NOT NULL${branch}${excl}
       UNION ALL
       SELECT ep.photo_path AS path, e.created_at AS ca
         FROM entries e JOIN groups g ON g.id = e.group_id JOIN entry_photos ep ON ep.entry_id = e.id
        WHERE e.student_name = $1 AND e.deleted_at IS NULL AND ep.photo_path IS NOT NULL${branch}${excl}
     ) u
     GROUP BY path
     ORDER BY MAX(ca) DESC NULLS LAST
     LIMIT $${params.length}`,
    params
  );
  res.json({ photos: rows.map(r => r.path) });
});

app.get('/api/students/image-files-by-name', requireAuth, async (req, res) => {
  const name = String(req.query.name || '').trim().slice(0, 150);
  if (!name) return res.json({ files: [] });
  let limit = 3;
  try {
    limit = optInt(req.query.limit, 1, 24) ?? 3;
  } catch {
    return res.status(400).json({ error: 'Неверный limit' });
  }
  const bs = branchScope(req.user);
  const params = [name];
  let branch = '';
  if (!bs.admin) {
    if (!bs.ids.length) return res.json({ files: [] });
    params.push(bs.ids);
    branch = ` AND g.branch_id = ANY($${params.length}::int[])`;
  }
  params.push(limit);
  const { rows } = await pool.query(
    `SELECT pf.token, pf.name
       FROM project_files pf
       JOIN entries e ON e.id = pf.entry_id
       JOIN groups g ON g.id = e.group_id
      WHERE e.student_name = $1 AND e.deleted_at IS NULL AND pf.detached_at IS NULL
        AND lower(pf.name) ~ '\\.(jpe?g|jfif|png|gif|webp|bmp|avif)$'${branch}
      ORDER BY pf.id DESC
      LIMIT $${params.length}`,
    params
  );
  res.json({ files: rows.map(r => ({ token: r.token, name: r.name })) });
});

app.post('/api/students', requireAuth, async (req, res) => {
  const { name, group_id } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const gid = group_id ? Number(group_id) : null;
  if (req.user.role !== 'admin' && gid && !(await groupBelongsToBranches(req.user, gid))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO students (name, group_id) VALUES ($1, $2) RETURNING *',
      [name.trim(), gid]
    );
    await logAudit(req, 'student.create', { id: rows[0].id, name: name.trim() });
    invalidateStudents();
    invalidateStats();
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') {
      const { rows: revived } = await pool.query(
        'UPDATE students SET deleted_at = NULL, purge_at = NULL, group_id = $2, status = \'active\' WHERE name = $1 AND deleted_at IS NOT NULL RETURNING *',
        [name.trim(), gid]
      );
      if (revived.length) {
        await logAudit(req, 'student.create', { id: revived[0].id, name: name.trim(), restored: true });
        invalidateStudents();
        invalidateStats();
        return res.status(201).json(revived[0]);
      }
      return res.status(409).json({ error: 'Duplicate' });
    }
    throw e;
  }
});

app.put('/api/students/:id', requireAuth, async (req, res) => {
  const { name, group_id, status } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const nextStatus = normalizeStudentStatus(status);
  if (nextStatus === null) return res.status(400).json({ error: 'Неверный статус ученика' });
  const newGid = group_id === undefined || group_id === null || group_id === '' ? null : Number(group_id);
  if (req.user.role !== 'admin') {
    const { rows: cur } = await pool.query(
      `SELECT s.group_id FROM students s LEFT JOIN groups g ON g.id = s.group_id WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [req.params.id]
    );
    if (!cur.length) return res.status(404).json({ error: 'Not found' });
    const curGid = cur[0].group_id;
    if (curGid && !(await groupBelongsToBranches(req.user, curGid))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
    if (newGid && !(await groupBelongsToBranches(req.user, newGid))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
  }
  try {
    const { rows } = await pool.query(
      `UPDATE students SET
        name = $1,
        group_id = $2,
        status = COALESCE($3::text, status)
       WHERE id = $4 AND deleted_at IS NULL RETURNING *`,
      [name.trim(), newGid, nextStatus || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    await logAudit(req, 'student.update', { id: req.params.id, name: name.trim(), status: rows[0].status });
    invalidateStudents();
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Duplicate' });
    throw e;
  }
});

app.post('/api/students/batch-group', requireAuth, async (req, res) => {
  const { group_id, student_ids } = req.body;
  if (!group_id || !Array.isArray(student_ids) || !student_ids.length) {
    return res.status(400).json({ error: 'group_id and student_ids required' });
  }
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, group_id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const ids = [...new Set(student_ids.map(Number).filter(Boolean))];
  if (!ids.length) return res.status(400).json({ error: 'No valid students' });
  const params = [group_id, ...ids];
  const placeholders = ids.map((_, i) => `$${i + 2}`).join(',');
  const { rows } = await pool.query(
    `UPDATE students SET group_id = $1 WHERE id IN (${placeholders}) AND deleted_at IS NULL RETURNING id`,
    params
  );
  await logAudit(req, 'student.batch-group', { group_id, count: rows.length });
  invalidateStudents();
  res.json({ ok: true, updated: rows.length });
});

app.delete('/api/students/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows: cur } = await pool.query(
      'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL', [req.params.id]
    );
    if (!cur.length) return res.status(404).json({ error: 'Not found' });
    const gid = cur[0].group_id;
    if (!(await groupBelongsToBranches(req.user, gid))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  const result = await pool.query(
    'UPDATE students SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Ученик не найден или уже в корзине' });
  }
  await logAudit(req, 'student.soft-delete', { id: req.params.id });
  invalidateStudents();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/students/:id/restore', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows: cur } = await pool.query(
      'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NOT NULL', [req.params.id]
    );
    if (!cur.length) return res.status(404).json({ error: 'Not found' });
    const gid = cur[0].group_id;
    if (!(await groupBelongsToBranches(req.user, gid))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  const result = await pool.query(
    'UPDATE students SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Ученик не найден или не в корзине' });
  }
  await logAudit(req, 'student.restore', { id: req.params.id });
  invalidateStudents();
  invalidateStats();
  res.json({ ok: true });
});

app.delete('/api/students/:id/permanent', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows: cur } = await pool.query(
      'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.deleted_at IS NOT NULL', [req.params.id]
    );
    if (!cur.length) return res.status(404).json({ error: 'Not found' });
    const gid = cur[0].group_id;
    if (!(await groupBelongsToBranches(req.user, gid))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  const days = await trashPurgeDays();
  const result = await pool.query(
    `UPDATE students SET purge_at = now() + ($2 || ' days')::interval WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NULL`,
    [req.params.id, days]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Ученик не найден, не в корзине или уже помечен на удаление' });
  }
  await logAudit(req, 'student.schedule-delete', { id: req.params.id, days });
  invalidateStudents();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/students/:id/unschedule', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows: cur } = await pool.query(
      'SELECT s.group_id FROM students s WHERE s.id = $1 AND s.purge_at IS NOT NULL', [req.params.id]
    );
    if (!cur.length) return res.status(404).json({ error: 'Not found' });
    const gid = cur[0].group_id;
    if (!(await groupBelongsToBranches(req.user, gid))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  const result = await pool.query(
    'UPDATE students SET purge_at = NULL WHERE id = $1 AND purge_at IS NOT NULL', [req.params.id]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Ученик не найден или не помечен на удаление' });
  }
  await logAudit(req, 'student.unschedule', { id: req.params.id });
  invalidateStudents();
  invalidateStats();
  res.json({ ok: true });
});

async function studentProfileAccess(user, id) {
  const { rows } = await pool.query(
    'SELECT id, name, group_id, photo_path, profile FROM students WHERE id = $1 AND deleted_at IS NULL',
    [id]
  );
  if (!rows.length) return { found: false };
  const gid = rows[0].group_id;
  if (user.role !== 'admin' && gid && !(await groupBelongsToBranches(user, gid))) {
    return { found: false, forbidden: true };
  }
  return { found: true, student: rows[0] };
}

app.get('/api/students/:id/profile', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  res.json({ ...acc.student, profile: acc.student.profile || null });
});

app.put('/api/students/:id/profile', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  let profile;
  let photoPath;
  try {
    profile = sanitizeStudentProfile(req.body?.profile);
    photoPath = req.body?.photo_path === undefined ? undefined : optUploadPath(req.body.photo_path, 255);
  } catch (e) {
    return res.status(400).json({ error: 'Неверные данные профиля: ' + e.message });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  const sets = ['profile = $1'];
  const params = [profile ? JSON.stringify(profile) : null];
  if (photoPath !== undefined) {
    params.push(photoPath);
    sets.push(`photo_path = $${params.length}`);
  }
  params.push(id);
  const { rows } = await pool.query(
    `UPDATE students SET ${sets.join(', ')} WHERE id = $${params.length}
     RETURNING id, name, group_id, photo_path, profile`,
    params
  );
  await logAudit(req, 'student.profile.update', { id, name: acc.student.name, blocks: profile ? Object.keys(profile) : [] });
  invalidateStudents();
  res.json(rows[0]);
});

const studentPhotoUpload = upload.single('photo');

app.get('/api/students/:id/photos', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  const { rows } = await pool.query(
    'SELECT id, photo_path, created_at FROM student_photos WHERE student_id = $1 ORDER BY id DESC',
    [id]
  );
  res.json({ photos: rows, photo_path: acc.student.photo_path || null });
});

app.get('/api/students/:id/overview', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  const student = acc.student;
  const name = student.name;
  const LIST_LIMIT = 200;
  try {
    const bs = branchScope(req.user);
    const eConds = ['e.student_name = $1', 'e.deleted_at IS NULL'];
    const eParams = [name];
    if (bs.ids) {
      if (!bs.ids.length) eConds.push('1 = 0');
      else { eParams.push(bs.ids); eConds.push(`g.branch_id = ANY($${eParams.length}::int[])`); }
    }
    const eWhere = eConds.join(' AND ');

    const fConds = ['f.resident = $1', 'f.deleted_at IS NULL'];
    const fParams = [name];
    if (bs.ids) {
      if (!bs.ids.length) fConds.push('1 = 0');
      else { fParams.push(bs.ids); fConds.push(`f.branch_id = ANY($${fParams.length}::int[])`); }
    }
    const fWhere = fConds.join(' AND ');

    const [groupRes, entriesTotalRes, entriesRes, fbTotalRes, fbRes, shortsTotalRes, shortsRes, photosRes, facesRes, achList, quizResults] = await Promise.all([
      student.group_id ? pool.query('SELECT id, name FROM groups WHERE id = $1', [student.group_id]) : Promise.resolve({ rows: [] }),
      pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE ${eWhere}`, eParams),
      (() => {
        const p = eParams.slice();
        p.push(LIST_LIMIT);
        return pool.query(
          `SELECT e.id, e.description, e.created_at, e.ai_status, e.module_id, e.group_id, e.photo_path, e.photo_original_path,
                  g.name AS group_name, m.name AS module_name
           FROM entries e JOIN groups g ON g.id = e.group_id
           LEFT JOIN modules m ON m.id = e.module_id
           WHERE ${eWhere} ORDER BY e.created_at DESC LIMIT $${p.length}`,
          p
        );
      })(),
      pool.query(`SELECT count(*)::int AS n FROM feedbacks f WHERE ${fWhere}`, fParams),
      (() => {
        const p = fParams.slice();
        p.push(LIST_LIMIT);
        return pool.query(
          `SELECT f.id, f.feedback_date, f.topic, f.text, f.ai_status, f.sent_at, f.group_id, f.created_at, f.author_id,
                  g.name AS group_name
           FROM feedbacks f LEFT JOIN groups g ON g.id = f.group_id
           WHERE ${fWhere} ORDER BY f.feedback_date DESC NULLS LAST, f.id DESC LIMIT $${p.length}`,
          p
        );
      })(),
      pool.query('SELECT count(*)::int AS n FROM short_messages WHERE resident = $1 AND deleted_at IS NULL', [name]),
      pool.query(
        `SELECT sm.id, sm.resident, sm.lesson_date, sm.topic, sm.message, sm.used, sm.used_at, sm.created_at,
                u.name AS author_name, u.username AS author_username
         FROM short_messages sm LEFT JOIN users u ON u.id = sm.author_id
         WHERE sm.resident = $1 AND sm.deleted_at IS NULL
         ORDER BY sm.lesson_date DESC, sm.id DESC LIMIT $2`,
        [name, LIST_LIMIT]
      ),
      pool.query('SELECT id, photo_path, created_at FROM student_photos WHERE student_id = $1 ORDER BY id DESC LIMIT $2', [id, LIST_LIMIT]),
      pool.query(
        `SELECT
           (SELECT count(*)::int FROM student_face_refs WHERE student_id = $1) AS refs,
           (SELECT count(*)::int FROM photo_faces WHERE student_id = $1) AS found,
           (SELECT count(*)::int FROM photo_faces WHERE student_id IS NULL AND best_student_id = $1 AND best_score >= $2) AS similar`,
        [id, FACE_CANDIDATE_MIN]
      ),
      achListForStudent(pool, id),
      studentQuizResults(pool, id, req.user).catch(e => {
        console.error('student quizzes:', e);
        return { items: [], total: 0 };
      }),
    ]);

    const entryIds = entriesRes.rows.map(r => r.id);
    if (entryIds.length) {
      const pr = await pool.query(
        'SELECT id, entry_id, photo_path, caption FROM entry_photos WHERE entry_id = ANY($1) ORDER BY sort_order, id',
        [entryIds]
      );
      const byEntry = {};
      pr.rows.forEach(p => { (byEntry[p.entry_id] = byEntry[p.entry_id] || []).push(p); });
      entriesRes.rows.forEach(r => { r.photos = byEntry[r.id] || []; });
    } else {
      entriesRes.rows.forEach(r => { r.photos = []; });
    }

    const faces = facesRes.rows[0] || {};
    res.json({
      student: { ...student, group_name: groupRes.rows[0]?.name || null, profile: student.profile || null },
      entries: { items: entriesRes.rows, total: entriesTotalRes.rows[0].n },
      feedbacks: { items: fbRes.rows, total: fbTotalRes.rows[0].n },
      shorts: { items: shortsRes.rows, total: shortsTotalRes.rows[0].n },
      photos: { items: photosRes.rows, photo_path: student.photo_path || null },
      faces: { refs: faces.refs || 0, found: faces.found || 0, similar: faces.similar || 0 },
      achievements: achList || { items: [], total: 0 },
      quizzes: quizResults || { items: [], total: 0 },
    });
  } catch (e) {
    console.error('student overview:', e);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/students/:id/achievements', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    res.json(await achListForStudent(pool, id));
  } catch (e) {
    achError(res, e, 'Не удалось получить достижения', 'student achievements list');
  }
});

app.post('/api/students/:id/achievements', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  let fields;
  try {
    fields = achRecordFields(req.body);
  } catch (e) {
    return res.status(400).json({ error: achFieldsError(e) });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    const item = await achCreateRecord(pool, { ...fields, studentId: id, authorId: req.user.id });
    await logAudit(req, 'achievement.create', { id: item.id, student_id: id, type_name: item.type_name });
    invalidateStudents();
    res.json({ item });
  } catch (e) {
    achError(res, e, 'Не удалось добавить достижение', 'student achievement create');
  }
});

app.put('/api/students/:id/achievements/:aid', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  let aid;
  try {
    aid = reqInt(req.params.aid);
  } catch {
    return res.status(400).json({ error: 'Неверный id достижения' });
  }
  let fields;
  try {
    fields = achRecordFields(req.body);
  } catch (e) {
    return res.status(400).json({ error: achFieldsError(e) });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    const item = await achUpdateRecord(pool, id, aid, fields);
    await logAudit(req, 'achievement.update', { id: aid, student_id: id, type_name: item.type_name });
    invalidateStudents();
    res.json({ item });
  } catch (e) {
    achError(res, e, 'Не удалось обновить достижение', 'student achievement update');
  }
});

app.delete('/api/students/:id/achievements/:aid', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  let aid;
  try {
    aid = reqInt(req.params.aid);
  } catch {
    return res.status(400).json({ error: 'Неверный id достижения' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    const item = await achDeleteRecord(pool, id, aid);
    await logAudit(req, 'achievement.delete', { id: aid, student_id: id, type_name: item.type_name });
    invalidateStudents();
    res.json({ ok: true });
  } catch (e) {
    achError(res, e, 'Не удалось удалить достижение', 'student achievement delete');
  }
});

app.post('/api/students/:id/photos', requireAuth, (req, res, next) => {
  studentPhotoUpload(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Фото: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    removeUpload(req.file);
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    removeUpload(req.file);
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    await convertPhoto(req.file);
    const photoPath = `/uploads/${req.file.filename}`;
    const { rows } = await pool.query(
      'INSERT INTO student_photos (student_id, photo_path) VALUES ($1, $2) RETURNING id, photo_path, created_at',
      [id, photoPath]
    );
    if (!acc.student.photo_path) {
      await pool.query('UPDATE students SET photo_path = $1 WHERE id = $2', [photoPath, id]);
    }
    await logAudit(req, 'student.photo.create', { id, photo_path: photoPath });
    invalidateStudents();
    invalidateShare();
    res.status(201).json(rows[0]);
  } catch (e) {
    safeUnlink(`uploads/${req.file.filename}`);
    console.error('POST /api/students/:id/photos:', e);
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/students/:id/photos/:pid', requireAuth, async (req, res) => {
  let id, pid;
  try {
    id = reqInt(req.params.id);
    pid = reqInt(req.params.pid);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  const { rows } = await pool.query(
    'SELECT id, photo_path FROM student_photos WHERE id = $1 AND student_id = $2',
    [pid, id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
  const { rows: rest } = await pool.query(
    'SELECT photo_path FROM student_photos WHERE student_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1',
    [id, pid]
  );
  try {
    await pool.query('DELETE FROM student_photos WHERE id = $1', [pid]);
    if (acc.student.photo_path === rows[0].photo_path) {
      const next = rest.length ? rest[0].photo_path : null;
      await pool.query('UPDATE students SET photo_path = $1 WHERE id = $2', [next, id]);
    }
    safeUnlink(rows[0].photo_path);
    await logAudit(req, 'student.photo.delete', { id, photo_path: rows[0].photo_path });
    invalidateStudents();
    invalidateShare();
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/students/:id/photos/:pid:', e);
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/students/:id/photos/:pid/main', requireAuth, async (req, res) => {
  let id, pid;
  try {
    id = reqInt(req.params.id);
    pid = reqInt(req.params.pid);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  const { rows } = await pool.query(
    'SELECT photo_path FROM student_photos WHERE id = $1 AND student_id = $2',
    [pid, id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
  await pool.query('UPDATE students SET photo_path = $1 WHERE id = $2', [rows[0].photo_path, id]);
  await logAudit(req, 'student.photo.main', { id, photo_path: rows[0].photo_path });
  invalidateStudents();
  invalidateShare();
  res.json({ ok: true, photo_path: rows[0].photo_path });
});

function fmtLongDate(iso, tz) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: validTimezone(tz) ? tz : DEFAULT_TIMEZONE });
}

app.get('/api/export/student', requireAuth, async (req, res) => {
  let name;
  try {
    name = reqStr(req.query.name, 150);
  } catch {
    return res.status(400).json({ error: 'Укажите имя резидента' });
  }
  const LESSON_REPORTS_LIMIT = 60;
  const opts = {
    includeEntries: req.query.include_entries !== '0',
    includePhotos: req.query.include_photos !== '0',
    includeFiles: req.query.include_files !== '0',
    includeCaptions: req.query.include_captions !== '0',
    includeReports: req.query.include_reports !== '0',
    showDates: req.query.show_dates !== '0',
  };
  if (!opts.includeEntries && !opts.includePhotos && !opts.includeFiles) {
    return res.status(400).json({ error: 'Выберите, что включать в отчёт' });
  }
  let dateFrom = null;
  let dateTo = null;
  try {
    if (req.query.date_from) dateFrom = optDate(req.query.date_from);
    if (req.query.date_to) dateTo = optDate(req.query.date_to);
  } catch {
    return res.status(400).json({ error: 'Неверный период' });
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return res.status(400).json({ error: 'Дата «С» позже даты «По»' });
  }
  const hasPeriod = !!(dateFrom || dateTo);
  try {
    const conds = ['e.student_name = $1', 'e.deleted_at IS NULL'];
    const params = [name];
    const bw = branchWhere(req.user, 'g');
    if (dateFrom) {
      params.push(dateFrom);
      conds.push(`e.created_at >= ${tzDayStart(params.length)}`);
    }
    if (dateTo) {
      params.push(dateTo);
      conds.push(`e.created_at < ${tzDayEnd(params.length)}`);
    }
    if (bw.params.length) {
      const start = params.length + 1;
      conds.push(`g.branch_id IN (${bw.params.map((_, i) => '$' + (start + i)).join(',')})`);
      params.push(...bw.params);
    }
    const condStr = bindTz(conds.join(' AND '), params, await appTimezone()).sql;
    const whereStr = ' WHERE ' + condStr;
    const [studRes, entriesRes, photosRes, mainsRes, filesRes, modulesRes, groupPhotosRes] = await Promise.all([
      pool.query(
        `SELECT s.id, s.name, s.created_at, s.group_id, s.photo_path, s.profile,
                g.name AS group_name, b.name AS branch_name
         FROM students s
         LEFT JOIN groups g ON g.id = s.group_id
         LEFT JOIN branches b ON b.id = g.branch_id
         WHERE s.deleted_at IS NULL AND s.name = $1`,
        [name]
      ),
      pool.query(`SELECT e.id, e.description, e.created_at, e.module_id, e.ai_status, e.group_id, g.name AS group_name, m.name AS module_name
                  FROM entries e JOIN groups g ON g.id = e.group_id
                  LEFT JOIN modules m ON m.id = e.module_id${whereStr}
                  ORDER BY e.created_at DESC`, params),
      pool.query(`SELECT ep.photo_path, ep.caption, ep.entry_id, e.description, e.created_at, g.name AS group_name
                  FROM entry_photos ep
                  JOIN entries e ON e.id = ep.entry_id
                  JOIN groups g ON g.id = e.group_id${whereStr}
                  ORDER BY e.created_at DESC, ep.sort_order ASC, ep.id ASC`, params),
      pool.query(`SELECT e.photo_path, e.description, e.created_at, e.id AS entry_id, g.name AS group_name
                  FROM entries e JOIN groups g ON g.id = e.group_id
                  WHERE e.photo_path IS NOT NULL AND ${condStr}
                  ORDER BY e.created_at DESC`, params),
      pool.query(`SELECT pf.path, pf.name, pf.entry_id, e.created_at, e.description, g.name AS group_name, m.name AS module_name
                  FROM project_files pf
                  JOIN entries e ON e.id = pf.entry_id
                  JOIN groups g ON g.id = e.group_id
                  LEFT JOIN modules m ON m.id = e.module_id
                  WHERE ${condStr} AND pf.detached_at IS NULL
                  ORDER BY e.created_at DESC, pf.id DESC`, params),
      pool.query(`SELECT m.id, m.name, m.lessons_count,
                         count(e.id)::int AS entries_count,
                         min(e.created_at) AS first_at, max(e.created_at) AS last_at
                  FROM entries e
                  JOIN groups g ON g.id = e.group_id
                  JOIN modules m ON m.id = e.module_id
                  WHERE ${condStr}
                  GROUP BY m.id ORDER BY min(e.created_at)`, params),
      pool.query(`SELECT gp.photo_path, gp.caption, gp.taken_at, gp.created_at, g.name AS group_name
                  FROM group_photos gp
                  JOIN groups g ON g.id = gp.group_id
                  WHERE gp.group_id = (SELECT group_id FROM students WHERE name = $1 AND deleted_at IS NULL)
                  ORDER BY gp.sort_order ASC, gp.created_at DESC`, [name]),
    ]);
    const entryRows = entriesRes.rows;
    if (!entryRows.length && !photosRes.rows.length && !filesRes.rows.length) {
      return res.status(404).json({ error: hasPeriod ? 'Нет данных за выбранный период' : 'У резидента нет данных для отчёта' });
    }
    const student = studRes.rows[0] || { name };
    const studentPhotosRes = student.id
      ? await pool.query('SELECT photo_path, created_at FROM student_photos WHERE student_id = $1 ORDER BY id DESC', [student.id])
      : { rows: [] };
    const lessonReportsRes = opts.includeReports
      ? await (async () => {
          const groupIds = [...new Set([student.group_id, ...entryRows.map(e => e.group_id)].filter(id => Number.isInteger(id)))];
          if (!groupIds.length) return { rows: [], truncated: false };
          const conds = ['lr.group_id = ANY($1::int[])'];
          const rp = [groupIds];
          if (dateFrom) {
            rp.push(dateFrom);
            conds.push(`lr.lesson_date >= $${rp.length}`);
          }
          if (dateTo) {
            rp.push(dateTo);
            conds.push(`lr.lesson_date <= $${rp.length}`);
          }
          if (bw.params.length) {
            const start = rp.length + 1;
            conds.push(`g.branch_id IN (${bw.params.map((_, i) => '$' + (start + i)).join(',')})`);
            rp.push(...bw.params);
          }
          const { rows } = await pool.query(
            `SELECT lr.id, lr.group_id, lr.lesson_date, lr.lesson_time, lr.topic, lr.text, g.name AS group_name
             FROM lesson_reports lr
             JOIN groups g ON g.id = lr.group_id
             WHERE ${conds.join(' AND ')}
             ORDER BY lr.lesson_date DESC, lr.lesson_time DESC NULLS LAST
             LIMIT $${rp.length + 1}`, [...rp, LESSON_REPORTS_LIMIT + 1]);
          return { rows, truncated: rows.length > LESSON_REPORTS_LIMIT };
        })()
      : { rows: [], truncated: false };
    const zip = createZipWriter();
    if (opts.includePhotos) zip.addDir('photos');
    if (opts.includeFiles) zip.addDir('files');

    let logoFile = null;
    const logoSetting = await getSetting('system_logo', '');
    if (isSafeUploadPath(logoSetting)) {
      const logoKey = logoSetting.slice('/uploads/'.length);
      const logoData = await storage.getBuffer(logoKey);
      if (logoData) {
        const logoExt = (path.extname(logoKey) || '.png').toLowerCase();
        logoFile = 'logo' + (/^\.[a-z0-9]{1,5}$/.test(logoExt) ? logoExt : '.png');
        zip.addFile(logoFile, logoData, new Date());
      }
    }

    const seenPhotos = new Set();
    const photosBuilt = [];
    async function addPhoto(p) {
      if (!isSafeUploadPath(p.photo_path)) return;
      const stored = p.photo_path.slice('/uploads/'.length);
      if (seenPhotos.has(stored)) return;
      seenPhotos.add(stored);
      const data = await storage.getBuffer(stored);
      if (!data) return;
      const ts = p.created_at ? new Date(p.created_at) : new Date();
      zip.addFile('photos/' + stored, data, ts);
      photosBuilt.push({
        stored,
        caption: p.caption || null,
        createdAt: p.created_at || null,
        desc: p.description || null,
        entryId: p.entry_id || null,
        groupName: p.group_name || null,
      });
    }
    let avatarStored = null;
    if (opts.includePhotos) {
      const profilePhoto = (student.profile && student.profile.photo_path) || student.photo_path;
      if (profilePhoto && isSafeUploadPath(profilePhoto)) {
        const stored = profilePhoto.slice('/uploads/'.length);
        if (await storage.exists(stored)) avatarStored = stored;
      }
      for (const p of photosRes.rows) await addPhoto(p);
      for (const m of mainsRes.rows) await addPhoto(m);
      photosBuilt.sort((a, b) => new Date(b.createdAt || Date.now()) - new Date(a.createdAt || Date.now()));
    }

    const studentPhotosBuilt = [];
    if (opts.includePhotos) {
      const mainPath = (student.profile && student.profile.photo_path) || student.photo_path || null;
      for (const sp of studentPhotosRes.rows) {
        if (!isSafeUploadPath(sp.photo_path)) continue;
        const stored = sp.photo_path.slice('/uploads/'.length);
        if (studentPhotosBuilt.some(p => p.stored === stored)) continue;
        if (!seenPhotos.has(stored)) {
          const data = await storage.getBuffer(stored);
          if (!data) continue;
          zip.addFile('photos/' + stored, data, sp.created_at ? new Date(sp.created_at) : new Date());
          seenPhotos.add(stored);
        }
        studentPhotosBuilt.push({
          stored,
          createdAt: sp.created_at || null,
          main: sp.photo_path === mainPath,
        });
      }
      if (avatarStored && !studentPhotosBuilt.some(p => p.stored === avatarStored)) {
        if (!seenPhotos.has(avatarStored)) {
          const data = await storage.getBuffer(avatarStored);
          if (data) {
            zip.addFile('photos/' + avatarStored, data, student.created_at ? new Date(student.created_at) : new Date());
            seenPhotos.add(avatarStored);
          }
        }
        studentPhotosBuilt.unshift({ stored: avatarStored, createdAt: student.created_at || null, main: true });
      }
      const mi = studentPhotosBuilt.findIndex(p => p.main);
      if (mi > 0) studentPhotosBuilt.unshift(studentPhotosBuilt.splice(mi, 1)[0]);
    }

    const groupPhotosBuilt = [];
    if (opts.includePhotos) {
      for (const gp of groupPhotosRes.rows) {
        if (!isSafeUploadPath(gp.photo_path)) continue;
        const stored = gp.photo_path.slice('/uploads/'.length);
        if (seenPhotos.has(stored)) continue;
        const data = await storage.getBuffer(stored);
        if (!data) continue;
        const ts = gp.taken_at || gp.created_at || new Date();
        zip.addFile('photos/' + stored, data, new Date(ts));
        seenPhotos.add(stored);
        groupPhotosBuilt.push({
          stored,
          caption: gp.caption || null,
          takenAt: gp.taken_at || null,
          createdAt: gp.created_at || null,
          groupName: gp.group_name || null,
        });
      }
    }

    const seenFiles = new Map();
    const filesBuilt = [];
    if (opts.includeFiles) {
      for (const f of filesRes.rows) {
        if (!isSafeUploadPath(f.path)) continue;
        const stored = f.path.slice('/uploads/'.length);
        const data = await storage.getBuffer(stored);
        if (!data) continue;
        let base = String(f.name || 'file').replace(/[\\/:*?"<>|]/g, '_').replace(/^[.\s]+/, '').slice(0, 120) || 'file';
        const ext = path.extname(base);
        const stem = ext ? base.slice(0, -ext.length) : base;
        let saved = base;
        let n = 1;
        while (seenFiles.has(saved)) {
          n++;
          saved = `${stem}(${n})${ext}`;
        }
        seenFiles.set(saved, true);
        zip.addFile('files/' + saved, data, new Date(f.created_at));
        filesBuilt.push({
          saved,
          original: f.name,
          ext: ext ? ext.slice(1).toUpperCase() : '',
          size: data.length,
          createdAt: f.created_at,
          entryId: f.entry_id,
          desc: f.description || null,
          moduleName: f.module_name || null,
          groupName: f.group_name || null,
        });
      }
    }

    let period = null;
    if (hasPeriod) {
      const exportTz = await appTimezone();
      period = `Период: ${dateFrom ? fmtLongDate(dateFrom + 'T00:00:00', exportTz) : 'начало'} — ${dateTo ? fmtLongDate(dateTo + 'T00:00:00', exportTz) : 'сегодня'}`;
    }

    const reportData = {
      name,
      student: {
        id: student.id || null,
        name: student.name || name,
        created_at: student.created_at || null,
        group_name: student.group_name || null,
        branch_name: student.branch_name || null,
      },
      profile: student.profile || null,
      entries: entryRows,
      modules: modulesRes.rows,
      photos: photosBuilt,
      groupPhotos: groupPhotosBuilt,
      studentPhotos: studentPhotosBuilt,
      files: filesBuilt,
      lessonReports: opts.includeReports ? lessonReportsRes.rows.slice(0, LESSON_REPORTS_LIMIT) : [],
      lessonReportsTruncated: opts.includeReports && lessonReportsRes.truncated,
      hour12: await appHour12(),
      generatedAt: new Date(),
      period,
      logo: logoFile,
    };
    const html = renderStudentReport(reportData, opts);
    zip.addFile('index.html', Buffer.from(html, 'utf8'));
    const meta = {
      exported_at: new Date().toISOString(),
      student: reportData.student,
      profile: student.profile || null,
      period: period || null,
      totals: { entries: entryRows.length, modules: modulesRes.rows.length, photos: photosBuilt.length, files: filesBuilt.length, groupPhotos: groupPhotosBuilt.length, studentPhotos: studentPhotosBuilt.length, lessonReports: reportData.lessonReports.length },
      options: opts,
      entries: entryRows.map(e => ({ id: e.id, group: e.group_name, module: e.module_name || null, created_at: e.created_at, ai_status: e.ai_status, description: e.description })),
      photos: photosBuilt.map(p => ({ file: 'photos/' + p.stored, caption: p.caption, created_at: p.createdAt, entry_id: p.entryId })),
      student_photos: studentPhotosBuilt.map(p => ({ file: 'photos/' + p.stored, main: !!p.main, created_at: p.createdAt })),
      files: filesBuilt.map(f => ({ file: 'files/' + f.saved, name: f.original, size: f.size, created_at: f.createdAt, entry_id: f.entryId })),
      lesson_reports: reportData.lessonReports.map(r => ({ id: r.id, group_id: r.group_id, group_name: r.group_name, lesson_date: r.lesson_date, lesson_time: r.lesson_time, topic: r.topic || null, text: r.text })),
    };
    zip.addFile('data.json', Buffer.from(JSON.stringify(meta, null, 2), 'utf8'));

    const buf = zip.toBuffer();
    await logAudit(req, 'export.student', {
      student: name,
      entries: entryRows.length,
      photos: photosBuilt.length,
      files: filesBuilt.length,
      lesson_reports: reportData.lessonReports.length,
      opts,
      date_from: dateFrom,
      date_to: dateTo,
    });
    const safeName = name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'student';
    const zipDate = new Date().toISOString().slice(0, 10);
    const zipFname = `student_${safeName}_${zipDate}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFname}"; filename*=UTF-8''${encodeURIComponent(`student_${name}_${zipDate}.zip`)}`);
    res.send(buf);
  } catch (err) {
    console.error('export student:', err);
    res.status(500).json({ error: err.message });
  }
});

// __GROUP_FILES_EXPORT__
app.get('/api/groups/:id/export/files', requireAuth, async (req, res) => {
  const gid = parseInt(req.params.id, 10);
  if (!Number.isInteger(gid) || gid < 1) return res.status(400).json({ error: 'Некорректная группа' });
  if (!(await groupBelongsToBranches(req.user, gid))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const includeFiles = req.query.include_files !== '0';
  const includePhotos = req.query.include_photos !== '0';
  const photosMode = req.query.photos_mode === 'all' ? 'all' : 'latest';
  const includeMain = includePhotos && req.query.include_main !== '0';
  const includeOriginals = includePhotos && req.query.include_originals === '1';
  if (!includeFiles && !includePhotos) {
    return res.status(400).json({ error: 'Выберите хотя бы одну категорию: работы или фото записи' });
  }
  let dateFrom = null;
  let dateTo = null;
  try {
    if (req.query.date_from) dateFrom = optDate(req.query.date_from);
    if (req.query.date_to) dateTo = optDate(req.query.date_to);
  } catch {
    return res.status(400).json({ error: 'Неверный период' });
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return res.status(400).json({ error: 'Дата «С» позже даты «По»' });
  }
  try {
    const { rows: groupRows } = await pool.query('SELECT id, name FROM groups WHERE id = $1 AND deleted_at IS NULL', [gid]);
    if (!groupRows.length) return res.status(404).json({ error: 'Группа не найдена' });
    const groupName = groupRows[0].name;
    const conds = ['e.group_id = $1', 'e.deleted_at IS NULL'];
    const params = [gid];
    if (dateFrom) {
      params.push(dateFrom);
      conds.push(`e.created_at >= ${tzDayStart(params.length)}`);
    }
    if (dateTo) {
      params.push(dateTo);
      conds.push(`e.created_at < ${tzDayEnd(params.length)}`);
    }
    const condStr = bindTz(conds.join(' AND '), params, await appTimezone()).sql;
    const [studentsRes, filesRes, photosRes, entryPhotosRes, originalsRes] = await Promise.all([
      pool.query('SELECT id, name FROM students WHERE group_id = $1 AND deleted_at IS NULL ORDER BY name', [gid]),
      includeFiles
        ? pool.query(
          `SELECT pf.name, pf.path, e.student_name, e.module_id, m.name AS module_name, e.created_at
             FROM project_files pf
             JOIN entries e ON e.id = pf.entry_id
             LEFT JOIN modules m ON m.id = e.module_id
             WHERE ${condStr} AND pf.detached_at IS NULL
             ORDER BY e.student_name, e.created_at DESC, pf.id DESC`,
          params
        )
        : null,
      includePhotos && includeMain
        ? pool.query(
          `SELECT e.photo_path, e.student_name, e.module_id, m.name AS module_name, e.created_at
             FROM entries e
             LEFT JOIN modules m ON m.id = e.module_id
             WHERE ${condStr} AND e.photo_path IS NOT NULL
             ORDER BY e.student_name, e.created_at DESC`,
          params
        )
        : null,
      includePhotos && photosMode === 'all'
        ? pool.query(
          `SELECT ep.photo_path, ep.caption, e.student_name, e.module_id, m.name AS module_name, e.created_at
             FROM entry_photos ep
             JOIN entries e ON e.id = ep.entry_id
             LEFT JOIN modules m ON m.id = e.module_id
             WHERE ${condStr}
             ORDER BY e.student_name, e.created_at DESC, ep.sort_order ASC, ep.id ASC`,
          params
        )
        : null,
      includeOriginals
        ? pool.query(
          `SELECT e.photo_original_path, e.student_name, e.module_id, m.name AS module_name, e.created_at
             FROM entries e
             LEFT JOIN modules m ON m.id = e.module_id
             WHERE ${condStr} AND e.photo_original_path IS NOT NULL
             ORDER BY e.student_name, e.created_at DESC`,
          params
        )
        : null,
    ]);
    const fileRows = filesRes ? filesRes.rows : [];
    const photoRows = photosRes ? photosRes.rows : [];
    const entryPhotoRows = entryPhotosRes ? entryPhotosRes.rows : [];
    const originalRows = originalsRes ? originalsRes.rows : [];
    const studentNames = new Set(studentsRes.rows.map(s => s.name));
    const zip = createZipWriter();
    const folderOf = name => String(name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/^[\s.]+/, '').slice(0, 80) || 'Без имени';
    const seenFolders = new Set();
    const ensureDir = dirPath => {
      if (seenFolders.has(dirPath)) return;
      seenFolders.add(dirPath);
      zip.addDir(dirPath);
    };
    const ensureStudentModuleDir = (studentName, moduleName) => {
      const student = folderOf(studentName || 'Без имени');
      const module = folderOf(moduleName || 'Без модуля');
      ensureDir(student);
      ensureDir(`${student}/${module}`);
      return `${student}/${module}`;
    };
    const ensurePhotoStudentDir = studentName => {
      const student = folderOf(studentName || 'Без имени');
      ensureDir('Фото записи');
      ensureDir(`Фото записи/${student}`);
      return `Фото записи/${student}`;
    };
    const filesBuilt = [];
    const seenFiles = new Map();
    const seenPaths = new Set();
    async function addEntryFile(row, kind) {
      const stored = photoRefKey(row.path);
      if (!stored) return false;
      if (seenPaths.has(stored)) return false;
      const data = await storage.getBuffer(stored);
      if (!data) return false;
      seenPaths.add(stored);
      let baseFolder, subDir;
      if (kind === 'works') {
        baseFolder = ensureStudentModuleDir(row.student_name, row.module_name);
        subDir = null;
      } else if (kind === 'originals') {
        baseFolder = ensurePhotoStudentDir(row.student_name);
        subDir = 'Оригиналы';
      } else {
        baseFolder = ensurePhotoStudentDir(row.student_name);
        subDir = null;
      }
      if (subDir) ensureDir(`${baseFolder}/${subDir}/`);
      const base = String(row.name || 'file').replace(/[\\/:*?"<>|]/g, '_').replace(/^[\s.]+/, '').slice(0, 120) || 'file';
      const ext = path.extname(base);
      const stem = ext ? base.slice(0, -ext.length) : base;
      const keyPath = subDir ? `${baseFolder}/${subDir}/` : `${baseFolder}/`;
      let saved = base;
      let n = 1;
      while (seenFiles.has(keyPath + saved)) {
        n++;
        saved = `${stem}(${n})${ext}`;
      }
      seenFiles.set(keyPath + saved, true);
      const zipPath = subDir ? `${baseFolder}/${subDir}/${saved}` : `${baseFolder}/${saved}`;
      zip.addFile(zipPath, data, new Date(row.created_at || Date.now()));
      filesBuilt.push({ folder: subDir ? `${baseFolder}/${subDir}` : baseFolder, file: saved, original: row.name, module: row.module_name || null, student: row.student_name || null, size: data.length, created_at: row.created_at || null });
      return true;
    }
    let worksAdded = 0;
    let photosAdded = 0;
    let originalsAdded = 0;
    for (const f of fileRows) if (await addEntryFile(f, 'works')) worksAdded++;
    for (const p of photoRows) {
      if (await addEntryFile({ name: `photo_${new Date(p.created_at || Date.now()).toISOString().slice(0, 10)}.jpg`, path: p.photo_path, student_name: p.student_name, module_id: p.module_id, module_name: p.module_name, created_at: p.created_at }, 'photos')) photosAdded++;
    }
    for (const p of entryPhotoRows) {
      const storedName = String(p.photo_path).split('/').pop();
      if (await addEntryFile({ name: storedName || 'photo.jpg', path: p.photo_path, student_name: p.student_name, module_id: p.module_id, module_name: p.module_name, created_at: p.created_at }, 'photos')) photosAdded++;
    }
    for (const p of originalRows) {
      if (await addEntryFile({ name: `original_${new Date(p.created_at || Date.now()).toISOString().slice(0, 10)}.jpg`, path: p.photo_original_path, student_name: p.student_name, module_id: p.module_id, module_name: p.module_name, created_at: p.created_at }, 'originals')) originalsAdded++;
    }
    const meta = {
      exported_at: new Date().toISOString(),
      group: { id: gid, name: groupName },
      period: { date_from: dateFrom, date_to: dateTo },
      options: { files: includeFiles, photos: includePhotos, main_photo: includeMain, photos_mode: photosMode, originals: includeOriginals },
      totals: { students: studentNames.size, files: filesBuilt.length, works: worksAdded, photos: photosAdded, originals: originalsAdded },
      students: [...studentNames].sort(),
      files: filesBuilt,
    };
    zip.addFile('data.json', Buffer.from(JSON.stringify(meta, null, 2), 'utf8'));
    const buf = zip.toBuffer();
    await logAudit(req, 'export.group_files', {
      group_id: gid,
      group_name: groupName,
      students: studentNames.size,
      files: filesBuilt.length,
      works: worksAdded,
      photos: photosAdded,
      originals: originalsAdded,
      photos_mode: photosMode,
      date_from: dateFrom,
      date_to: dateTo,
    });
    const safeGroup = groupName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60) || 'group';
    const zipDate = new Date().toISOString().slice(0, 10);
    const zipFname = `group_${safeGroup}_${zipDate}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFname}"; filename*=UTF-8''${encodeURIComponent(`group_${groupName}_${zipDate}.zip`)}`);
    res.send(buf);
  } catch (err) {
    console.error('export group files:', err);
    res.status(500).json({ error: err.message });
  }
});

// --- Entries ---
app.get('/api/entries', requireAuth, async (req, res) => {
  const { group_id, module_id, date_from, date_to, student_name, search, limit, offset, deleted } = req.query;
  const conditions = [];
  const params = [];
  if (deleted === '1') conditions.push('e.deleted_at IS NOT NULL');
  else conditions.push('e.deleted_at IS NULL');
  if (group_id) { params.push(group_id); conditions.push(`e.group_id = $${params.length}`); }
  if (module_id) { params.push(module_id); conditions.push(`e.module_id = $${params.length}`); }
  if (date_from) { params.push(date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
  if (date_to) { params.push(date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
  if (student_name) { params.push(student_name); conditions.push(`e.student_name = $${params.length}`); }
  if (search) { params.push(`%${search}%`); conditions.push(`(e.student_name ILIKE $${params.length} OR e.description ILIKE $${params.length})`); }
  if (req.user.role !== 'admin') {
    if (group_id && !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    const s = branchScope(req.user);
    if (!s.ids.length) {
      conditions.push('1 = 0');
    } else {
      const ph = s.ids.map(id => `$${params.push(id)}`).join(',');
      conditions.push(`g.branch_id IN (${ph})`);
    }
  }
  const where = conditions.length ? ' WHERE ' + bindTz(conditions.join(' AND '), params, await appTimezone()).sql : '';
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id${where}`,
    params
  );
  const total = crows[0].n;
  let q = `SELECT e.*, g.name AS group_name, m.name AS module_name FROM entries e
           JOIN groups g ON g.id = e.group_id
           LEFT JOIN modules m ON m.id = e.module_id${where} ORDER BY e.created_at DESC`;
  const qparams = params.slice();
  const lim = parseInt(limit, 10);
  if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
  const off = parseInt(offset, 10);
  if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  let files;
  if (rows.length) {
    const ids = rows.map(r => r.id);
    const fRes = await pool.query(
      'SELECT id, entry_id, token, name FROM project_files WHERE entry_id = ANY($1) ORDER BY id',
      [ids]
    );
    files = {};
    fRes.rows.forEach(f => { (files[f.entry_id] = files[f.entry_id] || []).push(f); });
  } else {
    files = {};
  }
  rows.forEach(r => { r.files = files[r.id] || []; });

  if (rows.length) {
    const ids = rows.map(r => r.id);
    const pRes = await pool.query(
      'SELECT id, entry_id, photo_path, caption, sort_order FROM entry_photos WHERE entry_id = ANY($1) ORDER BY sort_order, id',
      [ids]
    );
    const photos = {};
    pRes.rows.forEach(p => { (photos[p.entry_id] = photos[p.entry_id] || []).push(p); });
    rows.forEach(r => { r.photos = photos[r.id] || []; });
  } else {
    rows.forEach(r => { r.photos = []; });
  }

  res.json({ entries: rows, total });
});

app.get('/api/entries/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    `SELECT e.*, g.name AS group_name, m.name AS module_name FROM entries e
     JOIN groups g ON g.id = e.group_id
     LEFT JOIN modules m ON m.id = e.module_id
     WHERE e.id = $1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const entry = rows[0];
  const fRes = await pool.query(
    'SELECT id, entry_id, token, name FROM project_files WHERE entry_id = $1 ORDER BY id',
    [entry.id]
  );
  entry.files = fRes.rows;
  const pRes = await pool.query(
    'SELECT id, entry_id, photo_path, caption, sort_order FROM entry_photos WHERE entry_id = $1 ORDER BY sort_order, id',
    [entry.id]
  );
  entry.photos = pRes.rows;
  res.json(entry);
});

app.get('/api/entries/:id/files', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows } = await pool.query(`SELECT e.group_id FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.id = $1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
    if (rows[0].group_id && !(await groupBelongsToBranches(req.user, rows[0].group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой записи' });
    }
  }
  const { rows } = await pool.query(
    'SELECT id, token, name FROM project_files WHERE entry_id = $1 ORDER BY id',
    [req.params.id]
  );
  res.json(rows);
});

const entryFilesUpload = adminUpload.array('files', 10);
app.post('/api/entries/:id/files', requireAuth, (req, res, next) => {
  entryFilesUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
    if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
    return res.status(400).json({ error: 'Недопустимый файл' });
  });
}, async (req, res) => {
  const entryId = req.params.id;
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Файлы не выбраны' });

  if (req.user.role !== 'admin') {
    const { rows } = await pool.query(`SELECT e.group_id FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.id = $1`, [entryId]);
    if (!rows.length) {
      files.forEach(removeUpload);
      return res.status(404).json({ error: 'Запись не найдена' });
    }
    if (rows[0].group_id && !(await groupBelongsToBranches(req.user, rows[0].group_id))) {
      files.forEach(removeUpload);
      return res.status(403).json({ error: 'Нет доступа к этой записи' });
    }
  }

  const entryCheck = await pool.query('SELECT id FROM entries WHERE id = $1', [entryId]);
  if (!entryCheck.rows.length) {
    files.forEach(removeUpload);
    return res.status(404).json({ error: 'Запись не найдена' });
  }

  const totalBytes = files.reduce((s, f) => s + (f.size || 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    files.forEach(removeUpload);
    return res.status(400).json({ error: TOTAL_TOO_LARGE_ERROR });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const f of files) {
      const token = crypto.randomBytes(16).toString('hex');
      await client.query(
        'INSERT INTO project_files (entry_id, token, path, name, size) VALUES ($1, $2, $3, $4, $5)',
        [entryId, token, `/uploads/${f.filename}`, f.originalname, f.size || 0]
      );
    }
    await client.query('COMMIT');
    invalidateShare();
    invalidateEntries();
    res.status(201).json({ ok: true, count: files.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    files.forEach(removeUpload);
    console.error('POST /api/entries/:id/files:', e);
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

function isImageName(name) {
  return /\.(jpe?g|jfif|png|gif|webp|bmp|avif|ico)$/i.test(name || '');
}

const BROWSER_VIDEO_EXT = /\.(?:mp4|m4v|webm|ogv)$/i;
const OTHER_VIDEO_EXT = /\.(?:mov|mkv|avi|mpeg|mpg|3gp|ts)$/i;

function isVideoName(name) {
  return BROWSER_VIDEO_EXT.test(name || '') || OTHER_VIDEO_EXT.test(name || '');
}

function isPlayableVideoName(name) {
  return BROWSER_VIDEO_EXT.test(name || '');
}

function parseByteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || size <= 0) return null;
  const hasStart = m[1] !== '';
  const hasEnd = m[2] !== '';
  if (!hasStart && !hasEnd) return null;
  let start;
  let end;
  if (hasStart) {
    start = parseInt(m[1], 10);
    end = hasEnd ? parseInt(m[2], 10) : size - 1;
  } else {
    const suffix = parseInt(m[2], 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start >= size) return { unsatisfiable: true };
  return { start, end: Math.min(end, size - 1) };
}

async function sendPlayableFile(req, res, key, name) {
  const size = await storage.sizeOf(key);
  if (!size) return false;
  const contentType = mimeFor(name);
  const cacheControl = 'private, max-age=3600';
  const range = parseByteRange(req.headers.range, size);
  if (range && range.unsatisfiable) {
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Range', `bytes */${size}`);
    res.status(416).end();
    return true;
  }
  if (!range) {
    const source = await storage.getStream(key);
    if (!source) return false;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(size));
    res.setHeader('Cache-Control', cacheControl);
    await pipeline(source.stream, res);
    return true;
  }
  const ok = await storage.streamRangeTo(res, key, range.start, range.end, { contentType, cacheControl });
  return ok;
}

app.get('/api/files', requireAuth, async (req, res) => {
  const { search, student_name, group_id, date_from, date_to, limit, offset, min_size, max_size, sort } = req.query;
  const conditions = [];
  const params = [];
  conditions.push('e.deleted_at IS NULL');
  if (search) { params.push(`%${search}%`); conditions.push(`pf.name ILIKE $${params.length}`); }
  if (student_name) { params.push(student_name); conditions.push(`e.student_name = $${params.length}`); }
  if (group_id) { params.push(group_id); conditions.push(`e.group_id = $${params.length}`); }
  if (date_from) { params.push(date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
  if (date_to) { params.push(date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
  const minSize = parseInt(min_size, 10);
  if (Number.isFinite(minSize) && minSize >= 0) { params.push(minSize); conditions.push(`pf.size >= $${params.length}`); }
  const maxSize = parseInt(max_size, 10);
  if (Number.isFinite(maxSize) && maxSize > 0) { params.push(maxSize); conditions.push(`pf.size < $${params.length}`); }
  if (req.user.role !== 'admin') {
    if (group_id && !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    const s = branchScope(req.user);
    if (!s.ids.length) {
      conditions.push('1 = 0');
    } else {
      const ph = s.ids.map(id => `$${params.push(id)}`).join(',');
      conditions.push(`g.branch_id IN (${ph})`);
    }
  }
  const where = conditions.length ? ' WHERE ' + bindTz(conditions.join(' AND '), params, await appTimezone()).sql : '';
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM project_files pf JOIN entries e ON e.id = pf.entry_id JOIN groups g ON g.id = e.group_id${where}`,
    params
  );
  const total = crows[0].n;
  const sorts = {
    new: 'pf.id DESC',
    old: 'pf.id ASC',
    size_desc: 'pf.size DESC NULLS LAST, pf.id DESC',
    size_asc: 'pf.size ASC NULLS LAST, pf.id DESC',
  };
  let q = `SELECT pf.id, pf.token, pf.name, pf.path, pf.size, e.student_name, e.created_at, g.name AS group_name
           FROM project_files pf
           JOIN entries e ON e.id = pf.entry_id
           JOIN groups g ON g.id = e.group_id${where}
           ORDER BY ${Object.prototype.hasOwnProperty.call(sorts, sort) ? sorts[sort] : sorts.new}`;
  const qparams = params.slice();
  const lim = parseInt(limit, 10);
  if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
  const off = parseInt(offset, 10);
  if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  const files = await Promise.all(rows.map(async r => {
    let size = r.size;
    if (size == null) {
      size = await storage.sizeOf(r.path);
      pool.query('UPDATE project_files SET size = $1 WHERE id = $2 AND size IS NULL', [size, r.id]).catch(() => {});
    }
    return { id: r.id, token: r.token, name: r.name, student_name: r.student_name, group_name: r.group_name, created_at: r.created_at, size: Number(size) || 0 };
  }));
  res.json({ files, total });
});

app.get('/api/files/detached', requireAdmin, async (req, res) => {
  const { search, limit, offset, min_size, max_size, sort } = req.query;
  const conditions = [];
  const params = [];
  conditions.push('entry_id IS NULL');
  if (search) { params.push(`%${search}%`); conditions.push(`name ILIKE $${params.length}`); }
  const minSize = parseInt(min_size, 10);
  if (Number.isFinite(minSize) && minSize >= 0) { params.push(minSize); conditions.push(`size >= $${params.length}`); }
  const maxSize = parseInt(max_size, 10);
  if (Number.isFinite(maxSize) && maxSize > 0) { params.push(maxSize); conditions.push(`size < $${params.length}`); }
  const where = conditions.join(' AND ');
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM project_files WHERE ${where}`,
    params
  );
  const total = crows[0].n;
  const sorts = {
    new: 'created_at DESC',
    old: 'created_at ASC',
    size_desc: 'size DESC NULLS LAST, created_at DESC',
    size_asc: 'size ASC NULLS LAST, created_at DESC',
  };
  let q = `SELECT id, token, name, path, size, created_at FROM project_files
           WHERE ${where} ORDER BY ${Object.prototype.hasOwnProperty.call(sorts, sort) ? sorts[sort] : sorts.new}`;
  const qparams = params.slice();
  const lim = parseInt(limit, 10);
  if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
  const off = parseInt(offset, 10);
  if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  const files = await Promise.all(rows.map(async r => {
    let size = r.size;
    if (size == null) {
      size = await storage.sizeOf(r.path);
      pool.query('UPDATE project_files SET size = $1 WHERE id = $2 AND size IS NULL', [size, r.id]).catch(() => {});
    }
    return { id: r.id, token: r.token, name: r.name, created_at: r.created_at, size: Number(size) || 0 };
  }));
  res.json({ files, total });
});

app.post('/api/files/:id/detach', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows } = await pool.query(
      `SELECT pf.entry_id, e.group_id FROM project_files pf LEFT JOIN entries e ON e.id = pf.entry_id WHERE pf.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
    const { entry_id, group_id } = rows[0];
    if (!entry_id || !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этому файлу' });
    }
  }
  const { rows } = await pool.query(
    'UPDATE project_files SET entry_id = NULL, detached_at = now() WHERE id = $1 RETURNING *',
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  invalidateShare();
  invalidateEntries();
  res.json({ ok: true });
});

app.delete('/api/files/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const { rows } = await pool.query(
      `SELECT pf.entry_id, e.group_id FROM project_files pf LEFT JOIN entries e ON e.id = pf.entry_id WHERE pf.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
    const { entry_id, group_id } = rows[0];
    if (!entry_id || !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этому файлу' });
    }
  }
  const { rows } = await pool.query('SELECT path FROM project_files WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
  safeUnlink(rows[0].path);
  await pool.query('DELETE FROM project_files WHERE id = $1', [req.params.id]);
  invalidateShare();
  invalidateEntries();
  res.json({ ok: true });
});

app.get('/api/files/:token', fileLimiter, async (req, res) => {
  const { rows } = await pool.query('SELECT path, name FROM project_files WHERE token = $1', [req.params.token]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const r = rows[0];
  const key = storage.keyFromPath(r.path);
  if (!key) return res.status(404).json({ error: 'File missing' });
  if (isImageName(r.name)) {
    if (req.query.thumb) return sendImageThumb(res, key);
    if (req.query.download) {
      if (!(await storage.streamTo(res, key, { download: true, name: r.name })) && !res.headersSent) {
        return res.status(404).json({ error: 'File missing' });
      }
      return;
    }
    const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
    if (!ok && !res.headersSent) return res.status(404).json({ error: 'File missing' });
    return;
  }
  if (isPlayableVideoName(r.name) && req.query.play) {
    const played = await sendPlayableFile(req, res, key, r.name);
    if (!played && !res.headersSent) return res.status(404).json({ error: 'File missing' });
    return;
  }
  if (!(await storage.streamTo(res, key, { download: true, name: r.name })) && !res.headersSent) {
    return res.status(404).json({ error: 'File missing' });
  }
});

app.post('/api/students/:id/face-refs', requireAuth, (req, res, next) => {
  studentPhotoUpload(req, res, (err) => {
    if (err) return res.status(400).json({ error: 'Недопустимый файл' });
    next();
  });
}, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    removeUpload(req.file);
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    removeUpload(req.file);
    return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  }
  try {
    await convertPhoto(req.file);
    const detected = await faceIdDetect(req.file.filename, null);
    if (!detected) {
      removeUpload(req.file);
      return res.status(503).json({ error: 'Face-ID сервис недоступен' });
    }
    const faces = detected.faces;
    if (!faces.length) {
      removeUpload(req.file);
      return res.status(400).json({ error: 'Лицо не найдено на фото. Загрузите фото анфас' });
    }
    const best = faces.reduce((a, b) => ((b.det_score || 0) > (a.det_score || 0) ? b : a));
    const photoPath = `/uploads/${req.file.filename}`;
    const { rows } = await pool.query(
      `INSERT INTO student_face_refs (student_id, photo_path, embedding, det_score) VALUES ($1, $2, $3, $4) RETURNING id, student_id, photo_path, det_score, created_at`,
      [id, photoPath, JSON.stringify(best.embedding), Number(best.det_score) || 0]
    );
    await logAudit(req, 'student.face_ref.create', { student_id: id, ref_id: rows[0].id });
    res.status(201).json(rows[0]);
    rematchFacesBackground();
  } catch (e) {
    safeUnlink(`uploads/${req.file.filename}`);
    console.error('POST /api/students/:id/face-refs:', e);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/students/:id/face-refs/from-profile', requireAuth, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) return res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
  const srcKeys = [];
  const seenKeys = new Set();
  const addKey = (p) => {
    if (typeof p !== 'string' || !p.startsWith('/uploads/')) return;
    const key = storage.keyFromPath(p);
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      srcKeys.push(key);
    }
  };
  addKey(acc.student.photo_path);
  const { rows: photoRows } = await pool.query('SELECT photo_path FROM student_photos WHERE student_id = $1 ORDER BY id DESC', [id]);
  for (const r of photoRows) addKey(r.photo_path);
  if (!srcKeys.length) return res.status(400).json({ error: 'У ученика нет фото профиля' });
  const created = [];
  let skipped = 0;
  try {
    for (const srcKey of srcKeys) {
      const copyName = `${crypto.randomBytes(12).toString('hex')}${path.extname(srcKey) || '.jpg'}`;
      if (!(await storage.copyObject(srcKey, copyName))) {
        skipped++;
        continue;
      }
      const detected = await faceIdDetect(copyName, null);
      if (!detected) {
        safeUnlink(`uploads/${copyName}`);
        return res.status(503).json({ error: 'Face-ID сервис недоступен' });
      }
      const faces = detected.faces;
      if (!faces.length) {
        safeUnlink(`uploads/${copyName}`);
        skipped++;
        continue;
      }
      const best = faces.reduce((a, b) => ((b.det_score || 0) > (a.det_score || 0) ? b : a));
      const { rows } = await pool.query(
        `INSERT INTO student_face_refs (student_id, photo_path, embedding, det_score) VALUES ($1, $2, $3, $4) RETURNING id, student_id, photo_path, det_score, created_at`,
        [id, `/uploads/${copyName}`, JSON.stringify(best.embedding), Number(best.det_score) || 0]
      );
      await logAudit(req, 'student.face_ref.create', { student_id: id, ref_id: rows[0].id, source: 'profile' });
      created.push(rows[0]);
    }
  } catch (e) {
    console.error('POST /api/students/:id/face-refs/from-profile:', e);
    return res.status(500).json({ error: e.message });
  }
  if (!created.length) return res.status(400).json({ error: 'Лицо не найдено ни на одном фото профиля. Загрузите фото анфас' });
  res.status(201).json({ refs: created, added: created.length, skipped });
  rematchFacesBackground();
});

app.get('/api/students/:id/face-refs', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) return res.status(acc.forbidden ? 403 : 404).json({ error: 'Ученик не найден' });
  const { rows } = await pool.query(
    'SELECT id, student_id, photo_path, det_score, created_at FROM student_face_refs WHERE student_id = $1 ORDER BY id',
    [id]
  );
  res.json({ refs: rows });
});

app.delete('/api/students/:id/face-refs/:refId', requireAuth, async (req, res) => {
  let id, refId;
  try {
    id = reqInt(req.params.id);
    refId = reqInt(req.params.refId);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) return res.status(acc.forbidden ? 403 : 404).json({ error: 'Ученик не найден' });
  const { rows } = await pool.query('SELECT photo_path FROM student_face_refs WHERE id = $1 AND student_id = $2', [refId, id]);
  if (!rows.length) return res.status(404).json({ error: 'Референс не найден' });
  await pool.query('DELETE FROM student_face_refs WHERE id = $1 AND student_id = $2', [refId, id]);
  safeUnlink(rows[0].photo_path.replace(/^\/?uploads\//, 'uploads/'));
  await logAudit(req, 'student.face_ref.delete', { student_id: id, ref_id: refId });
  res.json({ ok: true });
  rematchFacesBackground();
});


app.get('/api/photos/:sourceType/:sourceId/faces', requireAuth, async (req, res) => {
  const sourceType = req.params.sourceType === 'entry' ? 'entry' : 'group';
  let sourceId;
  try {
    sourceId = reqInt(req.params.sourceId);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  let groupId = null;
  let faceImg = null;
  if (sourceType === 'group') {
    const { rows } = await pool.query('SELECT group_id, face_scanned_at, face_img_width, face_img_height FROM group_photos WHERE id = $1', [sourceId]);
    if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
    groupId = rows[0].group_id;
    faceImg = rows[0];
  } else {
    const { rows } = await pool.query('SELECT e.group_id, ep.face_scanned_at, ep.face_img_width, ep.face_img_height FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE ep.id = $1', [sourceId]);
    if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
    groupId = rows[0].group_id;
    faceImg = rows[0];
  }
  if (req.user.role !== 'admin' && groupId && !(await groupBelongsToBranches(req.user, groupId))) {
    return res.status(403).json({ error: 'Нет доступа' });
  }
  const { rows } = await pool.query(
    `SELECT pf.id, pf.bbox, pf.student_id, pf.confidence, pf.det_score,
            pf.best_student_id, pf.best_score, s.name AS student_name, bs.name AS best_student_name
       FROM photo_faces pf
       LEFT JOIN students s ON s.id = pf.student_id
       LEFT JOIN students bs ON bs.id = pf.best_student_id
      WHERE pf.source_type = $1 AND pf.source_id = $2
      ORDER BY (pf.bbox->>'y')::int ASC, (pf.bbox->>'x')::int ASC`,
    [sourceType, sourceId]
  );
  res.json({
    candidate_min: FACE_CANDIDATE_MIN,
    scanned: Boolean(faceImg && faceImg.face_scanned_at),
    img_width: Number(faceImg && faceImg.face_img_width) || 0,
    img_height: Number(faceImg && faceImg.face_img_height) || 0,
    faces: rows.map(r => ({
      id: r.id,
      x: r.bbox.x || 0, y: r.bbox.y || 0, w: r.bbox.w || 0, h: r.bbox.h || 0,
      student_id: r.student_id,
      student_name: r.student_name,
      confidence: Number(r.confidence) || 0,
      det_score: r.det_score,
      manual: r.student_id ? Number(r.confidence) >= 1 : false,
      best_score: Number(r.best_score) || 0,
      best_student_id: r.best_student_id,
      best_student_name: r.best_student_name,
    })),
  });
});

app.post('/api/photos/:sourceType/:sourceId/faces/rescan', requireAuth, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  const sourceType = req.params.sourceType === 'entry' ? 'entry' : 'group';
  let sourceId;
  try {
    sourceId = reqInt(req.params.sourceId);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  let groupId = null;
  let photoPath = '';
  if (sourceType === 'group') {
    const { rows } = await pool.query('SELECT group_id, photo_path FROM group_photos WHERE id = $1', [sourceId]);
    if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
    groupId = rows[0].group_id;
    photoPath = rows[0].photo_path || '';
  } else {
    const { rows } = await pool.query('SELECT e.group_id, ep.photo_path FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE ep.id = $1', [sourceId]);
    if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
    groupId = rows[0].group_id;
    photoPath = rows[0].photo_path || '';
  }
  if (req.user.role !== 'admin' && groupId && !(await groupBelongsToBranches(req.user, groupId))) {
    return res.status(403).json({ error: 'Нет доступа' });
  }
  if (!photoPath) return res.status(400).json({ error: 'У фото нет изображения' });
  await enqueueFaceScan(sourceType, sourceId, photoPath, req.user.id);
  await logAudit(req, 'photo.faces.rescan', { source_type: sourceType, source_id: sourceId });
  res.json({ ok: true, queued: 1, scanned: 0 });
});

app.post('/api/faces/rematch', requireAuth, requireAdmin, async (req, res) => {
  const out = await rematchFaces();
  await logAudit(req, 'faces.rematch', out);
  if (out.error) return res.status(500).json({ error: 'Не удалось пересчитать лица', detail: out.error });
  res.json(out);
});

app.get('/api/faces/queue', requireAuth, requireAdmin, async (req, res) => {
  const { rows: counts } = await pool.query(
    `SELECT status, count(*)::int AS n FROM face_scan_jobs GROUP BY status`
  );
  const totals = { pending: 0, processing: 0, done: 0, error: 0 };
  for (const c of counts) totals[c.status] = c.n;
  const { rows: recent } = await pool.query(
    `SELECT id, source_type, source_id, status, attempts, faces_found, faces_matched, matched_names, error, updated_at
       FROM face_scan_jobs ORDER BY id DESC LIMIT 15`
  );
  res.json({
    totals,
    busy: totals.pending > 0 || totals.processing > 0,
    worker: faceScanWorker ? faceScanWorker.getInfo() : null,
    recent,
  });
});

app.post('/api/faces/queue/retry', requireAuth, requireAdmin, async (req, res) => {
  const { rowCount } = await pool.query(
    `UPDATE face_scan_jobs SET status = 'pending', attempts = 0, error = NULL, updated_at = now()
      WHERE status = 'error' AND photo_path <> ''`
  );
  await logAudit(req, 'faces.queue.retry', { requeued: rowCount });
  wakeFaceScanWorker();
  res.json({ ok: true, requeued: rowCount });
});

app.post('/api/faces/queue/wake', requireAuth, requireAdmin, async (req, res) => {
  wakeFaceScanWorker();
  await logAudit(req, 'faces.queue.wake', {});
  res.json({ ok: true });
});

app.post('/api/faces/queue/clear', requireAuth, requireAdmin, async (req, res) => {
  const days = Math.min(365, Math.max(0, safeId(req.body.days) || 0));
  const { rowCount } = await pool.query(
    `DELETE FROM face_scan_jobs
      WHERE status IN ('done', 'error')
        AND ($1 = 0 OR updated_at < now() - ($1 || ' days')::interval)`,
    [String(days)]
  );
  await logAudit(req, 'faces.queue.clear', { deleted: rowCount, days });
  res.json({ ok: true, deleted: rowCount });
});

app.get('/api/faces/monitor', requireAuth, requireAdmin, async (req, res) => {
  const recentLimit = Math.min(200, Math.max(1, safeId(req.query.recent_limit) || 15));
  const recentOffset = Math.max(0, safeId(req.query.recent_offset) || 0);
  const statusFilter = typeof req.query.status === 'string' && FACE_JOB_STATUSES.has(req.query.status.trim()) ? req.query.status.trim() : '';

  const enabled = (await getSetting('face_id_enabled', 'false')) === 'true';
  const scanOnUpload = (await getSetting('face_scan_on_upload', 'true')) !== 'false';
  const threshold = faceThreshold(await getSetting('face_id_threshold', '0.6'));
  const service = await faceIdHealth(2500);

  const { rows: counts } = await pool.query(`SELECT status, count(*)::int AS n FROM face_scan_jobs GROUP BY status`);
  const totals = { pending: 0, processing: 0, done: 0, error: 0 };
  for (const c of counts) if (Object.prototype.hasOwnProperty.call(totals, c.status)) totals[c.status] = c.n;

  const params = [];
  const where = statusFilter ? `WHERE j.status = $${params.push(statusFilter)}` : '';
  params.push(recentLimit, recentOffset);
  const { rows: recent } = await pool.query(
    `SELECT j.id, j.source_type, j.source_id, j.status, j.attempts, j.faces_found, j.faces_matched,
            j.matched_names, j.error, j.photo_path, j.created_at, j.updated_at,
            COALESCE(gp.group_id, e.group_id) AS group_id, g.name AS group_name, g.branch_id,
            e.student_name
       FROM face_scan_jobs j
       LEFT JOIN group_photos gp ON gp.id = j.source_id AND j.source_type = 'group'
       LEFT JOIN entry_photos ep ON ep.id = j.source_id AND j.source_type = 'entry'
       LEFT JOIN entries e ON e.id = ep.entry_id
       LEFT JOIN groups g ON g.id = COALESCE(gp.group_id, e.group_id)
       ${where}
      ORDER BY j.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const { rows: totalRows } = await pool.query(
    `SELECT count(*)::int AS n FROM face_scan_jobs j ${where}`,
    statusFilter ? [statusFilter] : []
  );

  const { rows: pending } = await pool.query(
    `SELECT j.id, j.source_type, j.source_id, j.attempts, j.created_at,
            COALESCE(gp.group_id, e.group_id) AS group_id, g.name AS group_name, e.student_name
       FROM face_scan_jobs j
       LEFT JOIN group_photos gp ON gp.id = j.source_id AND j.source_type = 'group'
       LEFT JOIN entry_photos ep ON ep.id = j.source_id AND j.source_type = 'entry'
       LEFT JOIN entries e ON e.id = ep.entry_id
       LEFT JOIN groups g ON g.id = COALESCE(gp.group_id, e.group_id)
      WHERE j.status IN ('pending', 'processing')
      ORDER BY j.id ASC LIMIT 25`
  );

  const { rows: library } = await pool.query(
    `SELECT
       (SELECT count(*) FROM group_photos) + (SELECT count(*) FROM entry_photos) AS photos_total,
       (SELECT count(*) FROM group_photos WHERE face_scanned_at IS NOT NULL)
         + (SELECT count(*) FROM entry_photos WHERE face_scanned_at IS NOT NULL) AS photos_scanned,
       (SELECT count(*) FROM group_photos WHERE photo_path <> '' AND face_scanned_at IS NULL)
         + (SELECT count(*) FROM entry_photos WHERE photo_path <> '' AND face_scanned_at IS NULL) AS photos_unscanned,
       (SELECT count(*) FROM photo_faces) AS faces_total,
       (SELECT count(*) FROM photo_faces WHERE student_id IS NOT NULL) AS faces_matched,
       (SELECT count(*) FROM photo_faces WHERE student_id IS NOT NULL AND confidence >= 1) AS faces_manual,
       (SELECT count(*) FROM photo_faces WHERE student_id IS NULL) AS faces_unassigned,
       (SELECT count(*) FROM photo_faces WHERE student_id IS NULL AND best_student_id IS NOT NULL) AS faces_candidates,
       (SELECT count(*) FROM student_face_refs) AS refs_total,
       (SELECT count(DISTINCT student_id) FROM student_face_refs) AS ref_students`
  );
  const lib = library[0] || {};

  const { rows: groups } = await pool.query(
    `SELECT g.id, g.name,
            (SELECT count(*) FROM group_photos gp WHERE gp.group_id = g.id)
              + (SELECT count(*) FROM entry_photos ep JOIN entries e2 ON e2.id = ep.entry_id WHERE e2.group_id = g.id) AS photos,
            (SELECT count(*) FROM group_photos gp WHERE gp.group_id = g.id AND gp.photo_path <> '' AND gp.face_scanned_at IS NULL)
              + (SELECT count(*) FROM entry_photos ep JOIN entries e2 ON e2.id = ep.entry_id
                  WHERE e2.group_id = g.id AND ep.photo_path <> '' AND ep.face_scanned_at IS NULL) AS unscanned,
            (SELECT count(*) FROM photo_faces pf
               JOIN group_photos gp2 ON gp2.id = pf.source_id AND pf.source_type = 'group'
              WHERE gp2.group_id = g.id) AS faces,
            (SELECT count(*) FROM photo_faces pf
               JOIN group_photos gp2 ON gp2.id = pf.source_id AND pf.source_type = 'group'
              WHERE gp2.group_id = g.id AND pf.student_id IS NOT NULL) AS faces_matched
       FROM groups g
      WHERE g.deleted_at IS NULL
        AND (
          EXISTS (SELECT 1 FROM group_photos gp3 WHERE gp3.group_id = g.id)
          OR EXISTS (SELECT 1 FROM entry_photos ep3 JOIN entries e3 ON e3.id = ep3.entry_id WHERE e3.group_id = g.id)
        )
      ORDER BY faces DESC, g.name ASC
      LIMIT 50`
  );

  const { rows: errors } = await pool.query(
    `SELECT j.id, j.source_type, j.source_id, j.attempts, j.error, j.photo_path, j.updated_at,
            g.name AS group_name, e.student_name
       FROM face_scan_jobs j
       LEFT JOIN group_photos gp ON gp.id = j.source_id AND j.source_type = 'group'
       LEFT JOIN entry_photos ep ON ep.id = j.source_id AND j.source_type = 'entry'
       LEFT JOIN entries e ON e.id = ep.entry_id
       LEFT JOIN groups g ON g.id = COALESCE(gp.group_id, e.group_id)
      WHERE j.status = 'error'
      ORDER BY j.id DESC LIMIT 25`
  );

  const { rows: refStudents } = await pool.query(
    `SELECT s.id, s.name, count(r.id)::int AS refs,
            (SELECT count(*) FROM photo_faces pf WHERE pf.student_id = s.id) AS found,
            (SELECT count(*) FROM photo_faces pf WHERE pf.best_student_id = s.id AND pf.student_id IS NULL AND pf.best_score >= $1) AS similar
       FROM student_face_refs r
       JOIN students s ON s.id = r.student_id AND s.deleted_at IS NULL
      GROUP BY s.id, s.name
      ORDER BY refs DESC, s.name ASC
      LIMIT 50`,
    [String(FACE_CANDIDATE_MIN)]
  );

  const { rows: actions } = await pool.query(
    `SELECT a.id, a.action, a.target, a.created_at, a.user_id, u.username AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action = ANY($1::text[])
      ORDER BY a.id DESC LIMIT 40`,
    [FACE_ACTIONS.slice()]
  );

  res.json({
    enabled,
    scan_on_upload: scanOnUpload,
    threshold,
    candidate_min: FACE_CANDIDATE_MIN,
    service,
    totals,
    busy: totals.pending > 0 || totals.processing > 0,
    worker: faceScanWorker ? faceScanWorker.getInfo() : null,
    pending,
    recent,
    recent_total: totalRows.length ? totalRows[0].n : 0,
    errors,
    library: {
      photos_total: Number(lib.photos_total) || 0,
      photos_scanned: Number(lib.photos_scanned) || 0,
      photos_unscanned: Number(lib.photos_unscanned) || 0,
      faces_total: Number(lib.faces_total) || 0,
      faces_matched: Number(lib.faces_matched) || 0,
      faces_manual: Number(lib.faces_manual) || 0,
      faces_unassigned: Number(lib.faces_unassigned) || 0,
      faces_candidates: Number(lib.faces_candidates) || 0,
      refs_total: Number(lib.refs_total) || 0,
      ref_students: Number(lib.ref_students) || 0,
    },
    groups,
    ref_students: refStudents,
    actions,
  });
});

app.put('/api/photo-faces/:faceId/assign', requireAuth, async (req, res) => {
  let faceId;
  try {
    faceId = reqInt(req.params.faceId);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  const studentId = safeId(req.body.student_id);
  if (studentId) {
    const chk = await pool.query('SELECT id, group_id FROM students WHERE id = $1 AND deleted_at IS NULL', [studentId]);
    if (!chk.rows.length) return res.status(400).json({ error: 'Ученик не найден' });
    if (req.user.role !== 'admin' && chk.rows[0].group_id && !(await groupBelongsToBranches(req.user, chk.rows[0].group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  const { rows: chk } = await pool.query('SELECT id, student_id, source_type, source_id FROM photo_faces WHERE id = $1', [faceId]);
  if (!chk.length) return res.status(404).json({ error: 'Лицо не найдено' });
  const faceGroupId = await photoFaceGroupId(chk[0].source_type === 'entry' ? 'entry' : 'group', chk[0].source_id);
  if (!faceGroupId) return res.status(404).json({ error: 'Фото не найдено' });
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, faceGroupId))) {
    return res.status(403).json({ error: 'Нет доступа к этому фото' });
  }
  await pool.query(
    'UPDATE photo_faces SET student_id = $1, confidence = 1, best_student_id = NULL, best_score = 0, updated_at = now() WHERE id = $2',
    [studentId || null, faceId]
  );
  await logAudit(req, 'photo_face.assign', { face_id: faceId, student_id: studentId || null, was: chk[0].student_id });
  res.json({ ok: true, student_id: studentId || null });
});

app.get('/api/students/:id/face-photos', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) return res.status(acc.forbidden ? 403 : 404).json({ error: 'Ученик не найден' });
  const params = [];
  const gscope = apiBranchClause(req.user, 'g.branch_id', params);
  params.push(id);
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (pf.source_type, pf.source_id) pf.source_type, pf.source_id, pf.photo_path,
            gp.group_id, e.id AS entry_ref, g.name AS group_name,
            COALESCE(gp.created_at, ep.created_at) AS created_at, pf.confidence,
            COALESCE(gp.photo_original_path, CASE WHEN e.photo_path = pf.photo_path THEN e.photo_original_path END) AS photo_original_path
       FROM photo_faces pf
       LEFT JOIN group_photos gp ON gp.id = pf.source_id AND pf.source_type = 'group'
       LEFT JOIN entry_photos ep ON ep.id = pf.source_id AND pf.source_type = 'entry'
       LEFT JOIN entries e ON e.id = ep.entry_id
       LEFT JOIN groups g ON g.id = COALESCE(gp.group_id, e.group_id)
      WHERE pf.student_id = $${params.length}${gscope}
      ORDER BY pf.source_type, pf.source_id, COALESCE(gp.created_at, ep.created_at) DESC`,
    params
  );
  const sparams = [];
  const sscope = apiBranchClause(req.user, 'g.branch_id', sparams);
  sparams.push(id);
  const { rows: srows } = await pool.query(
    `SELECT DISTINCT ON (pf.source_type, pf.source_id) pf.id AS face_id, pf.source_type, pf.source_id, pf.photo_path,
            gp.group_id, e.id AS entry_ref, g.name AS group_name,
            COALESCE(gp.created_at, ep.created_at) AS created_at, pf.best_score,
            COALESCE(gp.photo_original_path, CASE WHEN e.photo_path = pf.photo_path THEN e.photo_original_path END) AS photo_original_path
       FROM photo_faces pf
       LEFT JOIN group_photos gp ON gp.id = pf.source_id AND pf.source_type = 'group'
       LEFT JOIN entry_photos ep ON ep.id = pf.source_id AND pf.source_type = 'entry'
       LEFT JOIN entries e ON e.id = ep.entry_id
       LEFT JOIN groups g ON g.id = COALESCE(gp.group_id, e.group_id)
      WHERE pf.student_id IS NULL AND pf.best_student_id = $${sparams.length}
        AND pf.best_score >= $${sparams.length + 1}${sscope}
      ORDER BY pf.source_type, pf.source_id, pf.best_score DESC`,
    sparams.concat([FACE_CANDIDATE_MIN])
  );
  res.json({
    photos: rows.map(r => ({
      source_type: r.source_type,
      source_id: r.source_type === 'group' ? r.group_id : (r.entry_ref || r.source_id),
      photo_id: r.source_id,
      path: r.photo_path,
      group_name: r.group_name,
      created_at: r.created_at,
      confidence: r.confidence,
      manual: Number(r.confidence) >= 1,
      photo_original_path: r.photo_original_path || null,
    })),
    similar: srows.map(r => ({
      face_id: r.face_id,
      source_type: r.source_type,
      source_id: r.source_type === 'group' ? r.group_id : (r.entry_ref || r.source_id),
      photo_id: r.source_id,
      path: r.photo_path,
      group_name: r.group_name,
      created_at: r.created_at,
      score: Number(r.best_score) || 0,
      photo_original_path: r.photo_original_path || null,
    })),
    total: rows.length,
    similar_total: srows.length,
  });
});

app.get('/api/students/:id/faces/broken', requireAuth, async (req, res) => {
  let id;
  try {
    id = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id ученика' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: 'Ученик не найден' });
  }
  const limit = Math.min(1000, Math.max(1, safeId(req.query.limit) || 200));
  const broken = await findBrokenFaceRefs(pool, storage, { studentId: id, limit });
  res.json({ broken, total: broken.length });
});

app.delete('/api/students/:id/face-refs/:refId/broken', requireAuth, requireAdmin, async (req, res) => {
  let id, refId;
  try {
    id = reqInt(req.params.id);
    refId = reqInt(req.params.refId);
  } catch {
    return res.status(400).json({ error: 'Неверный id' });
  }
  const acc = await studentProfileAccess(req.user, id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: 'Ученик не найден' });
  }
  const deleted = await deleteFaceRef(pool, storage, { table: 'student_face_refs', id: refId });
  if (!deleted) {
    return res.status(404).json({ error: 'Эталон лица не найден' });
  }
  await logAudit(req, 'face_ref.delete_broken', { student_id: id, ref_id: refId, photo_path: deleted.photo_path });
  res.json({ ok: true, deleted: { id: deleted.id, photo_path: deleted.photo_path } });
});

app.delete('/api/photo-faces/:faceId/broken', requireAuth, requireAdmin, async (req, res) => {
  let faceId;
  try {
    faceId = reqInt(req.params.faceId);
  } catch {
    return res.status(400).json({ error: 'Неверный id лица' });
  }
  const { rows } = await pool.query('SELECT student_id, photo_path FROM photo_faces WHERE id = $1', [faceId]);
  if (!rows.length) {
    return res.status(404).json({ error: 'Лицо не найдено' });
  }
  const acc = await studentProfileAccess(req.user, rows[0].student_id);
  if (!acc.found) {
    return res.status(acc.forbidden ? 403 : 404).json({ error: 'Нет доступа к этому ученику' });
  }
  const deleted = await deleteFaceRef(pool, storage, { table: 'photo_faces', id: faceId });
  await logAudit(req, 'photo_face.delete_broken', { face_id: faceId, student_id: rows[0].student_id, photo_path: deleted.photo_path });
  res.json({ ok: true, deleted: { id: deleted.id, photo_path: deleted.photo_path } });
});

app.post('/api/faces/cleanup', requireAuth, requireAdmin, async (req, res) => {
  const studentId = req.body.student_id ? reqInt(req.body.student_id) : null;
  const limit = Math.min(5000, Math.max(1, safeId(req.body.limit) || 500));
  const broken = await findBrokenFaceRefs(pool, storage, { studentId, limit });
  let deleted = 0;
  const errors = [];
  for (const item of broken) {
    try {
      await deleteFaceRef(pool, storage, { table: item.table, id: item.id });
      deleted++;
    } catch (e) {
      errors.push({ table: item.table, id: item.id, error: e.message });
    }
  }
  await logAudit(req, 'faces.cleanup_broken', { student_id: studentId || null, deleted, total: broken.length, errors: errors.length });
  res.json({ deleted, total: broken.length, errors });
});

app.get('/api/faces/broken/all', requireAuth, requireAdmin, async (req, res) => {
  const limit = Math.min(5000, Math.max(1, safeId(req.query.limit) || 500));
  const broken = await scanAllBrokenFaceRefs(pool, storage, { limit });
  const studentIds = broken.map(b => b.student_id).filter(Boolean);
  let names = {};
  if (studentIds.length) {
    const { rows } = await pool.query('SELECT id, name FROM students WHERE id = ANY($1::int[])', [studentIds]);
    for (const r of rows) names[r.id] = r.name;
  }
  res.json({
    broken: broken.map(b => ({ ...b, student_name: names[b.student_id] || null })),
    total: broken.length,
  });
});

app.post('/api/faces/broken/scan', requireAuth, requireAdmin, async (req, res) => {
  const broken = await scanAllBrokenFaceRefs(pool, storage, { limit: 5000 });
  let notified = false;
  if (broken.length > 0) {
    const byStudent = {};
    for (const item of broken) {
      const sid = item.student_id || 0;
      if (!byStudent[sid]) byStudent[sid] = [];
      byStudent[sid].push(item);
    }
    const studentIds = Object.keys(byStudent).map(Number).filter(Boolean);
    let studentNames = {};
    if (studentIds.length) {
      const { rows } = await pool.query('SELECT id, name FROM students WHERE id = ANY($1::int[])', [studentIds]);
      for (const r of rows) studentNames[r.id] = r.name;
    }
    const details = [];
    let total = 0;
    for (const sid of studentIds) {
      const items = byStudent[sid] || [];
      total += items.length;
      details.push(`"${studentNames[sid] || 'удалённый ученик'} (#${sid})": ${items.length} ссыл(ок/а)`);
    }
    await pushNotification({
      type: 'photo.broken_link',
      title: 'Битые ссылки на фото лиц',
      body: `Проверка вручную: найдено битых ссылок ${total}. ${details.slice(0, 5).join('; ')}${details.length > 5 ? ` и ещё ${details.length - 5}` : ''}.`,
      level: 'warning',
      adminOnly: true,
    });
    notified = true;
  }
  await logAudit(req, 'faces.broken_link.scan_manual', { broken: broken.length, notified });
  res.json({ broken: broken.length, notified });
});

app.post('/api/faces/broken/cleanup-all', requireAuth, requireAdmin, async (req, res) => {
  const limit = Math.min(10000, Math.max(1, safeId(req.body.limit) || 1000));
  let targets;
  if (Array.isArray(req.body.ids) && req.body.ids.length) {
    targets = req.body.ids
      .filter(i => i && (i.table === 'student_face_refs' || i.table === 'photo_faces') && Number.isInteger(i.id))
      .map(i => ({ table: i.table, id: i.id }));
  } else {
    const broken = await scanAllBrokenFaceRefs(pool, storage, { limit });
    targets = broken.map(b => ({ table: b.table, id: b.id, photo_path: b.photo_path, student_id: b.student_id }));
  }
  let deleted = 0;
  const errors = [];
  for (const item of targets) {
    try {
      const deletedRow = await deleteFaceRef(pool, storage, { table: item.table, id: item.id });
      if (deletedRow) {
        deleted++;
        await logAudit(req, 'face_ref.delete_broken', { student_id: item.student_id, ref_id: item.id, photo_path: deletedRow.photo_path || item.photo_path });
      }
    } catch (e) {
      errors.push({ table: item.table, id: item.id, error: e.message });
    }
  }
  await logAudit(req, 'faces.broken_link.cleanup_all', { deleted, total: targets.length, errors: errors.length, mode: req.body.ids ? 'selected' : 'all' });
  res.json({ deleted, total: targets.length, errors });
});

app.post('/api/faces/scan-unscanned', requireAuth, requireAdmin, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  const limit = Math.min(500, Math.max(1, safeId(req.body.limit) || 50));
  const g = await pool.query('SELECT id, photo_path FROM group_photos WHERE face_scanned_at IS NULL ORDER BY id LIMIT $1', [limit]);
  const e = await pool.query('SELECT id, photo_path FROM entry_photos WHERE face_scanned_at IS NULL ORDER BY id LIMIT $1', [limit]);
  const queued = (await enqueueFaceScans(g.rows, 'group', req.user.id)) + (await enqueueFaceScans(e.rows, 'entry', req.user.id));
  const total = g.rows.length + e.rows.length;
  await logAudit(req, 'faces.scan_unscanned', { queued, skipped: total - queued, total });
  res.json({ queued, skipped: total - queued, total });
});

app.post('/api/entries/:id/photos/scan-faces', requireAuth, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  let eid;
  try {
    eid = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id записи' });
  }
  const { rows: ent } = await pool.query('SELECT id, group_id FROM entries WHERE id = $1', [eid]);
  if (!ent.length) return res.status(404).json({ error: 'Запись не найдена' });
  if (req.user.role !== 'admin' && ent[0].group_id && !(await groupBelongsToBranches(req.user, ent[0].group_id))) {
    return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const rescans = Boolean(req.body.rescan);
  const { rows } = await pool.query(
    rescans
      ? 'SELECT id, photo_path FROM entry_photos WHERE entry_id = $1 ORDER BY id'
      : 'SELECT id, photo_path FROM entry_photos WHERE entry_id = $1 AND face_scanned_at IS NULL ORDER BY id',
    [eid]
  );
  const queued = await enqueueFaceScans(rows, 'entry', req.user.id);
  await logAudit(req, 'entry.photos.scan_faces', { entry_id: eid, queued, skipped: rows.length - queued, rescans });
  res.json({ queued, skipped: rows.length - queued, total: rows.length });
});

app.post('/api/groups/:id/photos/scan-faces', requireAuth, async (req, res) => {
  if (!faceIdConfigured()) return res.status(503).json({ error: 'Face-ID сервис не настроен (FACE_ID_URL)' });
  let gid;
  try {
    gid = reqInt(req.params.id);
  } catch {
    return res.status(400).json({ error: 'Неверный id группы' });
  }
  if (req.user.role !== 'admin' && !(await groupBelongsToBranches(req.user, gid))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const rescans = Boolean(req.body.rescan);
  const { rows } = await pool.query(
    rescans
      ? 'SELECT id, photo_path FROM group_photos WHERE group_id = $1 ORDER BY id'
      : 'SELECT id, photo_path FROM group_photos WHERE group_id = $1 AND face_scanned_at IS NULL ORDER BY id',
    [gid]
  );
  const queued = await enqueueFaceScans(rows, 'group', req.user.id);
  await logAudit(req, 'group.photos.scan_faces', { group_id: gid, queued, skipped: rows.length - queued, rescans });
  res.json({ queued, skipped: rows.length - queued, total: rows.length });
});


app.get('/api/photos', requireAuth, async (req, res) => {
  const { search, student_name, group_id, date_from, date_to, student_id, unassigned_faces, limit, offset } = req.query;
  try {
  const conditions = [];
  const params = [];
  if (search) { params.push(`%${search}%`); conditions.push(`(t.title ILIKE $${params.length} OR t.path ILIKE $${params.length} OR COALESCE(t.student_name, '') ILIKE $${params.length} OR COALESCE(t.group_name, '') ILIKE $${params.length})`); }
  if (student_name) { params.push(student_name); conditions.push(`t.student_name = $${params.length}`); }
  if (group_id) { params.push(group_id); conditions.push(`t.group_id = $${params.length}`); }
  if (student_id) {
    params.push(safeId(student_id));
    conditions.push(`EXISTS (SELECT 1 FROM photo_faces pf WHERE pf.student_id = $${params.length}
                       AND ((t.source_type = 'group_photo' AND pf.source_type = 'group' AND pf.photo_path = t.path)
                         OR (t.source_type = 'entry_photo' AND pf.source_type = 'entry' AND pf.photo_path = t.path)))`);
  }
  if (unassigned_faces === '1') {
    conditions.push(`EXISTS (SELECT 1 FROM photo_faces pf WHERE pf.student_id IS NULL
                       AND ((t.source_type = 'group_photo' AND pf.source_type = 'group' AND pf.photo_path = t.path)
                         OR (t.source_type = 'entry_photo' AND pf.source_type = 'entry' AND pf.photo_path = t.path)))`);
  }
  if (date_from) { params.push(date_from); conditions.push(`t.created_at >= ${tzDayStart(params.length)}`); }
  if (date_to) { params.push(date_to); conditions.push(`t.created_at < ${tzDayEnd(params.length)}`); }
  if (req.user.role !== 'admin') {
    if (group_id && !(await groupBelongsToBranches(req.user, group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этой группе' });
    }
    const s = branchScope(req.user);
    if (!s.ids.length) {
      conditions.push('1 = 0');
    } else {
      const ph = s.ids.map(id => `$${params.push(id)}`).join(',');
      conditions.push(`t.branch_id IN (${ph})`);
    }
  }
  const where = conditions.length ? ' WHERE ' + bindTz(conditions.join(' AND '), params, await appTimezone()).sql : '';
  const from = `FROM (
      SELECT 'entry'::text AS source_type, 'Главное фото записи'::text AS source_label,
             e.photo_path AS path, e.id AS source_id, 'entries.photo_path'::text AS photo_key, e.id AS photo_id,
             e.student_name, e.group_id,
             g.branch_id, g.name AS group_name, e.created_at,
             e.description AS title,
             'entry'::text AS face_source_type,
             (SELECT ep.id FROM entry_photos ep WHERE ep.entry_id = e.id AND ep.photo_path = e.photo_path LIMIT 1) AS face_photo_id
        FROM entries e
        JOIN groups g ON g.id = e.group_id
       WHERE e.deleted_at IS NULL AND e.photo_path IS NOT NULL
      UNION ALL
      SELECT 'entry_photo', 'Фото записи', ep.photo_path, ep.entry_id, 'entry_photos.photo_path', ep.id,
             e.student_name, e.group_id,
             g.branch_id, g.name, ep.created_at,
             COALESCE(NULLIF(ep.caption, ''), e.description),
             'entry'::text AS face_source_type,
             ep.id AS face_photo_id
        FROM entry_photos ep
        JOIN entries e ON e.id = ep.entry_id
        JOIN groups g ON g.id = e.group_id
       WHERE e.deleted_at IS NULL AND ep.photo_path IS DISTINCT FROM e.photo_path
      UNION ALL
      SELECT 'group_photo', 'Фотохроника группы', gp.photo_path, gp.group_id, 'group_photos.photo_path', gp.id,
             NULL::varchar, gp.group_id,
             g.branch_id, g.name, gp.created_at,
             COALESCE(NULLIF(gp.caption, ''), g.name),
             'group'::text AS face_source_type,
             gp.id AS face_photo_id
        FROM group_photos gp
        JOIN groups g ON g.id = gp.group_id
      UNION ALL
      SELECT 'student_photo', 'Фото ученика', sp.photo_path, sp.student_id, 'student_photos.photo_path', sp.id,
             s.name, s.group_id,
             g.branch_id, g.name, sp.created_at,
             s.name,
             NULL::text AS face_source_type,
             NULL::int AS face_photo_id
        FROM student_photos sp
        JOIN students s ON s.id = sp.student_id AND s.deleted_at IS NULL
        LEFT JOIN groups g ON g.id = s.group_id
      UNION ALL
      SELECT 'module_photo', 'Тема модуля', m.photo_path, m.id, 'modules.photo_path', m.id,
             NULL::varchar, NULL::int,
             NULL::int, NULL::varchar, m.created_at,
             m.name,
             NULL::text AS face_source_type,
             NULL::int AS face_photo_id
        FROM modules m
       WHERE m.photo_path IS NOT NULL
    ) t`;
  const { rows: crows } = await pool.query(`SELECT count(*)::int AS n ${from}${where}`, params);
  const total = crows[0].n;
  let q = `SELECT t.source_type, t.source_label, t.path, t.source_id, t.photo_key, t.photo_id, t.student_name,
                  t.group_id, t.group_name, t.created_at, t.title, t.face_source_type, t.face_photo_id ${from}${where}
           ORDER BY t.created_at DESC`;
  const qparams = params.slice();
  const lim = parseInt(limit, 10);
  if (lim > 0) { qparams.push(lim); q += ` LIMIT $${qparams.length}`; }
  const off = parseInt(offset, 10);
  if (off > 0) { qparams.push(off); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  const photos = rows.map(r => ({
    source_type: r.source_type,
    source_label: r.source_label,
    source_id: r.source_id,
    photo_key: r.photo_key || null,
    photo_id: r.photo_id == null ? null : r.photo_id,
    path: r.path,
    title: r.title || '',
    student_name: r.student_name || null,
    group_id: r.group_id || null,
    group_name: r.group_name || null,
    created_at: r.created_at,
    face_source_type: r.face_source_type || null,
    face_photo_id: r.face_photo_id == null ? null : r.face_photo_id
  }));
  res.json({ photos, total });
  } catch (e) {
    console.error('GET /api/photos:', e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/stats', requireAuth, async (req, res) => {
  const payload = await cacheWrap('stats:' + scopeKey(req.user), STATS_TTL_MS, async () => {
    const tz = await appTimezone();
    const isAdmin = req.user.role === 'admin';
    const s = branchScope(req.user);
    let groupFilter;
    if (isAdmin) {
      groupFilter = { where: '', params: [] };
    } else if (!s.ids.length) {
      groupFilter = { where: ' AND 1 = 0', params: [] };
    } else {
      const ph = s.ids.map(id => `$${s.ids.indexOf(id) + 1}`).join(',');
      groupFilter = { where: ` AND g.branch_id IN (${ph})`, params: s.ids };
    }
    const groupsParams = isAdmin ? [] : (s.ids.length ? s.ids : [0]);
    const groupsWhere = isAdmin ? '' : (s.ids.length ? ` WHERE g.branch_id IN (${groupsParams.map((_, i) => `$${i + 1}`).join(',')})` : ' WHERE 1 = 0');
    const gTrash = (bin) => {
      const base = bin === 'pending' ? ' AND g.purge_at IS NOT NULL' : ' AND g.deleted_at IS NOT NULL AND g.purge_at IS NULL';
      return isAdmin ? ` WHERE g.deleted_at IS NOT NULL${base}` : (s.ids.length ? ` WHERE g.deleted_at IS NOT NULL${base} AND g.branch_id IN (${groupsParams.map((_, i) => `$${i + 1}`).join(',')})` : ' WHERE 1 = 0');
    };
    const [entries, eTrash, gTrashR, groups, students, today, ePend, gPendR] = await Promise.all([
      pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${groupFilter.where}`, groupFilter.params),
      pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NOT NULL AND e.purge_at IS NULL${groupFilter.where}`, groupFilter.params),
      pool.query(`SELECT count(*)::int AS n FROM groups g${gTrash('visible')}`, groupsParams),
      pool.query(`SELECT count(*)::int AS n FROM groups g${groupsWhere}`, groupsParams),
      pool.query(`SELECT count(DISTINCT e.student_name)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${groupFilter.where}`, groupFilter.params),
      (() => { const p = groupFilter.params.slice(); p.push(tz); return pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL AND e.created_at >= ${tzWall()}::date${groupFilter.where}`.replace(/\$TZ\$/g, '$' + p.length), p); })(),
      pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.purge_at IS NOT NULL${groupFilter.where}`, groupFilter.params),
      pool.query(`SELECT count(*)::int AS n FROM groups g${gTrash('pending')}`, groupsParams),
    ]);
    return {
      entries: entries.rows[0].n,
      trash: eTrash.rows[0].n + gTrashR.rows[0].n,
      trash_pending: ePend.rows[0].n + gPendR.rows[0].n,
      groups: groups.rows[0].n,
      students: students.rows[0].n,
      today: today.rows[0].n,
    };
  });
  res.json(payload);
});

app.get('/api/system-info', requireAdmin, async (_, res) => {
  try {
    const payload = await cacheWrap('system-info', SYSTEM_TTL_MS, async () => {
    const db = await pool.query(`
      SELECT 
        pg_size_pretty(pg_database_size(current_database())) AS db_size,
        pg_database_size(current_database()) AS db_size_bytes
    `);
    
    const tables = await pool.query(`
      SELECT 
        schemaname,
        relname,
        pg_size_pretty(pg_total_relation_size(schemaname || '.' || relname)) AS size,
        pg_total_relation_size(schemaname || '.' || relname) AS size_bytes
      FROM pg_stat_user_tables
      ORDER BY pg_total_relation_size(schemaname || '.' || relname) DESC
    `);

    const photoStats = await pool.query(`
      SELECT count(*)::int AS count,
             sum(pg_column_size(photo_path))::bigint AS path_size_bytes
      FROM group_photos
    `);
    
    const fileStats = await pool.query(`
      SELECT count(*)::int AS count,
             sum(pg_column_size(path))::bigint AS path_size_bytes
      FROM project_files
    `);

    const entryPhotoStats = await pool.query(`
      SELECT count(*)::int AS count
      FROM entries
      WHERE photo_path IS NOT NULL AND deleted_at IS NULL
    `);

    async function sumPhotoSizes(paths) {
      let bytes = 0;
      for (const p of paths) {
        if (!p) continue;
        bytes += await storage.sizeOf(p);
      }
      return bytes;
    }

    const groupPhotoSizes = await pool.query('SELECT photo_path FROM group_photos');
    const entryPhotoSizes = await pool.query('SELECT photo_path FROM entries WHERE photo_path IS NOT NULL AND deleted_at IS NULL');
    const groupPhotoBytes = await sumPhotoSizes(groupPhotoSizes.rows.map(r => r.photo_path));
    const entryPhotoBytes = await sumPhotoSizes(entryPhotoSizes.rows.map(r => r.photo_path));

    const usage = await storage.usage();
    const uploadsSize = usage.size_bytes;
    const uploadsCount = usage.count;

    const diskInfo = getDiskInfo();
    const cacheStats = await cache.info();

    return {
      database: {
        size: db.rows[0].db_size,
        size_bytes: parseInt(db.rows[0].db_size_bytes, 10),
        tables: tables.rows.map(t => ({
          name: t.relname,
          size: t.size,
          size_bytes: parseInt(t.size_bytes, 10),
        })),
      },
      photos: {
        group_photos: { count: photoStats.rows[0].count || 0, size: formatBytes(groupPhotoBytes), size_bytes: groupPhotoBytes },
        entry_photos: { count: entryPhotoStats.rows[0].count || 0, size: formatBytes(entryPhotoBytes), size_bytes: entryPhotoBytes },
        total_count: (photoStats.rows[0].count || 0) + (entryPhotoStats.rows[0].count || 0),
        total_size: formatBytes(groupPhotoBytes + entryPhotoBytes),
        total_size_bytes: groupPhotoBytes + entryPhotoBytes,
      },
      files: {
        project_files: { count: fileStats.rows[0].count || 0 },
      },
      uploads: {
        count: uploadsCount,
        size: formatBytes(uploadsSize),
        size_bytes: uploadsSize,
      },
      storage: {
        driver: storage.isRemote() ? 's3' : 'local',
        bucket: usage.bucket,
        prefix: usage.prefix,
        count: usage.count,
        size: formatBytes(usage.size_bytes),
        size_bytes: usage.size_bytes,
      },
      disk: diskInfo,
      cache: cacheStats,
    };
    });
    res.json({ ...payload, stack: await getStackInfo(payload.cache) });
  } catch (e) {
    console.error('System info error:', e);
    res.status(500).json({ error: e.message });
  }
});

function tlsPackageReadme(tls, root) {
  const oneLine = v => String(v || '—').replace(/\s*\n\s*/g, ', ');
  const sanAll = tls.san.map(s => `${s.type}:${s.value}`);
  const san = sanAll.slice(0, 24).join(', ') || '—';
  const sanTail = sanAll.length > 24 ? ` … и ещё ${sanAll.length - 24} (полный список — в серверном сертификате)` : '';
  const hasRoot = !!(root && root.fingerprint_sha256);
  const lines = [
    'WhatIDo — сертификаты для HTTPS',
    '',
    'Приложение работает по HTTPS. Чтобы браузер не показывал предупреждение, корневой',
    'сертификат WhatIDo добавляется в «Доверенные корневые центры сертификации» на',
    'клиентских машинах — вручную или через групповые политики. Серверный сертификат',
    'подписан этим корневым, поэтому в доверенные его добавлять не нужно.',
    '',
    'Файлы в архиве',
  ];
  if (hasRoot) {
    lines.push(
      '  whatido-root-ca.cer           КОРНЕВОЙ сертификат (DER) — его добавляют в доверенные / GPO',
      '  whatido-root-ca.pem           тот же корневой сертификат (PEM)',
      '  whatido-server.pem            серверный сертификат — для диагностики, устанавливать не нужно',
    );
  } else {
    lines.push(
      '  whatido-cert.cer              сертификат (DER) — для установки',
      '  whatido-cert.pem              тот же сертификат (PEM)',
    );
  }
  lines.push(
    '  install-cert.cmd              установка корневого сертификата в один клик на этом ПК',
    '  install-whatido-cert.ps1      установка скриптом PowerShell, с параметрами',
    '  README.txt                    этот файл',
    '',
    'Групповые политики (домен) — один раз для всех машин',
    '  1. Разверните whatido-root-ca.cer через GPO:',
    '     Computer Configuration → Policies → Windows Settings → Security Settings →',
    '     Public Key Policies → Trusted Root Certification Authorities → Import.',
    '  2. На клиентах выполните gpupdate /force (или перезагрузите их).',
    '  3. Полностью закройте и снова откройте браузер.',
    '  4. Если в политике раньше был старый самоподписанный сертификат WhatIDo,',
    '     удалите его из политики: он больше не используется.',
    '',
    'Установка на одном компьютере',
    '  1. Распакуйте архив в обычную папку (не запускайте из ZIP).',
    '  2. Дважды кликните install-cert.cmd — Windows запросит права администратора.',
    '  3. Дождитесь сообщения «Проверка цепочки: сертификат доверенный».',
    '  4. Полностью закройте браузер и откройте https://<адрес>:3443.',
    '',
    'Важно',
    '  • Открывайте HTTPS-порт 3443. На HTTP-порту 3003 предупреждение «Не защищено»',
    '    останется всегда: там нет шифрования.',
    '  • Серверный сертификат действует на адреса ниже. Если открыть приложение по',
    '    другому имени/IP, добавьте его в CERT_HOSTNAMES в .env и пересоздайте серверный',
    '    сертификат. Корневой сертификат при этом менять и заново раздавать не нужно.',
  );
  if (!hasRoot) {
    lines.push('  • В этом архиве нет отдельного корневого CA: используется старый самоподписанный сертификат.');
  }
  lines.push(
    '',
    `Серверный сертификат: ${oneLine(tls.subject)}`,
    `Издатель:             ${oneLine(tls.issuer)}`,
    `Действует до:         ${tls.valid_to || '—'}`,
    `Адреса (${tls.san_count}): ${san}${sanTail}`,
    `Отпечаток SHA-256:    ${tls.fingerprint_sha256 || '—'}`,
  );
  if (hasRoot) {
    lines.push(
      `Корневой CA:          ${oneLine(root.subject)}`,
      `Корневой действует до: ${root.valid_to || '—'}`,
      `Отпечаток корневого SHA-256: ${root.fingerprint_sha256 || '—'}`,
    );
  }
  lines.push(
    '',
    'Удаление корневого сертификата на этом ПК: install-cert.cmd -Uninstall',
    '',
  );
  return lines.join('\n');
}

app.get('/api/setup/tls-package', requireAdmin, async (req, res) => {
  try {
    const certFile = path.join(__dirname, 'certs', 'cert.pem');
    if (!fs.existsSync(certFile)) {
      return res.status(404).json({ error: 'Файл certs/cert.pem не найден: HTTPS отключён, устанавливать нечего' });
    }
    const pem = fs.readFileSync(certFile);
    const cert = new crypto.X509Certificate(pem);
    const rootFile = path.join(__dirname, 'certs', 'root-ca.pem');
    const rootPem = fs.existsSync(rootFile) ? fs.readFileSync(rootFile) : null;
    let rootCert = null;
    if (rootPem) {
      try { rootCert = new crypto.X509Certificate(rootPem); } catch { rootCert = null; }
    }
    const tls = readTlsInfo();

    const zip = createZipWriter();
    if (rootPem && rootCert) {
      zip.addFile('whatido-root-ca.pem', rootPem);
      zip.addFile('whatido-root-ca.cer', Buffer.from(rootCert.raw));
      zip.addFile('whatido-server.pem', pem);
    } else {
      zip.addFile('whatido-cert.pem', pem);
      zip.addFile('whatido-cert.cer', Buffer.from(cert.raw));
    }
    for (const name of ['install-whatido-cert.ps1', 'install-whatido-cert.cmd']) {
      const p = path.join(__dirname, name);
      if (fs.existsSync(p)) zip.addFile(name === 'install-whatido-cert.cmd' ? 'install-cert.cmd' : name, fs.readFileSync(p));
    }
    zip.addFile('README.txt', Buffer.from(tlsPackageReadme(tls, tls.root_ca), 'utf8'));

    const buf = zip.toBuffer();
    await logAudit(req, 'setup.tls_package', {
      subject: tls.subject,
      valid_to: tls.valid_to,
      san_count: tls.san_count,
      root_fingerprint: tls.root_ca ? tls.root_ca.fingerprint_sha256 : null,
      size: buf.length,
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="whatido-tls.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  } catch (e) {
    console.error('TLS package error:', e);
    res.status(500).json({ error: e.message });
  }
});

async function buildPostLessonTasks(user, days) {
  const windowDays = Math.max(1, Math.min(365, parseInt(days, 10) || 14));
  const isAdmin = user.role === 'admin';
  const s = branchScope(user);
  const branchIds = isAdmin ? [] : (s.ids || []);
  if (!isAdmin && !user.id) return [];
  let whereGroup = '';
  const groupParams = [];
  if (!isAdmin) {
    whereGroup = ' AND g.tutor_id = $1';
    groupParams.push(user.id);
  }
  const { rows: groups } = await pool.query(
    `SELECT g.id, g.name, g.branch_id, g.tutor_id, g.cover_path, g.day_of_week, g.time_start, g.time_end
     FROM groups g
     WHERE g.deleted_at IS NULL AND g.hidden = false AND g.day_of_week IS NOT NULL AND g.time_start IS NOT NULL AND g.time_end IS NOT NULL${whereGroup}`,
    groupParams
  );
  if (!groups.length) return [];
  const tz = await appTimezone();
  const today = await appTodayIso();
  const { rows: nowRows } = await pool.query("SELECT to_char(now() AT TIME ZONE $1, 'HH24:MI') AS t", [tz]);
  const nowHm = (nowRows[0] && nowRows[0].t) || '00:00';
  const dates = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    const d = new Date(today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    dates.push(d.toISOString().slice(0, 10));
  }
  const candidates = [];
  for (const g of groups) {
    for (const d of dates) {
      const dow = new Date(d + 'T00:00:00Z').getUTCDay();
      if (dow !== g.day_of_week) continue;
      if (d > today) continue;
      if (d === today) {
        const end = String(g.time_end).slice(0, 5);
        if (end > nowHm) continue;
      }
      candidates.push({ g, date: d });
    }
  }
  if (!candidates.length) return [];
  const groupIds = [...new Set(candidates.map(c => c.g.id))];
  const dateList = [...new Set(candidates.map(c => c.date))];
  const taskStates = await getTaskStates(pool, user.id, groupIds, dateList);
  const closures = await getClosures(pool, user.id, groupIds, dateList);
  const reportSet = new Set();
  const reportMap = new Map();
  const { rows: reportRows } = await pool.query(
    `SELECT lr.id, lr.group_id, lr.lesson_date::text AS d, lr.created_at, u.name AS author_name, u.username AS author_username
     FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id LEFT JOIN users u ON u.id = lr.author_id
     WHERE lr.group_id = ANY($1::int[]) AND lr.lesson_date = ANY($2::date[]) AND (lr.author_id = g.tutor_id OR lr.author_id IN (SELECT id FROM users WHERE role = 'admin'))`,
    [groupIds, dateList]
  );
  reportRows.forEach(r => {
    reportSet.add(r.group_id + '|' + r.d);
    const key = r.group_id + '|' + r.d;
    if (!reportMap.has(key)) reportMap.set(key, []);
    reportMap.get(key).push({ id: r.id, created_at: r.created_at, author: r.author_name || r.author_username || '' });
  });
  const feedbackSet = new Set();
  const feedbackMap = new Map();
  const { rows: fbRows } = await pool.query(
    `SELECT fb.id, fb.group_id, fb.feedback_date::text AS d, fb.created_at, fb.resident, u.name AS author_name, u.username AS author_username
     FROM feedbacks fb JOIN groups g ON g.id = fb.group_id LEFT JOIN users u ON u.id = fb.author_id
     WHERE fb.deleted_at IS NULL AND fb.group_id = ANY($1::int[]) AND fb.feedback_date = ANY($2::date[]) AND (fb.author_id = g.tutor_id OR fb.author_id IN (SELECT id FROM users WHERE role = 'admin'))`,
    [groupIds, dateList]
  );
  fbRows.forEach(r => {
    feedbackSet.add(r.group_id + '|' + r.d);
    const key = r.group_id + '|' + r.d;
    if (!feedbackMap.has(key)) feedbackMap.set(key, []);
    feedbackMap.get(key).push({ id: r.id, created_at: r.created_at, resident: r.resident || '', author: r.author_name || r.author_username || '' });
  });
  const { rows: students } = await pool.query(
    `SELECT name, group_id FROM students WHERE group_id = ANY($1::int[]) AND deleted_at IS NULL`,
    [groupIds]
  );
  const studentsByGroup = new Map();
  for (const st of students) {
    if (!studentsByGroup.has(st.group_id)) studentsByGroup.set(st.group_id, []);
    studentsByGroup.get(st.group_id).push(String(st.name || '').trim().toLowerCase());
  }
  const groupsByStudentName = new Map();
  for (const g of groups) {
    for (const name of (studentsByGroup.get(g.id) || [])) {
      if (!groupsByStudentName.has(name)) groupsByStudentName.set(name, new Set());
      groupsByStudentName.get(name).add(g.id);
    }
  }
  const { rows: adminRows } = await pool.query(`SELECT id FROM users WHERE role = 'admin'`);
  const adminIds = new Set(adminRows.map(r => r.id));
  const shortsSet = new Set();
  const shortsMap = new Map();
  const { rows: shortRows } = await pool.query(
    `SELECT sm.id, sm.lesson_date::text AS d, sm.resident, sm.author_id, sm.created_at, u.name AS author_name, u.username AS author_username
     FROM short_messages sm LEFT JOIN users u ON u.id = sm.author_id
     WHERE sm.deleted_at IS NULL AND sm.lesson_date = ANY($1::date[])`,
    [dateList]
  );
  for (const sm of shortRows) {
    const gids = groupsByStudentName.get(String(sm.resident || '').trim().toLowerCase());
    if (gids) for (const gid of gids) {
      const g = groups.find(x => x.id === gid);
      if (g && (sm.author_id === g.tutor_id || adminIds.has(sm.author_id))) {
        shortsSet.add(gid + '|' + sm.d);
        const key = gid + '|' + sm.d;
        if (!shortsMap.has(key)) shortsMap.set(key, []);
        shortsMap.get(key).push({ id: sm.id, resident: sm.resident || '', created_at: sm.created_at, author: sm.author_name || sm.author_username || '' });
      }
    }
  }
  const { rows: allShortRows } = await pool.query(
    `SELECT sm.id, sm.lesson_date::text AS d, sm.resident, sm.author_id, sm.created_at, u.name AS author_name, u.username AS author_username
     FROM short_messages sm LEFT JOIN users u ON u.id = sm.author_id
     WHERE sm.deleted_at IS NULL`
  );
  const tutorIds = [...new Set(groups.map(g => g.tutor_id).filter(Boolean))];
  const tutorMap = new Map();
  if (tutorIds.length) {
    const { rows: users } = await pool.query('SELECT id, name, username FROM users WHERE id = ANY($1::int[])', [tutorIds]);
    for (const u of users) tutorMap.set(u.id, u.name || u.username || '');
  }
  const { rows: coverRows } = await pool.query(
    `SELECT DISTINCT ON (group_id) group_id, photo_path FROM (
       SELECT group_id, photo_path, created_at FROM group_photos WHERE group_id = ANY($1::int[])
       UNION ALL
       SELECT e.group_id, e.photo_path, e.created_at FROM entries e
       WHERE e.group_id = ANY($1::int[]) AND e.deleted_at IS NULL AND e.photo_path IS NOT NULL AND e.photo_path <> ''
     ) p
     ORDER BY group_id, created_at DESC NULLS LAST`,
    [groupIds]
  );
  const coverByGroup = new Map(coverRows.map(r => [r.group_id, r.photo_path]));
  const tasks = candidates.map(({ g, date }) => {
    const key = g.id + '|' + date;
    const saved = taskStates.get(key) || {};
    const reportDone = reportSet.has(key) || (!!saved.report && saved.report.is_done);
    const shortsDone = shortsSet.has(key) || (!!saved.shorts && saved.shorts.is_done);
    const feedbackDone = feedbackSet.has(key) || (!!saved.feedback && saved.feedback.is_done);
    const reportBasis = reportMap.get(key) || [];
    const shortsBasis = shortsMap.get(key) || [];
    const feedbackBasis = feedbackMap.get(key) || [];
    const countedShortIds = new Set(shortsBasis.map(x => x.id));
    const shortsRelated = allShortRows
      .filter(sm => {
        const gids = groupsByStudentName.get(String(sm.resident || '').trim().toLowerCase());
        if (!gids || !gids.has(g.id)) return false;
        if (countedShortIds.has(sm.id)) return false;
        const diffDays = Math.abs(new Date(sm.d + 'T00:00:00Z').getTime() - new Date(date + 'T00:00:00Z').getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > 1) return false;
        // отработка в другой группе: если дата совпадает с расписанием другой группы — не подсвечивать
        const smDow = new Date(sm.d + 'T00:00:00Z').getUTCDay();
        if (groups.some(og => og.id !== g.id && og.day_of_week === smDow)) return false;
        return true;
      })
      .map(sm => ({
        id: sm.id,
        resident: sm.resident || '',
        lesson_date: sm.d,
        author: sm.author_name || sm.author_username || '',
        reason: sm.d !== date ? 'date' : 'author',
      }));
    const steps = [
      { key: 'report', label: 'Отчёт о занятии', done: reportDone, link: '/lessons.html', basis: reportBasis, reason: (saved.report && saved.report.reason) || '' },
      { key: 'shorts', label: 'Короткие сообщения', done: shortsDone, link: '/shorts.html', basis: shortsBasis, related: shortsRelated, reason: (saved.shorts && saved.shorts.reason) || '' },
      { key: 'feedback', label: 'Обратная связь', done: feedbackDone, link: '/feedback.html', basis: feedbackBasis, reason: (saved.feedback && saved.feedback.reason) || '' },
    ];
    const completed = steps.filter(x => x.done).length;
    return {
      key,
      group_id: g.id,
      group_name: g.name,
      group_cover: g.cover_path || coverByGroup.get(g.id) || null,
      tutor_id: g.tutor_id || null,
      tutor_name: g.tutor_id ? (tutorMap.get(g.tutor_id) || '') : '',
      lesson_date: date,
      lesson_time: String(g.time_start).slice(0, 5) + '–' + String(g.time_end).slice(0, 5),
      steps,
      completed,
      total: 3,
      overdue: date < today,
      all_done: completed === 3,
      closed: !!closures.keys.has(key),
      close_reason: closures.reasons.get(key) || '',
      shorts_related: shortsRelated,
    };
  });
  tasks.sort((a, b) => {
    if (a.all_done !== b.all_done) return a.all_done ? 1 : -1;
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.lesson_date !== b.lesson_date) return b.lesson_date.localeCompare(a.lesson_date);
    return String(a.group_name).localeCompare(String(b.group_name));
  });
  return tasks;
}

app.get('/api/post-lesson-tasks', apiLimiter, requireAuth, async (req, res) => {
  try {
    const days = req.query.days;
    const items = await buildPostLessonTasks(req.user, days);
    res.json({ items });
  } catch (e) {
    console.error('post-lesson-tasks:', e);
    res.status(500).json({ error: 'Не удалось получить задачи' });
  }
});

function parsePostLessonBody(body) {
  const groupId = parseInt(body && body.group_id, 10);
  const lessonDate = String(body && body.lesson_date || '');
  if (!groupId || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) throw new Error('Неверная группа или дата');
  return { groupId, lessonDate };
}

app.post('/api/post-lesson-tasks/step', apiLimiter, requireAuth, async (req, res) => {
  try {
    const parsed = parsePostLessonBody(req.body);
    const stepKey = String(req.body && req.body.step_key || '');
    if (!['report', 'shorts', 'feedback'].includes(stepKey)) throw new Error('Неверный шаг');
    const isDone = req.body && req.body.is_done === true;
    const reason = String(req.body && req.body.reason || '').trim();
    await saveStepState(pool, {
      userId: req.user.id,
      groupId: parsed.groupId,
      lessonDate: parsed.lessonDate,
      stepKey,
      isDone,
      reason,
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('post-lesson-tasks/step:', e);
    res.status(400).json({ error: e.message || 'Не удалось сохранить шаг' });
  }
});

app.post('/api/post-lesson-tasks/close', apiLimiter, requireAuth, async (req, res) => {
  try {
    const parsed = parsePostLessonBody(req.body);
    const closeReason = String(req.body && req.body.close_reason || '').trim();
    await closeTask(pool, {
      userId: req.user.id,
      groupId: parsed.groupId,
      lessonDate: parsed.lessonDate,
      closeReason,
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('post-lesson-tasks/close:', e);
    res.status(400).json({ error: e.message || 'Не удалось закрыть задачу' });
  }
});

app.delete('/api/post-lesson-tasks/close', apiLimiter, requireAuth, async (req, res) => {
  try {
    const parsed = parsePostLessonBody(req.body);
    await reopenTask(pool, {
      userId: req.user.id,
      groupId: parsed.groupId,
      lessonDate: parsed.lessonDate,
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('post-lesson-tasks/close delete:', e);
    res.status(400).json({ error: e.message || 'Не удалось вернуть задачу' });
  }
});

app.get('/api/dashboard', requireAuth, async (req, res) => {
  try {
    const payload = await cacheWrap('dashboard:' + scopeKey(req.user), STATS_TTL_MS, async () => {
      const DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
      const tz = await appTimezone();
      const isAdmin = req.user.role === 'admin';
      const s = branchScope(req.user);
      const branchIds = isAdmin ? [] : s.ids;
      const whereGroup = isAdmin ? '' : (branchIds.length ? ` AND g.branch_id IN (${branchIds.map((_, i) => `$${i + 1}`).join(',')})` : ' AND 1 = 0');
      const whereGroupParams = isAdmin ? [] : branchIds;
      const whereEntry = isAdmin ? '' : (branchIds.length ? ` AND g.branch_id IN (${branchIds.map((_, i) => `$${i + 1}`).join(',')})` : ' AND 1 = 0');

      const [stats, activity, active, recent, top, photos, latestPhotos, lessons, marks] = await Promise.all([
        (async () => {
          const ew = !!whereEntry;
          const entriesP = `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${ew ? whereEntry : ''}`;
          const [entries, trash, groups, students, today] = await Promise.all([
            pool.query(entriesP, ew ? whereGroupParams : []),
            pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NOT NULL${ew ? whereEntry : ''}`, ew ? whereGroupParams : []),
            pool.query(`SELECT count(*)::int AS n FROM groups g${isAdmin ? '' : (branchIds.length ? ` WHERE g.branch_id IN (${branchIds.map((_, i) => `$${i + 1}`).join(',')})` : ' WHERE 1 = 0')}`, isAdmin ? [] : branchIds),
            pool.query(`SELECT count(DISTINCT e.student_name)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${ew ? whereEntry : ''}`, ew ? whereGroupParams : []),
            (() => { const p = (ew ? whereGroupParams : []).slice(); p.push(tz); return pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL AND e.created_at >= ${tzWall()}::date${ew ? whereEntry : ''}`.replace(/\$TZ\$/g, '$' + p.length), p); })(),
          ]);
          return { entries: entries.rows[0].n, trash: trash.rows[0].n, groups: groups.rows[0].n, students: students.rows[0].n, today: today.rows[0].n };
        })(),
    pool.query(
      `SELECT to_char(e.created_at AT TIME ZONE $TZ$, 'YYYY-MM-DD') AS d, count(*)::int AS n
       FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.deleted_at IS NULL AND e.created_at >= (${tzWall()} - interval '13 days')::date${whereEntry}
       GROUP BY 1 ORDER BY 1`.replace(/\$TZ\$/g, '$' + ((whereEntry ? whereGroupParams.length : 0) + 1)),
      (whereEntry ? whereGroupParams : []).concat([tz])
    ),
    pool.query(
      `SELECT g.* FROM groups g
       WHERE g.day_of_week IS NOT NULL AND g.time_start IS NOT NULL AND g.time_end IS NOT NULL
         AND g.day_of_week = EXTRACT(DOW FROM ${tzWall()})::int
         AND ${tzWall()}::time BETWEEN g.time_start AND g.time_end${whereGroup}
       ORDER BY g.id`.replace(/\$TZ\$/g, '$' + ((whereGroup ? whereGroupParams.length : 0) + 1)),
      (whereGroup ? whereGroupParams : []).concat([tz])
    ),
    pool.query(
      `SELECT e.id, e.student_name, e.photo_path, e.created_at, g.name AS group_name
       FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.deleted_at IS NULL${whereEntry}
       ORDER BY e.created_at DESC LIMIT 10`,
      whereEntry ? whereGroupParams : []
    ),
    pool.query(
      `SELECT e.student_name, count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.deleted_at IS NULL${whereEntry} GROUP BY e.student_name ORDER BY n DESC, e.student_name LIMIT 5`,
      whereEntry ? whereGroupParams : []
    ),
    pool.query(
      `SELECT gp.id, gp.photo_path, gp.caption, gp.taken_at, g.name AS group_name
       FROM group_photos gp JOIN groups g ON g.id = gp.group_id${whereGroup}
       ORDER BY gp.sort_order ASC, gp.taken_at DESC NULLS LAST, gp.created_at DESC LIMIT 8`,
      whereGroup ? whereGroupParams : []
    ),
    pool.query(
      `SELECT gp.photo_path, gp.taken_at FROM group_photos gp JOIN groups g ON g.id = gp.group_id${whereGroup}
       ORDER BY gp.sort_order ASC, gp.taken_at DESC NULLS LAST, gp.created_at DESC LIMIT 1`,
      whereGroup ? whereGroupParams : []
    ),
    pool.query(
      `SELECT lr.id, lr.group_id, lr.lesson_date, lr.lesson_time, lr.text, g.name AS group_name
       FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id${whereGroup}
       ORDER BY lr.lesson_date DESC, lr.lesson_time DESC NULLS LAST, lr.id DESC LIMIT 6`,
      whereGroup ? whereGroupParams : []
    ),
    (async () => {
      const sql = `WITH swm AS (
        SELECT student_id, COALESCE(SUM(delta), 0)::int AS total, count(*)::int AS marks
        FROM student_work_marks
        WHERE created_at >= ((${tzWall()})::date - interval '14 days') AT TIME ZONE $TZ$
        GROUP BY student_id
      ), ranked AS (
        SELECT s.id, s.name, g.name AS group_name, w.total, w.marks,
          CASE WHEN w.total < 0 THEN 0 WHEN w.total > 0 THEN 2 ELSE 1 END AS bucket,
          ROW_NUMBER() OVER (
            PARTITION BY CASE WHEN w.total < 0 THEN 0 WHEN w.total > 0 THEN 2 ELSE 1 END
            ORDER BY abs(w.total) DESC, w.marks DESC, s.name
          ) AS rn
        FROM swm w
        JOIN students s ON s.id = w.student_id
        LEFT JOIN groups g ON g.id = s.group_id
        WHERE s.deleted_at IS NULL${isAdmin ? '' : (branchIds.length ? ' AND (s.group_id IS NULL OR g.branch_id = ANY($1::int[]))' : ' AND 1 = 0')}
      )
      SELECT id, name, group_name, total, marks, bucket FROM ranked
      WHERE rn <= 2
      ORDER BY bucket ASC, abs(total) DESC, marks DESC, name
      LIMIT 6`;
      const p = [];
      if (!isAdmin && branchIds.length) p.push(branchIds);
      const bound = bindTz(sql, p, tz);
      const { rows } = await pool.query(bound.sql, bound.params);
      return { rows };
    })(),
  ]);
      const activeGroups = active.rows.map(g => ({
        id: g.id,
        name: g.name,
        day_label: DAYS[g.day_of_week],
        time_start: (g.time_start || '').slice(0, 5),
        time_end: (g.time_end || '').slice(0, 5),
      }));
      return {
        stats: stats,
        activity: activity.rows,
        active_groups: activeGroups,
        recent_entries: recent.rows,
        top_students: top.rows,
        photos: photos.rows,
        recent_lessons: lessons.rows,
        work_marks: marks.rows,
        latest_photo_taken: (latestPhotos.rows[0] || {}).taken_at || null,
        post_lesson_tasks: await buildPostLessonTasks(req.user),
        disk: getDiskInfo(),
      };
    });
    res.json(payload);
  } catch (e) {
    console.error('GET /api/dashboard error:', e);
    res.status(500).json({ error: e.message || 'Ошибка загрузки дашборда' });
  }
});

app.get('/api/entries/status/:clientId', apiLimiter, async (req, res) => {
  const clientId = normalizeEntryClientId(req.params.clientId);
  if (!clientId) return res.status(400).json({ error: 'Неверный идентификатор' });
  try {
    res.json({ exists: await entryExistsByClientId(pool, clientId) });
  } catch (err) {
    console.error('GET /api/entries/status:', err);
    res.status(500).json({ error: 'Не удалось проверить запись' });
  }
});

const entryFields = upload.fields([{ name: 'photo', maxCount: 10 }, { name: 'files', maxCount: 10 }]);
app.post('/api/entries', entryLimiter, (req, res, next) => {
  entryFields(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
    if (err.message === 'Only images') return res.status(400).json({ error: 'Фото: допустимы только изображения (jpg, png, gif, webp, bmp, avif, ico, heic, heif, jfif)' });
    if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла (*.html, *.js, *.svg и т.п. запрещены)' });
    return res.status(400).json({ error: 'Недопустимый файл' });
  });
}, async (req, res) => {
  const { student_name, group_id, description, module_id, website } = req.body;
  const clientId = normalizeEntryClientId(req.body.client_id);
  const photos = req.files?.photo || [];
  const projectFiles = req.files?.files || [];
  if (website) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    await recordFailure(req, 'honeypot', 1, BAN_TTL_MS);
    return res.status(400).json({ error: 'Spam detected' });
  }
  if (!student_name?.trim() || !group_id || !description?.trim()) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: 'All fields required' });
  }
  if (clientId) {
    const existing = await findEntryByClientId(pool, clientId);
    if (existing) {
      photos.forEach(removeUpload);
      projectFiles.forEach(removeUpload);
      return res.status(201).json({ ...existing, files: 0, photos: 0, duplicate: true });
    }
  }
  if (!photos.length) {
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: 'Фото обязательно' });
  }
  const totalBytes = photos.reduce((s, f) => s + (f.size || 0), 0) + projectFiles.reduce((s, f) => s + (f.size || 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: TOTAL_TOO_LARGE_ERROR });
  }
  const gid = Number.parseInt(group_id, 10);
  if (!Number.isInteger(gid)) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: 'Группа не найдена' });
  }
  const grpCheck = await pool.query('SELECT id FROM groups WHERE id = $1', [gid]);
  if (!grpCheck.rows.length) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: 'Группа не найдена' });
  }
  const mid = module_id === undefined || module_id === null || module_id === '' ? null : Number.parseInt(module_id, 10);
  if (mid !== null && !Number.isInteger(mid)) {
    photos.forEach(removeUpload);
    projectFiles.forEach(removeUpload);
    return res.status(400).json({ error: 'Модуль не найден' });
  }
  if (mid !== null) {
    const modCheck = await pool.query('SELECT id FROM modules WHERE id = $1', [mid]);
    if (!modCheck.rows.length) {
      photos.forEach(removeUpload);
      projectFiles.forEach(removeUpload);
      return res.status(400).json({ error: 'Модуль не найден' });
    }
  }
  const intervalMin = parseInt(await getSetting('spam_interval_min', '30'), 10) || 0;
  if (intervalMin > 0) {
    const dup = await pool.query(
      'SELECT count(*)::int AS n FROM entries WHERE student_name = $1 AND created_at >= now() - ($2 || \' minutes\')::interval',
      [student_name.trim(), intervalMin]
    );
    if (dup.rows[0].n > 0) {
      photos.forEach(removeUpload);
      projectFiles.forEach(removeUpload);
      return res.status(429).json({ error: `Уже ответили: подождите ${intervalMin} минут` });
    }
  }
  for (const p of photos) {
    await convertPhoto(p);
  }
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO students (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
      [student_name.trim()]
    );
    const mainPhotoPath = photos.length ? `/uploads/${photos[0].filename}` : null;
    const { rows } = await client.query(
      `INSERT INTO entries (student_name, group_id, module_id, description, description_original, photo_path, client_id)
       VALUES ($1, $2, $3, $4, $4, $5, $6) RETURNING *`,
      [student_name.trim(), gid, mid, description.trim(), mainPhotoPath, clientId]
    );
    for (let i = 0; i < photos.length; i++) {
      const p = photos[i];
      await client.query(
        'INSERT INTO entry_photos (entry_id, photo_path, sort_order) VALUES ($1, $2, $3)',
        [rows[0].id, `/uploads/${p.filename}`, i]
      );
    }
    for (const f of projectFiles) {
      const token = crypto.randomBytes(16).toString('hex');
      await client.query(
        'INSERT INTO project_files (entry_id, token, path, name, size) VALUES ($1, $2, $3, $4, $5)',
        [rows[0].id, token, `/uploads/${f.filename}`, f.originalname, f.size || 0]
      );
    }
    await client.query('COMMIT');
    committed = true;
    const entry = rows[0];
    res.status(201).json({ ...entry, files: projectFiles.length, photos: photos.length });
    setImmediate(async () => {
      try {
        if (entryAutoChecker) entryAutoChecker.notify();
        invalidateEntries();
        invalidateStats();
        broadcastEntryChanged();
        for (let i = 0; i < photos.length; i++) {
          const { rows: ep } = await pool.query(
            'SELECT id FROM entry_photos WHERE entry_id = $1 AND photo_path = $2 ORDER BY sort_order LIMIT 1',
            [entry.id, `/uploads/${photos[i].filename}`]
          );
          if (ep.length) enqueueFaceScanBackground('entry', ep[0].id, `/uploads/${photos[i].filename}`);
        }
      } catch (err) {
        console.error('Entry post-commit failed:', err);
      }
    });
  } catch (e) {
    if (!committed) {
      await client.query('ROLLBACK').catch(() => {});
      photos.forEach(removeUpload);
      projectFiles.forEach(removeUpload);
      if (clientId && e.code === '23505') {
        const existing = await findEntryByClientId(pool, clientId).catch(() => null);
        if (existing) return res.status(201).json({ ...existing, files: 0, photos: 0, duplicate: true });
        if (!res.headersSent) return res.status(409).json({ error: 'Запись уже отправляется. Подождите немного.', code: 'duplicate_in_progress' });
      }
      if (!res.headersSent) res.status(500).json({ error: e.message });
    }
    console.error('POST /api/entries:', e);
  } finally {
    client.release();
  }
});

function entryStateWithNames(row, names) {
  return {
    student_name: row.student_name,
    group_id: row.group_id,
    group_name: names.group_name,
    module_id: row.module_id,
    module_name: names.module_name,
    description: row.description,
    description_ai: row.description_ai
  };
}

async function buildEntryUpdateTarget(req, before, after, extra = {}) {
  const { rows } = await pool.query(
    `SELECT
       (SELECT name FROM groups WHERE id = $1) AS group_name_before,
       (SELECT name FROM modules WHERE id = $2) AS module_name_before,
       (SELECT name FROM groups WHERE id = $3) AS group_name_after,
       (SELECT name FROM modules WHERE id = $4) AS module_name_after`,
    [before.group_id, before.module_id, after.group_id, after.module_id]
  );
  const n = rows[0] || {};
  const beforeState = entryStateWithNames(before, { group_name: n.group_name_before, module_name: n.module_name_before });
  const afterState = entryStateWithNames(after, { group_name: n.group_name_after, module_name: n.module_name_after });
  const changes = buildEntryDiff(beforeState, afterState);
  const source = normalizeEditSource(req.body?.edit_source, beforeState, afterState);
  return {
    id: before.id,
    source,
    changed: changes.length > 0 || (extra.photos || 0) > 0,
    fields: changes.map(c => c.field),
    changes,
    photos_added: extra.photos || 0
  };
}

app.put('/api/entries/:id', requireAuth, upload.array('photo', 10), async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { student_name, group_id, description, module_id } = req.body;
  const newPhotos = req.files || [];
  for (const p of newPhotos) {
    await convertPhoto(p);
  }

  const hasModule = Object.prototype.hasOwnProperty.call(req.body, 'module_id');
  let mid = null;
  if (hasModule && module_id !== undefined && module_id !== null && module_id !== '') {
    mid = Number.parseInt(module_id, 10);
    if (!Number.isInteger(mid)) {
      newPhotos.forEach(p => safeUnlink(p.path));
      return res.status(400).json({ error: 'Модуль не найден' });
    }
    const modCheck = await pool.query('SELECT id FROM modules WHERE id = $1', [mid]);
    if (!modCheck.rows.length) {
      newPhotos.forEach(p => safeUnlink(p.path));
      return res.status(400).json({ error: 'Модуль не найден' });
    }
  }

  const beforeRes = await pool.query(
    `SELECT id, student_name, group_id, module_id, description, description_ai
       FROM entries WHERE id = $1`,
    [req.params.id]
  );
  if (!beforeRes.rows.length) {
    newPhotos.forEach(p => safeUnlink(p.path));
    return res.status(404).json({ error: 'Not found' });
  }
  const before = beforeRes.rows[0];

  const { rows } = await pool.query(
    `UPDATE entries SET
      student_name = COALESCE($1, student_name),
      group_id = COALESCE($2, group_id),
      description = COALESCE($3, description),
      description_original = COALESCE($3, description_original),
      module_id = CASE WHEN $5 THEN $6 ELSE module_id END
     WHERE id = $4 RETURNING *`,
    [
      student_name ? student_name.trim() : null,
      group_id || null,
      description ? description.trim() : null,
      req.params.id,
      hasModule,
      mid,
    ]
  );
  if (!rows.length) {
    newPhotos.forEach(p => safeUnlink(p.path));
    return res.status(404).json({ error: 'Not found' });
  }

  const { rows: existingPhotos } = await pool.query('SELECT id, photo_path FROM entry_photos WHERE entry_id = $1 ORDER BY sort_order, id', [req.params.id]);
  const nextSortOrder = existingPhotos.length;

  for (let i = 0; i < newPhotos.length; i++) {
    const p = newPhotos[i];
    await pool.query(
      'INSERT INTO entry_photos (entry_id, photo_path, sort_order) VALUES ($1, $2, $3)',
      [req.params.id, `/uploads/${p.filename}`, nextSortOrder + i]
    );
  }
  if (!rows[0].photo_path && newPhotos.length) {
    rows[0].photo_path = `/uploads/${newPhotos[0].filename}`;
    await pool.query('UPDATE entries SET photo_path = $1 WHERE id = $2', [rows[0].photo_path, req.params.id]);
  }

  await logAudit(req, 'entry.update', await buildEntryUpdateTarget(req, before, rows[0], { photos: newPhotos.length }));
  invalidateEntries();
  invalidateStats();
  res.json(rows[0]);
});

app.get('/api/entries/:id/photos', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    'SELECT id, photo_path, caption, sort_order, created_at FROM entry_photos WHERE entry_id = $1 ORDER BY sort_order, id',
    [req.params.id]
  );
  res.json(rows);
});

app.delete('/api/entries/:id/photos/:photoId', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query('SELECT photo_path, sort_order FROM entry_photos WHERE id = $1 AND entry_id = $2', [req.params.photoId, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
  const { photo_path: photoPath, sort_order: photoSort } = rows[0];
  await pool.query("DELETE FROM photo_faces WHERE source_type = 'entry' AND source_id = $1", [req.params.photoId]);
  await pool.query('DELETE FROM entry_photos WHERE id = $1 AND entry_id = $2', [req.params.photoId, req.params.id]);
  safeUnlink(photoPath);
  await pool.query('UPDATE entry_photos SET sort_order = sort_order - 1 WHERE entry_id = $1 AND sort_order > $2', [req.params.id, photoSort]);
  const { rows: mainRows } = await pool.query('SELECT id FROM entries WHERE id = $1 AND photo_path = $2', [req.params.id, photoPath]);
  if (mainRows.length) {
    const { rows: nextRows } = await pool.query('SELECT photo_path FROM entry_photos WHERE entry_id = $1 ORDER BY sort_order, id LIMIT 1', [req.params.id]);
    await pool.query('UPDATE entries SET photo_path = $1 WHERE id = $2', [nextRows.length ? nextRows[0].photo_path : null, req.params.id]);
  }
  await logAudit(req, 'entry.photo.delete', { entry_id: req.params.id, photo_id: req.params.photoId });
  invalidateEntries();
  res.json({ ok: true });
});

app.put('/api/entries/:id/photos/:photoId', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { caption, sort_order } = req.body;
  const { rows } = await pool.query(
    'UPDATE entry_photos SET caption = COALESCE($1, caption), sort_order = COALESCE($2, sort_order) WHERE id = $3 AND entry_id = $4 RETURNING *',
    [caption ?? null, sort_order !== undefined ? sort_order : null, req.params.photoId, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
  await logAudit(req, 'entry.photo.update', { entry_id: req.params.id, photo_id: req.params.photoId });
  invalidateEntries();
  res.json(rows[0]);
});

app.put('/api/entries/:id/photos/:photoId/main', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query('SELECT photo_path FROM entry_photos WHERE id = $1 AND entry_id = $2', [req.params.photoId, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Фото не найдено' });
  await pool.query('UPDATE entries SET photo_path = $1 WHERE id = $2', [rows[0].photo_path, req.params.id]);
  await logAudit(req, 'entry.photo.set_main', { entry_id: req.params.id, photo_id: req.params.photoId });
  invalidateEntries();
  res.json({ ok: true, photo_path: rows[0].photo_path });
});
function clampEnhanceParam(v, min, max, def) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

async function swapEntryPhotoFiles(req, entryId, oldPath, newPath, { keepOriginal = true, action = 'enhance' } = {}) {
  let originalPath = null;
  const { rows: prevRows } = await pool.query('SELECT photo_original_path FROM entries WHERE id = $1', [entryId]);
  const prevOriginal = prevRows.length ? prevRows[0].photo_original_path : null;
  const oldKey = storage.keyFromPath(oldPath);
  if (prevOriginal) {
    originalPath = prevOriginal;
    if (oldKey) safeUnlink(oldKey);
  } else if (keepOriginal && oldKey && (await storage.exists(oldKey))) {
    try {
      const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
      if (await storage.copyObject(oldKey, backupKey)) {
        originalPath = `/uploads/${backupKey}`;
        safeUnlink(oldKey);
      }
    } catch (e) {
      console.error('photo original backup failed:', e);
    }
  } else if (oldKey) {
    safeUnlink(oldKey);
  }
  await pool.query('UPDATE entries SET photo_path = $1, photo_original_path = $2 WHERE id = $3', [newPath, originalPath, entryId]);
  await pool.query('UPDATE entry_photos SET photo_path = $1 WHERE entry_id = $2 AND photo_path = $3', [newPath, entryId, oldPath]);
  thumbUnlinkFor(oldPath);
  await pool.query(
    'INSERT INTO photo_jobs (entry_id, action, status, before_path, after_path, finished_at) VALUES ($1, $2, $3, $4, $5, now())',
    [entryId, action, 'done', originalPath, newPath]
  );
  await logAudit(req, 'entry.photo.enhance', { entry_id: entryId, old_path: oldPath, new_path: newPath, original_path: originalPath });
  invalidateEntries();
}

async function swapGroupPhotoFiles(req, groupId, photoId, oldPath, newPath, { keepOriginal = true, action = 'enhance' } = {}) {
  let originalPath = null;
  const { rows: prevRows } = await pool.query('SELECT photo_original_path FROM group_photos WHERE id = $1 AND group_id = $2', [photoId, groupId]);
  const prevOriginal = prevRows.length ? prevRows[0].photo_original_path : null;
  const oldKey = storage.keyFromPath(oldPath);
  if (prevOriginal) {
    originalPath = prevOriginal;
    if (oldKey) safeUnlink(oldKey);
  } else if (keepOriginal && oldKey && (await storage.exists(oldKey))) {
    try {
      const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
      if (await storage.copyObject(oldKey, backupKey)) {
        originalPath = `/uploads/${backupKey}`;
        safeUnlink(oldKey);
      }
    } catch (e) {
      console.error('photo original backup failed:', e);
    }
  } else if (oldKey) {
    safeUnlink(oldKey);
  }
  await pool.query('UPDATE group_photos SET photo_path = $1, photo_original_path = $2 WHERE id = $3 AND group_id = $4', [newPath, originalPath, photoId, groupId]);
  await pool.query('UPDATE groups SET cover_path = $1 WHERE id = $2 AND cover_path = $3', [newPath, groupId, oldPath]);
  thumbUnlinkFor(oldPath);
  await pool.query(
    'INSERT INTO photo_jobs (group_photo_id, action, status, before_path, after_path, finished_at) VALUES ($1, $2, $3, $4, $5, now())',
    [photoId, action, 'done', originalPath, newPath]
  );
  await logAudit(req, 'group.photo.enhance', { group_id: groupId, photo_id: photoId, old_path: oldPath, new_path: newPath, original_path: originalPath });
  invalidateShare();
  invalidateGroups();
  invalidateStats();
}

app.put('/api/entries/:id/photo/enhance', requireAuth, (req, res, next) => {
  if (req.is('json')) return next();
  upload.single('photo')(req, res, next);
}, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  try {
    const { rows: cur } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
    if (!cur.length) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(404).json({ error: 'Запись не найдена' });
    }
    const oldPath = cur[0].photo_path;
    if (!oldPath) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(400).json({ error: 'У записи нет фото' });
    }
    let newPath;
    let engine = 'client';
    if (req.is('json')) {
      if (!sharp) return res.status(503).json({ error: 'sharp недоступен на сервере' });
      const p = req.body.params || {};
      const brightness = clampEnhanceParam(p.brightness, 10, 300, 100);
      const contrast = clampEnhanceParam(p.contrast, 10, 300, 100);
      const saturate = clampEnhanceParam(p.saturate, 0, 300, 100);
      const sharpAmt = clampEnhanceParam(p.sharp, 0, 100, 0);
      const denoise = clampEnhanceParam(p.denoise, 0, 100, 0);
      const srcKey = storage.keyFromPath(oldPath);
      const srcPath = srcKey ? await storage.localize(srcKey) : null;
      if (!srcPath) return res.status(400).json({ error: 'Файл фото не найден' });
      let pipeline = sharp(srcPath).rotate();
      if (denoise > 0) pipeline = pipeline.median(denoise > 70 ? 5 : 3);
      pipeline = pipeline.modulate({ brightness: brightness / 100, saturation: saturate / 100 });
      if (contrast !== 100) {
        const a = contrast / 100;
        pipeline = pipeline.linear(a, 128 * (1 - a));
      }
      if (sharpAmt > 0) {
        pipeline = pipeline.sharpen({ sigma: 0.5 + (sharpAmt / 100) * 1.5, m1: 0, m2: 1 + sharpAmt / 50 });
      }
      const newName = crypto.randomBytes(12).toString('hex') + '.jpg';
      const outPath = path.join(UPLOADS_DIR, newName);
      await pipeline.jpeg({ quality: 92, mozjpeg: true }).toFile(outPath);
      await storage.persist(newName, outPath);
      newPath = `/uploads/${newName}`;
      engine = 'sharp';
    } else {
      if (!req.file) return res.status(400).json({ error: 'Нет файла' });
      await convertPhoto(req.file);
      newPath = `/uploads/${req.file.filename}`;
    }
    await swapEntryPhotoFiles(req, req.params.id, oldPath, newPath, { action: 'enhance' });
    res.json({ ok: true, photo_path: newPath, engine });
  } catch (e) {
    if (req.file) safeUnlink(req.file.path);
    console.error('PUT /api/entries/:id/photo/enhance:', e);
    res.status(500).json({ error: 'Ошибка замены фото' });
  }
});

function parsePhotoAiRequest(body) {
  const src = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const pick = (v, def) => {
    if (v === undefined || v === null || v === '') return def;
    return String(v).trim().toLowerCase();
  };
  const model = pick(src.model, PHOTO_AI_DEFAULT_MODEL);
  if (!PHOTO_AI_MODELS.includes(model)) {
    return { error: `model должен быть одним из: ${PHOTO_AI_MODELS.join(', ')}` };
  }
  const face = pick(src.face, 'off');
  if (!PHOTO_AI_FACE_MODES.includes(face)) {
    return { error: `face должен быть одним из: ${PHOTO_AI_FACE_MODES.join(', ')}` };
  }
  const faceModel = pick(src.face_model, PHOTO_AI_FACE_MODEL);
  if (face !== 'off' && !PHOTO_AI_FACE_MODELS.includes(faceModel)) {
    return { error: `face_model должен быть одним из: ${PHOTO_AI_FACE_MODELS.join(', ')}` };
  }
  let strength = PHOTO_AI_DEFAULT_STRENGTH;
  if (src.strength !== undefined && src.strength !== null && src.strength !== '') {
    const n = Number(src.strength);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      return { error: 'strength должен быть числом от 0 до 1' };
    }
    strength = n;
  }
  if (face !== 'off' && faceModel !== 'codeformer' && Math.abs(strength - PHOTO_AI_DEFAULT_STRENGTH) > 1e-9) {
    return { error: `strength применяется только к codeformer, для ${faceModel} оставьте ${PHOTO_AI_DEFAULT_STRENGTH}` };
  }
  return {
    action: face === 'off' ? 'ai' : 'ai_face',
    params: { model, face, face_model: face === 'off' ? null : faceModel, strength },
  };
}

app.post('/api/entries/:id/photo/enhance-ai', requireAuth, async (req, res) => {
  if (!PHOTO_AI_URL) return res.status(503).json({ error: 'ИИ-обработка фото не настроена' });
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const hasParams = Object.keys(body).some((k) => body[k] !== undefined && body[k] !== null && body[k] !== '');
  const parsed = hasParams ? parsePhotoAiRequest(body) : { action: 'ai', params: null };
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const { rows: cur } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
  if (!cur.length) return res.status(404).json({ error: 'Запись не найдена' });
  if (!cur[0].photo_path) return res.status(400).json({ error: 'У записи нет фото' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO photo_jobs (entry_id, action, status, params) VALUES ($1, $2, 'pending', $3) RETURNING id`,
      [req.params.id, parsed.action, parsed.params ? JSON.stringify(parsed.params) : null]
    );
    if (photoWorker) photoWorker.notify();
    await logAudit(req, 'entry.photo.enhance-ai.queue', {
      entry_id: req.params.id,
      job_id: rows[0].id,
      action: parsed.action,
      params: parsed.params,
    });
    res.json({ jobId: rows[0].id, action: parsed.action, params: parsed.params });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/enhance-ai:', e);
    res.status(500).json({ error: 'Ошибка постановки задания в очередь' });
  }
});

function cpuEnhanceDefaults() {
  return {
    preset: 'auto',
    scale: 1,
    clarity: 40,
    denoise: 0,
    sharp: 30,
    brightness: 100,
    contrast: 100,
    saturate: 100,
    warmth: 0,
    quality: 92,
  };
}

function cpuEnhanceLockFast(p) {
  if (p.preset !== 'fast') return p;
  p.clarity = 0;
  p.warmth = 0;
  p.saturate = 100;
  p.contrast = 100;
  p.brightness = 100;
  return p;
}

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function cpuEnhanceParams(src) {
  const d = cpuEnhanceDefaults();
  const p = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
  const params = {
    preset: ['auto', 'fast', 'quality'].includes(String(p.preset)) ? String(p.preset) : d.preset,
    scale: clampNum(p.scale, 1, 2, d.scale),
    clarity: clampNum(p.clarity, 0, 100, d.clarity),
    denoise: clampNum(p.denoise, 0, 100, d.denoise),
    sharp: clampNum(p.sharp, 0, 100, d.sharp),
    brightness: clampNum(p.brightness, 40, 200, d.brightness),
    contrast: clampNum(p.contrast, 40, 200, d.contrast),
    saturate: clampNum(p.saturate, 0, 200, d.saturate),
    warmth: clampNum(p.warmth, -100, 100, d.warmth),
    quality: clampNum(p.quality, 70, 100, d.quality),
  };
  return cpuEnhanceLockFast(params);
}

async function cpuEnhanceAnalyze(srcPath) {
  const base = sharp(srcPath).rotate();
  const meta = await base.metadata();
  const st = await base.stats();
  const first = st.channels[0] || {};
  let sharpness = 0;
  try {
    const w = 256;
    const h = Math.max(1, Math.round((meta.height || 1) * w / (meta.width || 1)));
    const { data } = await base.clone().resize(w, h, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    let sum = 0;
    let sumSq = 0;
    for (let i = 1; i < data.length; i++) {
      const d = data[i] - data[i - 1];
      sum += d;
      sumSq += d * d;
    }
    const n = data.length;
    const mean = sum / n;
    const variance = Math.max(0, sumSq / n - mean * mean);
    sharpness = Math.sqrt(variance);
  } catch (e) {}
  return {
    width: meta.width || 0,
    height: meta.height || 0,
    format: meta.format || 'jpeg',
    mean: Math.round((first && first.mean) || 0),
    stdev: Math.round((first && first.stdev) || 0),
    shadow: Math.round((first && first.shadow) || 0),
    highlight: Math.round((first && first.highlight) || 0),
    isOpaque: st.isOpaque,
    sharpness: Math.round(sharpness * 10) / 10,
  };
}

function cpuEnhanceAutoTune(an) {
  const out = { brightness: 100, contrast: 100, saturate: 100, clarity: 40, denoise: 0, sharp: 30 };
  const mean = Number(an.mean) || 0;
  const stdev = Number(an.stdev) || 0;
  const sharp = Number(an.sharpness) || 0;
  if (mean < 96) out.brightness = Math.min(150, Math.round(100 + (110 - mean) * 0.7));
  else if (mean > 168) out.brightness = Math.max(65, Math.round(100 - (mean - 150) * 0.6));
  if (stdev < 32) out.contrast = Math.min(140, Math.round(100 + (48 - stdev) * 0.9));
  else if (stdev > 68) out.contrast = Math.max(75, Math.round(100 - (stdev - 68) * 0.9));
  out.saturate = 105;
  out.clarity = stdev < 40 ? 50 : 35;
  if (sharp < 12) out.sharp = 45;
  else if (sharp < 25) out.sharp = 32;
  else out.sharp = 20;
  if (stdev < 14) out.denoise = Math.min(55, Math.round((20 - stdev) * 4));
  return out;
}

async function runCpuEnhance(srcPath, params) {
  const p = cpuEnhanceParams(params);
  let img = sharp(srcPath).rotate();
  const meta = await img.metadata();
  const maxSide = Math.max(meta.width || 0, meta.height || 0);
  if (p.scale > 1 && maxSide > 0) {
    img = img.resize({ width: Math.round((meta.width || 1) * p.scale), height: Math.round((meta.height || 1) * p.scale), kernel: 'lanczos3', fit: 'fill' });
  }
  if (p.denoise > 0) {
    img = img.median(p.denoise > 70 ? 5 : 3);
    img = img.blur(p.denoise > 70 ? 0.6 : 0.4);
  }
  if (p.clarity > 0) {
    const scaleCap = Math.min(2, p.scale);
    try {
      img = img.clahe({
        width: Math.max(64, Math.round(((meta.width || 800) * scaleCap) / 8)),
        height: Math.max(64, Math.round(((meta.height || 600) * scaleCap) / 8)),
        maxSlope: Math.max(1, Math.min(100, Math.round(1 + (p.clarity / 100) * 2.2))),
      });
    } catch (e) {
      console.warn('clahe failed:', e.message);
    }
  }
  img = img.modulate({ brightness: p.brightness / 100, saturation: p.saturate / 100 });
  if (Math.abs(p.warmth) > 0.5) {
    const t = p.warmth / 100;
    img = t > 0
      ? img.modulate({ brightness: p.brightness / 100, saturation: p.saturate / 100, tint: Math.min(1, t * 0.25) })
      : img.tint({ r: 255, g: Math.round(255 - t * 12), b: Math.round(255 + t * 22) });
  }
  if (p.contrast !== 100) {
    const a = p.contrast / 100;
    img = img.linear(a, 128 * (1 - a));
  }
  if (p.sharp > 0) {
    img = img.sharpen({ sigma: 0.4 + (p.sharp / 100) * 1.4, m1: 0, m2: 1 + p.sharp / 60 });
  }
  return { buffer: await img.jpeg({ quality: Math.round(p.quality), mozjpeg: true }).toBuffer(), params: p };
}

async function entryPhotoAccess(req, id) {
  if (req.user.role === 'admin') return { ok: true };
  const acc = await entryAccessible(req.user, id);
  if (!acc.found) return { ok: false, status: 404, error: 'Not found' };
  if (!acc.allowed) return { ok: false, status: 403, error: 'Нет доступа к этой записи' };
  return { ok: true };
}

app.post('/api/entries/:id/photo/cpu-analyze', requireAuth, async (req, res) => {
  const acc = await entryPhotoAccess(req, req.params.id);
  if (!acc.ok) return res.status(acc.status).json({ error: acc.error });
  try {
    const { rows } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
    if (!rows[0].photo_path) return res.status(400).json({ error: 'У записи нет фото' });
    const srcKey = storage.keyFromPath(rows[0].photo_path);
    const srcPath = srcKey ? await storage.localize(srcKey) : null;
    if (!srcPath) return res.status(400).json({ error: 'Файл фото не найден' });
    const analyze = await cpuEnhanceAnalyze(srcPath);
    res.json({ analyze, suggested: cpuEnhanceAutoTune(analyze), device: 'cpu', ai_available: !!PHOTO_AI_URL });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/cpu-analyze:', e);
    res.status(500).json({ error: 'Ошибка анализа фото' });
  }
});

app.post('/api/entries/:id/photo/cpu-preview', requireAuth, async (req, res) => {
  if (!sharp) return res.status(503).json({ error: 'sharp недоступен на сервере' });
  const acc = await entryPhotoAccess(req, req.params.id);
  if (!acc.ok) return res.status(acc.status).json({ error: acc.error });
  try {
    const { rows } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
    if (!rows[0].photo_path) return res.status(400).json({ error: 'У записи нет фото' });
    const srcKey = storage.keyFromPath(rows[0].photo_path);
    const srcPath = srcKey ? await storage.localize(srcKey) : null;
    if (!srcPath) return res.status(400).json({ error: 'Файл фото не найден' });
    const preview = cpuEnhanceParams(req.body && req.body.params);
    const width = clampNum(req.body && req.body.width, 160, 1600, 640);
    const analyze = await cpuEnhanceAnalyze(srcPath);
    const full = await runCpuEnhance(srcPath, preview);
    const buf = await sharp(full.buffer).resize({ width, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
    res.json({
      ok: true,
      image_base64: buf.toString('base64'),
      params: full.params,
      analyze,
      bytes: full.buffer.length,
      engine: 'cpu-classic',
      ai_available: !!PHOTO_AI_URL,
    });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/cpu-preview:', e);
    res.status(500).json({ error: 'Ошибка предпросмотра' });
  }
});

app.post('/api/entries/:id/photo/enhance-cpu', requireAuth, async (req, res) => {
  const acc = await entryPhotoAccess(req, req.params.id);
  if (!acc.ok) return res.status(acc.status).json({ error: acc.error });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const mode = String(body.mode || 'auto').toLowerCase();
  const { rows: cur } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
  if (!cur.length) return res.status(404).json({ error: 'Запись не найдена' });
  if (!cur[0].photo_path) return res.status(400).json({ error: 'У записи нет фото' });
  const oldPath = cur[0].photo_path;
  const wantAi = mode === 'ai' || (mode === 'auto' && PHOTO_AI_URL);
  if (wantAi) {
    if (!PHOTO_AI_URL) return res.status(503).json({ error: 'ИИ-обработка фото не настроена' });
    const face = String(body.face || 'off').toLowerCase();
    const parsed = parsePhotoAiRequest({ model: body.model, face, face_model: body.face_model, strength: body.strength });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const cpuParams = cpuEnhanceParams(body.params);
    const jobParams = { ...parsed.params, cpu: cpuParams };
    try {
      const { rows } = await pool.query(
        `INSERT INTO photo_jobs (entry_id, action, status, params) VALUES ($1, $2, 'pending', $3) RETURNING id`,
        [req.params.id, parsed.action, JSON.stringify(jobParams)]
      );
      if (photoWorker) photoWorker.notify();
      await logAudit(req, 'entry.photo.enhance-cpu.queue', { entry_id: req.params.id, job_id: rows[0].id, mode, action: parsed.action });
      return res.json({ jobId: rows[0].id, action: parsed.action, params: jobParams, engine: 'ai' });
    } catch (e) {
      console.error('POST /api/entries/:id/photo/enhance-cpu:', e);
      return res.status(500).json({ error: 'Ошибка постановки задания' });
    }
  }
  if (!sharp) return res.status(503).json({ error: 'sharp недоступен на сервере' });
  try {
    const params = cpuEnhanceParams(body.params);
    if (params.preset === 'auto') {
      const srcKey = storage.keyFromPath(oldPath);
      const srcPath = srcKey ? await storage.localize(srcKey) : null;
      if (srcPath) {
        const auto = cpuEnhanceAutoTune(await cpuEnhanceAnalyze(srcPath));
        if (body.params === undefined || body.params === null) Object.assign(params, auto);
      }
    }
    const srcKey = storage.keyFromPath(oldPath);
    const srcPath = srcKey ? await storage.localize(srcKey) : null;
    if (!srcPath) return res.status(400).json({ error: 'Файл фото не найден' });
    const result = await runCpuEnhance(srcPath, params);
    const newName = crypto.randomBytes(12).toString('hex') + '.jpg';
    const outPath = path.join(UPLOADS_DIR, newName);
    await fs.promises.writeFile(outPath, result.buffer);
    await storage.persist(newName, outPath);
    const newPath = `/uploads/${newName}`;
    await swapEntryPhotoFiles(req, req.params.id, oldPath, newPath, { action: 'enhance' });
    await logAudit(req, 'entry.photo.enhance-cpu.apply', { entry_id: req.params.id, engine: 'cpu-classic', params });
    res.json({ ok: true, photo_path: newPath, engine: 'cpu-classic', params, bytes: result.buffer.length });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/enhance-cpu:', e);
    res.status(500).json({ error: 'Ошибка обработки фото' });
  }
});

app.get('/api/entries/:id/photo/enhance-ai/:jobId', requireAuth, async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      const acc = await entryAccessible(req.user, req.params.id);
      if (!acc.found) return res.status(404).json({ error: 'Not found' });
      if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
    }
    const jobId = parseInt(req.params.jobId, 10);
    if (!Number.isFinite(jobId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows } = await pool.query(
      'SELECT id, status, error, after_path, applied FROM photo_jobs WHERE id = $1 AND entry_id = $2',
      [jobId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Задание не найдено' });
    const job = rows[0];
    const out = { status: job.status, applied: job.applied, job_id: job.id };
    if (job.status === 'error') out.error = job.error;
    if (job.status === 'done') out.photo_path = job.after_path;
    res.json(out);
  } catch (e) {
    console.error('GET /api/entries/:id/photo/enhance-ai/:jobId:', e);
    res.status(500).json({ error: 'Ошибка получения статуса задания' });
  }
});

app.post('/api/entries/:id/photo/jobs/:jobId/apply', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const client = await pool.connect();
  try {
    const jobId = parseInt(req.params.jobId, 10);
    if (!Number.isFinite(jobId)) return res.status(404).json({ error: 'Задание не найдено' });
    await client.query('BEGIN');
    const { rows: jobRows } = await client.query(
      `SELECT id, entry_id, action, status, applied, after_path FROM photo_jobs
       WHERE id = $1 AND entry_id = $2 FOR UPDATE`,
      [jobId, req.params.id]
    );
    const job = jobRows[0];
    if (!job) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Задание не найдено' }); }
    if (job.status !== 'done') { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Результат ещё не готов' }); }
    if (job.applied) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Результат уже применён' }); }
    if (!job.after_path || !isSafeUploadPath(job.after_path)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Некорректный путь результата' });
    }
    if (!(await storage.exists(job.after_path))) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Файл результата не найден' });
    }
    const { rows: entryRows } = await client.query('SELECT photo_path, photo_original_path FROM entries WHERE id = $1', [req.params.id]);
    if (!entryRows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Запись не найдена' }); }
    const oldPath = entryRows[0].photo_path;
    if (oldPath === job.after_path) {
      await client.query(`UPDATE photo_jobs SET applied = true WHERE id = $1`, [jobId]);
      await client.query('COMMIT');
      return res.json({ ok: true, photo_path: job.after_path });
    }
    let originalPath = entryRows[0].photo_original_path;
    let beforePath = originalPath;
    const oldKey = oldPath ? storage.keyFromPath(oldPath) : null;
    if (oldKey && (await storage.exists(oldKey))) {
      try {
        const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
        if (await storage.copyObject(oldKey, backupKey)) {
          beforePath = `/uploads/${backupKey}`;
          if (!originalPath) originalPath = beforePath;
          safeUnlink(oldKey);
        }
      } catch (e) {
        console.error('photo apply backup failed:', e);
      }
    }
    const { rows: epRows } = await client.query('SELECT id FROM entry_photos WHERE entry_id = $1 AND photo_path = $2', [req.params.id, oldPath]);
    await client.query('UPDATE entries SET photo_path = $1, photo_original_path = $2 WHERE id = $3', [job.after_path, originalPath, req.params.id]);
    await client.query('UPDATE entry_photos SET photo_path = $1 WHERE entry_id = $2 AND photo_path = $3', [job.after_path, req.params.id, oldPath]);
    const faceDims = await imagePixelSize(job.after_path);
    let faceMode = 'skip';
    for (const ep of epRows) {
      faceMode = await rescalePhotoFaces(client, 'entry', ep.id, job.after_path, faceDims.w, faceDims.h);
    }
    thumbUnlinkFor(oldPath);
    await client.query(`UPDATE photo_jobs SET applied = true, before_path = COALESCE(before_path, $1) WHERE id = $2`, [beforePath, jobId]);
    await client.query('COMMIT');
    if (faceMode === 'rescan') for (const ep of epRows) enqueueFaceScanBackground('entry', ep.id, job.after_path, req.user.id);
    await logAudit(req, 'entry.photo.apply', { entry_id: req.params.id, job_id: jobId, before_path: beforePath, after_path: job.after_path, faces: faceMode });
    invalidateEntries();
    res.json({ ok: true, photo_path: job.after_path });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('POST /api/entries/:id/photo/jobs/:jobId/apply:', e);
    res.status(500).json({ error: 'Ошибка применения фотографии' });
  } finally {
    client.release();
  }
});

app.post('/api/entries/:id/photo/jobs/:jobId/reject', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  try {
    const jobId = parseInt(req.params.jobId, 10);
    if (!Number.isFinite(jobId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows } = await pool.query(
      `SELECT id, status, applied, after_path FROM photo_jobs WHERE id = $1 AND entry_id = $2`,
      [jobId, req.params.id]
    );
    const job = rows[0];
    if (!job) return res.status(404).json({ error: 'Задание не найдено' });
    if (job.applied) return res.status(400).json({ error: 'Результат уже применён' });
    if (job.status === 'done' && job.after_path && isSafeUploadPath(job.after_path)) safeUnlink(job.after_path);
    await pool.query(
      `UPDATE photo_jobs SET status = 'rejected', error = 'Отклонено пользователем', finished_at = now()
       WHERE id = $1 AND applied = false`,
      [jobId]
    );
    await logAudit(req, 'entry.photo.reject', { entry_id: req.params.id, job_id: jobId });
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/jobs/:jobId/reject:', e);
    res.status(500).json({ error: 'Ошибка отклонения результата' });
  }
});

app.get('/api/entries/:id/photo/jobs', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    `SELECT id, action, status, applied, params, before_path, after_path, error, created_at, finished_at
     FROM photo_jobs WHERE entry_id = $1 ORDER BY id DESC LIMIT 50`,
    [req.params.id]
  );
  res.json(rows);
});

app.post('/api/entries/:id/photo/jobs/:jobId/rollback', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  try {
    const jobId = parseInt(req.params.jobId, 10);
    if (!Number.isFinite(jobId)) return res.status(404).json({ error: 'Задание не найдено' });
    const { rows: jobRows } = await pool.query(
      `SELECT id, before_path FROM photo_jobs WHERE id = $1 AND entry_id = $2 AND status = 'done'`,
      [jobId, req.params.id]
    );
    if (!jobRows.length) return res.status(404).json({ error: 'Задание не найдено' });
    const job = jobRows[0];
    if (!job.before_path || !job.before_path.startsWith('/uploads/.originals/')) {
      return res.status(400).json({ error: 'Нет сохранённой версии для отката' });
    }
    const beforeName = path.basename(job.before_path);
    if (!/^[A-Za-z0-9._-]+$/.test(beforeName)) return res.status(400).json({ error: 'Некорректный путь' });
    const beforeKey = `.originals/${beforeName}`;
    if (!(await storage.exists(beforeKey))) return res.status(400).json({ error: 'Файл версии не найден' });
    const { rows: cur } = await pool.query('SELECT photo_path FROM entries WHERE id = $1', [req.params.id]);
    if (!cur.length) return res.status(404).json({ error: 'Запись не найдена' });
    const oldPath = cur[0].photo_path;
    if (!oldPath) return res.status(400).json({ error: 'У записи нет фото' });
    const ext = path.extname(beforeName) || '.jpg';
    const newKey = `${crypto.randomBytes(12).toString('hex')}${ext}`;
    const newPath = `/uploads/${newKey}`;
    if (!(await storage.copyObject(beforeKey, newKey))) {
      return res.status(400).json({ error: 'Файл версии не найден' });
    }
    const oldKey = storage.keyFromPath(oldPath);
    let rollbackBefore = null;
    if (oldKey && (await storage.exists(oldKey))) {
      try {
        const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
        if (await storage.copyObject(oldKey, backupKey)) {
          rollbackBefore = `/uploads/${backupKey}`;
          safeUnlink(oldKey);
        }
      } catch (e) {
        console.error('photo rollback backup failed:', e);
      }
    }
    thumbUnlinkFor(oldPath);
    const { rows: epRows } = await pool.query('SELECT id FROM entry_photos WHERE entry_id = $1 AND photo_path = $2', [req.params.id, oldPath]);
    await pool.query('UPDATE entries SET photo_path = $1 WHERE id = $2', [newPath, req.params.id]);
    await pool.query('UPDATE entry_photos SET photo_path = $1 WHERE entry_id = $2 AND photo_path = $3', [newPath, req.params.id, oldPath]);
    const faceDims = await imagePixelSize(newPath);
    let faceMode = 'skip';
    for (const ep of epRows) {
      faceMode = await rescalePhotoFaces(null, 'entry', ep.id, newPath, faceDims.w, faceDims.h);
      if (faceMode === 'rescan') enqueueFaceScanBackground('entry', ep.id, newPath, req.user.id);
    }
    await pool.query(
      'INSERT INTO photo_jobs (entry_id, action, status, before_path, after_path, error, finished_at) VALUES ($1, $2, $3, $4, $5, NULL, now())',
      [req.params.id, 'rollback', 'done', rollbackBefore, newPath]
    );
    await logAudit(req, 'entry.photo.rollback', { entry_id: req.params.id, job_id: jobId, restored_path: newPath, faces: faceMode });
    invalidateEntries();
    res.json({ ok: true, photo_path: newPath });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/jobs/:jobId/rollback:', e);
    res.status(500).json({ error: 'Ошибка отката фотографии' });
  }
});

app.delete('/api/entries/:id/photo/enhance-ai/preview', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  try {
    const { path: p } = req.body || {};
    if (!isSafeUploadPath(p)) return res.status(400).json({ error: 'Некорректный путь' });
    const { rows } = await pool.query(
      `SELECT id, after_path FROM photo_jobs
       WHERE entry_id = $1 AND after_path = $2 AND status = 'done' AND applied = false
       ORDER BY id DESC LIMIT 1`,
      [req.params.id, p]
    );
    const job = rows[0];
    if (!job) return res.status(404).json({ error: 'Результат не найден' });
    if (isSafeUploadPath(job.after_path)) safeUnlink(job.after_path);
    await pool.query(
      `UPDATE photo_jobs SET status = 'rejected', error = 'Отклонено пользователем', finished_at = now()
       WHERE id = $1 AND applied = false`,
      [job.id]
    );
    await logAudit(req, 'entry.photo.reject', { entry_id: req.params.id, job_id: job.id });
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/entries/:id/photo/enhance-ai/preview:', e);
    res.status(500).json({ error: 'Ошибка удаления результата' });
  }
});

app.post('/api/entries/:id/photo/restore-original', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  try {
    const { rows } = await pool.query('SELECT photo_path, photo_original_path FROM entries WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
    const origPath = rows[0].photo_original_path;
    if (!origPath) return res.status(400).json({ error: 'Оригинал не сохранён' });
    const origName = path.basename(origPath);
    if (!/^[A-Za-z0-9._-]+$/.test(origName)) return res.status(400).json({ error: 'Некорректный путь оригинала' });
    const origKey = `.originals/${origName}`;
    if (!(await storage.exists(origKey))) return res.status(400).json({ error: 'Файл оригинала не найден' });
    const newKey = `${crypto.randomBytes(12).toString('hex')}${path.extname(origName) || '.jpg'}`;
    const newPath = `/uploads/${newKey}`;
    if (!(await storage.copyObject(origKey, newKey))) return res.status(400).json({ error: 'Файл оригинала не найден' });
    await storage.del(origKey);
    const oldPath = rows[0].photo_path;
    await pool.query('UPDATE entries SET photo_path = $1, photo_original_path = NULL WHERE id = $2', [newPath, req.params.id]);
    await pool.query('UPDATE entry_photos SET photo_path = $1 WHERE entry_id = $2 AND photo_path = $3', [newPath, req.params.id, oldPath]);
    const oldKey = storage.keyFromPath(oldPath);
    let beforePath = null;
    if (oldKey && (await storage.exists(oldKey))) {
      try {
        const backupKey = `.originals/${crypto.randomBytes(12).toString('hex')}${path.extname(oldKey) || '.jpg'}`;
        if (await storage.copyObject(oldKey, backupKey)) {
          beforePath = `/uploads/${backupKey}`;
          safeUnlink(oldKey);
        }
      } catch (e) {
        console.error('photo original backup failed:', e);
      }
    }
    thumbUnlinkFor(oldPath);
    await pool.query(
      'INSERT INTO photo_jobs (entry_id, action, status, before_path, after_path, error, finished_at) VALUES ($1, $2, $3, $4, $5, NULL, now())',
      [req.params.id, 'restore', 'done', beforePath, newPath]
    );
    await logAudit(req, 'entry.photo.restore_original', { entry_id: req.params.id, restored_path: newPath });
    invalidateEntries();
    res.json({ ok: true, photo_path: newPath });
  } catch (e) {
    console.error('POST /api/entries/:id/photo/restore-original:', e);
    res.status(500).json({ error: 'Ошибка восстановления оригинала' });
  }
});

app.delete('/api/entries/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  await pool.query('UPDATE entries SET deleted_at = now(), purge_at = NULL WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
  await logAudit(req, 'entry.soft-delete', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/entries/:id/restore', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) {
      return res.status(403).json({ error: 'Нет доступа к этой записи' });
    }
  }
  const result = await pool.query('UPDATE entries SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]);
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Запись не найдена или уже восстановлена' });
  }
  await logAudit(req, 'entry.restore', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.delete('/api/entries/:id/permanent', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) {
      return res.status(403).json({ error: 'Нет доступа к этой записи' });
    }
  }
  const days = await trashPurgeDays();
  const result = await pool.query(
    `UPDATE entries SET purge_at = now() + ($2 || ' days')::interval WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NULL`,
    [req.params.id, days]
  );
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Запись не найдена, не в корзине или уже помечена на удаление' });
  }
  await logAudit(req, 'entry.schedule-delete', { id: req.params.id, days });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.put('/api/entries/:id/unschedule', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const result = await pool.query('UPDATE entries SET purge_at = NULL WHERE id = $1 AND purge_at IS NOT NULL', [req.params.id]);
  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Запись не найдена или не помечена на удаление' });
  }
  await logAudit(req, 'entry.unschedule', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.post('/api/ai/correct', requireAuth, aiLimiter, async (req, res) => {
  const text = reqStr(req.body?.text, 5000);
  if (!text) return res.status(400).json({ error: 'Текст не указан' });
  try {
    const corrected = await aiCorrectText(text);
    res.json({ suggestion: corrected });
  } catch (e) {
    res.status(502).json({ error: 'Сервис ИИ недоступен: ' + e.message });
  }
});

// --- AI model profiles ---
function validateProfileBody(body) {
  const name = String(body?.name || '').trim();
  const base = String(body?.base_url || '').trim().replace(/\/+$/, '');
  const model = String(body?.model || '').trim();
  const apiKey = String(body?.api_key || '').trim();
  let maxTokens = null;
  if (body?.max_tokens !== null && body?.max_tokens !== undefined && String(body.max_tokens).trim() !== '') {
    maxTokens = parseInt(String(body.max_tokens), 10);
    if (!Number.isFinite(maxTokens) || maxTokens < 16 || maxTokens > 32768) {
      return { error: 'max_tokens должен быть целым числом от 16 до 32768' };
    }
  }
  if (!name || name.length > 100) return { error: 'Укажите название профиля (до 100 символов)' };
  if (!/^https?:\/\//i.test(base) || base.length > 300) return { error: 'Base URL должен быть корректным http(s)://… (до 300 символов)' };
  if (!model || model.length > 150) return { error: 'Укажите название модели (до 150 символов)' };
  if (apiKey.length > 300) return { error: 'API-ключ слишком длинный' };
  return { name, base_url: base, model, api_key: apiKey, max_tokens: maxTokens };
}

app.get('/api/ai/profiles', requireAdmin, async (_, res) => {
  const profiles = await getAiProfiles();
  const active = await getSetting('ai_active_profile', 'native');
  res.json({
    active,
    native: { id: 'native', name: 'Нативная (llama.cpp в Docker)', base_url: AI_URL, model: AI_MODEL },
    profiles,
  });
});

app.get('/api/ai/profiles/options', requireAuth, async (_, res) => {
  const profiles = await getAiProfiles();
  const active = await getSetting('ai_active_profile', 'native');
  res.json({
    active,
    native: { id: 'native', name: 'Нативная (llama.cpp в Docker)', model: AI_MODEL },
    profiles: profiles.map(p => ({ id: p.id, name: p.name, model: p.model })),
  });
});

app.post('/api/ai/profiles', requireAdmin, async (req, res) => {
  const v = validateProfileBody(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const profiles = await getAiProfiles();
  if (profiles.length >= 20) return res.status(400).json({ error: 'Слишком много профилей (макс. 20)' });
  const profile = { id: crypto.randomBytes(8).toString('hex'), ...v };
  profiles.push(profile);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ai_profiles', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(profiles)]
  );
  await logAudit(req, 'ai.profile.create', { id: profile.id, name: profile.name, model: profile.model });
  invalidateSettings();
  if (entryAutoChecker) entryAutoChecker.notify();
  res.status(201).json(profile);
});

app.put('/api/ai/profiles/:id', requireAdmin, async (req, res) => {
  const profiles = await getAiProfiles();
  const idx = profiles.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Профиль не найден' });
  const v = validateProfileBody(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  profiles[idx] = { id: req.params.id, ...v };
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ai_profiles', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(profiles)]
  );
  await logAudit(req, 'ai.profile.update', { id: req.params.id, name: v.name, model: v.model });
  invalidateSettings();
  if (entryAutoChecker) entryAutoChecker.notify();
  res.json(profiles[idx]);
});

app.delete('/api/ai/profiles/:id', requireAdmin, async (req, res) => {
  const profiles = await getAiProfiles();
  const idx = profiles.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Профиль не найден' });
  const removed = profiles.splice(idx, 1)[0];
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ai_profiles', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(profiles)]
  );
  const active = await getSetting('ai_active_profile', 'native');
  if (active === req.params.id) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ('ai_active_profile', 'native')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    );
  }
  await logAudit(req, 'ai.profile.delete', { id: req.params.id, name: removed.name });
  invalidateSettings();
  if (entryAutoChecker) entryAutoChecker.notify();
  res.json({ ok: true });
});

app.post('/api/ai/profiles/activate', requireAdmin, async (req, res) => {
  const id = String(req.body?.id || '').trim();
  if (id !== 'native') {
    const profiles = await getAiProfiles();
    if (!profiles.some(p => p.id === id)) return res.status(400).json({ error: 'Профиль не найден' });
  }
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ai_active_profile', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [id]
  );
  await logAudit(req, 'ai.profile.activate', { id });
  invalidateSettings();
  if (entryAutoChecker) entryAutoChecker.notify();
  res.json({ ok: true, active: id });
});

app.post('/api/ai/profiles/test', requireAdmin, async (req, res) => {
  const v = validateProfileBody(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  res.json(await probeAiModel(v));
});

app.get('/api/ai/queue', requireAdmin, async (_, res) => {
  const { rows } = await pool.query(
    `SELECT ai_status, count(*)::int AS n FROM entries WHERE deleted_at IS NULL GROUP BY ai_status`
  );
  const counts = { pending: 0, processing: 0, done: 0, skipped: 0, error: 0, reverted: 0 };
  rows.forEach(r => { counts[r.ai_status] = r.n; });
  const enabled = String(await getSetting('ai_autocheck_enabled', 'true')) !== 'false';
  const activeProfile = await getActiveAiProfile();
  res.json({
    enabled,
    counts,
    worker: entryAutoChecker ? entryAutoChecker.getStats() : null,
    model: activeProfile ? `${activeProfile.name} (${activeProfile.model})` : AI_MODEL,
  });
});

async function aiHealthCheck() {
  const startedAt = Date.now();
  const profile = await getActiveAiProfile();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const headers = {};
    let url;
    if (profile) {
      const base = normalizeOpenAiBase(profile.base_url);
      if (!base) return { reachable: false, latency_ms: 0, error: 'Некорректный base_url профиля' };
      url = `${base}/models`;
      if (profile.api_key) headers.Authorization = `Bearer ${profile.api_key}`;
    } else {
      url = `${AI_URL}/health`;
    }
    const r = await fetch(url, { headers, signal: controller.signal });
    const latency_ms = Date.now() - startedAt;
    if (!r.ok) return { reachable: false, latency_ms, error: `HTTP ${r.status}` };
    return { reachable: true, latency_ms, error: null };
  } catch (e) {
    const latency_ms = Date.now() - startedAt;
    const error = e && e.name === 'AbortError' ? 'timeout' : (e && e.message ? e.message : 'unreachable');
    return { reachable: false, latency_ms, error };
  } finally {
    clearTimeout(timer);
  }
}

async function photoAiHealth(timeoutMs = 5000) {
  if (!PHOTO_AI_URL) return { configured: false, reachable: false, latency_ms: 0, error: 'PHOTO_AI_URL не настроен' };
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${PHOTO_AI_URL}/health`, { signal: controller.signal });
    const latency_ms = Date.now() - startedAt;
    if (!r.ok) return { configured: true, reachable: false, latency_ms, error: `HTTP ${r.status}` };
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    return { ...payload, configured: true, reachable: true, latency_ms, error: null };
  } catch (e) {
    const latency_ms = Date.now() - startedAt;
    const error = e && e.name === 'AbortError' ? 'timeout' : (e && e.message ? e.message : 'unreachable');
    return { configured: true, reachable: false, latency_ms, error };
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/photo-ai/health', requireAdmin, async (_, res) => {
  const health = await photoAiHealth(5000);
  res.json(health);
});

app.get('/api/ai/status', requireAdmin, async (_, res) => {
  const { rows } = await pool.query(
    `SELECT ai_status, count(*)::int AS n FROM entries WHERE deleted_at IS NULL GROUP BY ai_status`
  );
  const counts = { pending: 0, processing: 0, done: 0, skipped: 0, error: 0, reverted: 0 };
  rows.forEach(r => { counts[r.ai_status] = r.n; });
  const [pending, recent, errors] = await Promise.all([
    pool.query(
      `SELECT e.id, e.student_name, e.created_at, g.name AS group_name
       FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.ai_status IN ('pending', 'processing') AND e.deleted_at IS NULL
       ORDER BY e.id ASC LIMIT 20`
    ),
    pool.query(
      `SELECT e.id, e.student_name, e.ai_status, e.ai_checked_at, e.ai_error, g.name AS group_name,
              e.description_original, e.description_ai,
              (e.description_ai IS NOT NULL AND e.description_original IS NOT NULL AND e.description_ai <> e.description_original) AS changed
       FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.ai_checked_at IS NOT NULL AND e.deleted_at IS NULL
       ORDER BY e.ai_checked_at DESC LIMIT 30`
    ),
    pool.query(
      `SELECT e.id, e.student_name, e.ai_error, e.ai_checked_at, g.name AS group_name
       FROM entries e JOIN groups g ON g.id = e.group_id
       WHERE e.ai_status = 'error' AND e.deleted_at IS NULL
       ORDER BY e.ai_checked_at DESC NULLS LAST, e.id DESC LIMIT 20`
    ),
  ]);
  const enabled = String(await getSetting('ai_autocheck_enabled', 'true')) !== 'false';
  const service = await aiHealthCheck();
  const activeProfile = await getActiveAiProfile();
  res.json({
    enabled,
    model: activeProfile ? `${activeProfile.name} (${activeProfile.model})` : AI_MODEL,
    ai_url: AI_URL,
    service,
    worker: entryAutoChecker ? entryAutoChecker.getInfo() : null,
    counts,
    pending: pending.rows,
    recent: recent.rows,
    errors: errors.rows,
  });
});

app.post('/api/ai/wake', requireAdmin, async (req, res) => {
  if (entryAutoChecker) entryAutoChecker.notify();
  await logAudit(req, 'ai.wake', {});
  res.json({ ok: true });
});

app.post('/api/ai/enabled', requireAdmin, async (req, res) => {
  const enabled = !!req.body?.enabled;
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ai_autocheck_enabled', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [enabled ? 'true' : 'false']
  );
  if (enabled && entryAutoChecker) entryAutoChecker.notify();
  await logAudit(req, 'ai.enabled', { enabled });
  res.json({ ok: true, enabled });
});

app.post('/api/ai/requeue-failed', requireAdmin, async (req, res) => {
  const { rowCount } = await pool.query(
    `UPDATE entries SET ai_status = 'pending', ai_error = NULL, ai_checked_at = NULL
     WHERE ai_status = 'error' AND deleted_at IS NULL`
  );
  if (entryAutoChecker) entryAutoChecker.notify();
  await logAudit(req, 'ai.requeue-failed', { count: rowCount });
  invalidateEntries();
  res.json({ ok: true, count: rowCount });
});

app.post('/api/entries/:id/ai/recheck', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    `UPDATE entries SET ai_status = 'pending', ai_error = NULL, ai_checked_at = NULL WHERE id = $1 RETURNING id`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Запись не найдена' });
  if (entryAutoChecker) entryAutoChecker.notify();
  await logAudit(req, 'entry.ai.recheck', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.post('/api/entries/:id/ai/revert', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const beforeRes = await pool.query(
    'SELECT id, description, description_ai FROM entries WHERE id = $1',
    [req.params.id]
  );
  const { rows } = await pool.query(
    `UPDATE entries SET description = description_original, description_ai = NULL,
       ai_status = 'reverted', ai_error = NULL, ai_checked_at = now()
     WHERE id = $1 AND description_original IS NOT NULL RETURNING id, description, description_ai`,
    [req.params.id]
  );
  if (!rows.length) return res.status(400).json({ error: 'Оригинал текста недоступен' });
  const before = beforeRes.rows[0];
  const revertDiff = textDiff(before ? before.description : '', rows[0].description);
  await logAudit(req, 'entry.ai.revert', {
    id: rows[0].id,
    source: 'ai_revert',
    changed: revertDiff.changed,
    fields: revertDiff.changed ? ['description'] : [],
    changes: revertDiff.changed
      ? [{ field: 'description', label: 'Текст работы', stats: revertDiff.stats, diff: revertDiff.segments, truncated: revertDiff.truncated }]
      : []
  });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true });
});

app.get('/api/photo-jobs/status', requireAdmin, async (req, res) => {
  const recentLimit = Math.min(Math.max(optInt(req.query.recent_limit, 1, 200) ?? 15, 1), 200);
  const recentOffset = Math.max(optInt(req.query.recent_offset, 0, 2147483647) ?? 0, 0);
  const { rows } = await pool.query(
    `SELECT status, count(*)::int AS n FROM photo_jobs GROUP BY status`
  );
  const counts = { pending: 0, processing: 0, done: 0, error: 0 };
  rows.forEach(r => { counts[r.status] = r.n; });
  const [pending, recentTotal, recent, errors, service] = await Promise.all([
    pool.query(
      `SELECT j.id, j.entry_id, j.action, j.created_at, e.student_name, g.name AS group_name
       FROM photo_jobs j
       JOIN entries e ON e.id = j.entry_id
       JOIN groups g ON g.id = e.group_id
       WHERE j.status IN ('pending', 'processing')
       ORDER BY j.id ASC LIMIT 20`
    ),
    pool.query(
      `SELECT count(*)::int AS n FROM photo_jobs j
       JOIN entries e ON e.id = j.entry_id
       JOIN groups g ON g.id = e.group_id
       WHERE j.finished_at IS NOT NULL`
    ),
    pool.query(
      `SELECT j.id, j.entry_id, j.action, j.status, j.params, j.before_path, j.after_path, j.error, j.created_at, j.finished_at,
              e.student_name, g.name AS group_name
       FROM photo_jobs j
       JOIN entries e ON e.id = j.entry_id
       JOIN groups g ON g.id = e.group_id
       WHERE j.finished_at IS NOT NULL
       ORDER BY j.finished_at DESC LIMIT $1 OFFSET $2`,
      [recentLimit, recentOffset]
    ),
    pool.query(
      `SELECT j.id, j.entry_id, j.action, j.error, j.finished_at, e.student_name, g.name AS group_name
       FROM photo_jobs j
       JOIN entries e ON e.id = j.entry_id
       JOIN groups g ON g.id = e.group_id
       WHERE j.status = 'error'
       ORDER BY j.finished_at DESC NULLS LAST, j.id DESC LIMIT 20`
    ),
    photoAiHealth(),
  ]);
  const enabled = String(await getSetting('photo_worker_enabled', 'true')) !== 'false';
  res.json({
    enabled,
    ai_configured: !!PHOTO_AI_URL,
    ai_url: PHOTO_AI_URL,
    service,
    worker: photoWorker ? photoWorker.getInfo() : null,
    counts,
    pending: pending.rows,
    recent: recent.rows,
    recent_total: recentTotal.rows[0].n,
    errors: errors.rows,
  });
});

app.post('/api/photo-jobs/wake', requireAdmin, async (req, res) => {
  if (photoWorker) photoWorker.notify();
  await logAudit(req, 'photo-jobs.wake', {});
  res.json({ ok: true });
});

app.post('/api/photo-jobs/enabled', requireAdmin, async (req, res) => {
  const enabled = !!req.body?.enabled;
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('photo_worker_enabled', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [enabled ? 'true' : 'false']
  );
  if (enabled && photoWorker) photoWorker.notify();
  await logAudit(req, 'photo-jobs.enabled', { enabled });
  res.json({ ok: true, enabled });
});

app.post('/api/photo-jobs/requeue-failed', requireAdmin, async (req, res) => {
  const { rowCount } = await pool.query(
    `UPDATE photo_jobs SET status = 'pending', error = NULL, finished_at = NULL
     WHERE status = 'error'`
  );
  if (photoWorker) photoWorker.notify();
  await logAudit(req, 'photo-jobs.requeue-failed', { count: rowCount });
  invalidateEntries();
  res.json({ ok: true, count: rowCount });
});

async function trashData(req, mode, limit, offset) {
  const bw = branchScope(req.user);
  const scoped = req.user.role !== 'admin';
  const isPending = mode === 'pending';
  const eWhere = isPending
    ? ' WHERE e.purge_at IS NOT NULL'
    : ' WHERE e.deleted_at IS NOT NULL AND e.purge_at IS NULL';
  const gWhere = isPending
    ? ' WHERE g.purge_at IS NOT NULL'
    : ' WHERE g.deleted_at IS NOT NULL AND g.purge_at IS NULL';
  const eparams = [];
  const gparams = [];
  const esco = scoped
    ? (bw.ids.length ? ` AND g.branch_id IN (${bw.ids.map(id => `$${eparams.push(id)}`).join(',')})` : ' AND 1 = 0')
    : '';
  const gsco = scoped
    ? (bw.ids.length
        ? ` AND g.branch_id IN (${bw.ids.map(id => `$${gparams.push(id)}`).join(',')}) AND g.tutor_id = $${gparams.push(req.user.id)}`
        : ' AND 1 = 0')
    : '';
  const eOrder = isPending ? 'e.purge_at' : 'e.deleted_at';
  const gOrder = isPending ? 'g.purge_at' : 'g.deleted_at';
  const crows = await pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id${eWhere}${esco}`, eparams);
  let q = `SELECT e.*, g.name AS group_name FROM entries e JOIN groups g ON g.id = e.group_id${eWhere}${esco} ORDER BY ${eOrder} DESC`;
  const qparams = eparams.slice();
  if (limit > 0) { qparams.push(limit); q += ` LIMIT $${qparams.length}`; }
  if (offset > 0) { qparams.push(offset); q += ` OFFSET $${qparams.length}`; }
  const { rows } = await pool.query(q, qparams);
  let files = {};
  if (rows.length) {
    const fRes = await pool.query(
      'SELECT id, entry_id, token, name FROM project_files WHERE entry_id = ANY($1) ORDER BY id',
      [rows.map(r => r.id)]
    );
    fRes.rows.forEach(f => { (files[f.entry_id] = files[f.entry_id] || []).push(f); });
  }
  rows.forEach(r => { r.files = files[r.id] || []; });
  const { rows: gcount } = await pool.query(`SELECT count(*)::int AS n FROM groups g${gWhere}${gsco}`, gparams);
  const { rows: ggroups } = await pool.query(
    `SELECT g.*, b.name AS branch_name FROM groups g
     LEFT JOIN branches b ON b.id = g.branch_id
     ${gWhere}${gsco} ORDER BY ${gOrder} DESC`,
    gparams
  );
  
  const stWhere = isPending
    ? ' WHERE s.purge_at IS NOT NULL'
    : ' WHERE s.deleted_at IS NOT NULL AND s.purge_at IS NULL';
  const stparams = [];
  const stscoped = req.user.role !== 'admin';
  const gsco2 = stscoped
    ? (bw.ids.length ? ` AND s.group_id IN (SELECT g.id FROM groups g WHERE g.branch_id = ANY($${stparams.push(bw.ids)}))` : ' AND 1 = 0')
    : '';
  const stOrder = isPending ? 's.purge_at' : 's.deleted_at';
  const { rows: stcount } = await pool.query(`SELECT count(*)::int AS n FROM students s${stWhere}${gsco2}`, stparams);
  const { rows: strows } = await pool.query(`SELECT s.*, g.name AS group_name FROM students s LEFT JOIN groups g ON g.id = s.group_id${stWhere}${gsco2} ORDER BY ${stOrder} DESC`, stparams.slice());
  let images = [];
  if (req.user.role === 'admin') {
    const iWhere = isPending ? ' WHERE purge_at IS NOT NULL' : ' WHERE purge_at IS NULL';
    const { rows: irows } = await pool.query(
      `SELECT id, source_key, source_table, source_column, source_id, photo_path, label, deleted_at, purge_at
         FROM broken_images${iWhere} ORDER BY deleted_at DESC`
    );
    images = irows;
  }
  return {
    entries: rows, total: crows.rows[0].n,
    groups: ggroups, total_groups: gcount[0].n,
    students: { rows: strows, total: stcount[0].n },
    images, total_images: images.length,
  };
}

app.get('/api/trash', requireAuth, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10);
    const offset = parseInt(req.query.offset, 10);
    const data = await trashData(req, 'visible', isNaN(limit) ? 100 : limit, isNaN(offset) ? 0 : offset);
    res.json(data);
  } catch (err) {
    console.error('GET /api/trash error:', err.message);
    res.status(500).json({ error: 'Ошибка загрузки корзины' });
  }
});

app.get('/api/trash/pending', requireAuth, async (req, res) => {
  try {
    const data = await trashData(req, 'pending');
    data.purge_days = await trashPurgeDays();
    res.json(data);
  } catch (err) {
    console.error('GET /api/trash/pending error:', err.message);
    res.status(500).json({ error: 'Ошибка загрузки корзины' });
  }
});

app.delete('/api/trash', requireAuth, requireAdmin, async (req, res) => {
  const days = await trashPurgeDays();
  const e = await pool.query(
    `UPDATE entries SET purge_at = now() + ($1 || ' days')::interval WHERE deleted_at IS NOT NULL AND purge_at IS NULL`,
    [days]
  );
  const g = await pool.query(
    `UPDATE groups SET purge_at = now() + ($1 || ' days')::interval WHERE deleted_at IS NOT NULL AND purge_at IS NULL`,
    [days]
  );
  const s = await pool.query(
    `UPDATE students SET purge_at = now() + ($1 || ' days')::interval WHERE deleted_at IS NOT NULL AND purge_at IS NULL`,
    [days]
  );
  const bi = await pool.query(
    `UPDATE broken_images SET purge_at = now() + ($1 || ' days')::interval WHERE purge_at IS NULL`,
    [days]
  );
  invalidateEntries();
  invalidateGroups();
  invalidateStudents();
  invalidateStats();
  await logAudit(req, 'trash.clear', { entries: e.rowCount, groups: g.rowCount, students: s.rowCount, images: bi.rowCount });
  res.json({ ok: true, entries: e.rowCount, groups: g.rowCount, students: s.rowCount, images: bi.rowCount, days });
});

app.get('/api/broken-images/scan', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await scanBrokenImages();
    res.json(result);
  } catch (err) {
    console.error('GET /api/broken-images/scan:', err);
    res.status(500).json({ error: 'Ошибка проверки изображений' });
  }
});

app.post('/api/broken-images', requireAuth, requireAdmin, async (req, res) => {
  try {
    const raw = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    if (!raw.length) return res.status(400).json({ error: 'Нет элементов' });
    if (raw.length > 500) return res.status(400).json({ error: 'Слишком много элементов за раз' });
    let quarantined = 0;
    let skipped = 0;
    const errors = [];
    for (const it of raw) {
      const src = brokenImageSource(String(it && it.source_key || ''));
      if (!src) { skipped++; continue; }
      const id = it.source_id == null ? null : parseInt(it.source_id, 10);
      if (src.kind !== 'setting' && !Number.isFinite(id)) { skipped++; continue; }
      const r = await quarantineBrokenReference(src, id, req);
      if (r.ok) quarantined++;
      else {
        skipped++;
        if (r.error !== 'exists' && r.error !== 'empty') errors.push(`${src.key}#${id}: ${r.error}`);
      }
    }
    invalidateAll();
    await logAudit(req, 'broken_image.quarantine', { quarantined, skipped, errors: errors.slice(0, 20) });
    res.json({ ok: true, quarantined, skipped, errors });
  } catch (err) {
    console.error('POST /api/broken-images:', err);
    res.status(500).json({ error: 'Ошибка удаления изображений' });
  }
});

app.put('/api/broken-images/:id/restore', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Неверный id' });
  const r = await restoreBrokenImage(id);
  if (r.error === 'not_found') return res.status(404).json({ error: 'Не найдено' });
  if (r.error) return res.status(400).json({ error: 'Не удалось восстановить' });
  invalidateAll();
  await logAudit(req, 'broken_image.restore', { id });
  res.json({ ok: true });
});

app.put('/api/broken-images/:id/unschedule', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Неверный id' });
  const r = await pool.query('UPDATE broken_images SET purge_at = NULL WHERE id = $1', [id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'broken_image.unschedule', { id });
  res.json({ ok: true });
});

app.delete('/api/broken-images/:id/permanent', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Неверный id' });
  const days = await trashPurgeDays();
  const r = await pool.query(
    `UPDATE broken_images SET purge_at = now() + ($1 || ' days')::interval WHERE id = $2`,
    [days, id]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Не найдено' });
  await logAudit(req, 'broken_image.permanent', { id });
  res.json({ ok: true, days });
});

// --- Тесты и опросы ---
const QUIZ_MEDIA_ALLOWED = new Set(QUIZ_MEDIA_EXT.map(e => '.' + e));
const quizMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!QUIZ_MEDIA_ALLOWED.has(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

app.get('/api/quizzes/files/:name', fileLimiter, async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
  const name = req.params.name;
  if (!/^[\w,.()-]+$/.test(name)) return res.status(400).end();
  const key = storage.keyFromPath(`/uploads/${name}`);
  try {
    const size = await storage.sizeOf(key);
    if (!size) return res.status(404).end();
    const kind = quizMediaKind(name);
    if (req.query.play === '1' && (kind === 'audio' || kind === 'video')) {
      const ok = await sendPlayableFile(req, res, key, name);
      if (!ok && !res.headersSent) return res.status(404).end();
      return;
    }
    const ok = await storage.streamTo(res, key, {
      cacheControl: 'private, max-age=3600',
      download: kind !== 'image',
      name,
      contentType: mimeFor(name),
    });
    if (!ok && !res.headersSent) return res.status(404).end();
  } catch (e) {
    console.error('Quiz file stream failed:', key, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});

app.get('/api/grade-scales', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listGradeScales(pool, req.user) });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить критерии оценки', 'grade scales list');
  }
});

app.get('/api/grade-scales/images', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listGradeImages(pool) });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить картинки', 'grade scale images');
  }
});

app.post('/api/grade-scales/upload', requireAuth, (req, res) => {
  upload.single('photo')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      res.json({ path: `/uploads/${req.file.filename}` });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить картинку', 'grade scale image upload');
    }
  });
});

app.post('/api/grade-scales', requireAuth, async (req, res) => {
  try {
    const result = await createGradeScale(pool, req.user, req.body || {});
    await logAudit(req, 'grade_scale.create', { id: result.item.id, name: result.item.name, ranges: result.item.ranges.length });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось создать критерий оценки', 'grade scale create');
  }
});

app.put('/api/grade-scales/:id', requireAuth, async (req, res) => {
  try {
    const result = await updateGradeScale(pool, reqInt(req.params.id), req.user, req.body || {});
    unlinkMedia(result.removed);
    await logAudit(req, 'grade_scale.update', { id: result.item.id, name: result.item.name, ranges: result.item.ranges.length });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить критерий оценки', 'grade scale update');
  }
});

app.delete('/api/grade-scales/:id', requireAuth, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const result = await deleteGradeScale(pool, id, req.user);
    unlinkMedia(result.removed);
    await logAudit(req, 'grade_scale.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить критерий оценки', 'grade scale delete');
  }
});

app.get('/api/quizzes', requireAuth, async (req, res) => {
  try {
    const items = await listQuizzes(pool, req.user, {
      kind: req.query.kind,
      search: req.query.search,
      mine: req.query.mine,
      deleted: req.query.deleted,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ...items, ai_enabled: String(await getSetting('quiz_ai_enabled', 'true')) !== 'false' });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить тесты', 'quizzes list');
  }
});

app.post('/api/quizzes', requireAuth, async (req, res) => {
  try {
    const result = await createQuiz(pool, req.user, req.body || {});
    await logAudit(req, 'quiz.create', { id: result.quiz.id, kind: result.quiz.kind, title: result.quiz.title });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось создать тест', 'quiz create');
  }
});

app.post('/api/quizzes/ai-generate', requireAuth, aiLimiter, async (req, res) => {
  try {
    if (String(await getSetting('quiz_ai_enabled', 'true')) === 'false') {
      return res.status(403).json({ error: 'ИИ-генерация тестов отключена в настройках' });
    }
    const request = normalizeQuizAiRequest(req.body || {});
    if (request.profile && request.profile !== 'native') {
      const profile = await resolveUserAiProfile(request.profile, req.user.id);
      if (!profile) return res.status(400).json({ error: 'Профиль ИИ не найден' });
    }
    const active = await findActiveQuizAiJob(pool, req.user.id);
    if (active) return res.status(409).json({ error: 'Генерация уже идёт', job: active });
    const job = await createQuizAiJob(pool, req.user, request);
    await logAudit(req, 'quiz.ai.enqueue', {
      id: job.id,
      kind: job.kind,
      count: job.count,
      prompt: String(request.prompt).slice(0, 500),
    });
    wakeQuizAiWorker();
    res.status(202).json({ job });
  } catch (e) {
    if (!e || !e.status || e.status >= 500) console.error('quiz ai enqueue:', e && e.message ? e.message : e);
    quizError(res, e, 'Не удалось запустить генерацию', 'quiz ai enqueue');
  }
});

app.get('/api/quizzes/ai-jobs/active', requireAuth, async (req, res) => {
  try {
    res.json({ job: await findActiveQuizAiJob(pool, req.user.id) });
  } catch (e) {
    quizError(res, e, 'Не удалось получить статус генерации', 'quiz ai active');
  }
});

app.get('/api/quizzes/ai-jobs', requireAuth, async (req, res) => {
  try {
    const limit = optInt(req.query.limit, 1, 100) ?? 20;
    const offset = optInt(req.query.offset, 0) ?? 0;
    res.json(await listQuizAiJobs(pool, req.user, { limit, offset }));
  } catch (e) {
    quizError(res, e, 'Не удалось получить историю генерации', 'quiz ai history');
  }
});

app.get('/api/quizzes/ai-jobs/:id', requireAuth, async (req, res) => {
  try {
    const job = await getQuizAiJob(pool, reqInt(req.params.id), req.user);
    if (!job) return res.status(404).json({ error: 'Задание не найдено' });
    res.json({ job });
  } catch (e) {
    quizError(res, e, 'Не удалось получить статус генерации', 'quiz ai job');
  }
});

app.post('/api/quizzes/assets', requireAuth, (req, res) => {
  quizMediaUpload.single('file')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      if (req.file.mimetype && /^image\/(jpeg|jpg|png|heic|heif|jfif)/.test(req.file.mimetype)) {
        await convertPhoto(req.file);
      }
      const asset = await addQuizAsset(pool, req.user, req.file, {
        caption: req.body && req.body.caption,
      });
      res.json({ item: asset });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить файл', 'quiz asset upload');
    }
  });
});

app.put('/api/quizzes/assets/:id', requireAuth, async (req, res) => {
  try {
    const asset = await updateQuizAsset(pool, reqInt(req.params.id), req.user, req.body || {});
    res.json({ item: asset });
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить файл', 'quiz asset update');
  }
});

app.delete('/api/quizzes/assets/:id', requireAuth, async (req, res) => {
  try {
    const removed = await deleteQuizAsset(pool, reqInt(req.params.id), req.user);
    unlinkMedia([removed.path]);
    await logAudit(req, 'quiz.asset.delete', { path: removed.path });
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить файл', 'quiz asset delete');
  }
});

app.get('/api/quizzes/system-options', requireAuth, quizLookupLimiter, async (req, res) => {
  try {
    const scope = branchScope(req.user);
    const result = await lookupSystemOptions(pool, req.query.field, req.query.q, scope.ids);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить подсказки', 'quiz system options');
  }
});

app.get('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const data = await getQuiz(pool, reqInt(req.params.id), req.user);
    res.json(data);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить тест', 'quiz get');
  }
});

app.put('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const result = await saveQuiz(pool, reqInt(req.params.id), req.user, req.body || {});
    unlinkMedia(result.removed);
    await logAudit(req, 'quiz.update', {
      id: result.quiz.id,
      kind: result.quiz.kind,
      title: result.quiz.title,
      questions: result.questions.length,
      published: result.quiz.is_published,
    });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить тест', 'quiz save');
  }
});

app.post('/api/quizzes/:id/public-token/rotate', requireAuth, async (req, res) => {
  try {
    const result = await rotatePublicToken(pool, reqInt(req.params.id), req.user);
    await logAudit(req, 'quiz.public-token.rotate', { id: result.id });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось обновить ссылку', 'quiz public token rotate');
  }
});

app.delete('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const result = await softDeleteQuiz(pool, reqInt(req.params.id), req.user, await trashPurgeDays());
    await logAudit(req, 'quiz.delete', { id: result.id, purge_days: result.purge_days });
    broadcastQuizzesChanged();
    res.json({ ok: true, purge_days: result.purge_days });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить тест', 'quiz delete');
  }
});

app.put('/api/quizzes/:id/restore', requireAuth, async (req, res) => {
  try {
    const result = await restoreQuiz(pool, reqInt(req.params.id), req.user);
    await logAudit(req, 'quiz.restore', { id: result.id });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось восстановить тест', 'quiz restore');
  }
});

app.delete('/api/quizzes/:id/permanent', requireAuth, async (req, res) => {
  try {
    const result = await deleteQuizPermanent(pool, reqInt(req.params.id), req.user);
    unlinkMedia(result.paths);
    await logAudit(req, 'quiz.permanent-delete', { id: reqInt(req.params.id) });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить тест', 'quiz permanent delete');
  }
});

app.post('/api/quizzes/:id/cover', requireAuth, (req, res) => {
  upload.single('photo')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      const result = await setQuizCover(pool, reqInt(req.params.id), req.user, `/uploads/${req.file.filename}`);
      unlinkMedia([result.old]);
      await logAudit(req, 'quiz.cover', { id: reqInt(req.params.id), path: result.cover_path });
      broadcastQuizzesChanged();
      res.json({ item: { path: result.cover_path } });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить обложку', 'quiz cover upload');
    }
  });
});

app.delete('/api/quizzes/:id/cover', requireAuth, async (req, res) => {
  try {
    const result = await setQuizCover(pool, reqInt(req.params.id), req.user, null);
    unlinkMedia([result.old]);
    await logAudit(req, 'quiz.cover.delete', { id: reqInt(req.params.id) });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить обложку', 'quiz cover delete');
  }
});

app.post('/api/quizzes/:id/attempts', requireAuth, async (req, res) => {
  try {
    const result = await startQuizAttempt(pool, reqInt(req.params.id), req.user);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось начать попытку', 'quiz attempt start');
  }
});

app.post('/api/quizzes/:id/attempts/restart', requireAuth, async (req, res) => {
  try {
    const result = await restartQuizAttempt(pool, reqInt(req.params.id), req.user);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось начать попытку заново', 'quiz attempt restart');
  }
});

app.get('/api/quizzes/:id/attempts', requireAuth, async (req, res) => {
  try {
    const result = await listQuizAttempts(pool, reqInt(req.params.id), req.user, {
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить попытки', 'quiz attempts list');
  }
});

app.get('/api/quizzes/:id/attempts/:attemptId', requireAuth, async (req, res) => {
  try {
    const result = await getQuizAttempt(
      pool,
      reqInt(req.params.id),
      reqInt(req.params.attemptId),
      req.user
    );
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить попытку', 'quiz attempt get');
  }
});

app.put('/api/quizzes/:id/attempts/:attemptId', requireAuth, async (req, res) => {
  try {
    const result = await submitQuizAttempt(
      pool,
      reqInt(req.params.id),
      reqInt(req.params.attemptId),
      req.user,
      req.body || {}
    );
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось завершить попытку', 'quiz attempt submit');
  }
});

app.get('/api/quizzes/:id/stats', requireAuth, async (req, res) => {
  try {
    const result = await quizStats(pool, reqInt(req.params.id), req.user, {
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      student_id: req.query.student_id,
      group_id: req.query.group_id,
      branch_id: req.query.branch_id,
      module_id: req.query.module_id,
      tz: await appTimezone(),
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить статистику', 'quiz stats');
  }
});

app.get('/api/public-quizzes/:token', apiLimiter, async (req, res) => {
  try {
    res.json(await getPublicQuiz(pool, req.params.token));
  } catch (e) {
    quizError(res, e, 'Тест не найден', 'public quiz get');
  }
});

app.post('/api/public-quizzes/:token/attempts', apiLimiter, async (req, res) => {
  try {
    res.json(await startPublicAttempt(pool, req.params.token, {
      name: req.body?.name,
      code: typeof req.body?.code === 'string' ? req.body.code : '',
    }));
  } catch (e) {
    quizError(res, e, 'Не удалось начать прохождение', 'public quiz attempt start');
  }
});

app.put('/api/public-quizzes/:token/attempts/:attemptId', apiLimiter, async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const result = await submitPublicAttempt(
      pool,
      req.params.token,
      reqInt(req.params.attemptId),
      token,
      req.body || {}
    );
    res.json({
      attempt: result.attempt,
      result: result.result,
      revealed: result.revealed,
      anonymous: !result.attempt.guest_name,
    });
  } catch (e) {
    quizError(res, e, 'Не удалось отправить ответы', 'public quiz attempt submit');
  }
});

app.get('/api/public-quizzes/:token/options', quizLookupLimiter, async (req, res) => {
  try {
    const result = await lookupPublicQuizOptions(pool, req.params.token, {
      field: req.query.field,
      query: req.query.q,
      code: req.query.code,
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить подсказки', 'public quiz options');
  }
});

app.get('/api/public-quizzes/files/:name', fileLimiter, async (req, res) => {
  const name = req.params.name;
  if (!/^[\w,.()-]+$/.test(name)) return res.status(400).end();
  try {
    const { rows } = await pool.query(
      `SELECT 1
         FROM quiz_assets a
         LEFT JOIN quiz_questions qq ON qq.id = a.question_id
         LEFT JOIN quiz_options qo ON qo.id = a.option_id
         LEFT JOIN quiz_questions oq ON oq.id = qo.question_id
         JOIN quizzes q ON q.id = COALESCE(a.quiz_id, qq.quiz_id, oq.quiz_id)
        WHERE a.path = $1
          AND q.allow_anonymous = true
          AND q.is_published = true AND q.deleted_at IS NULL
        LIMIT 1`,
      [`/uploads/${name}`]
    );
    if (!rows.length) return res.status(404).end();
    const key = storage.keyFromPath(`/uploads/${name}`);
    const kind = quizMediaKind(name);
    if (req.query.play === '1' && (kind === 'audio' || kind === 'video')) {
      const ok = await sendPlayableFile(req, res, key, name);
      if (!ok && !res.headersSent) return res.status(404).end();
      return;
    }
    const ok = await storage.streamTo(res, key, {
      cacheControl: 'private, max-age=3600',
      download: kind !== 'image',
      name,
      contentType: mimeFor(name),
    });
    if (!ok && !res.headersSent) return res.status(404).end();
  } catch (e) {
    console.error('Public quiz file failed:', name, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});

setInterval(() => {
  cleanupQuizAssets(pool, 24)
    .then(r => unlinkMedia(r.paths))
    .catch(err => console.error('Quiz assets cleanup:', err.message));
}, 6 * 60 * 60 * 1000).unref();

// --- External API v1 ---
const apiV1 = express.Router();
apiV1.use(requireApiKey('read'));
apiV1.use(apiKeyLimiter);

function apiPage(req) {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  return { limit, offset };
}

function apiList(rows, total, limit, offset) {
  return { items: rows, total, limit, offset };
}

app.use('/api/v1', apiV1);

apiV1.get('/me', async (req, res) => {
  res.json({
    key: { id: req.apiKey.id, name: req.apiKey.name, scopes: req.apiKey.scopes },
    user: safeUser(req.user),
    server_time: new Date().toISOString(),
  });
});

apiV1.get('/branches', async (req, res) => {
  const s = branchScope(req.user);
  const params = [];
  let where = '';
  if (!s.admin) {
    if (!s.ids.length) return res.json(apiList([], 0, 50, 0));
    where = ` WHERE b.id = ANY($${params.push(s.ids)}::int[])`;
  }
  const { rows } = await pool.query(
    `SELECT b.id, b.name, b.address, b.phone, b.color, b.created_at,
            count(g.id)::int AS groups_count
     FROM branches b
     LEFT JOIN groups g ON g.branch_id = b.id
     ${where}
     GROUP BY b.id
     ORDER BY b.id`,
    params
  );
  res.json(apiList(rows, rows.length, rows.length, 0));
});

apiV1.get('/groups', async (req, res) => {
  const { limit, offset } = apiPage(req);
  const bw = branchWhere(req.user, 'g');
  const params = bw.params.slice();
  const active = req.query.deleted === '1' ? 'AND g.deleted_at IS NOT NULL' : 'AND g.deleted_at IS NULL';
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM groups g WHERE 1=1 ${active}${bw.where}`,
    params
  );
  const total = crows[0].n;
  const q = `SELECT g.id, g.name, g.branch_id, b.name AS branch_name, g.day_of_week,
                    g.time_start, g.time_end, g.cover_path, g.tutor_id, g.created_at, g.deleted_at
             FROM groups g
             LEFT JOIN branches b ON b.id = g.branch_id
             WHERE 1=1 ${active}${bw.where}
             ORDER BY g.id
             LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`;
  const { rows } = await pool.query(q, params);
  res.json(apiList(rows, total, limit, offset));
});

apiV1.get('/groups/:id', async (req, res) => {
  if (!(await groupBelongsToBranches(req.user, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const { rows } = await pool.query(
    `SELECT g.id, g.name, g.branch_id, b.name AS branch_name, g.day_of_week,
            g.time_start, g.time_end, g.cover_path, g.tutor_id, g.created_at, g.deleted_at
     FROM groups g LEFT JOIN branches b ON b.id = g.branch_id
     WHERE g.id = $1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

apiV1.get('/students', async (req, res) => {
  const { limit, offset } = apiPage(req);
  const bw = branchWhere(req.user, 'g');
  const params = bw.params.slice();
  const search = String(req.query.search || '').trim();
  if (search) params.push(`%${search}%`);
  const extra = search ? ` AND s.name ILIKE $${params.length}` : '';
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM students s
     LEFT JOIN groups g ON g.id = s.group_id
     WHERE s.deleted_at IS NULL${extra}${bw.where}`,
    params
  );
  const total = crows[0].n;
  const q = `SELECT s.id, s.name, s.group_id, g.name AS group_name, s.photo_path, s.status, s.created_at
             FROM students s
             LEFT JOIN groups g ON g.id = s.group_id
             WHERE s.deleted_at IS NULL${extra}${bw.where}
             ORDER BY s.name
             LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`;
  const { rows } = await pool.query(q, params);
  res.json(apiList(rows, total, limit, offset));
});

apiV1.get('/students/:id', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.group_id, g.name AS group_name, s.photo_path, s.profile, s.status, s.created_at
     FROM students s
     LEFT JOIN groups g ON g.id = s.group_id
     WHERE s.deleted_at IS NULL AND s.id = $1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  if (req.user.role !== 'admin' && rows[0].group_id) {
    if (!(await groupBelongsToBranches(req.user, rows[0].group_id))) {
      return res.status(403).json({ error: 'Нет доступа к этому ученику' });
    }
  }
  res.json(rows[0]);
});

apiV1.get('/modules', async (req, res) => {
  const { limit, offset } = apiPage(req);
  const params = [];
  const conditions = [];
  if (req.query.search?.trim()) { params.push(`%${req.query.search.trim()}%`); conditions.push(`m.name ILIKE $${params.length}`); }
  if (req.query.active === '1' || req.query.active === 'true') conditions.push('m.is_active = true');
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const { rows: crows } = await pool.query(`SELECT count(*)::int AS n FROM modules m${where}`, params);
  const total = crows[0].n;
  const q = `SELECT m.id, m.name, m.lessons_count, m.is_active, m.has_attachments, m.created_at, count(e.id)::int AS entries_count
             FROM modules m
             LEFT JOIN entries e ON e.module_id = m.id${where}
             GROUP BY m.id
             ORDER BY m.is_active DESC, m.id
             LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`;
  const { rows } = await pool.query(q, params);
  res.json(apiList(rows, total, limit, offset));
});

apiV1.get('/stats', async (req, res) => {
  const s = branchScope(req.user);
  const params = [];
  let gf = '';
  if (!s.admin) {
    if (!s.ids.length) return res.json({ entries: 0, groups: 0, students: 0, today: 0 });
    gf = ` AND g.branch_id IN (${s.ids.map(id => `$${params.push(id)}`).join(',')})`;
  }
  const todayParams = params.slice();
  const todaySql = `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id
                    WHERE e.deleted_at IS NULL AND e.created_at >= ${tzWall()}::date${gf}`
    .replace(/\$TZ\$/g, `$${todayParams.push(await appTimezone())}`);
  const [entries, groups, students, today] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${gf}`, params),
    pool.query(`SELECT count(*)::int AS n FROM groups g WHERE g.deleted_at IS NULL${gf}`, params),
    pool.query(`SELECT count(DISTINCT e.student_name)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.deleted_at IS NULL${gf}`, params),
    pool.query(todaySql, todayParams),
  ]);
  res.json({
    entries: entries.rows[0].n,
    groups: groups.rows[0].n,
    students: students.rows[0].n,
    today: today.rows[0].n,
  });
});

apiV1.get('/entries', async (req, res) => {
  const { limit, offset } = apiPage(req);
  const conditions = ['e.deleted_at IS NULL'];
  const params = [];
  if (req.query.group_id) { params.push(req.query.group_id); conditions.push(`e.group_id = $${params.length}`); }
  if (req.query.module_id) { params.push(req.query.module_id); conditions.push(`e.module_id = $${params.length}`); }
  if (req.query.student_name) { params.push(req.query.student_name); conditions.push(`e.student_name = $${params.length}`); }
  if (req.query.search) { params.push(`%${req.query.search}%`); conditions.push(`(e.student_name ILIKE $${params.length} OR e.description ILIKE $${params.length})`); }
  if (req.query.date_from) { params.push(req.query.date_from); conditions.push(`e.created_at >= ${tzDayStart(params.length)}`); }
  if (req.query.date_to) { params.push(req.query.date_to); conditions.push(`e.created_at < ${tzDayEnd(params.length)}`); }
  const s = branchScope(req.user);
  if (!s.admin) {
    if (!s.ids.length) conditions.push('1 = 0');
    else conditions.push(`g.branch_id IN (${s.ids.map(id => `$${params.push(id)}`).join(',')})`);
  }
  const bound = bindTz(' WHERE ' + conditions.join(' AND '), params, await appTimezone());
  const { rows: crows } = await pool.query(
    `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id${bound.sql}`,
    bound.params
  );
  const total = crows[0].n;
  const q = `SELECT e.id, e.student_name, e.group_id, g.name AS group_name, e.module_id, m.name AS module_name,
                    e.description, e.photo_path, e.created_at
             FROM entries e
             JOIN groups g ON g.id = e.group_id
             LEFT JOIN modules m ON m.id = e.module_id${bound.sql}
             ORDER BY e.created_at DESC
             LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`;
  const { rows } = await pool.query(q, bound.params);
  res.json(apiList(rows, total, limit, offset));
});

apiV1.get('/entries/:id', async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    `SELECT e.id, e.student_name, e.group_id, g.name AS group_name, e.module_id, m.name AS module_name,
            e.description, e.description_original, e.photo_path, e.ai_status, e.created_at, e.deleted_at
     FROM entries e
     JOIN groups g ON g.id = e.group_id
     LEFT JOIN modules m ON m.id = e.module_id
     WHERE e.id = $1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const entry = rows[0];
  const fRes = await pool.query('SELECT id, token, name FROM project_files WHERE entry_id = $1 ORDER BY id', [entry.id]);
  entry.files = fRes.rows;
  res.json(entry);
});

apiV1.get('/entries/:id/files', async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rows } = await pool.query(
    'SELECT id, token, name, created_at FROM project_files WHERE entry_id = $1 ORDER BY id',
    [req.params.id]
  );
  res.json(apiList(rows, rows.length, rows.length, 0));
});

apiV1.get('/lesson-reports', async (req, res) => {
  const { limit, offset } = apiPage(req);
  const conditions = [];
  const params = [];
  if (req.query.group_id) { params.push(req.query.group_id); conditions.push(`lr.group_id = $${params.length}`); }
  if (req.query.date_from) { params.push(req.query.date_from); conditions.push(`lr.lesson_date >= $${params.length}::date`); }
  if (req.query.date_to) { params.push(req.query.date_to); conditions.push(`lr.lesson_date <= $${params.length}::date`); }
  if (req.query.search?.trim()) { params.push(`%${req.query.search.trim()}%`); conditions.push(`lr.text ILIKE $${params.length}`); }
  const s = branchScope(req.user);
  if (!s.admin) {
    if (!s.ids.length) conditions.push('1 = 0');
    else conditions.push(`g.branch_id IN (${s.ids.map(id => `$${params.push(id)}`).join(',')})`);
  }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const from = `FROM lesson_reports lr JOIN groups g ON g.id = lr.group_id${where}`;
  const { rows: crows } = await pool.query(`SELECT count(*)::int AS n ${from}`, params);
  const total = crows[0].n;
  const { rows } = await pool.query(
    `SELECT lr.id, lr.group_id, lr.lesson_date, lr.lesson_time, lr.topic, lr.text,
            lr.ai_status, lr.author_id, lr.created_at, lr.updated_at, g.name AS group_name
     ${from}
     ORDER BY lr.lesson_date DESC, lr.lesson_time DESC NULLS LAST, lr.id DESC
     LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`,
    params
  );
  res.json(apiList(rows, total, limit, offset));
});

apiV1.get('/lesson-reports/:id', async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  res.json(report);
});

function apiWrite(scope) {
  return (req, res, next) => {
    if (!req.apiKey || !req.apiKey.scopes.includes(scope)) {
      return res.status(403).json({ error: `API key lacks scope: ${scope}` });
    }
    next();
  };
}

apiV1.post('/entries', apiWrite('write'), async (req, res) => {
  const studentName = reqStr(req.body?.student_name, 150);
  const description = reqStr(req.body?.description, 20000);
  const grp = await lessonReportGroup(req.user, req.body?.group_id);
  if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
  let mid = null;
  if (req.body?.module_id !== undefined && req.body?.module_id !== null && req.body?.module_id !== '') {
    const parsed = optInt(req.body.module_id, 1);
    if (!parsed) return res.status(400).json({ error: 'Модуль не найден' });
    const mod = await pool.query('SELECT id FROM modules WHERE id = $1', [parsed]);
    if (!mod.rows.length) return res.status(400).json({ error: 'Модуль не найден' });
    mid = parsed;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO students (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [studentName]);
    const { rows } = await client.query(
      `INSERT INTO entries (student_name, group_id, module_id, description, description_original)
       VALUES ($1, $2, $3, $4, $4) RETURNING *`,
      [studentName, grp.group.id, mid, description]
    );
    await client.query('COMMIT');
    await apiAudit(req, 'api.entry.create', { id: rows[0].id, group_id: grp.group.id, student_name: studentName });
    invalidateEntries();
    invalidateStats();
    broadcastEntryChanged();
    res.status(201).json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

apiV1.put('/entries/:id', apiWrite('write'), async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const before = await pool.query(
    'SELECT id, student_name, group_id, module_id, description FROM entries WHERE id = $1',
    [req.params.id]
  );
  if (!before.rows.length) return res.status(404).json({ error: 'Not found' });
  const studentName = req.body?.student_name !== undefined ? reqStr(req.body.student_name, 150) : null;
  const description = req.body?.description !== undefined ? reqStr(req.body.description, 20000) : null;
  let groupId = null;
  if (req.body?.group_id !== undefined) {
    const grp = await lessonReportGroup(req.user, req.body.group_id);
    if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
    groupId = grp.group.id;
  }
  let hasModule = false;
  let mid = null;
  if (req.body?.module_id !== undefined) {
    hasModule = true;
    if (req.body.module_id !== null && req.body.module_id !== '') {
      const parsed = optInt(req.body.module_id, 1);
      if (!parsed) return res.status(400).json({ error: 'Модуль не найден' });
      const mod = await pool.query('SELECT id FROM modules WHERE id = $1', [parsed]);
      if (!mod.rows.length) return res.status(400).json({ error: 'Модуль не найден' });
      mid = parsed;
    }
  }
  const { rows } = await pool.query(
    `UPDATE entries SET
       student_name = COALESCE($1, student_name),
       group_id = COALESCE($2, group_id),
       description = COALESCE($3, description),
       description_original = COALESCE($3, description_original),
       module_id = CASE WHEN $4::boolean THEN $5::int ELSE module_id END
     WHERE id = $6 RETURNING *`,
    [studentName, groupId, description, hasModule, mid, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await apiAudit(req, 'api.entry.update', { id: rows[0].id, before: before.rows[0] });
  invalidateEntries();
  invalidateStats();
  broadcastEntryChanged();
  res.json(rows[0]);
});

apiV1.delete('/entries/:id', apiWrite('write'), async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  await pool.query('UPDATE entries SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
  await apiAudit(req, 'api.entry.delete', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  broadcastEntryChanged();
  res.json({ ok: true });
});

apiV1.post('/lesson-reports', apiWrite('write'), async (req, res) => {
  const grp = await lessonReportGroup(req.user, req.body?.group_id);
  if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
  const date = parseLessonReportDate(req.body?.lesson_date);
  if (!date) return res.status(400).json({ error: 'Некорректная дата занятия' });
  const time = parseLessonReportTime(req.body?.lesson_time);
  if (time === undefined) return res.status(400).json({ error: 'Некорректное время занятия' });
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
  if (topic.length > LESSON_REPORT_TOPIC_MAX) return res.status(400).json({ error: `Тема занятия длиннее ${LESSON_REPORT_TOPIC_MAX} символов` });
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'Введите текст отчёта' });
  if (text.length > LESSON_REPORT_TEXT_MAX) return res.status(400).json({ error: `Текст отчёта длиннее ${LESSON_REPORT_TEXT_MAX} символов` });
  const existing = await pool.query('SELECT id FROM lesson_reports WHERE group_id = $1 AND lesson_date = $2', [grp.group.id, date]);
  if (existing.rows.length) {
    return res.status(409).json({ error: 'За эту группу и дату отчёт уже есть — откройте его для редактирования', id: existing.rows[0].id });
  }
  const aiWanted = req.body?.ai_check === true && (await getSetting('lesson_ai_enabled', 'true')) !== 'false';
  const { rows } = await pool.query(
    `INSERT INTO lesson_reports (group_id, lesson_date, lesson_time, topic, text, text_original, text_ai, ai_status, ai_checked_at, ai_error, author_id, branch_id)
     VALUES ($1, $2::date, $3, $4, $5, $6, NULL, $7::text, CASE WHEN $7::text = 'none' THEN NULL ELSE now() END, NULL, $8, $9) RETURNING *`,
    [grp.group.id, date, time, topic || null, text, aiWanted ? text : null, aiWanted ? 'pending' : 'none', req.user.id || null, grp.group.branch_id || null]
  );
  const created = rows[0];
  await saveLessonReportVersion(created.id, text, 'manual', req.user.id);
  await apiAudit(req, 'api.lesson_report.create', { id: created.id, group_id: grp.group.id, lesson_date: date });
  invalidateLessonReports();
  invalidateStats();
  if (aiWanted) wakeLessonAiWorker();
  res.status(201).json(created);
});

apiV1.put('/lesson-reports/:id', apiWrite('write'), async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  const curDate = String(report.lesson_date).slice(0, 10);
  let date = curDate;
  if (req.body?.lesson_date !== undefined && req.body?.lesson_date !== null && req.body?.lesson_date !== '') {
    date = parseLessonReportDate(req.body.lesson_date);
    if (!date) return res.status(400).json({ error: 'Некорректная дата занятия' });
  }
  let time;
  if (req.body?.lesson_time !== undefined) {
    time = parseLessonReportTime(req.body.lesson_time);
    if (time === undefined) return res.status(400).json({ error: 'Некорректное время занятия' });
  }
  const body = req.body?.text === undefined ? null : (typeof req.body.text === 'string' ? req.body.text.trim() : '');
  if (req.body?.text !== undefined && !body) return res.status(400).json({ error: 'Введите текст отчёта' });
  if (body && body.length > LESSON_REPORT_TEXT_MAX) return res.status(400).json({ error: `Текст отчёта длиннее ${LESSON_REPORT_TEXT_MAX} символов` });
  let topicText;
  if (req.body?.topic !== undefined) {
    topicText = typeof req.body.topic === 'string' ? req.body.topic.trim() : '';
    if (topicText.length > LESSON_REPORT_TOPIC_MAX) return res.status(400).json({ error: `Тема занятия длиннее ${LESSON_REPORT_TOPIC_MAX} символов` });
  }
  if (date !== curDate) {
    const clash = await pool.query('SELECT id FROM lesson_reports WHERE group_id = $1 AND lesson_date = $2 AND id <> $3', [report.group_id, date, report.id]);
    if (clash.rows.length) return res.status(409).json({ error: 'За эту группу и дату уже есть другой отчёт' });
  }
  const nextTime = time === undefined ? report.lesson_time : time;
  const aiWanted = !!body && req.body?.ai_check === true && (await getSetting('lesson_ai_enabled', 'true')) !== 'false';
  const { rows } = await pool.query(
    `UPDATE lesson_reports SET
       lesson_date = $1::date,
       lesson_time = $2,
       topic = CASE WHEN $6::boolean THEN $3::text ELSE topic END,
       text = COALESCE($4, text),
       text_original = CASE WHEN $5::boolean THEN $4::text ELSE text_original END,
       text_ai = CASE WHEN $5::boolean THEN NULL ELSE text_ai END,
       ai_status = CASE WHEN $5::boolean THEN 'pending'::varchar ELSE ai_status END,
       ai_checked_at = CASE WHEN $5::boolean THEN now() ELSE ai_checked_at END,
       ai_error = CASE WHEN $5::boolean THEN NULL ELSE ai_error END,
       updated_at = now()
     WHERE id = $7 RETURNING *`,
    [date, nextTime, topicText === undefined ? null : (topicText || null), body, aiWanted, req.body?.topic !== undefined, report.id]
  );
  if (body) await saveLessonReportVersion(report.id, body, 'manual', req.user.id);
  await apiAudit(req, 'api.lesson_report.update', { id: report.id, lesson_date: date });
  invalidateLessonReports();
  invalidateStats();
  if (aiWanted) wakeLessonAiWorker();
  res.json(rows[0]);
});

apiV1.delete('/lesson-reports/:id', apiWrite('write'), async (req, res) => {
  const { report, error, code } = await lessonReportById(req.user, req.params.id);
  if (!report) return res.status(code || 404).json({ error });
  if (lessonReportWriteBlocked(res, report, req.user)) return;
  await pool.query('DELETE FROM lesson_reports WHERE id = $1', [report.id]);
  await apiAudit(req, 'api.lesson_report.delete', { id: report.id });
  invalidateLessonReports();
  res.json({ ok: true });
});

apiV1.post('/students', apiWrite('write'), async (req, res) => {
  const name = reqStr(req.body?.name, 150);
  let gid = null;
  if (req.body?.group_id !== undefined && req.body?.group_id !== null && req.body?.group_id !== '') {
    const grp = await lessonReportGroup(req.user, req.body.group_id);
    if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
    gid = grp.group.id;
  }
  const { rows } = await pool.query('INSERT INTO students (name, group_id) VALUES ($1, $2) RETURNING *', [name, gid]);
  await apiAudit(req, 'api.student.create', { id: rows[0].id, name });
  invalidateStudents();
  invalidateStats();
  res.status(201).json(rows[0]);
});

apiV1.put('/students/:id', apiWrite('write'), async (req, res) => {
  const name = reqStr(req.body?.name, 150);
  const nextStatus = normalizeStudentStatus(req.body?.status);
  if (nextStatus === null) return res.status(400).json({ error: 'Неверный статус ученика' });
  const cur = await pool.query('SELECT id, group_id FROM students WHERE id = $1 AND deleted_at IS NULL', [req.params.id]);
  if (!cur.rows.length) return res.status(404).json({ error: 'Not found' });
  if (req.user.role !== 'admin' && cur.rows[0].group_id && !(await groupBelongsToBranches(req.user, cur.rows[0].group_id))) {
    return res.status(403).json({ error: 'Нет доступа к этому ученику' });
  }
  let gid = null;
  if (req.body?.group_id !== undefined && req.body?.group_id !== null && req.body?.group_id !== '') {
    const grp = await lessonReportGroup(req.user, req.body.group_id);
    if (grp.error) return res.status(grp.code || 400).json({ error: grp.error });
    gid = grp.group.id;
  }
  const { rows } = await pool.query('UPDATE students SET name = $1, group_id = $2, status = COALESCE($3::text, status) WHERE id = $4 AND deleted_at IS NULL RETURNING *', [name, gid, nextStatus || null, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await apiAudit(req, 'api.student.update', { id: rows[0].id, name, status: rows[0].status });
  invalidateStudents();
  res.json(rows[0]);
});

function apiBranchClause(user, expr, params) {
  const s = branchScope(user);
  if (s.admin) return '';
  if (!s.ids.length) return ' AND FALSE';
  params.push(s.ids);
  return ` AND ${expr} = ANY($${params.length}::int[])`;
}

apiV1.post('/ai/wake', apiWrite('write'), async (req, res) => {
  if (entryAutoChecker) entryAutoChecker.notify();
  await apiAudit(req, 'api.ai.wake', {});
  res.json({ ok: true });
});

apiV1.post('/ai/requeue-failed', apiWrite('write'), async (req, res) => {
  const params = [];
  const scope = apiBranchClause(req.user, '(SELECT g.branch_id FROM groups g WHERE g.id = e.group_id)', params);
  const { rowCount } = await pool.query(
    `UPDATE entries e SET ai_status = 'pending', ai_error = NULL, ai_checked_at = NULL
     WHERE e.ai_status = 'error' AND e.deleted_at IS NULL${scope}`,
    params
  );
  if (entryAutoChecker) entryAutoChecker.notify();
  await apiAudit(req, 'api.ai.requeue-failed', { count: rowCount });
  invalidateEntries();
  invalidateStats();
  res.json({ ok: true, count: rowCount });
});

apiV1.post('/photo-jobs/wake', apiWrite('write'), async (req, res) => {
  if (photoWorker) photoWorker.notify();
  await apiAudit(req, 'api.photo-jobs.wake', {});
  res.json({ ok: true });
});

apiV1.post('/photo-jobs/requeue-failed', apiWrite('write'), async (req, res) => {
  const params = [];
  const scope = apiBranchClause(req.user, '(SELECT g.branch_id FROM groups g JOIN entries e ON e.id = p.entry_id WHERE g.id = e.group_id)', params);
  const { rowCount } = await pool.query(
    `UPDATE photo_jobs p SET status = 'pending', error = NULL, finished_at = NULL
     WHERE p.status = 'error'${scope}`,
    params
  );
  if (photoWorker) photoWorker.notify();
  await apiAudit(req, 'api.photo-jobs.requeue-failed', { count: rowCount });
  invalidateEntries();
  res.json({ ok: true, count: rowCount });
});

apiV1.post('/entries/:id/ai/recheck', apiWrite('write'), async (req, res) => {
  if (req.user.role !== 'admin') {
    const acc = await entryAccessible(req.user, req.params.id);
    if (!acc.found) return res.status(404).json({ error: 'Not found' });
    if (!acc.allowed) return res.status(403).json({ error: 'Нет доступа к этой записи' });
  }
  const { rowCount } = await pool.query(
    `UPDATE entries SET ai_status = 'pending', ai_error = NULL, ai_checked_at = NULL WHERE id = $1`,
    [req.params.id]
  );
  if (!rowCount) return res.status(404).json({ error: 'Запись не найдена' });
  if (entryAutoChecker) entryAutoChecker.notify();
  await apiAudit(req, 'api.entry.ai.recheck', { id: req.params.id });
  invalidateEntries();
  invalidateStats();
  broadcastEntryChanged();
  res.json({ ok: true });
});

// --- Error handlers ---
const ERROR_HTML = fs.readFileSync(path.join(__dirname, 'public', 'error.html'), 'utf8');

function isApiRoute(req) {
  return req.path.startsWith('/api/') || req.path.startsWith('/s/') || req.path.startsWith('/r/');
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function renderErrorPage(code, title, message, details) {
  return ERROR_HTML
    .replace('id="errorCode">404', `id="errorCode">${code}`)
    .replace('id="errorTitle">Страница не найдена', `id="errorTitle">${title}`)
    .replace('id="errorMessage">Запрашиваемая страница не существует или была перемещена.', `id="errorMessage">${message}`)
    .replace('style="display:none"', details ? '' : 'style="display:none"')
    .replace('<pre id="errorStack"></pre>', details ? `<pre id="errorStack">${escapeHtml(details)}</pre>` : '<pre id="errorStack"></pre>');
}

app.use((req, res, next) => {
  if (isApiRoute(req)) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.status(404).send(renderErrorPage(404, 'Страница не найдена', 'Запрашиваемая страница не существует или была перемещена.'));
});

app.use((err, req, res, next) => {
  console.error('Error:', err);
  if (isApiRoute(req)) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  const msg = process.env.NODE_ENV === 'production' ? 'Произошла ошибка на сервере.' : (err?.message || 'Internal server error');
  const details = process.env.NODE_ENV === 'production' ? '' : (err?.stack || '');
  res.status(500).send(renderErrorPage(500, 'Ошибка сервера', msg, details));
});

const PORT = process.env.PORT || 3003;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

process.on('unhandledRejection', (err) => { console.error('Unhandled rejection:', err); });
process.on('uncaughtException', (err) => { console.error('Uncaught exception:', err); });

let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal}: shutting down`);
    cache.close()
      .catch(() => {})
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

const certPath = path.join(__dirname, 'certs', 'cert.pem');
const keyPath = path.join(__dirname, 'certs', 'key.pem');

function tuneServer(srv) {
  srv.requestTimeout = backupRequestTimeoutMs({
    limitMb: BACKUP_UPLOAD_LIMIT_MB,
    uploadTimeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
    explicitMs: process.env.UPLOAD_REQUEST_TIMEOUT_MS,
  });
  srv.headersTimeout = Math.min(srv.requestTimeout + 60000, 120000);
  return srv;
}

if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
  const httpsServer = https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, app);
  tuneServer(httpsServer).listen(HTTPS_PORT, '0.0.0.0', () => console.log(`HTTPS : ${HTTPS_PORT}`));
  tuneServer(app.listen(PORT, '0.0.0.0', () => console.log(`HTTP  : ${PORT}`)));
} else {
  tuneServer(app.listen(PORT, '0.0.0.0', () => console.log(`HTTP  : ${PORT} (no TLS certs)`)));
}

(async () => {
  try {
    const removed = sweepRestoreTempDirs();
    if (removed) console.log('Stale restore temp dirs removed:', removed);
  } catch (err) { console.error('Restore temp sweep:', err); }
  try { await cache.connect(); } catch (err) { console.error('Redis connect:', err); }
  try { await ensureBranchesTable(); } catch (err) { console.error('Branches table:', err); }
  try { await ensureUsersAndFirstAdmin(); } catch (err) { console.error('Users table:', err); }
  try { await ensureAuditTable(); } catch (err) { console.error('Audit table:', err); }
  try { await ensureBannedIpsTable(); } catch (err) { console.error('Banned IPs table:', err); }
  try { await loadBans(); } catch (err) { console.error('Load bans:', err); }
  setInterval(() => { loadBans().catch(err => console.error('Load bans:', err)); }, 60 * 1000).unref();
  try { await ensureModulesTable(); } catch (err) { console.error('Modules table:', err); }
  try { await ensureEntryPhotosTable(); } catch (err) { console.error('Entry photos table:', err); }
  try { await ensureStudentPhotosTable(); } catch (err) { console.error('Student photos table:', err); }
  try { await ensureStudentsTable(pool); } catch (err) { console.error('Students table:', err); }
  try { await ensurePhotoOriginalColumn(); } catch (err) { console.error('Entry original photo column:', err); }
  try { await ensureProjectFileSizeColumn(pool); } catch (err) { console.error('Project file size column:', err); }
  try { await ensureFaceTables(); } catch (err) { console.error('Face tables:', err); }
  try { await ensureEntryAiColumns(); } catch (err) { console.error('Entry AI columns:', err); }
  try { await ensurePhotoJobsTable(); } catch (err) { console.error('Photo jobs table:', err); }
  try { await ensureLessonReportsTable(); } catch (err) { console.error('Lesson reports table:', err); }
  try { await ensureNotificationsTable(); } catch (err) { console.error('Notifications table:', err); }
  try { await ensureChatTables(); } catch (err) { console.error('Chat tables:', err); }
  try { await ensureShortMessagesTable(); } catch (err) { console.error('Short messages table:', err); }
  try { await ensureStudentWorkMarksTable(); } catch (err) { console.error('Student work marks table:', err); }
try { await ensureFeedbacksTable(); } catch (err) { console.error('Feedbacks table:', err); }
  try { await ensureBrokenImagesTable(); } catch (err) { console.error('Broken images table:', err); }
  try { await ensurePostLessonTaskTables(pool); } catch (err) { console.error('Post lesson task tables:', err); }
  try { await purgeOldNotifications(); } catch (err) { console.error('Notifications purge:', err); }
  setInterval(() => { purgeOldNotifications().catch(err => console.error('Notifications purge:', err)); }, 60 * 60 * 1000).unref();
  try { await purgeOldChat(); } catch (err) { console.error('Chat purge:', err); }
  setInterval(() => { purgeOldChat().catch(err => console.error('Chat purge:', err)); }, 24 * 60 * 60 * 1000).unref();
  try { await pool.query(`INSERT INTO settings (key, value) VALUES ('camera_enabled', 'true') ON CONFLICT (key) DO NOTHING`); } catch (err) { console.error('Camera setting:', err); }
  try { await pool.query(`INSERT INTO settings (key, value) VALUES ('trash_purge_days', '30') ON CONFLICT (key) DO NOTHING`); } catch (err) { console.error('Trash purge days setting:', err); }
  try { await pool.query(`INSERT INTO settings (key, value) VALUES ('faces_broken_scan_enabled', 'true') ON CONFLICT (key) DO NOTHING`); } catch (err) { console.error('Faces broken scan setting:', err); }
  try { await pool.query(`INSERT INTO settings (key, value) VALUES ('faces_broken_scan_interval_hours', '6') ON CONFLICT (key) DO NOTHING`); } catch (err) { console.error('Faces broken scan interval setting:', err); }
  try { await sweepOrphanedUploads(); } catch (err) { console.error('Upload sweep:', err); }
  if (storage.isRemote()) {
    try {
      await storage.ensureBucket();
      console.log('S3 bucket ready:', storage.bucket);
    } catch (err) {
      console.error('S3 bucket init:', err.message);
    }
  }
  backfillProjectFileSizes(pool, storage).then(n => { if (n) console.log('Project file sizes backfilled:', n); }).catch(err => console.error('Project file sizes:', err));
  try { await purgeScheduledDeletions(); } catch (err) { console.error('Trash purge:', err); }
  setInterval(() => { purgeScheduledDeletions().catch(err => console.error('Trash purge:', err)); }, 60 * 60 * 1000).unref();
  setInterval(() => {
    try { storage.pruneCache(); } catch (err) { console.error('Cache prune:', err); }
  }, 60 * 60 * 1000).unref();

  async function scanBrokenFaceLinks() {
    try {
      const enabled = await getSetting('faces_broken_scan_enabled');
      if (enabled !== 'true') return;
      const broken = await scanAllBrokenFaceRefs(pool, storage, { limit: 2000 });
      if (broken.length > 0) {
        const byStudent = {};
        for (const item of broken) {
          const sid = item.student_id || 0;
          if (!byStudent[sid]) byStudent[sid] = [];
          byStudent[sid].push(item);
        }
        const studentIds = Object.keys(byStudent).map(Number).filter(Boolean);
        let studentNames = {};
        if (studentIds.length) {
          const { rows } = await pool.query('SELECT id, name FROM students WHERE id = ANY($1::int[])', [studentIds]);
          for (const r of rows) studentNames[r.id] = r.name;
        }
        let total = 0;
        const details = [];
        for (const sid of studentIds) {
          const items = byStudent[sid] || [];
          total += items.length;
          details.push(`"${studentNames[sid] || 'удалённый ученик'} (#${sid})": ${items.length} ссыл(ок/а)`);
        }
        await pushNotification({
          type: 'photo.broken_link',
          title: 'Битые ссылки на фото лиц',
          body: `Найдено битых ссылок: ${total}. ${details.slice(0, 5).join('; ')}${details.length > 5 ? ` и ещё ${details.length - 5}` : ''}.`,
          level: 'warning',
          adminOnly: true,
        });
        await logAudit({ ip: 'system', user: { id: null } }, 'faces.broken_link.scan', { broken: total, students: Object.keys(byStudent).length });
      }
    } catch (err) {
      console.error('Broken face links scan:', err.message);
    }
  }

  try { await scanBrokenFaceLinks(); } catch (err) { console.error('Initial broken face links scan:', err.message); }
  setInterval(() => { scanBrokenFaceLinks().catch(err => console.error('Broken face links scan:', err.message)); }, 6 * 60 * 60 * 1000).unref();
  entryAutoChecker = createEntryAutoChecker({ pool, getSetting, logAudit, aiUrl: AI_URL, defaultPrompt: AI_DEFAULT_PROMPT, bus: createWorkerBus(AI_WAKE_CHANNEL) });
  entryAutoChecker.start();
  console.log('AI auto-check worker started');
  photoWorker = createPhotoEnhanceWorker({
    pool,
    getSetting,
    logAudit,
    invalidateEntries,
    sharp,
    photoAiUrl: PHOTO_AI_URL,
    storage,
    notifyEvent: notifyEntry,
    bus: createWorkerBus(PHOTO_WAKE_CHANNEL),
    faceTimeoutMs: PHOTO_AI_FACE_TIMEOUT_MS,
    defaultModel: PHOTO_AI_DEFAULT_MODEL,
    defaultFaceModel: PHOTO_AI_FACE_MODEL,
  });
  photoWorker.start();
  console.log('Photo enhance worker started');
  lessonAiChecker = createLessonReportChecker({
    pool,
    getSetting,
    logAudit,
    aiUrl: AI_URL,
    defaultPrompt: LESSON_AI_DEFAULT_PROMPT,
    bus: createWorkerBus(LESSON_AI_WAKE_CHANNEL),
    onDone: onLessonAiDone,
  });
  lessonAiChecker.start();
  console.log('Lesson report AI worker started');
  feedbackWorker = createFeedbackWriter({
    pool,
    getSetting,
    logAudit,
    aiUrl: AI_URL,
    defaultPrompt: FEEDBACK_AI_DEFAULT_PROMPT,
    bus: createWorkerBus(FEEDBACK_WAKE_CHANNEL),
    onDone: onFeedbackDone,
  });
  feedbackWorker.start();
  console.log('Feedback AI worker started');
  farewellWorker = createFarewellWorker({
    pool,
    getSetting,
    logAudit,
    aiUrl: AI_URL,
    defaultPrompt: FAREWELL_AI_DEFAULT_PROMPT,
    bus: createWorkerBus(FAREWELL_WAKE_CHANNEL),
    onDone: onFarewellDone,
  });
  farewellWorker.start();
  console.log('Farewell AI worker started');
  noteAiWorker = createNoteTitleWorker({
    pool,
    getSetting,
    logAudit,
    aiUrl: AI_URL,
    defaultPrompt: NOTES_AI_DEFAULT_PROMPT,
    bus: createWorkerBus(NOTE_AI_WAKE_CHANNEL),
    onDone: onNoteAiDone,
  });
  noteAiWorker.start();
  console.log('Note title AI worker started');
  quizAiWorker = createQuizAiWorker({
    pool,
    generate: runQuizAiJob,
    onDone: onQuizAiDone,
    bus: createWorkerBus(QUIZ_AI_WAKE_CHANNEL),
  });
  quizAiWorker.start();
  console.log('Quiz AI worker started');
  faceScanWorker = createFaceScanWorker({
    pool,
    getSetting,
    logAudit,
    scan: runFaceScanJob,
    bus: createWorkerBus(FACE_SCAN_WAKE_CHANNEL),
    onDone: onFaceScanDone,
  });
  faceScanWorker.start();
  console.log('Face scan worker started');
  digestPublisher = createDigestPublisher({ pool, onDone: onDigestPublished });
  digestPublisher.start();
  console.log('Digest publisher started');
  const calendarReminderWorker = createCalendarReminderWorker({
    pool,
    notify: pushNotification,
    timezone: appTimezone,
  });
  calendarReminderWorker.start();
  console.log('Calendar reminder worker started');
})();
