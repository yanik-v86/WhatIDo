'use strict';

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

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
  entryAccessible,
  reqInt, optInt, optFloat, reqStr, optStr, optText, optTs, reqTs, optDate, optUploadPath,
  normalizeApiScopes, apiKeyRateValue, apiKeyExpiry, apiKeyAllowedBranches, parseShareLinkUrl,
  logAudit,
} = require('./core');

const {
  upload, adminUpload, uploadBackup, chatFilesUpload,
  safeUnlink, sweepOrphanedUploads, isSafeUploadPath,
  MAX_FILE_UPLOAD_BYTES, MAX_TOTAL_UPLOAD_BYTES, UPLOAD_REQUEST_TIMEOUT_MS,
} = require('./uploads');

const {
  writeNotifyFrame,
} = require('./notifications');

const {
  writeChatFrame, publishChat, subscribeChat, chatThreadTutor,
  chatThreadFor, chatThreadJson, chatUnread, refreshChatThreadPreview,
  chatVisible,
} = require('./chat');
const chatThreadTutorFn = chatThreadTutor;

function buildApp(deps = {}) {
  const app = express();

  const {
    pool,
    cache,
    storage,
    PORT = process.env.PORT || 3003,
    HTTPS_PORT = process.env.HTTPS_PORT || 3443,
    ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase().trim(),
    bcrypt,
    getSetting,
    readTlsInfo,
    getStackInfo,
    photoAiHealth,
    trashPurgeDays,
  } = deps;

  const requireAuth = makeRequireAuth({ pool, cache });
  const requireAdmin = makeRequireAdmin({ pool, cache });
  const optionalAuth = makeOptionalAuth({ pool, cache });

  // rate limiters
  const rateLimit = require('express-rate-limit');
  const { ipKeyGenerator } = require('express-rate-limit');

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('api', 15 * 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много запросов' },
  });

  const entryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('entry', 15 * 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много записей' },
  });

  const fileLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('file', 15 * 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много запросов к файлам' },
  });

  const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('chat', 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много сообщений. Подождите минуту.' },
  });

  const notificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('notification', 15 * 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много запросов уведомлений' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('ai', 60 * 1000) : undefined,
    keyGenerator: req => 'ip' + ipKeyGenerator(ipOf(req)),
    message: { error: 'Слишком много запросов к ИИ' },
  });

  const apiKeyLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: (req) => {
      const rpm = req.apiKey && req.apiKey.rpm;
      return Number.isInteger(rpm) && rpm > 0 ? Math.min(rpm, 10000) : 120;
    },
    standardHeaders: true,
    legacyHeaders: false,
    store: cache.rateLimitStore ? cache.rateLimitStore('apikey', 60 * 1000) : undefined,
    keyGenerator: req => (req.apiKey ? 'k' + req.apiKey.id : 'ip' + ipKeyGenerator(ipOf(req))),
    message: { error: 'Превышен лимит запросов для API-ключа' },
  });

  function ipOf(req) {
    return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
  }

  app.set('trust proxy', 'loopback');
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

  app.use((req, res, next) => {
    const p = req.path;
    if (!p.startsWith('/uploads') && !p.startsWith('/vendor')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
    next();
  });

  // --- Auth routes ---
  const { setupAuthRoutes } = require('./auth');
  setupAuthRoutes(app, {
    pool, cache, bcrypt, ADMIN_USERNAME,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    apiLimiter,
    loadUserByToken,
    requireAuth,
  });

  // --- Users ---
  const { setupUsersRoutes } = require('./users');
  setupUsersRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    invalidateSessions: () => invalidateSessions(cache),
    invalidateApiKeys: () => invalidateApiKeys(cache),
  });

  // --- Notifications ---
  const { setupNotificationsRoutes } = require('./notifications-routes');
  setupNotificationsRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    notificationLimiter,
    pushNotification: (opts) => pushNotification({ pool, cache, getSetting, ...opts }),
    notifyCatalog,
    notificationVisible: (user, n) => notificationVisible(user, n),
    writeNotifyFrame,
    purgeOldNotifications: () => purgeOldNotifications({ pool, getSetting }),
    ensureNotificationsTable: () => ensureNotificationsTable({ pool, getSetting }),
    getSetting,
    invalidateNotifications: () => invalidateNotifications(cache),
  });

  // --- Chat ---
  const { setupChatRoutes } = require('./chat-routes');
  setupChatRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    chatLimiter,
    chatFilesUpload,
    storage,
    safeUnlink,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    chatVisible: (user, tutorId) => (user.role === 'admin' || Number(user.id) === Number(tutorId)),
    writeChatFrame,
    publishChat,
    subscribeChat,
    chatThreadFor: (user, threadId) => chatThreadFor(pool, user, threadId),
    chatThreadJson,
    chatUnread: (user) => chatUnread(pool, user),
    refreshChatThreadPreview: (threadId) => refreshChatThreadPreview(pool, threadId),
    chatThreadTutor: (threadId) => chatThreadTutorFn(pool, threadId),
  });

  // --- Shorts ---
  const { setupShortsRoutes } = require('./shorts');
  setupShortsRoutes(app, {
    pool, cache, requireAuth,
    invalidateShorts: () => invalidateShorts(cache),
    invalidateStats: () => invalidateStats(cache),
    tzWall,
    bindTz: (sql, params) => bindTz(sql, params, appTimezone(getSetting)),
    appTodayIso: () => appTodayIso(getSetting, pool),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Entries ---
  const { setupEntriesRoutes } = require('./entries');
  setupEntriesRoutes(app, {
    pool, cache, requireAuth, requireAdmin, optionalAuth,
    entryAccessible: (user, entryId) => entryAccessible(pool, user, entryId),
    groupBelongsToBranches: (user, groupId) => groupBelongsToBranches(pool, user, groupId),
    branchScope,
    bindTz: (sql, params) => bindTz(sql, params, appTimezone(getSetting)),
    tzDayStart,
    tzDayEnd,
    appTimezone: () => appTimezone(getSetting),
    invalidateEntries: () => invalidateEntries(cache),
    invalidateStats: () => invalidateStats(cache),
    invalidateShare: () => invalidateShare(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    safeUnlink,
    storage,
  });

  // --- Files ---
  const { setupFilesRoutes } = require('./files');
  setupFilesRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    storage,
    safeUnlink,
    fileLimiter,
    invalidateEntries: () => invalidateEntries(cache),
    invalidateShare: () => invalidateShare(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Feedbacks ---
  const { setupFeedbacksRoutes } = require('./feedbacks');
  setupFeedbacksRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    branchScope,
    groupBelongsToBranches: (user, groupId) => groupBelongsToBranches(pool, user, groupId),
    bindTz: (sql, params) => bindTz(sql, params, appTimezone(getSetting)),
    tzDayStart,
    tzDayEnd,
    appTimezone: () => appTimezone(getSetting),
    invalidateFeedbacks: () => invalidateFeedbacks(cache),
    invalidateShorts: () => invalidateShorts(cache),
    invalidateStats: () => invalidateStats(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    getSetting,
  });

  // --- Students ---
  const { setupStudentsRoutes } = require('./students');
  setupStudentsRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    branchScope,
    groupBelongsToBranches: (user, groupId) => groupBelongsToBranches(pool, user, groupId),
    invalidateStudents: () => invalidateStudents(cache),
    invalidateStats: () => invalidateStats(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    safeUnlink,
    storage,
  });

  // --- Lessons ---
  const { setupLessonsRoutes } = require('./lessons');
  setupLessonsRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    branchScope,
    branchWhere: (user, alias) => branchWhere(user, alias),
    groupBelongsToBranches: (user, groupId) => groupBelongsToBranches(pool, user, groupId),
    invalidateLessonReports: () => invalidateLessonReports(cache),
    invalidateStats: () => invalidateStats(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
    getSetting,
  });

  // --- Settings ---
  const { setupSettingsRoutes } = require('./settings');
  setupSettingsRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    getSetting,
    invalidateSettings: () => invalidateSettings(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- User settings ---
  const { setupUserSettingsRoutes } = require('./user-settings');
  setupUserSettingsRoutes(app, {
    pool, cache, requireAuth,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Bookmarks ---
  const { setupBookmarksRoutes } = require('./bookmarks');
  setupBookmarksRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    upload: adminUpload,
    safeUnlink,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Notes ---
  const { setupNotesRoutes } = require('./notes');
  setupNotesRoutes(app, {
    pool, cache, requireAuth,
    trashPurgeDays: (() => trashPurgeDays) || (() => 30),
    invalidateNotes: () => invalidateNotes(cache),
  });

  // --- Groups ---
  const { setupGroupsRoutes } = require('./groups');
  setupGroupsRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    branchWhere: (user, alias) => branchWhere(user, alias),
    groupBelongsToBranches: (user, groupId) => groupBelongsToBranches(pool, user, groupId),
    invalidateGroups: () => invalidateGroups(cache),
    invalidateEntries: () => invalidateEntries(cache),
    invalidateStats: () => invalidateStats(cache),
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Modules ---
  const { setupModulesRoutes } = require('./modules');
  setupModulesRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    upload: adminUpload,
    safeUnlink,
    invalidateModules: () => invalidateModules(cache),
  });

  // --- Dashboard ---
  const { setupDashboardRoutes } = require('./dashboard');
  setupDashboardRoutes(app, {
    pool, cache, requireAuth,
    getSetting,
    invalidateStats: () => invalidateStats(cache),
  });

  // --- System ---
  const { setupSystemRoutes } = require('./system');
  setupSystemRoutes(app, {
    pool, cache, storage, PORT, HTTPS_PORT,
    readTlsInfo,
    getStackInfo,
    getSetting,
    photoAiHealth,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- AI ---
  const { setupAiRoutes } = require('./ai');
  setupAiRoutes(app, {
    pool, cache, requireAuth, requireAdmin,
    aiLimiter,
    logAudit: (req, action, target) => logAudit(pool, req, action, target),
  });

  // --- Static files ---
  app.use('/vendor', express.static(path.join(__dirname, '..', 'public', 'vendor'), { maxAge: '30d' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/certs/cert.pem', (req, res) => {
    const certPath = path.join(__dirname, '..', 'certs', 'cert.pem');
    if (fs.existsSync(certPath)) {
      res.download(certPath, 'cert.pem');
    } else {
      res.status(404).send('Certificate not found');
    }
  });

  // Upload serving
  app.get('/uploads/thumb/:name', fileLimiter, async (req, res) => {
    const name = req.params.name;
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
    try {
      const key = name;
      const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
      if (!ok && !res.headersSent) return res.status(404).end();
    } catch (e) {
      if (!res.headersSent) res.status(404).end();
    }
  });

  app.get('/uploads/.originals/:name', fileLimiter, async (req, res) => {
    const name = req.params.name;
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
    try {
      const key = '.originals/' + name;
      const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=3600' });
      if (!ok && !res.headersSent) return res.status(404).end();
    } catch (e) {
      if (!res.headersSent) res.status(404).end();
    }
  });

  app.get('/uploads/*', async (req, res) => {
    const key = storage.keyFromPath ? storage.keyFromPath(req.params[0]) : null;
    if (!key) return res.status(400).end();
    try {
      const ok = await storage.streamTo(res, key, { cacheControl: 'public, max-age=31536000, immutable' });
      if (!ok && !res.headersSent) return res.status(404).end();
    } catch (e) {
      if (!res.headersSent) res.status(404).end();
    }
  });

  // Multer persist hook (S3)
  app.use((req, res, next) => {
    const uploaded = [];
    res.on('finish', () => {
      for (const f of uploaded) {
        if (!f || !f.filename || typeof f.path !== 'string') continue;
        storage.persist(f.filename, f.path).catch(err => console.error('Upload persist failed:', f.filename, err.message));
      }
    });
    next();
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}

module.exports = { buildApp };
