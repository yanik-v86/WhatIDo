'use strict';

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');

const { setupAuthRoutes } = require('./auth');
const { setupUsersRoutes } = require('./users');
const { setupNotificationsRoutes } = require('./notifications-routes');
const { setupChatRoutes } = require('./chat-routes');
const { setupShortsRoutes } = require('./shorts');
const { setupSettingsRoutes } = require('./settings');
const { setupUserSettingsRoutes } = require('./user-settings');
const { setupBookmarksRoutes } = require('./bookmarks');
const { setupNotesRoutes } = require('./notes');
const { setupGroupsRoutes } = require('./groups');
const { setupModulesRoutes } = require('./modules');
const { setupStudentsRoutes } = require('./students');
const { setupDashboardRoutes } = require('./dashboard');
const { setupSystemRoutes } = require('./system');
const { setupAiRoutes } = require('./ai');

function buildApp(deps = {}) {
  const app = express();

  const {
    pool,
    cache,
    storage,
    PORT = process.env.PORT || 3003,
    HTTPS_PORT = process.env.HTTPS_PORT || 3443,
    ADMIN_PASSWORD = process.env.ADMIN_PASSWORD,
    ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase().trim(),
    bcrypt,
  } = deps;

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

  setupAuthRoutes(app, {
    pool, cache, bcrypt, ADMIN_USERNAME, ADMIN_PASSWORD,
    apiLimiter: deps.apiLimiter || ((req, res, next) => next()),
  });

  const requireAuth = deps.requireAuth || ((req, res, next) => next());
  const makeRequireAdmin = deps.makeRequireAdmin || ((req, res, next) => next());

  setupUsersRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    logAudit: async () => {},
    invalidateUsers: () => {},
  });

  setupNotificationsRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    notificationLimiter: deps.notificationLimiter || ((req, res, next) => next()),
    pushNotification: async () => null,
    notifyCatalog: () => [],
    notificationVisible: () => true,
    writeNotifyFrame: () => {},
    purgeOldNotifications: async () => {},
    ensureNotificationsTable: async () => {},
    getSetting: async () => '',
    invalidateNotifications: () => {},
  });

  setupChatRoutes(app, {
    pool, cache, requireAuth,
    chatLimiter: deps.chatLimiter || ((req, res, next) => next()),
    chatFilesUpload: multer({ dest: 'uploads/' }),
    storage: deps.storage,
    safeUnlink: deps.safeUnlink || (() => {}),
    logAudit: async () => {},
  });

  setupShortsRoutes(app, {
    pool, cache, requireAuth,
    invalidateShorts: () => {},
    invalidateStats: () => {},
    tzWall: () => 'now()',
    bindTz: (sql, params) => ({ sql, params }),
    appTodayIso: async () => '',
    logAudit: async () => {},
  });

  setupSettingsRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    getSetting: async () => '',
    invalidateSettings: () => {},
    logAudit: async () => {},
  });

  setupUserSettingsRoutes(app, {
    pool, cache, requireAuth,
    logAudit: async () => {},
  });

  setupBookmarksRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    upload: multer({ dest: 'uploads/' }),
    safeUnlink: deps.safeUnlink || (() => {}),
    logAudit: async () => {},
  });

  setupNotesRoutes(app, {
    pool, cache, requireAuth,
    trashPurgeDays: async () => 30,
    invalidateNotes: () => {},
  });

  setupGroupsRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    branchWhere: () => ({ where: '', params: [] }),
    groupBelongsToBranches: async () => true,
    invalidateGroups: () => {},
    invalidateEntries: () => {},
    invalidateStats: () => {},
    logAudit: async () => {},
  });

  setupModulesRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    upload: multer({ dest: 'uploads/' }),
    safeUnlink: deps.safeUnlink || (() => {}),
    invalidateModules: () => {},
  });

  setupStudentsRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    upload: multer({ dest: 'uploads/' }),
    safeUnlink: deps.safeUnlink || (() => {}),
    invalidateStudents: () => {},
    invalidateEntries: () => {},
    logAudit: async () => {},
  });

  setupDashboardRoutes(app, {
    pool, cache, requireAuth,
    getSetting: async () => '',
    invalidateStats: () => {},
  });

  setupSystemRoutes(app, {
    pool, cache, storage, PORT, HTTPS_PORT,
    readTlsInfo: () => ({}),
    getStackInfo: async () => ({}),
    getSetting: async () => '',
    photoAiHealth: async () => ({}),
    logAudit: async () => {},
  });

  setupAiRoutes(app, {
    pool, cache, requireAuth, makeRequireAdmin,
    aiLimiter: deps.aiLimiter || ((req, res, next) => next()),
    logAudit: async () => {},
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}

module.exports = { buildApp };
