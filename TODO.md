# TODO — полное восстановление работоспособности после модуляризации server.js

Ветка: `wip/server-modular`. Текущее состояние: `server.js` (55 строк) делегирует в `lib/app.js`,
но `lib/` содержит только частичный набор маршрутов и заглушки вместо реальных зависимостей.
Цель: вернуть функциональность оригинального `server.js` (master), сохранив модульную структуру.

Источник истины: `git show master:server.js`, `AGENTS.md`, фронтенд в `public/`.

## Phase 0 — каркас и зависимости (P0)

- [ ] `lib/app.js`: подключить реальные `requireAuth`/`requireAdmin`/`optionalAuth` через `makeRequireAuth`/`makeRequireAdmin` из `lib/auth.js` (сейчас no-op заглушки).
- [ ] `lib/app.js`: подключить `branchScope`, `branchWhere`, `groupBelongsToBranches`, `studentProfileAccess`, `apiBranchClause`.
- [ ] `lib/app.js`: подключить все invalidation-функции (`invalidateEntries`, `invalidateLessonReports`, `invalidateStudents`, `invalidateStats`, `invalidateGroups`, `invalidateModules`, `invalidateUsers`, `invalidateSessions`, `invalidateApiKeys`, `invalidateNotifications`, `invalidateShorts`, `invalidateNotes`, `invalidateSettings`, `invalidateAll`).
- [ ] `lib/app.js`: подключить rate limiters на `cache.rateLimitStore(...)` (`apiLimiter`, `entryLimiter`, `fileLimiter`, `chatLimiter`, `notificationLimiter`, `aiLimiter`, `apiKeyLimiter`).
- [ ] `lib/app.js`: подключить `safeUnlink`, `sweepOrphanedUploads`, `isSafeUploadPath`, `convertPhoto`, `storage`.
- [ ] `lib/app.js`: подключить валидаторы (`reqInt`, `reqStr`, `optInt`, `optStr`, `optText`, `optTs`, `reqTs`, `optDate`, `optUploadPath`, `normalizeApiScopes`, `apiKeyRateValue`, `apiKeyExpiry`, `apiKeyAllowedBranches`, `parseShareLinkUrl`, `profHref`, `sanitizeStudentProfile`).
- [ ] `lib/app.js`: подключить `logAudit`, `pushNotification`, `notifyEntry`, `notifyFaceScan`, `notifyEvent`.
- [ ] `lib/app.js`: подключить time helpers (`validTimezone`, `tzWall`, `tzDayStart`, `tzDayEnd`, `bindTz`, `appTodayIso`, `appTimezone`, `appHour12`).
- [ ] `lib/app.js`: подключить `getSetting`, `readTlsInfo`, `parseCertSan`, `getStackInfo`, `photoAiHealth`.
- [ ] `lib/app.js`: подключить `ensure*Table` функции и вызывать их при старте.
- [ ] `server.js`: восстановить multer-конфиги (`upload`, `adminUpload`, `uploadBackup`, `chatFilesUpload`) и лимиты из env.
- [ ] `server.js`: восстановить подключение к Postgres LISTEN `entries_changed` и broadcast.
- [ ] `server.js`: восстановить workers и scheduled tasks (см. Phase 4).
- [ ] `server.js`: восстановить статику, Helmet, body parsers, trust proxy, error handling.

## Phase 1 — middleware и общие хелперы (P0)

- [ ] Перенести из `master:server.js` в `lib/` или общие модули:
  - [ ] `requireAuth`, `requireAdmin`, `optionalAuth`, `loadUserByToken` (частично в `lib/auth.js`, сверить с оригиналом).
  - [ ] `branchScope`, `branchWhere`, `groupBelongsToBranches`, `studentProfileAccess`, `apiBranchClause`.
  - [ ] cache helpers `cacheGet/cacheSet/cacheDrop/cacheWrap` и все `invalidate*`.
  - [ ] `safeUnlink`, `sweepOrphanedUploads`, `isSafeUploadPath`.
  - [ ] validators из `backup-restore.js` + inline helpers.
  - [ ] `logAudit`.
  - [ ] time helpers из `lib/tz.js` сверить с оригиналом (особенно `tzWall`, `bindTz`, `appTodayIso`).
  - [ ] `notifySettingKey`, `notifyCatalog`, `notifyTypeEnabled`, `pushNotification`, `notificationVisible`.

## Phase 2 — маршруты по доменам (P0/P1)

Отсутствующие в `lib/` домены перенести из оригинала (полный список — см. inventory). Минимум для работоспособности UI:

- [ ] Entries (журнал): `GET/POST /api/entries`, `PUT/DELETE /api/entries/:id`, soft-delete/restore/permanent, фильтры, `POST /api/entries/:id/ai/recheck`, фото entry.
- [ ] Files: `GET /api/files/:token` (attachment/inline `?play=1`, `?thumb=1`), detach/delete/list, detached.
- [ ] Feedbacks: CRUD, sent/restore/permanent, versions, prev-date, work-marks, ai retry.
- [ ] Lesson reports: CRUD, versions, restore, ai revert.
- [ ] Shorts: CRUD, restore/permanent, used-mark.
- [ ] Notifications: list/meta/stream/read/test/delete + SSE.
- [ ] Chat: threads/messages CRUD, edit/delete, restore/unschedule/permanent, stream, unread, files.
- [ ] Bookmarks: CRUD, reorder, photo upload/delete.
- [ ] Notes: CRUD, restore/permanent, reorder.
- [ ] Groups/branches: полный CRUD + photos + export files + scan-faces.
- [ ] Modules: CRUD + photo.
- [ ] Students: CRUD, profile, overview, photos, face-refs, from-profile.
- [ ] Dashboard/stats: `GET /api/dashboard`, `GET /api/stats`.
- [ ] Settings: `GET/PUT /api/settings`, `GET /api/public-settings`, logo.
- [ ] User settings: `GET/PUT /api/user-settings`, models test.
- [ ] System/TLS: `GET /api/system-info`, `GET /api/setup/tls-package`, public `GET /certs/cert.pem`.
- [ ] Backup/restore: `POST /api/backup`, `GET /api/backup/:token`, `POST /api/restore`.
- [ ] API keys/v1: CRUD keys, `/api/v1/*` (me, entries, ai/photo wake/requeue/recheck, etc.).
- [ ] Faces: все эндпоинты библиотеки лиц + очередь + rematch.
- [ ] Photo jobs/AI: profiles, jobs, enhance/apply/rollback, health.
- [ ] Share/public: `GET /api/share/:token`, files, password verify.
- [ ] Audit: `GET /api/audit`, `GET /api/audit/:id`.
- [ ] Bans: `GET/POST /api/bans`, `DELETE /api/bans/:ip`.
- [ ] Export: `GET /api/export/student`.
- [ ] Events: `GET /api/events` (SSE).
- [ ] Trash: `GET /api/trash`.

## Phase 3 — интеграции и инварианты (P1)

- [ ] Redis pub/sub: `whatido:notifications`, `whatido:chat`, `EVENTS_CHANNEL`; восстановить SSE-обработчики.
- [ ] Инвалидация кэша после каждой мутации; проверить `bindTz` (плейсхолдер `$TZ$`) не ломает запросы без дат.
- [ ] Storage: все пути через `storage.*`; `safeUnlink`; `sweepOrphanedUploads` учитывает все колонки с путями (включая `users.avatar`, `chat_attachments.path`, `bookmarks.photo_path`, `student_face_refs.photo_path`).
- [ ] Филиалы: не-admin ограничен `user_branches`; API-ключи сужают права.
- [ ] Сессии/API-ключи: `invalidateSessions`/`invalidateApiKeys` при мутациях users/keys.
- [ ] Аудит мутаций: `logAudit` + diff для текстов.

## Phase 4 — фоновые воркеры и расписания (P1)

- [ ] Entry AI auto-check worker.
- [ ] Lesson report checker worker.
- [ ] Photo enhance worker.
- [ ] Face scan worker + очередь + rematch background.
- [ ] Feedback writer worker.
- [ ] Note title generator.
- [ ] Purge old notifications (hourly).
- [ ] Purge old chat (daily).
- [ ] Purge scheduled deletions (hourly).
- [ ] Sweep orphaned uploads (hourly).
- [ ] Prune storage cache (hourly).
- [ ] Enqueue face scan on upload (`setImmediate` после insert).
- [ ] Rematch faces background (`setImmediate` после мутаций face-refs).

## Phase 5 — проверка и тесты (P2)

- [ ] `node -c` для всех `lib/*.js` и `server.js`.
- [ ] Запуск `docker compose up -d --build app` без ошибок в логах.
- [ ] `api.smoketest.js` проходит (auth contract, основные endpoints).
- [ ] `redis.selftest.js`, `backup.selftest.js`, `diff.selftest.js` проходят.
- [ ] Ручная проверка: login, journal CRUD, upload, feedback, lesson reports, chat, faces, backup/restore.
- [ ] Проверить, что `GET /api/system-info` отдаёт stack-блок.
- [ ] Проверить SSE-стримы (notifications, chat, events).
- [ ] Проверить storage: `migrate-to-s3.js --verify-only`.

## Примечания

- Не пушить в `master`/`main` до завершения Phase 5.
- Ветка `wip/server-modular` — рабочая; `master` остаётся рабочим для запуска.
- При переносе маршрутов сверяться с `AGENTS.md` (инварианты storage/redis/security).
- Любое изменение схемы БД — в `db/init.sql` + `db/migration.sql` + `ensure*Table()`.
