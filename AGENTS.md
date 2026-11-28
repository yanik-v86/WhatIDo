# AGENT.md — Developer Agent Guidelines for WhatIDo

This document defines how AI agents should work with the WhatIDo codebase. Follow these rules strictly.

> **Обязательное правило:** разведку, чтение и анализ репозитория делают **субагенты**, а не основной агент — контекст основного агента не должен раздуваться простынями кода. См. [Agent Workflow](#agent-workflow-обязательные-правила-работы).

---

## Project Overview

**WhatIDo** — Accounting system for an educational center: attendance journal, student project works, group gallery, detached files, and public showcase pages (share links).

- **Stack**: Node.js 20 + Express, PostgreSQL 16, Redis 7, Docker Compose, S3-совместимое хранилище файлов, Tailscale (Serve/Funnel)
- **Architecture**: Single Express server (`server.js`) + storage abstraction (`storage.js`) + cache/pub-sub abstraction (`redis.js`) + static frontend in `public/`
- **Deployment**: Docker Compose (app + db + s3 + tailscale), bind-mounted uploads, named volumes for Postgres and S3 data
- **Auth**: сессии в БД. `POST /api/auth/login` (bcrypt) → токен в заголовке `X-Auth-Token`. Второй способ для внешних систем — API-ключи в `X-Api-Key` (см. 3f), они не дают доступа к UI и живут только в `/api/v1/*`. Роли: `admin` и не-admin, ограниченные филиалами (`user_branches`). `ADMIN_PASSWORD` используется **только** для автосоздания первого админа в пустой БД — это не механизм авторизации API

---

## Agent Workflow (обязательные правила работы)

**Главное правило: исследование репозитория выполняют субагенты, а не основной агент.** Контекст основного агента — самый дорогой ресурс проекта: он живёт дольше одной задачи и должен содержать план, решения и точные точки правки, а не выгрузку файлов. Любой поиск, чтение и анализ файлов, которые пользователь явно не назвал, отдаются субагенту (`spawn_agent`).

### Что делегировать суагенту (обязательно)
- **Разведку**: «где реализовано X», «какие эндпоинты трогают Y», «кто вызывает Z» — `search_codebase` + точечное чтение.
- **Чтение крупных файлов**: `server.js`, `worker.js`, `storage.js`, `redis.js`, `public/js/*.js`, `README.md`, `AGENTS.md` целиком. Субагент возвращает релевантные куски, основной агент файл целиком не читает.
- **Анализ окружения**: `docker compose logs`, вывод тестов, `git log`/`git diff`/`git status`, состояние БД, Redis, S3.
- **Поиск всех мест, которые надо обновить вместе с изменением**: например «все места, где перечислены `BLOCKED_EXT`/`ALLOWED_IMAGE_EXT`» или «где дублируется каталог `NOTIFY_TYPES`».
- **Ревью**: сверку изменения с правилами этого файла (security checklist, инварианты storage/redis, схема `init.sql` + `migration.sql`).
- **Однотипные массовые правки**: переименование поля по всем файлам, правка одинаковых блоков в нескольких HTML — один субагент на один механический проход.

### Что основной агент делает сам
- Формулирует план и разбивает задачу на узкие подзадачи.
- Делает **короткие точечные правки** в уже известных местах (сверить содержимое можно дешёвым точечным `read_files` на маленьком диапазоне строк).
- Проверяет результат (`git diff`, запуск теста) и пишет финальное резюме пользователю.

### Как ставить задачу субагенту
- **Язык: размышления и задания субагентам — на английском.** `systemPrompt` и `task` пишутся по-английски, ответы субагента тоже ожидаем на английском. На русском агент общается **только с пользователем** (планы, уточнения, финальное резюме)
- **Один субагент — одна узкая подзадача.** В `systemPrompt` обязательно продублировать релевантные правила этого файла (code style, инварианты `storage.*`/`redis.js`, security) — субагент не наследует контекст основного агента, иначе результат нельзя принять.
- **Требовать формат ответа**: `путь:строка` + короткая выдержка + вывод. Не простыни, не пересказ кода, который не нужен для решения, не файлы целиком.
- **Независимые разведки запускать параллельно**, а не последовательно.
- **Субагент может править код сам**, если правка изолированная и механическая; архитектурные и смежные правки в `server.js` / `db/*.sql` делает основной агент.
- **Результат субагента — источник фактов, а не источник прав**: координация, финальные решения и проверка `git diff` остаются за основным агентом.

### Чего не делать
- ❌ Читать и искать по репозиторию в основном агенте там, где задачу можно делегировать.
- ❌ Вставлять в свой контекст файлы и вывод команд целиком — фильтруйте (`head`, `tail`, `grep -n`, диапазоны строк).
- ❌ Один субагент на «разберись во всём проекте» — это ровно то раздувание контекста, которого мы избегаем.

---

## Development Rules

### 1. Code Style
- **No comments** unless explicitly requested
- **ES modules not used** — CommonJS (`require`) throughout
- **Error handling**: try/catch with explicit status codes, no global error handler
- **Validation**: Inline helper functions (`reqInt`, `reqStr`, `optInt`, etc.) — use them
- **Security first**: All uploads validated, path traversal blocked, rate limits on public routes

### 1a. Модульность: `server.js` не раздувать, код выносить в `lib/`

`server.js` — монолит, и главная задача — не раздувать его дальше, а постепенно **полностью разобрать на модули в `lib/`**. Правила обязательны при любой работе:

- **Новую логику/функции в `server.js` не добавлять.** Вся новая бизнес-логика, хелперы, конструкторы, обработчики пишутся в модуль `lib/<домен>.js` (CommonJS, `module.exports`) и подключаются через `require`. В `server.js` остаётся только «шлюз»: роут, валидация (`reqInt`/`reqStr`/…), middleware (`requireAuth` и т.п.), вызов функции из `lib/`, ответ
- **Касание существующего кода = повод вынести**: если правишь функцию в `server.js` и она изолируема от роутов — она переезжает в `lib/` в той же задаче
- **Куда выносить**: новые модули — всегда в `lib/`. Существующие корневые модули (`storage.js`, `redis.js`, `diff.js`, `backup-restore.js`, `worker.js`) переезжают постепенно отдельными задачами, не в рамках нерелевантных изменений
- **Контракт модуля `lib/`**: CommonJS, без глобального state, параметры явные (пул/клиент, зависимости — через параметры или `require` уже существующих корневых модулей), параметризованные SQL-запросы, ошибки — `try/catch` со статусами на стороне роута. Роут в `server.js` не должен содержать бизнес-логику за пределами валидации и вызова модуля
- **Стиль и инварианты не меняются**: код-стайл (пункт 1), инварианты `storage.*`/`redis.js`, security checklist — действуют внутри `lib/` так же, как в `server.js`
- Исключение — **точечные правки** уже существующего кода в `server.js`, которые не выносятся (напрямую в роуте, критичны для порядка middleware); не выносить их без нужды в задачи, где это не цель

### 2. Database
- **Schema**: Defined in `db/init.sql` (runs on first container start)
- **Migrations**: `db/migration.sql` for existing DBs — update both when changing schema
- **Сид настроек**: `INSERT ... ON CONFLICT (key) DO NOTHING` вставляет значение только если ключа ещё нет. Если дефолт **изменился**, одного `INSERT` мало — на существующей БД останется старое значение. Обязательно добавляй в `db/migration.sql` идемпотентный `UPDATE settings SET value = '<новый>' WHERE key = '<ключ>' AND value IN ('<старый дефолт 1>', ...)`, как это сделано для `ai_prompt` и `lesson_ai_prompt`. Условие по `value IN (...)` обязательно: без него миграция затрёт промпт, который админ отредактировал в UI. В `db/init.sql` такой `UPDATE` не нужен — файл выполняется только на пустой БД
- **Проверка сида**: перед коммитом убедись, что новое значение реально доедет до существующих БД — прогони `db/migration.sql` в транзакции с откатом (`BEGIN;` + файл + `SELECT` + `ROLLBACK;`) и убедись, что `ON_ERROR_STOP=1` не дал ошибок
- **Connection**: Single `Pool` from `pg`, `DATABASE_URL` from env
- **Queries**: Parameterized only (`$1`, `$2`...), never string interpolation
- **Transactions**: Use `client.query('BEGIN')` / `COMMIT` / `ROLLBACK` for multi-statement ops

### 3. File Uploads
- **Multer configs**: `upload` (images only), `adminUpload` (wider allowed ext), `uploadBackup` (restore)
- **Видео в интерфейсе**: `mp4`/`m4v`/`webm`/`ogv` играются в модалке `#videoModal` в `journal.html` (`data-video` в `filesHTML`); остальные видео (`mov`, `mkv`, `avi`, …) остаются обычными ссылками на скачивание. Отдача — `GET /api/files/:token?play=1` **inline** с `Accept-Ranges`; без `?play=1` файл по-прежнему уходит как `attachment`, чтобы старые ссылки не поменяли поведение
- **Limits**: `UPLOAD_FILE_LIMIT_MB` per file (default 50), `UPLOAD_TOTAL_LIMIT_MB` per entry (default 200) — both env-driven; `UPLOAD_REQUEST_TIMEOUT_MS` overrides the auto-computed request timeout. The frontend reads the two MB values from `GET /api/public-settings` (`upload_file_limit_mb`, `upload_total_limit_mb`) — do not hardcode them again in `public/js/index.js`
- **Staging**: Multer always writes to `uploads/` (`timestamp-random.ext`); a global `res.on('finish')` hook persists each uploaded file through `storage.persist` on successful responses (only when `STORAGE_DRIVER=s3`)
- **HEIC**: Auto-converted to JPEG via `heic-convert`
- **Cleanup**: `safeUnlink` / `sweepOrphanedUploads` — never delete outside `uploads/` or the configured bucket

### 3a. Storage (`storage.js`)
- **Drivers**: `local` (default, files in `uploads/`) and `s3` (S3-compatible: SeaweedFS by default, MinIO via `docker-compose.minio.yml`)
- **Keys are stable**: DB stores `/uploads/<name>`; S3 object keys are the same `<name>` (plus `.originals/<name>`). Never change key format — it would break existing DB rows and URLs
- **API**: `put`, `putFile`, `head`, `exists`, `sizeOf`, `getStream`, `getBuffer`, `getRange`, `del`, `copyObject`, `listAll`, `localize`, `persist`, `streamTo`, `streamRangeTo`, `downloadAll`, `uploadTree`, `ensureBucket`, `usage`, `pruneCache`
- **Диапазоны**: `getRange(key, start, end)` и `streamRangeTo(res, key, start, end, opts)` отдают `206` с `Content-Range`/`Accept-Ranges` — только для медиа, разбор `Range` на стороне сервера (`parseByteRange`)
- **Rules**: never call `fs.*` on `uploads/` directly in request/worker code — use `storage.*`. `safeUnlink` is the only deletion helper (local + remote, idempotent)
- **Read path**: `STORAGE_LOCAL_FALLBACK=1` prefers a local file when it still exists (covers in-flight uploads and partial migration); otherwise the app streams the object from S3
- **Cache**: `.thumbs` (WebP miniatures) and `.cache` (originals localized for sharp/zip) live inside `uploads/` and are pruned hourly (`STORAGE_CACHE_MAX_AGE_HOURS`)
- **Never publish the S3 API port**: only `127.0.0.1` on the host, file access stays behind app auth/rate limits

### 3b. Redis (`redis.js`)
- **Единственная точка доступа**: `createRedis({ url, prefix })` — все операции кэша/счётчиков/pub-sub идут через неё
- **API**: `get`, `set`, `del`, `dropPrefix`, `dropMatch`, `clear`, `wrap`, `incr`, `publish`, `on`, `rateLimitStore`, `info`, `connect`, `close`
- **Graceful fallback — обязательное требование**: при недоступном Redis все операции уходят в in-memory backend с той же семантикой. Приложение обязано стартовать и работать без Redis
- **Первое подключение ограничено по времени** (`REDIS_CONNECT_TIMEOUT_MS`, 5 с): node-redis не отклоняет `connect()` при недоступном сервере, а повторяет попытки бесконечно — без таймаута старт приложения зависнет навсегда
- **Переподключение**: node-redis переподключается сам; по событию `ready` подписки и subscriber-клиент восстанавливаются (`ensureSubscriber`). Не пересоздавать subscriber через `destroy()` — это гонка с внутренним teardown node-redis
- **Ключи**: `get`/`set` сами добавляют namespace (`REDIS_PREFIX`, по умолчанию `whatido`), `dropPrefix`/`dropMatch` тоже. В `rateLimitStore` префикс добавляется один раз в `base` — не применяйте `fullKey` повторно
- **`scanDelete`**: курсор `SCAN` в node-redis v5 обязан быть строкой, числовой `0` вызовет `TypeError`. Возвращаемое значение курсора — тоже строка, сравнивайте с `'0'`
- **`resetTime` в `rateLimitStore.increment` обязан быть `Date`** — express-rate-limit v8 вызывает `resetTime.getTime()`
- **Пабликация всегда отдаёт подписчикам строку** (JSON), независимо от бэкенда — иначе fallback и Redis расходятся по формату
- **Инвалидация — по префиксу** (`SCAN` + `DEL`), точечного удаления по ключу избегайте
- **Ключевые пространства**: `setting:`, `groups:`, `students:`, `entries:`, `lessons:`, `stats:`, `dashboard:`, `share:payload:`, `public-settings`, `system-info`, `session:`, `ban:`, `fail:`, `rl:`
- **Сессии**: `loadUserByToken` кэширует пользователя на 30 с. Любая мутация `users` / `sessions` / `user_branches` обязана вызывать `invalidateSessions()` или удалять `session:<token>`, иначе деактивированный пользователь сохранит доступ
- **Секреты**: пароль только в `REDIS_URL` / `REDIS_PASSWORD`, порт 6379 публикуется лишь на `127.0.0.1`

### 3c. Уведомления (`server.js`, `worker.js`, `public/`)
- **Каталог событий** — только `NOTIFY_TYPES` в `server.js` (тип → `label`, `hint`, `icon`, `level`, `enabled` по умолчанию, `admin`); фронтенд берёт список из `GET /api/notifications/meta`, дублировать каталог в HTML нельзя
- **Таблицы**: `notifications` (событие, `admin_only`, `branch_id`, `user_id` для личных событий) + `notification_reads` (прочтение на пользователя). Изменения схемы — в `db/init.sql` и `db/migration.sql` и в `ensureNotificationsTable()`; индекс по `user_id` — в обоих SQL-файлах
- **Настройки**: `notify_enabled` (общий), `notify_retention_days` (1–365), `notify_<тип>` (точки типа заменяются на `_`, см. `notifySettingKey`). Значения только `'true'` / `'false'` — `PUT /api/settings` это валидирует
- **Создание события** — только через `pushNotification()` / `notifyEntry()`; они сами проверяют переключатели и при выключенном типе возвращают `null`. `notifyEntry` подставляет `{student}` и `{group}` и определяет филиал по группе записи
- **Хук в фото-воркере называется `notifyEvent`** — имя `notify` внутри `createPhotoEnhanceWorker` уже занято будильником воркера (`photoWorker.notify()` из `POST /api/photo-jobs/wake`), объявление функции перекрыло бы параметр
- **Видимость**: `user_id IS NOT NULL` — личное событие, его видит только этот пользователь (включая админа); `notificationVisible` и `notificationsScope` проверяют `user_id` раньше ролей и филиалов. Для `user_id IS NULL`: админ видит всё; остальные — `admin_only = false` и `branch_id IS NULL` или филиал из `user_branches`. Админские роуты удаления тоже не трогают чужие личные события
- **Доставка**: запись в БД → `cache.publish('whatido:notifications', row)` → SSE `GET /api/notifications/stream` (клиенты фильтруются по `notificationVisible`, личные события идут тем же каналом). Redis недоступен — работает in-memory pub/sub
- **Личные события**: `pushNotification({ ..., userId })` — единственный способ отправить уведомление конкретному пользователю; сейчас так доставляются напоминания календаря (`calendar.reminder`)
- **Очистка**: `purgeOldNotifications()` при старте и раз в час по `notify_retention_days`; чтения удаляются каскадом
- **Новое событие добавляется вместе с**: записью в `NOTIFY_TYPES`, строками `INSERT INTO settings` в `db/init.sql` + `db/migration.sql`, вызовом `pushNotification`/`notifyEntry` в точке события и парой `icon` из Lucide
- **Аудит**: удаление/очистка уведомлений логируется (`notifications.delete`, `notifications.clear`)

### 3d. Отчёты о занятии и проверка по шаблону (`server.js`, `worker.js`, `public/`)
- **Права**: просматривать отчёты (список, карточка, история версий) может любой пользователь с доступом к филиалу группы; редактировать, удалять, восстанавливать версии и возвращать оригинал — только автор (`lesson_reports.author_id`) или `admin`. Проверка живёт в `lib/lesson-reports.js` (`lessonReportEditable` / `lessonReportWriteBlocked`) и вызывается во всех мутационных роутах: внутренние `PUT`/`DELETE`/`versions/:versionId/restore`/`ai/revert` и `apiV1` `PUT`/`DELETE`. `author_id IS NULL` (автор удалён) — только admin. Фронт скрывает кнопки по `canManageLesson()` (`public/js/lessons.js`) и `canManageLessonReport()` (`public/admin.js`), а модалка для чужого отчёта открывается в режиме просмотра (поля disabled, «Сохранить» скрыта)
- **Таблицы**: `lesson_reports` (+ `text_original`, `text_ai`, `ai_status`, `ai_checked_at`, `ai_error`) и `lesson_report_versions` (история версий: `text`, `source` = `manual` | `ai` | `restore`). Схема — в `db/init.sql`, `db/migration.sql` и `ensureLessonReportsTable()`
- **Настройки**: `lesson_ai_enabled` (`'true'` / `'false'` — общий выклюжатель) и `lesson_ai_prompt` (промпт редактора сообщений тьютора + правила, пример вставляется в `db/init.sql`, `db/migration.sql` и в `LESSON_AI_DEFAULT_PROMPT` в `server.js`). Раздел в UI — `sec-lesson-ai` на `public/settings.html` Лимит промпта в `PUT /api/settings` — 8000 символов
- **Начало фразы зависит от номера темы**: `lesson_reports.topic` — свободный текст, номер вида `N/M` тьютор пишет в конце строки (`Photoshop 3/5`). Позицию разбирает **воркер**, а не модель: `lessonTopicPosition()` в `worker.js` возвращает `{ kind, n, total, label }` (`kind` = `first` | `middle` | `last`; `N = M` проверяется раньше `N = 1`, поэтому `1/1` — это `last`) и добавляет в контекст готовую строку `Позиция темы: <label>` (например `последнее занятие модуля (2 из 2)`). Модель только выбирает формулировку по этой строке. Проверено на локальной модели: без явной подсказки `2/2` читается как «продолжали» вместо «завершили», поэтому полагаться на разбор номера моделью нельзя
- **Хелпер экспортируется** в `module.exports` `worker.js` ради юнит-проверок: `N > M`, `M = 0`, пустая тема → `null`, строка `Позиция темы` не добавляется, и промпт требует нейтрального начала фразы
- **Смена шаблона промпта — это четыре правки, а не три**: новое значение в `LESSON_AI_DEFAULT_PROMPT` (`server.js`), `db/init.sql`, `db/migration.sql` (там же `INSERT` для свежих БД) и **обязательно** `UPDATE settings SET value = '<новый>' WHERE key = 'lesson_ai_prompt' AND value IN ('<старый дефолт>')` в `db/migration.sql` — без него правка в SQL-файлах действует только на свежие установки, а у всех, кто уже пользовался разделом `sec-lesson-ai`, в `settings` останется старый промпт (см. «Сид настроек» в разделе 2). Все три текстовые копии должны быть побайтово идентичны `LESSON_AI_DEFAULT_PROMPT`
- **Флаг из UI**: чекбокс `#lessonAiCheck` в модалке `#lessonModal` — включён при создании, выключен при редактировании (`resetLessonModalFields` / `fillLessonModalFromReport`). Уходит в теле как `ai_check`
- **Роут не ждёт модель**: `POST`/`PUT /api/lesson-reports` при `ai_check: true` сохраняют отчёт как есть и ставят `ai_status = 'pending'`, затем `wakeLessonAiWorker()`. Ответ возвращается сразу — не блокируйте HTTP-запрос вызовом модели
- **Воркер**: `createLessonReportChecker` в `worker.js` забирает `pending` через `FOR UPDATE OF lr SKIP LOCKED`, шлёт в модель текст + контекст (группа, дата, время, тема, позиция темы), результат: без изменений → `skipped`, переписан → `done` (новый текст в `text` и `text_ai`), сбой → до 3 попыток, затем `error`
- **Доставка результата**: `onDone` в `server.js` пишет версию (`saveLessonReportVersion`), аудит с diff (`lesson_report.ai.format`), уведомление `lesson.ai.formatted` и SSE `lesson_report_status` на `EVENTS_CHANNEL`
- **История версий**: `GET /api/lesson-reports/:id/versions`, восстановление — `POST /api/lesson-reports/:id/versions/:versionId/restore`, откат к тексту тьютора — `POST /api/lesson-reports/:id/ai/revert`. Хранится последние `LESSON_AI_VERSION_LIMIT` версий на отчёт
- **Хуки фронтенда**: `openLessonVersions(id)` и `restoreLessonVersion(...)` живут в `public/admin.js` (модалка доступна с журнала, отчётов и дашборда), список и бейджи статусов — в `public/js/lessons.js`

### 3e. Дата, время и часовой пояс (`server.js`, `public/js/datetime.js`)
- **Настройки**: `timezone` (IANA, валидируется через `validTimezone`) и `time_format` (`'24h'` | `'12h'`). Сид — в `db/init.sql` + `db/migration.sql`. `DEFAULT_TIMEZONE` берётся из `process.env.TZ`, иначе `Europe/Moscow`
- **Единая точка**: `public/js/datetime.js` подключается на **каждой** странице (`public/*.html`) перед `admin.js`/`js/*.js`, включая публичные `share.html`, `report.html`, `index.html`. Инициализация — `await initDateTime()` (грузят `timezone`/`time_format` из `GET /api/public-settings`). На админ-страницах вызов встроен в `checkAuth()` в `admin.js`
- **Запрещено** в `public/`: прямые `toLocaleString`/`toLocaleDateString`/`toLocaleTimeString`, `new Date().getFullYear()` и `new Date().toISOString().slice(0,10)` для показа/вычисления дат. Только хелперы `datetime.js`
- **Три семейства данных — не путать**:
  - *instant* (`TIMESTAMPTZ`, ISO c `Z`) → `fmtFull` / `fmtDateTime` / `fmtDateFull` / `fmtDayMonth` / `fmtDateShort` / `fmtDateLong` / `fmtTimeOnly`. Зона применяется
  - *чистая DATE-строка* `'YYYY-MM-DD'` (`lesson_date`, `taken_at`, `date_from`) → `fmtDateOnlyIso` / `fmtShortIso` / `fmtDayMonthIso` / `fmtDateOnlyLongIso`. **Без `Date()`** — иначе `new Date('YYYY-MM-DD')` (UTC-полночь) сдвинет дату на день назад
  - *чистая TIME-строка* `'HH:MM(:SS)'` (`lesson_time`, `time_start`/`time_end`) → `fmtHmStr`. Учитывает 12h/24h, зону не применяет
- **Текущие значения**: `todayIso()`, `nowHm()` (всегда 24h — для `<input type="time">`), `nowYear()`, `todayDow()`, `isoAddDays(iso, n)` (арифметика по ISO без зоны)
- **Границы дней в SQL**: `TIMESTAMPTZ`-колонки фильтруются **только** через `tzDayStart`/`tzDayEnd` + `bindTz` (плейсхолдер `$TZ$` → `$N`, зона добавляется в `params` последней). Прямой `$n::date` по `created_at` считает дни в UTC (у контейнера `TimeZone=UTC`) и молча ломает границы — такого кода быть не должно. `DATE`-колонки (`lr.lesson_date`) сравниваются напрямую, зона не нужна
- **`now()` по зоне**: `tzWall()` для «сейчас» и для `day_of_week`/расписания. Хардкод `'Europe/Moscow'` в SQL запрещён
- **`bindTz` добавляет параметр только если в SQL есть `$TZ$`**: иначе Postgres отвечает `bind message supplies 1 parameters, but prepared statement requires 0`, а без global error handler запрос **висит вечно** (страница остаётся «Загрузка...»). Поэтому запрос с фильтрами дат работает, а без них — падает: проверяй оба варианта. Регрессия закрыта в `api.smoketest.js`
- **`TZ` в compose** (`docker-compose.yml`, 5 мест) — только фолбэк для `DEFAULT_TIMEZONE`; фактическая зона берётся из настройки
- **Конвертация `datetime-local` → ISO**: не определяйте смещение часового пояса парсингом строки `timeZoneName` из `Intl.DateTimeFormat` — формат строки нестабилен в разных окружениях и при несовпадении возвращает `0`, что сдвигает сохранённое время на смещение зоны (например +3 часа для Europe/Moscow). Вычисляйте смещение надёжно: форматируйте момент в зоне `DateTime.tz`, соберите локальные компоненты (год/месяц/день/час/минуту/секунду), создайте из них `Date` как UTC, и разница между реальным UTC и этим «UTC-подобным» временем даёт точное смещение в минутах. Применяйте смещение при обратном преобразовании (`inputToIso`), чтобы сохраняемое в БД время совпадало с введённым пользователем.

### 3f. Внешний API и API-ключи (`server.js`, `public/apikeys.html`, `public/js/apikeys.js`)
- **Два независимых способа аутентификации**: сессии (`X-Auth-Token` → `requireAuth`) и API-ключи (`X-Api-Key` или `Authorization: Bearer` → `requireApiKey`). Это **разные** middleware: не смешивайте их, иначе поедет контракт из `api.smoketest.js`. `requireApiKey` обслуживает **только** `/api/v1/*`
- **Таблица**: `api_keys` (`user_id`, `name`, `prefix`, `key_hash`, `scopes TEXT[]`, `branch_ids INT[]`, `rate_limit_per_min`, `last_used_at/ip`, `expires_at`, `revoked_at`). DDL — в `db/init.sql`, `db/migration.sql` **и** `ensureApiKeysTable()` (`server.js`), вызывается из `ensureUsersAndFirstAdmin()`
- **Ключ не хранится**: в БД лежит только `sha256(ключ)` в `key_hash` + первые 12 символов в `prefix` для отображения. Секрет возвращается **один раз** при `POST /api/api-keys` и `POST /api/api-keys/:id/rotate` — восстановить его нельзя, только выпустить новый. Формат `wsk_<64 hex>`
- **Поиск ключа** — по хешу (`key_hash` UNIQUE), не по префиксу; сравнение строк не TimingSafe, поэтому и не делается: вход идёт через индекс по хешу
- **Права (`scopes`)**: `read` и `write`. Весь `/api/v1/*` требует `read` (в `apiV1.use`), мутации дополнительно проходят `apiWrite('write')` — без `write` ключ читает, но получает 403 на записи
- **Филиалы ключа сужают, но не расширяют права**: `apiKeyUser()` пересекает `branch_ids` ключа с филиалами владельца и **понижает роль до `tutor`**, даже если владелец — админ. Ключ не может стать шире возможностей того, кто его выдал
- **Кэш**: `apikey:<sha256>` в Redis, TTL `SESSION_CACHE_TTL_MS` (30 с). Любая мутация ключа, а также смена роли/активности/филиалов пользователя (`PUT`/`DELETE /api/users/:id`) обязана звать `invalidateApiKeys()` — иначе отозванный ключ продолжит работать до истечения кэша
- **`last_used_at` троттлится** маркером `apikey:touch:<id>` (5 мин), а не пишется на каждый запрос
- **Rate limit**: отдельный `apiKeyLimiter` на `cache.rateLimitStore('apikey', 60s)`; лимит — функция от `rate_limit_per_min` ключа (по умолчанию `API_KEY_DEFAULT_RPM` = 120). Ключ счёта — `k<id>` по `keyGenerator`, для неавторизованных — `ip` через `ipKeyGenerator(ipOf(req))` (обязателен, иначе IPv6-клиенты обходят лимит)
- **Подбор ключа** считается через `recordFailure(req, 'apikey-bruteforce', 30, BAN_TTL_MS)`; метка причины есть в `BAN_REASON_LABELS`
- **CRUD ключей** (`/api/api-keys`, `/meta`, `/:id`, `/:id/rotate`) — под `requireAuth, requireAdmin`. Не-admin видит и правит только свои ключи. Валидация: `reqStr` для имени, `normalizeApiScopes`, `apiKeyRateValue` (1..10000), `apiKeyExpiry`, `apiKeyAllowedBranches` (возвращает `null` при чужом/несуществующем филиале)
- **Формат ответов `/api/v1`**: списки возвращают единый конверт `{ items, total, limit, offset }` (`apiList`) — в отличие от внутреннего API, где формы ответа разные (`{entries,total}`, `{modules,total}`, голый массив). Не смешивайте с внутренними хелперами
- **Мутации через API** аудитятся через `apiAudit()` — он добавляет `via_api_key: <id>` в `audit_log.target`, поэтому в аудите видно, каким ключом сделано изменение. После мутаций обязательны `invalidateEntries()` / `invalidateLessonReports()` / `invalidateStudents()` / `invalidateStats()` + `broadcastEntryChanged()`, иначе фронтенд не обновится
- **`DELETE /api/v1/entries/:id` — мягкое удаление** (`deleted_at`), как и во внутреннем API; физическое удаление живёт только в корзине
- **Управление воркерами на `apiV1`** (`POST /ai/wake`, `/photo-jobs/wake`, `/ai/requeue-failed`, `/photo-jobs/requeue-failed`, `/entries/:id/ai/recheck`) — все под `apiWrite('write')`, аудит через `apiAudit()` с префиксом `api.`. `wake` — только пинок `worker.notify()`, он **не гарантирует немедленную обработку**: воркер берёт задачи из БД через `FOR UPDATE SKIP LOCKED` и просыпается по своему backoff-циклу, поэтому `wake` — оптимизация, а не условие работы
- **Массовые операции на `apiV1` обязаны учитывать филиалы ключа.** Внутренние `POST /api/ai/requeue-failed` и `/api/photo-jobs/requeue-failed` делают `UPDATE ... WHERE status='error'` по всей таблице — для `apiV1` такой код ломает правило «ключ не шире выдавшего». Фильтр строится хелпером `apiBranchClause(user, expr, params)` (`server.js`): возвращает пустую строку для admin'а, `AND FALSE` при пустом списке филиалов и `AND <expr> = ANY($N::int[])` иначе. Выражение для записей — `(SELECT g.branch_id FROM groups g WHERE g.id = e.group_id)`, для фото-джобов — через `photo_jobs → entries → groups`. Не переносите внутренний `UPDATE` в `apiV1` без этого фильтра
- **Воркер отчётов о занятии не имеет `wake`-эндпоинта ни во внутреннем API, ни в `apiV1`** — он будится неявно через `wakeLessonAiWorker()` из `POST`/`PUT /lesson-reports`, когда `ai_check === true` (строго boolean; строка `"true"` не срабатывает) и `lesson_ai_enabled` ≠ `'false'`
- **`api_keys` НЕ входит в бэкап** (как `sessions`), а `POST /api/restore` делает `DELETE FROM api_keys` — после восстановления все внешние ключи мертвы, их надо выпустить заново

### 3g. Чат тьютор ↔ админ (`server.js`, `public/chat.html`, `public/js/chat.js`)
- **Модель — личные диалоги 1:1**, не общая комната: один тред на тьютора (`chat_threads.tutor_id UNIQUE`). Тьютор видит и пишет только свой тред, админ видит все треды и может писать каждому. Тред создаётся лениво: тьютор — первым сообщением или `POST /api/chat/threads` без тела, админ — с `{ user_id }`
- **Таблицы**: `chat_threads` (`tutor_unread`/`admin_unread` — счётчики прочитанного по ролям, `last_message_text` — превью для списка, `deleted_at` — скрыт админом, `purge_at` — плановое удаление), `chat_messages`, `chat_attachments`. Схема — в `db/init.sql`, `db/migration.sql` и `ensureChatTables()`
- **Скрытие и удаление диалога админом** (маршруты под `requireAuth, requireAdmin, chatLimiter`, аудит `chat.thread.hide` / `chat.thread.restore` / `chat.thread.unschedule` / `chat.thread.schedule`):
  - `DELETE /api/chat/threads/:id` — скрывает: `deleted_at = now()`, `purge_at = now() + trash_purge_days` (TTL берётся из общей настройки корзины, `trashPurgeDays()`). Повторное скрытие — 400
  - `PUT /api/chat/threads/:id/restore` — снимает `deleted_at` и `purge_at`; если не скрыт — 400
  - `PUT /api/chat/threads/:id/unschedule` — снимает `purge_at`, оставляя диалог скрытым («корзина без удаления»)
  - `DELETE /api/chat/threads/:id/permanent` — планирует физическое удаление (`purge_at = now() + trash_purge_days`); выполняет `purgeScheduledDeletions()` через `hardDeleteChatThread()` (каскад `chat_messages` → `chat_attachments` + `safeUnlink` по `path`)
  - **Скрытый тред не исчезает у тьютора**: фильтр `deleted_at IS NULL` действует только в админской ветке `GET /api/chat/threads`, тьюторская ветка не фильтруется. Сообщения скрытого треда читаются через `chatThreadFor()` как обычно
  - **Авто-восстановление**: сообщение от тьютора снимает `deleted_at`/`purge_at` в том же `UPDATE chat_threads` при отправке (`CASE WHEN $5::boolean THEN NULL ...`, `byTutor` = `req.user.role !== 'admin'`) и публикует `thread_update`. Иначе переписка тьютора осталась бы невидимой для админа
  - **Ответ `GET /api/chat/threads`** дополнительно отдаёт `hidden` (число скрытых, только для админа в обычном режиме) и `hidden_mode` (был ли запрошен `?deleted=1`)
  - `chatUnread()` для админа суммирует только `deleted_at IS NULL` — скрытые не мозолят бейдж `#sidebarChatBadge`
- **UI скрытия** в `#chatSide`: кнопка `#chatHiddenBtn` (переключает `chatHiddenMode` в `public/js/chat.js`) с бейджем `#chatHiddenCount` и подсказкой `#chatHiddenHint`; в карточке треда кнопки `data-thread-hide` / `data-thread-restore` / `data-thread-purge` (обёртка `chat-thread-acts`, кнопки `chat-thread-act`, опасная `chat-thread-act-danger`, иконки `archive` / `archive-restore` / `trash-2`). Обработчики висят на делегировании в `initChatPage()` и **обязаны** идти раньше ветки `closest('[data-thread]')` с `stopPropagation()` — иначе клик по действию выберет тред
- **Правка и удаление сообщений**: `chat_messages.edited_at` / `deleted_at`. Маршруты `PUT`/`DELETE /api/chat/threads/:id/messages/:messageId` под `requireAuth, chatLimiter`, доступ через `chatMessageFor()` (сначала `chatThreadFor`, затем проверка, что сообщение принадлежит этому треду). Править может **только автор** (403 для админа на чужом сообщении), удалять — автор **или** админ (модерация). Обе операции работают по `deleted_at IS NULL`: правка удалённого — 400, повторное удаление — 404
- **Удаление мягкое**: тело затирается (`body = ''`), вложения удаляются каскадом из БД, файлы — через `safeUnlink` по `chat_attachments.path` (до или после коммита, `safeUnlink` идемпотентен). В ответе `GET /messages` удалённое сообщение отдаётся с `deleted_at`, пустым `body` и `files: []` — фронтенд рисует «Сообщение удалено»
- **Превью треда после правки/удаления** пересчитывает `refreshChatThreadPreview()`: берётся последнее неудалённое сообщение, `last_message_text` = текст или `Вложение: <имя>`, при отсутствии сообщений — `NULL`. Счётчик непрочитанных уменьшается на 1 у той стороны, которой принадлежало удалённое сообщение (`GREATEST(col - 1, 0)`)
- **SSE-типы**: имя события не зашито — `publishChat({ type: 'message' | 'message_update' | 'message_delete' | 'thread_update', thread_id, tutor_id, message, preview, deleted_at })`, а список типов валидируется через `CHAT_EVENTS` в обработчике `cache.on(CHAT_CHANNEL)`. Новый тип обязан быть добавлен и в `CHAT_EVENTS`, и в `connectChatStream()` в `public/admin.js`. Для `message_update` / `message_delete` колбэки — `onChatMessageUpdate` / `onChatMessageDelete` из `public/js/chat.js`, для `thread_update` — `onChatThreadUpdate`; новые сообщения по-прежнему идут событием `message`. Если в payload нет `tutor_id` (как у фонового purge), обработчик сам резолвит его через `chatThreadTutor()` — иначе `chatVisible()` не пропустит событие
- **Аудит**: `chat.message.create`, `chat.message.update` (с `textDiff` в `changes[].diff`, как у отчётов о занятии) и `chat.message.delete` (без текста удалённого сообщения)
- **`normalizeRestoreData` обязан сохранять `edited_at`/`deleted_at`**, и restore-INSERT — тоже: без этого удалённые сообщения после восстановления вернутся как живые со своим текстом
- **Отдельный SSE-канал `whatido:chat`**, эндпоинт `GET /api/chat/stream` — **не** общая лента `notifications`. Причина: `notifications` широковещательная (видимость только через `admin_only` + `branch_id`), личная переписка попала бы туда и стала видна посторонним тьюторам. Живой чат держит свой счётчик `setChatUnread()` и бейдж `#sidebarChatBadge`
- **Файлы вложений** — отдельный multer `chatFilesUpload` с allowlist `CHAT_ALLOWED_EXT` (изображения, документы, архивы). Нельзя переиспользовать `adminUpload`: в нём `.html`/`.htm` явно разрешены поверх `BLOCKED_EXT` — для чата это лишняя поверхность. Правило: расширение проверяется по белому списку, а не «не заблокировано»
- **Отдача вложений** — `GET /api/chat/files/:token` под `fileLimiter` + `loadUserByToken`, доступ проверяется `chatVisible(user, tutor_id)`: админ или владелец треда, иначе 403. Изображения отдаются inline (`?thumb=1` — WebP-миниатюра), видео — `?play=1` с `Accept-Ranges`, остальное — attachment. Файл **не** должен попадать в `express.static` или в `api/files/:token` (там доступ только по токену, без проверки участника треда)
- **Вставка из буфера обмена (Ctrl+V)** — обработчик `paste` в `public/js/chat.js`, образец в `js/index.js`. Файл нормализуется через `chatPasteFileName()` (безымянные скриншоты получают имя по `todayIso()`/`nowHm()`), проверяется тем же allowlist и лимитами, что и сервер
- **Очистка**: `purgeOldChat()` по настройке `chat_retention_days` (по умолчанию 365), при старте и раз в сутки. Файлы вложений удаляются через `safeUnlink`, пустые треды — `DELETE ... WHERE NOT EXISTS`
- **`sweepOrphanedUploads()` обязан включать `chat_attachments.path`** — без этого вложения чата снесутся как «сироты»
- **Бэкап**: `chat_threads`/`chat_messages`/`chat_attachments` входят в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, нормализуются в `normalizeRestoreData` и вставляются в restore с проверкой FK

### 3h. Персональные настройки и промпт отзыва (`server.js`, `worker.js`, `public/feedback.html`, `public/js/feedback.js`)

- **Таблица `user_settings`** (`user_id`, `key`, `value`, `updated_at`, `PK(user_id, key)`, FK на `users` с `ON DELETE CASCADE`) — персональные настройки пользователя. Схема в трёх местах: `db/init.sql`, `db/migration.sql` и `ensureUserTables()` в `server.js`
- **Эндпоинты `GET`/`PUT /api/user-settings`** под `requireAuth` — это **не** admin-only `PUT /api/settings`, глобальную таблицу `settings` они не трогают. Allowlist ключей: `feedback_prompt` (≤15000 символов), `feedback_profile` (≤100) и `feedback_models` (≤16000, структурная валидация); неизвестный ключ — 400; пустое значение удаляет строку (семантика «как в системе»). Аудит `user_settings.update`
- **Личные модели (`feedback_models`)**: JSON-массив `{ id, name, base_url, model, api_key, max_tokens }` в `user_settings`, до 10 штук; валидация — `normalizeFeedbackModels()` в `server.js` (id `^[\w-]+$` ≤40 и без дублей, name 1–64, model 1–100, base_url только http/https ≤300, api_key ≤256, max_tokens 16–131072 или null), ошибка — 400. UI — блок «Мои модели» в `#fbPromptModal` (`#fbModelsList` + форма `#fbModelEdit`), правки сохраняются вместе с «Сохранить» в `savePromptSettings()`. Селекты `#fbModel` и `#fbDefaultModel` заполняются **по роли** (`isAdmin()` из `public/admin.js`; `loadAiProfiles()` вызывается после `await checkAuth()`, так что `currentUser` уже готов). **Админу видны все модели**: optgroup «Мои модели», затем «Системные» (нативная + `d.profiles`) — как было раньше. **Не-админу видны только нативная модель и его собственные модели** (опция `native` + optgroup «Мои модели»), системные `ai_profiles` не предлагаются — ровно как `#aiModelSelect` в `shorts.js`. Обе ветки собираются из хелперов `nativeOption()`/`myModelsOptgroup()`, порядок для админа сохранён прежним. `#fbDefaultModel` не строится отдельно: `fillDefaultModelOptions()` копирует `innerHTML` из `#fbModel` и добавляет ведущую пустую опцию. Личные модели читаются из `myModels` (`parseMyModels()` из `GET /api/user-settings` → `feedback_models`), нативная подпись — из `d.native.model`. Значение по умолчанию клампится: `sel.value = ... aiActive ... : 'native'`, иначе пришедший с сервера `active`-id системного профиля молча обнулил бы селект тьютора, и в отзыв ушёл бы `ai_profile: null`. Сохранённое значение, которого больше нет в списке, всё равно показывается опцией «<id> (недоступна)» — резолв профиля на сервере системные `ai_profiles` по-прежнему поддерживает, терять значение нельзя. `resetForm()` тоже сверяется с `[...ms.options]`, а не с `aiActive` напрямую. Резолв в feedback-воркере: `resolveActiveProfile(profileId, authorId)` → личные модели автора (`getPersonalModels` по `feedbacks.author_id`) → системные `ai_profiles` → активная → native. Синхронный `POST /api/shorts/ai-correct` резолвит профиль сам через `resolveUserAiProfile(profileId, req.user.id)` (`server.js`) — личные модели пользователя, иначе системные, иначе 400 «Профиль ИИ не найден»; `aiComplete()` принимает и личный профиль как есть, ему хватает `base_url`/`model`/`api_key`/`max_tokens`
- **Наполнение селектов — только `GET /api/ai/profiles/options`** (`requireAuth`, отдаёт `active`, `native{id,name,model}` и `profiles[{id,name,model}]` **без** `base_url`/`api_key`). `GET /api/ai/profiles` остаётся `requireAdmin` (в нём есть `api_key`) — на него тьютор получает 403, и раньше `loadAiProfiles()` молча оставлял селекты пустыми: `savePromptSettings()` отправлял `feedback_profile: ''`, сервер удалял строку в `user_settings`, и выбор модели «не сохранялся в БД». `public/js/feedback.js` (`loadAiProfiles()`) берёт этот эндпоинт ради подписи нативной модели (`d.native.model`), `active` и — **только у админа** — списка `d.profiles`; `public/js/shorts.js` (`openShortsAi()` + `loadShortsAiModels()`) устроен так же, по той же ролевой ветке `isAdmin()`, но собирает опции хелперами `shortsAiNativeOption()`/`shortsAiOptgroup()` и печатает модели как `название — модель` (в `feedback.js` — только `название`). Серверный резолв системные `ai_profiles` поддерживает в обоих случаях, UI их тьютору не предлагает
- **Сохранённое значение не должно теряться**: в `openPromptModal()` → `fillDefaultModelOptions()` значение из `user_settings`, отсутствующее в опциях (удалённый/переименованный профиль), добавляется как опция «… (недоступна)» — без неё `dst.value = X` молча обнулялся, и следующее сохранение стирало `feedback_profile`. После добавления/удаления личной модели в модалке селекты пересобираются (`refreshModelSelects()`), иначе новая модель недоступна как «Модель по умолчанию» до перезагрузки страницы
- **Второй UI тех же персональных настроек — вкладки «ИИ и модели» / «Промпты» на `public/profile.html`** (`public/js/profile.js`). Он работает с теми же ключами `user_settings`, но **сохраняет их двумя независимыми запросами**: вкладка ИИ шлёт `feedback_profile` + `feedback_models`, вкладка промптов — `feedback_prompt` + `feedback_prompts` (сервер зеркалирует активный шаблон в `feedback_prompt` сам, поэтому `feedback_prompt` в промпт-сохранении можно не дублировать лишний раз). Из-за этого **не переносите на вкладку промптов проверку «список моделей не загружен»**, которая раньше жила в общем `savePromptSettings()`: она блокировала сохранение промпта при недоступном `/api/ai/profiles/options`. Активная вкладка живёт в хеше (`#ai`, `#prompts`, `activateTab()`), несохранённые изменения помечаются точкой на кнопке вкладки (`.sp-tab.dirty`) и подтверждаются в `beforeunload`, сохранение — `Ctrl/Cmd+S` на активной вкладке. `ensureSettings()` грузит `GET /api/user-settings` **один раз на страницу**: повторный фетч при каждом переходе на вкладку затирал бы несохранённые правки. Сохранённый `feedback_profile` подставляется в `#pfDefaultModel` только на первой загрузке вкладки (`aiLoaded`) — иначе переход туда-обратно сбрасывал бы выбор пользователя
- **Цепочка промпта отзыва** (`resolveFeedbackPrompt` в `worker.js`): персональный `user_settings.feedback_prompt` по `feedbacks.author_id` → глобальный `feedback_ai_prompt` → `FEEDBACK_AI_DEFAULT_PROMPT`. Шаблон индивидуален для каждого пользователя и применяется ко всем отзывам, которые он авторит
- **Несколько шаблонов**: `user_settings.feedback_prompts` — JSON `{active, items:[{id,name,text}]}` (≤20 шаблонов, текст ≤15000, название 1–100, id `^[\w-]+$`; валидация `normalizePromptTemplates()` в `server.js`, лимит ключа 320000). **Активный шаблон зеркалируется в `feedback_prompt`**: `PUT /api/user-settings`, разобрав все ключи, перезаписывает `feedback_prompt` текстом активного шаблона (пустой список → удаление строки). Поэтому цепочка `resolveFeedbackPrompt` и её описание выше не меняются — воркер читает только `feedback_prompt`. UI — строка `.fb-tpl-row` над `#fbPromptText` в `#fbPromptModal` (`public/feedback.html`): селект `#fbPromptTpl`, поле имени `#fbPromptTplName`, кнопки `#fbPromptTplAdd` / `#fbPromptTplDel` (блокируется при одном шаблоне). Логика — `parsePromptTemplates()` / `renderPromptTemplates()` / `promptTextSync()` / `addPromptTemplate()` / `deletePromptTemplate()` в `public/js/feedback.js`: старый единственный `feedback_prompt` при первом открытии превращается в шаблон `tpl-legacy` только в памяти, на сервер ничего не пишется до «Сохранить». Лимит 20 шаблонов продублирован на фронте в `addPromptTemplate()`
- **Ключи подстановки**: `{group}`, `{date}`, `{resident}`, `{topic}`, `{past_review}`, `{shorts}`, `{context}`, `{text}`. Если шаблон содержит хотя бы один из них — значения подставляются по ключам и блок `КОНТЕКСТ:` в конец **не** добавляется; без ключей — добавляется (поведение до появления ключей). Набор ключей продублирован в четырёх местах: `worker.js` (regex + карта `keys`), `public/feedback.html` (`#fbPromptModal`, список с описаниями), `public/profile.html` (`#pfPromptKeys`, список с описаниями) и здесь — при изменении набора править все четыре
- **UI**: шестерёнка `#fbPromptBtn` в шапке `#feedbackModal`, модалка `#fbPromptModal` («Модель по умолчанию» → `feedback_profile`, шаблон → `feedback_prompt`, описание ключей, счётчик 15000, «Сбросить» очищает оба поля). Клик по ключу в `#fbPromptKeys` вставляет `{key}` в `#fbPromptText` по позиции курсора (делегирование в `public/js/feedback.js` рядом с `updatePromptCount()`). Персональная модель применяется в `resetForm()` к `#fbModel`, пустое значение = активная модель системы. Селект `#fbModel` отправляется как `ai_profile` и при создании, и при редактировании; `PUT /api/feedbacks/:id` сохраняет его (раньше терял), а при редактировании `loadFeedback()` подставляет модель из записи
- **Учёт запуска ИИ**: колонки `feedbacks.ai_prompt` (итоговый system-промпт после подстановки ключей), `ai_model` (имя модели, реально вызванной через `callModel`), `ai_duration_ms` (время ответа). Пишет их `finish()` воркера; схема — в `db/init.sql`, `db/migration.sql`, `ensureFeedbacksTable()`, SELECT `GET /api/feedbacks` и restore-INSERT
- **Кнопка «ИИ-запрос»** на карточке отзыва (`data-aiinfo` + поповер `.fb-ai-pop` в `public/js/feedback.js`): показывает статус, модель, время ответа, время проверки, ошибку и отправленный промпт. Появляется при `ai_status !== 'none'` или наличии `ai_prompt`; попадает в разметку `fbItemHtml()`, закрывается по клику вне/Escape
- **Карточки, переписанные ИИ, — read-only для всех, кроме автора и админа**: `fb-ai-made` на карточке = `ai_status === 'done'` (у `feedbacks` нет отдельной колонки с ИИ-текстом — воркер перезаписывает `text`). Для таких строк `fbItemHtml()` не рисует в `.lesson-actions` вообще ничего — **включая «ИИ-запрос»** — если текущий пользователь не админ, не автор (`f.author_id === currentUser.id`) и `author_id IS NOT NULL`. Проверка продублирована на сервере: `feedbackWritable()` / `feedbackWriteBlocked()` в `server.js` вызываются во всех мутационных роутах `PUT /api/feedbacks/:id`, `DELETE /api/feedbacks/:id`, `.../restore`, `.../permanent`, `.../sent`, `.../ai/retry` — 403 «Отзыв переписан ИИ: изменять его может только автор». Скрыть кнопки недостаточно: `GET /api/feedbacks` отдаёт `author_id`/`author_name`/`author_avatar` (`LEFT JOIN users`), поэтому правило обязано жить и в `server.js`. Автор, удалённый из БД, даёт `author_id = NULL` (`ON DELETE SET NULL`) — такие строки остаются доступны всем, иначе отзыв застрял бы навсегда
- **Вёрстка карточки отзыва** (`fbItemHtml()` + page-local стили `.fb-card-meta`/`.fb-card-group-row`/`.fb-card-foot` в `public/feedback.html`): порядок блоков сверху вниз — `.fb-card-meta` с одним бейджем `.lesson-badge` «Удалён» (только у удалённых, иначе строка была бы пустой и давала лишний `gap` в колоночном `.lesson-item`), `.fb-card-resident` (фото резидента + `.fb-card-info`), `.lesson-text`, `.fb-card-foot`, `.fb-ai-pop`. Отдельной строки под кнопки нет: `.lesson-actions` живёт **внутри первой строки** `.fb-card-group-row` (`.lesson-author` с названием группы слева, `.lesson-when` с датой прижата вправо, кнопки после неё), поэтому блок занимает по высоте одну строку с группой. В `.fb-card-group-row` обязателен `margin-left:0` для `.lesson-actions` — в `admin.css` у него уже есть `margin-left:auto`, вместе с auto--margin даты свободное место разъехалось бы и дата уехала в середину. В `.fb-card-foot` под текстом — `aiBadge()`, `.ai-badge.ai-badge-sent` и `.fb-author` (только для `fb-ai-made`), прижатый вправо; весь футер прижат к низу карточки через `margin-top:auto` (работает, потому что `.feedback-item` — grid-item в `.feedback-list`, а `.lesson-item` — flex-колонка), поэтому у карточек одной строки футеры на одном уровне. Ниже `.fb-card-group-row` в `.fb-card-info` идут отдельными строками `.lesson-group` (**резидент**) и `.lesson-topic`. `.fb-card-resident` рендерится **всегда** (раньше — только при `resident || topic`): иначе карточка осталась бы без фото и метаданных. Группа в `.lesson-author`, резидент в `.lesson-group` — разные сущности, не путать местами
- **Аудит запуска**: воркер пишет `feedback.ai.run` (id, status, attempt, model, profile, duration_ms, prompt ≤12000, input ≤6000, output ≤6000, changed, len_before/len_after) или `feedback.ai.error` (id, attempt, error ≤500, prompt, input) — `feedback.ai.generate` из `onFeedbackDone` удалён как дублирующий. `PUT /api/feedbacks/:id` пишет `feedback.update` (id, ai_check, ai_profile); `feedback.create` включает `ai_profile`
- **Бэкап**: `user_settings` входит в `BACKUP_TABLES`, дамп в `buildBackupArchive`, нормализацию в `normalizeRestoreData`, `DELETE` перед `DELETE FROM users` и `INSERT` после `users` в restore (с проверкой существования пользователя)
- **Дата посещения и работы за дату в модалке отзыва** (`#fbDate`, блоки `#fbResidentAtt` и `#fbWorksWrap` в `public/feedback.html`, `applyResidentContext()` в `public/js/feedback.js`): `GET /api/students/names-with-groups` дополнительно отдаёт `last_date` — дата последнего занятия ученика (`to_char(e.created_at AT TIME ZONE $TZ$, 'YYYY-MM-DD')`, через `bindTz`; колонки `lesson_date` у `entries` нет, посещение — это строка в журнале). При выборе резидента (`residentLastDates`) под полем показывается «Последнее занятие» со ссылкой `journal.html?student=<имя>&date=<дата>`; в режиме **создания** (нет `#fbId`) дата подставляется автоматически: если последнее занятие не старше недели — его дата, иначе `todayIso()`. Блок «Прикреплённые файлы» (`#fbWorksWrap`) тянет дату предыдущего отзыва из `GET /api/feedbacks/prev-date?resident=&before=&exclude=` (только отправленные, нормализованное сравнение имени как `normName`, строго `< before`, без кэша) и затем `GET /api/entries?student_name=<точное имя>&date_from=<день после предыдущего отзыва>&date_to=<дата>&limit=200`; если предыдущего отзыва нет — окно 30 дней (`FB_WORKS_FALLBACK_DAYS`). Рисуются **прикреплённые файлы записей** (`entry.files` из `project_files`, а не фото журнала): файлы каждой записи — **в одну строку** (`.fb-work-files { flex-wrap:nowrap; overflow-x:auto }`), картинки (`fbIsImageFile`) — миниатюра через `thumbSrc(${API}/api/files/<token>)` с лайтбоксом `data-img`, видео (`fbIsPlayableVideo`) — ссылка `?play=1`, остальное — ссылка на скачивание (`GET /api/files/:token` отдаёт не-изображения attachment). Описание записи (`.fb-work-text`) не видно постоянно — показывается поповером при наведении на карточку (`.fb-work:hover .fb-work-text`). В `feedback.js` хелперы `fbIsImageFile`/`fbIsPlayableVideo` локальные (журнал.js на странице не подключён). Показывается не более 4 записей (`FB_WORKS_MAX_ENTRIES`), остальные — счётчиком «…и ещё записей: N». `public/js/journal.js` при загрузке читает query-параметры `student` и `date` (валидируется `^\d{4}-\d{2}-\d{2}$`) и проставляет фильтры `#studentFilter`/`#dateFrom`/`#dateTo`

- **Загрузка картинок в модалке отзыва через ImgBB** (`public/js/imgbb.js`, `server.js`, `public/settings.html`, `public/js/settings.js`):
  - Независимый модуль `public/js/imgbb.js` инкапсулирует всю работу с сервисом загрузки картинок: `configure(url, key)` задаёт URL и ключ API, `upload(file)` / `uploadFromUrl(imageUrl, name)` загружают файл и возвращают `{ url, deleteUrl, size, name }`. Модуль не зависит от `feedback.js` — при смене сервиса достаточно переписать только `imgbb.js`, остальной код не меняется.
  - В модалке `feedbackModal` кнопка **«Картинка из работ»** стоит строго справа от тумблера «В промпт прошлый отзыв» (`#fbPastCheck`) в одной строке. При клике открывается модалка `fbImgbbModal` с сеткой миниатюр работ ученика из журнала (`GET /api/entries?student_name=...`), выбранная картинка загружается на ImgBB и в конец `#fbText` вставляется `Последня работа.` + ссылка на картинку.
  - URL и ключ хранятся в глобальных настройках `settings` (`feedback_imgbb_url`, `feedback_imgbb_key`), настраиваются в разделе «Сторонние сервисы» (`public/settings.html`, `#sec-external-services`) и отдаются через `GET /api/public-settings`. Валидация в `PUT /api/settings`: URL — http(s), ключ ≤ 256 символов, оба могут быть пустыми.
  - Бэкенд-прокси `POST /api/feedback/imgbb-upload` (`server.js`) принимает файл через `multer.memoryStorage()`, читает настройки из БД и загружает на ImgBB с серверной стороны (обходит CORS браузера). Ответ — `{ url, deleteUrl, size, name }` или ошибка с `detail`.
  - **Адрес в `feedback_imgbb_url` нормализуется** (`resolveImgbbEndpoint` в `lib/feedback-imgbb.js`): для не-imgbb-хостов пустой путь → `/api/1/upload`, путь, оканчивающийся на `/api`, → `+ /1/upload` (движок Chevereto: endpoint API v1, поле файла `source` + `action=upload`); для `api.imgbb.com` — `/1/upload` и поле `image`. Так что в настройках можно указывать и адрес сайта (`https://freeimage.host/`), и полный эндпоинт. Прямые ссылки возвращаются доменом сервиса (`freeimage.host` отвечает ссылками `https://iili.io/…` — это норма, короткий-домен документирован на их API-странице).
  - Сиды настроек: `db/init.sql` и `db/migration.sql` — `feedback_imgbb_url=''`, `feedback_imgbb_key=''` (`ON CONFLICT DO NOTHING`).
  - Публичный гостевой ключ сервиса (тот, что сервис сам показывает на своей странице `/api`, у freeimage.host — `6d207e02198a847aa98d0a2a901485a5`) даёт **анонимные guest-загрузки**: картинки не попадают в личный кабинет аккаунта, а гостевые аплоады сервис жёстко лимитирует/IP-банит (Chevereto error 103 «You have been forbidden», прокси отдаёт это как понятную ошибку через `friendlyApiError`). Чтобы загрузки были видны в ЛК и управлялись (альбомы/удаление), нужен **личный API-ключ** зарегистрированного аккаунта. Прямые ссылки сервиса приходят на его коротком домене (у freeimage.host — `iili.io`, задокументировано в их API-странице); форма `https://<главный домен>/<короткий id>` не работает (404).
  - Если нужно сменить сервис загрузки — достаточно переписать `public/js/imgbb.js`, остальной код не меняется.

- **История версий отзыва (`feedback_versions`)** — снапшоты полного текста пишет общий хелпер `saveFeedbackVersion(pool, feedbackId, text, source, userId, limit?)` из `lib/feedback-versions.js` (раньше у роутов `server.js` и ИИ-воркера в `worker.js` были две копии одной функции). Логика хелпера: пустой текст не пишется; **дедупликация — если текст совпадает с последней версией отзыва, вставки нет**; роллирующее удаление держит не больше `FEEDBACK_VERSIONS_LIMIT` = 15 последних версий на отзыв (до унификации лимит был 50 в двух местах). Список `GET /api/feedbacks/:id/versions` использует тот же `FEEDBACK_AI_VERSION_LIMIT` из `server.js`. Таблица входит в бэкап и restore.

### 3i. Заметки (`server.js`, `public/notes.html`, `public/js/notes.js`)
- **Таблица `user_notes`** (`id`, `user_id`, `title`, `note`, `tags`, `color`, `sort_order`, `created_at`, `updated_at`, `deleted_at`, `purge_at`) — личные заметки. Схема в трёх местах: `db/init.sql`, `db/migration.sql` и `ensureUserNotesTable()` в `server.js` (включая `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` для существующих БД)
- **Порядок карточек хранится в `user_notes.sort_order`** (`INT NOT NULL DEFAULT 0`). GET сортирует `ORDER BY sort_order ASC, updated_at DESC` (старые строки с нулём деградируют в сортировку по `updated_at`, поведение не меняется). Новая заметка получает `MIN(sort_order) - 1` своего пользователя, чтобы встать первой
- **Мягкое удаление и корзина** (все маршруты под `requireAuth`, доступ — **только владелец**, `findNote()` бросает `forbidden` на чужой заметке; админ тут не исключение, заметки всегда личные):
  - `DELETE /api/notes/:id` — `UPDATE … SET deleted_at = now(), purge_at = now() + (days || ' days')::interval … AND deleted_at IS NULL`, `days` = общий `trashPurgeDays()`. `!rowCount` → 404 `'Заметка не найдена или уже удалена'`. Аудит `note.delete`
  - `PUT /api/notes/:id/restore` — снимает `deleted_at`/`purge_at`, `!rowCount` → 404 `'Заметка не найдена или не удалена'`. Аудит `note.restore`
  - `DELETE /api/notes/:id/permanent` — `DELETE … AND deleted_at IS NOT NULL`. Аудит `note.permanent-delete`
  - `GET /api/notes?deleted=1` (`'1'`/`'true'`) переключает выборку на `deleted_at IS NOT NULL` / `IS NULL`. Пустое состояние корзины — «В корзине нет заметок»
  - **Остальные маршруты обязаны отсекать удалённое**: `PUT /api/notes/:id` → 400 `'Заметка удалена'`, `PUT /api/notes/reorder` → `AND deleted_at IS NULL` (иначе переупорядочивание из корзины откатывает транзакцию), `claimNext` в воркере заголовков → `AND deleted_at IS NULL` (иначе ИИ допишет заголовок заметке в корзине)
  - Физическая чистка — общая `purgeScheduledDeletions()` по `purge_at`; в общую корзину `GET /api/trash` заметки **не входят** (как `chat_threads` и `short_messages` — у них своя корзина на странице)
- **Reorder**: `PUT /api/notes/reorder` `{ ids: [...] }` под `requireAuth` — **регистрируется до `PUT /api/notes/:id`**, иначе `parseInt('reorder')` даст 400 вместо маршрута. Транзакция: позиция `i+1` пишется по каждому id; для не-admin — только `WHERE ... AND user_id = $3`, чужой id → откат + 404. Аудит `note.reorder`. `updated_at` reorder **не трогает**
- **Доступ**: `GET /api/notes` **всегда** отдаёт только свои заметки (`user_id = $1`), включая админа — в отличие от `user_notes`-подобных списков, где админ видит чужие. Мутации тоже ограничены владельцем через `findNote()`
- **UI**: тумблер `#notesDeleted` в `.notes-toolbar` (разметка `.toggle` как в `public/shorts.html`) переключает корзину. В корзине карточка получает класс `.note-card--deleted` и бейдж `.note-del-badge`, ручка перетаскивания и выбор цвета **не рендерятся** (порядок в корзине бессмыслен), кнопка «Новая заметка» (`#notesNewBtn`) скрывается, а кнопки карточки меняются на «Восстановить»/«Удалить навсегда» (`actionsHtml()`). Дату удаления показывает `fmtTs(n.deleted_at)` — это `TIMESTAMPTZ`, зона применяется через `datetime.fmtDateTime`
- **UI**: `public/notes.html` — сетка `.notes-list` (4 колонки, брейкпоинты 1200/900/640 — как у `.journal-cards`). Ручка перетаскивания — `.note-drag` (`⠿`, `draggable="true"`) в шапке карточки: карточка целиком намеренно **не** draggable, иначе нельзя выделять текст заметки мышью. Обработчики `dragstart`/`dragover`/`dragend`/`drop` висят на контейнере `#notesList` (`bindDrag()` в `public/js/notes.js`) и переживают перерисовку `innerHTML`
- **Сохранение порядка**: `persistNoteOrder()` сравнивает порядок id в DOM с `notes[]` (пустая серия — без запроса), шлёт `PUT /api/notes/reorder` и на успехе перестраивает `notes[]` по DOM, на ошибке — `renderNotes()` для отката визуала
- **Бэкап**: `user_notes` входит в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, `normalizeRestoreData` (пустые `title`/`tags`/`note` валидируются через `optText`, не `optStr` — тот бросает исключение на пустой строке), `DELETE` перед `DELETE FROM users` и `INSERT` с проверкой пользователя в restore

### 3j. Закладки (`server.js`, `public/bookmarks.html`, `public/js/bookmarks.js`)
- **Таблица `bookmarks`** (`id`, `title`, `url`, `description`, `photo_path`, `image_mode` = `logo` | `cover`, `open_new_tab`, `is_active`, `sort_order`, `created_at`, `updated_at`) — общие закладки-ссылки. Схема в трёх местах: `db/init.sql`, `db/migration.sql` и `ensureBookmarksTable()` в `server.js`, вызывается из `ensureUsersAndFirstAdmin()`
- **Доступ**: страница в общем сайдбаре (пункт `bookmarks`, настраивается через `public/sidebar.html` + `lib/sidebar.js`, дефолтный набор — `DEFAULT_ITEMS` в `lib/sidebar.js`), видна админу и тьюторам. `GET /api/bookmarks` под `requireAuth`: админ получает все, тьютор — только `is_active = true`; фильтр `?search=` по `title`/`description`/`url`. Все мутации (`POST`, `PUT`, `PUT /reorder`, `DELETE`, `POST`/`DELETE /photo`) — под `requireAdmin`
- **Картинка**: режим `logo` (квадратная миниатюра через `thumbSrc`) или `cover` (широкая) хранится в `image_mode`. Загрузка — вторым шагом после сохранения записи: `POST /api/bookmarks/:id/photo` (`upload.single('photo')`, `convertPhoto`, путь `/uploads/<name>`), `DELETE /api/bookmarks/:id/photo` чистит через `safeUnlink`
- **Порядок**: `sort_order`, `PUT /api/bookmarks/reorder` `{ ids }` регистрируется **до** `PUT /api/bookmarks/:id`; новая закладка получает `MIN(sort_order) - 1`. Перетаскивание — ручка `.bookmark-drag` (только админ), `persistBookmarkOrder()` в `public/js/bookmarks.js`. При загрузке список группируется по режиму картинки: сначала `image_mode = 'cover'`, затем `logo` (`sortByType()` в `loadBookmarks()`), внутри групп сохраняется `sort_order`
- **Скрытие**: `is_active` переключается через `PUT /api/bookmarks/:id`, карточка получает класс `.bookmark-hidden` и бейдж «Скрыта»
- **Ссылка**: валидируется `parseShareLinkUrl` (только `http(s)`, ≤500). При `open_new_tab` фронтенд ставит `target="_blank"` и `rel="noopener noreferrer"`
- **Бэкап**: `bookmarks` входит в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, нормализуется в `normalizeRestoreData` (путь картинки — через `optUploadPath`), `DELETE`/`INSERT` в restore. `sweepOrphanedUploads` обязан включать `bookmarks.photo_path`, иначе sweep снесёт картинку

### 3m. Дайджест (`server.js`, `lib/digest.js`, `lib/sidebar.js`, `public/digest.html`, `public/js/digest.js`)
- **Таблица `digests`** (`id`, `title`, `body`, `author_id` с `ON DELETE SET NULL`, `is_pinned`, `created_at`, `updated_at`) — важные сообщения, которые читают все авторизованные пользователи. Схема в трёх местах: `db/init.sql`, `db/migration.sql` и `ensureDigestTable(pool)` в `lib/digest.js`, вызывается из `ensureUsersAndFirstAdmin()` в `server.js`. Сид настройки `digest_enabled = 'true'`
- **Права доступа**:
  - Читать (`GET /api/digests`) — любой авторизованный пользователь (админ или тьютор)
  - Создавать (`POST /api/digests`) — любой авторизованный, автор записывается как текущий пользователь
  - Редактировать/удалять (`PUT`/`DELETE /api/digests/:id`) — только автор сообщения или администратор
  - Закреплять/откреплять (`PUT /api/digests/:id/pin`) — только администратор
- **Валидация**: заголовок ≤200 символов, текст ≤5000 символов (в `lib/digest.js`, `validateDigest`)
- **Сайдбар**: пункт `digest` (`lib/sidebar.js`, `DEFAULT_ITEMS`, иконка `newspaper`, `tutor_visible: true`), настраивается через `public/sidebar.html`. Отображается у админов и тьюторов
- **Дашборд**: на `public/dashboard.html` есть карточка «Дайджест» с последними 5 сообщениями (`loadDigest()` в `public/js/dashboard.js`, берёт из `GET /api/digests`)
- **Роуты** (валидация в `server.js`, логика в `lib/digest.js`):
  - `GET /api/digests` — `requireAuth`, возвращает `{ items }` (закреплённые сверху, потом по дате убыванию)
  - `POST /api/digests` — `requireAuth`, создаёт сообщение, аудит `digest.create`
  - `PUT /api/digests/:id` — `requireAuth`, редактирует автор или админ, аудит `digest.update`
  - `DELETE /api/digests/:id` — `requireAuth`, удаляет автор или админ, аудит `digest.delete`
  - `PUT /api/digests/:id/pin` — `requireAuth`, закрепляет только админ, аудит `digest.pin`
- **Новая страница**: `public/digest.html` — список карточек сообщений, модалка создания/редактирования, кнопка «Закрепить» только у админа, кнопки «Изменить/Удалить» у автора или админа
- **Файлы**: `lib/digest.js` (бизнес-логика), `public/digest.html` (страница), `public/js/digest.js` (логика фронт), `public/dashboard.html` + `public/js/dashboard.js` (карточка на дашборде)

### 3k. Photo-AI (`photo-ai/app.py`, `docker-compose.yml`)
- **Сервис**: `photo-ai` (FastAPI, Real-ESRGAN + GFPGAN/CodeFormer) — опциональный контейнер; кнопка «🤖 ИИ» в галерее групп ходит в `PHOTO_AI_URL`. Веса — в томе `photo-ai-models`, загруженные модели держит `ModelPool` (LRU-кэш `entries` + счётчик занятости `in_use`)
- **Каталог весов вынесен в `photo-ai/weights.py`** (`MODEL_WEIGHTS`/`FACE_WEIGHTS`/`FACEXLIB_WEIGHTS`, `file_ok`/`link_or_copy`/`download_weight`); `app.py` только добавляет к моделям callable `arch` через `ARCH_BUILDERS`. **Предзагрузка — отдельная стадия** `FROM python:3.10-slim AS weights` в `photo-ai/Dockerfile`: она копирует лишь `weights.py` + `fetch-weights.py` и не тянет torch, поэтому правки `app.py`/`vendor/` не инвалидируют 360-МБ слой с весами. Не возвращайте `import app` в `fetch-weights.py` — это снова привяжет скачивание к коду сервиса
- **Сборка не должна блокировать деплой приложения**: `docker compose up -d --build` собирает и `photo-ai`; для обновления приложения — `./scripts/build.sh` (сборка только app через buildx bake с `--allow=network.host`) или `./scripts/deploy.sh`. `docker compose down` перед сборкой останавливает сайт на всё время сборки
- **Простой**: `PHOTO_AI_IDLE_UNLOAD_SEC` (по умолчанию `0` — выключено) — через столько секунд без инференса фоновый поток `photo-ai-idle-unload` вызывает `unload_all()`: чистит `entries`/`in_use`, `gc.collect()`, на CUDA — `torch.cuda.empty_cache()`, возвращая RAM/VRAM системе. Проверка раз в `IDLE_POLL_SEC = 5` с, таймер простоя сбрасывает `pool.touch()` на каждом запросе. Флаг состояния — `idle_unloaded` в `/health`
- **После каждого запроса**: `PHOTO_AI_TRIM_AFTER_EACH` (`0`/`false` — выключено) — в конце обработчика `/enhance` вызывается `pool.trim()`, который выгружает только **неиспользуемые** сейчас модели (занятые по `in_use` остаются) и лишь при наличии выгруженных делает `gc.collect()`/`empty_cache()`
- **Наблюдаемость**: `GET /health` отдаёт `idle_unload_after_sec`, `trim_after_each`, `idle_unloaded`, `last_active_ago_sec`
- **Оба дефолта выключены**: фича инертна, пока переменные не заданы в `.env` (проброс `${PHOTO_AI_...:-0}` в `docker-compose.yml`). Новую `PHOTO_AI_*` документируют в трёх местах: `.env.example`, `README.md` (таблица «ИИ-улучшение фото») и здесь

### 3l. Библиотека лиц (`face-id/app.py`, `server.js`, `public/`)
- **Сервис**: `face-id` (FastAPI, insightface + ArcFace `buffalo_l`) — опциональный контейнер, копия паттерна `photo-ai`. Эндпоинты: `GET /health`, `POST /detect` (multipart `file` → `{faces:[{bbox,det_score,embedding}],width,height}`), `POST /compare` (+ форма `refs` — JSON-массив эмбеддингов, добавляет `best_score`, `scores`, `match`). Эмбеддинг — 512 float, округлён до 6 знаков; лица отсортированы по `bbox[0]`, затем `bbox[1]`. Модель грузится лениво в демон-потоке, `/health` отвечает 200 всегда (`ready` + `status`), при незагруженной модели инференс отвечает 503
- **Выключено по умолчанию, и это два независимых выключателя**: пустой `FACE_ID_URL` в compose-дефолте (`${FACE_ID_URL:-}`) и флаг `face_id_enabled` в настройках. Фоновый скан проверяет **оба** (`scanFacesBackground`); ручные ручки сканирования смотрят только на `FACE_ID_URL` и без него отвечают 503
- **Клиент**: `faceIdConfigured()` / `faceIdUrl()` / `faceIdDetect(key, refs)` — buffer берётся через `storage.getBuffer(key)`, `AbortController` на `FACE_ID_TIMEOUT_MS`. Сравнение всё равно делает `server.js` (`cosineSimilarity`), а не сервис: refs копятся в БД, и тащить их в multipart на каждое фото дороже, чем считать 512 скалярных произведений
- **Таблицы**: `student_face_refs` (эталоны: `photo_path`, `embedding` jsonb, `det_score`) и `photo_faces` (найденные: `source_type` = `group`|`entry`, `source_id`, `bbox` jsonb `{x,y,w,h}`, `embedding`, `student_id` nullable, `confidence`). Схема в `db/init.sql` + `db/migration.sql` + `ensureFaceTables()`. Кропы лиц **не** хранятся — только эмбеддинги, bbox и путь фото
- **`bbox` хранится в пикселях исходника, не в долях**. `face-id` отдаёт абсолютные координаты, `scanFacesForPhoto` кладёт их как есть, `GET /api/photos/:sourceType/:sourceId/faces` отдаёт `x/y/w/h` без нормализации. Нормировать обязан фронт: `faceBoxesHTML(nw, nh)` в `public/js/groups.js` делит на `naturalWidth`/`naturalHeight` и рисует в `%`, а вызывается из `layout()` — то есть **после** загрузки картинки (до неё `naturalWidth === 0`). Умножать пиксели на 100 нельзя: рамки уезжают за фото, их не видно и кликнуть по ним (а значит и привязать лицо) невозможно
- **`face_scanned_at`** в `group_photos` и `entry_photos` — единственный признак «несканировано». Кнопка «Найти лица» и `POST /api/faces/scan-unscanned` берут `WHERE face_scanned_at IS NULL`; `rescan: true` в теле проходит все фото заново
- **`bbox` живёт в пикселях того файла, который сканировали**: `photo_faces.bbox` — абсолютные координаты исходника, а фронт делит их на `naturalWidth/naturalHeight` **текущего** `<img>`. Смена файла без пересчёта = рамки в чужом масштабе. Поэтому рядом с `face_scanned_at` лежат `face_img_width`/`face_img_height` в `group_photos` и `entry_photos` — размеры картинки, к которой относятся сохранённые рамки. Их пишет `scanFacesForPhoto` из ответа `/detect` (для этого `faceIdDetect` возвращает `{ faces, width, height }`, а не просто массив), а новая колонка объявляется в `db/init.sql`, `db/migration.sql`, `ensureFaceTables()`, `normalizeRestoreData` и restore-INSERT
- **Любая подмена файла обязана звать `rescalePhotoFaces(client, sourceType, sourceId, newPath, w, h)`**: размеры нового файла берёт `imagePixelSize()` (`storage.localize` + `sharp().metadata()`), старые — из `face_img_*`. Масштаб известен → рамки умножаются на `new/old` и вместе с ними обновляется `photo_faces.photo_path` (без него фильтр «по лицам» в `/api/photos` перестаёт находить фото после apply). Размеры неизвестны (строка просканирована до появления колонок) → рамки удаляются, `face_scanned_at = NULL`, фото уходит в фоновый скан. Вызывается из **всех** мест, меняющих `photo_path`: apply и rollback для группы и для записи журнала. Забытый вызов — это ровно тот баг со «съехавшими» рамками, который здесь описан
- **Ручная переиндексация одного фото** — `POST /api/photos/:sourceType/:sourceId/faces/rescan` (`source_id` = id `group_photos`/`entry_photos`, не записи), кнопка `#faceViewerRescanBtn` в `#faceViewerModal`. `GET /api/photos/:sourceType/:sourceId/faces` отдаёт `img_width`/`img_height`/`scanned`; `checkFaceViewerSync()` в `public/js/groups.js` сравнивает их с `img.naturalWidth` после загрузки картинки и показывает `#faceViewerWarn`, если фото подменили. После apply/rollback/сохранения улучшения вьюер перерисовывается через `refreshOpenFaceViewer()` — иначе рамки остались бы от старого файла до ручного переоткрытия
- **Скан при загрузке ставится в очередь, а не выполняется сразу**: `enqueueFaceScanBackground()` через `setImmediate` **после** `res.json(...)`: в группе после `INSERT ... RETURNING`, в записи журнала после `COMMIT` (там фото в транзакции, поэтому id `entry_photos` дотягиваются отдельным SELECT). Проверяет `face_id_enabled` + `face_scan_on_upload` и вызывает `enqueueFaceScan()`. Роут не блокируется
- **Эмбеддинги не переиспользуются между фото**: при каждом скане фото refs перечитываются целиком (`loadFaceRefs`) — объём маленький (десятки строк), кэш дал бы риск устаревшей привязки

#### Очередь проверки лиц (`face_scan_jobs` + воркер)
- **Таблица `face_scan_jobs`**: `source_type` (`group`|`entry`), `source_id` (id фото), `photo_path`, `status` (`pending`|`processing`|`done`|`error`), `attempts`, `faces_found`, `faces_matched`, `matched_names`, `error`, `user_id`. Схема — `db/init.sql`, `db/migration.sql` и `ensureFaceTables()` (`server.js`)
- **В в бэкап не входит** (как `sessions`/`api_keys`): очередь — производная от фото, результат лежит в `photo_faces`, после restore она не нужна. В `sweepOrphanedUploads` `photo_path` **не добавлять**: это ссылка на уже существующее фото, владельцем остаётся `group_photos`/`entry_photos`
- **Воркер** — `createFaceScanWorker` в `worker.js` по образцу `createLessonReportChecker`: `pending → processing → done|error`, захват `FOR UPDATE SKIP LOCKED`, backoff `idleMs`, `resetStale()` на старте. Логика распознавания **не** в воркере: она внедрена как `scan: runFaceScanJob` из `server.js` (доступ к `faceIdDetect`, `loadFaceRefs`, `matchFaceToStudent`). `runFaceScanJob` возвращает `{ faces, matched, names }`
- **Ошибки бросаются, а не возвращаются**: `scanFacesForPhoto()` больше не возвращает `null` при сбое — он `throw`ит. Иначе воркер считал бы сломанное фото успешно обработанным. `null` означал «пропустить»; теперь это исключение, и `attempts` растёт до `FACE_MAX_ATTEMPTS` (3, env `FACE_SCAN_MAX_ATTEMPTS`)
- **Дедупликация**: частичный уникальный индекс `idx_face_scan_jobs_active` на `(source_type, source_id) WHERE status IN ('pending','processing')` + `ON CONFLICT ... DO UPDATE SET photo_path`. Повторная постановка того же фото не плодит задачи, но освежает путь (фото могло подмениться). `RETURNING (xmax = 0) AS inserted` отличает вставку от обновления — вернуть `queued` можно только для первой
- **`rescalePhotoFaces` в режиме `rescan`** (размеры нового файла неизвестны → рамки удалены, `face_scanned_at = NULL`) обязан вернуть фото в очередь. Вызовы — `enqueueFaceScanBackground()` **после `COMMIT`**, иначе воркер увидит незакоммиченные данные
- **Ручные эндпоинты больше не сканируют синхронно**: `POST /api/faces/scan-unscanned`, `POST /api/{entries,groups}/:id/photos/scan-faces`, `POST /api/photos/:sourceType/:sourceId/faces/rescan` только ставят задачи и отвечают `{ queued, skipped, total }`. Фронт (`public/js/groups.js`) на это и переписан — не ждёт результата
- **Наблюдаемость**: `GET /api/faces/queue` (`requireAuth, requireAdmin`) — `totals` по статусам, `busy`, `getInfo()` воркера и последние 15 задач; `POST /api/faces/queue/retry` возвращает `error`-задачи в `pending`. UI — блок «Фоновая очередь проверки» в `#sec-faces` (`#faceQueueHint`, `#faceQueueRefreshBtn`, `#faceQueueRetryBtn`), опрос раз в 5 с
- **Хвост очереди чистится воркером**: каждые 50 задач `DELETE ... WHERE status IN ('done','error') AND updated_at < now() - FACE_KEEP_DONE_MS` (7 суток, env `FACE_SCAN_KEEP_DONE_MS`)
- **Уведомления** (`NOTIFY_TYPES` в `server.js`, сид `notify_face_*` в обоих SQL, иконки в `NOTIFY_ICONS` в `public/admin.js`), событие — в `onFaceScanDone`:
  - `face.scan.done` («Найдено лиц на фото: N») — **по умолчанию выключено**: при загрузке каждого фото оно превратилось бы в поток
  - `face.recognized` («Распознаны: <имена>») — по умолчанию включено, и только когда есть хотя бы одно имя; имена берутся из `matched_names`, который копит `scanFacesForPhoto` из `loadFaceRefs`
  - `face.scan.error` («Не удалось проверить лица») — по умолчанию включено
  - Филиал для видимости — через `notifyFaceScan()`: он сам достаёт `branch_id` по `entry_photos → entries → groups` или `group_photos → groups` (у `notifyGroupPhoto` для фото записи нет, там только `group_photos.id`)
- **SSE `face_scan_status`** — новая ветка в `dispatchEvent` (`server.js`), её обязан слушать `groups.js`: `connectFaceScanLive()` подписан на `/api/events` и при `status = done|error` для открытого фото вызывает `refreshOpenFaceViewer()`. Без этого кнопка «Переиндексировать» возвращала бы «в очередь» и оставляла рамки пустыми навсегда. Воркер в `EVENTS_CHANNEL` писать не может — публикует `onFaceScanDone` в `server.js`
- **Пересчёт привязок по всем фото** — `rematchFaces()`: идёт по `photo_faces` **с `student_id IS NULL`**, батчами по 1000 (пагинация по `id > lastId`, не по `LIMIT` — молча терять хвост нельзя), и каждому лицу пересчитывает косинус к эталонам. Детект не повторяется: эмбеддинги уже в БД, `face-id` не нужен. Автозапуск — `rematchFacesBackground()` из `POST`/`DELETE /api/students/:id/face-refs` (через `setImmediate` **после** ответа, под `face_id_enabled = 'true'`) — удаление эталона пересчёт тоже вызывает, иначе кандидаты устареют; ручной запуск — `POST /api/faces/rematch` под `requireAuth, requireAdmin`, кнопка `#faceRematchBtn` в `#sec-faces`. Смысл: фото, просканированные до появления эталона, получили `student_id = NULL` навсегда — без пересчёта они так и остались бы нераспознанными. При ошибке возвращает `error` и эндпоинт отвечает 500 — молчаливый 200 на откатившейся транзакции вводил бы в заблуждение
- **`confidence` — это косинусное сходство, а не вероятность**. `matchFaceToStudent` возвращает лучший score **всегда** (и для непривязанных), флаг «ручная привязка» — `confidence >= 1`, его ставит только `PUT /api/photo-faces/:faceId/assign`. Уже привязанные лица пересчёт **не трогает**: ручная привязка имеет приоритет, а ошибочный авто-матч остаётся — чинить его можно только вручную
- **Кандидат хранится в БД, а не считается на лету**: `photo_faces.best_student_id` + `best_score` заполняются при скане (`scanFacesForPhoto`) и при пересчёте (`rematchFaces`), у привязанных лиц обнуляются. `GET /api/photos/:sourceType/:sourceId/faces` читает колонки и отдаёт `candidate_min` — фронт берёт порог оттуда. Колонки правятся в `db/init.sql`, `db/migration.sql` (**`ALTER ... ADD COLUMN IF NOT EXISTS` обязательно до `CREATE INDEX` по ним**), `ensureFaceTables()`, `normalizeRestoreData` и restore-INSERT (с проверкой FK). Частичный индекс `idx_photo_faces_best ... WHERE student_id IS NULL` — по нему ищутся «похожие», без него запрос поднимал бы все эмбеддинги
- **Три состояния рамки** в `#faceViewerModal` (классы `.face-box--matched` / `--candidate` / `--unassigned`): привязано автоматически → `Имя · NN%`; привязано вручную → `Имя · вручную`; не привязано, но `best_score` ≥ `candidate_min` → `Похож: Имя · NN%`; иначе `Не опознано`. Клик по рамке с кандидатом открывает `#faceAssignModal` и подставляет имя кандидата в `#faceAssignSearch` — привязка в один клик
- **Ручная привязка всегда доступна**: `PUT /api/photo-faces/:faceId/assign` ставит `confidence = 1`, `student_id: 0`/отсутствие снимает привязку. Автопорог — `face_id_threshold` (валидация в `PUT /api/settings`: 0.3..0.99), «неопознано» ≠ ошибка
- **Доступ**: `studentProfileAccess()` для эталонов, `groupBelongsToBranches()` для лиц фото — не-admin не видит и не привязывает лица чужих филиалов. `POST /api/faces/scan-unscanned` под `requireAdmin`
- **Эталоны из фото профиля**: `POST /api/students/:id/face-refs/from-profile` (без multipart, под `requireAuth`) берёт **все** фото профиля — `students.photo_path` и все строки `student_photos`, с дедупликацией по ключу `storage.keyFromPath` — и добавляет каждое в `student_face_refs` без повторной загрузки. Ответ `{ refs, added, skipped }`: фото без лица пропускаются (`skipped`), 400 если ни на одном фото лица нет, 503 если сервис недоступен. Файл **обязательно копируется** через `storage.copyObject(keyFromPath(src), <hex>.jpg)` под новым именем: `DELETE /api/students/:id/face-refs/:refId` вызывает `safeUnlink(photo_path)` и без копии удаление эталона снесло бы фото профиля. Путь обязан начинаться с `/uploads/` (иначе 400 «У ученика нет фото профиля» — фото может быть `/api/files/...`-ссылкой). Остальное как у загрузки: `faceIdDetect(name, null)`, лучшее лицо по `det_score`, аудит `student.face_ref.create` с `source: 'profile'`, `rematchFacesBackground()` после ответа. Копия через `storage.*` сразу попадает в S3, хук `res.on('finish')` тут не участвует. Фронт — `#faceRefProfileBtn` в `#studentFacesModal` (`public/students.html`, `addFaceRefFromProfile()` в `public/js/students.js`): кнопка `hidden`, пока нет `/uploads/`-фото профиля, состояние берётся из `GET /api/students/:id/photos` в `loadFaceProfilePhoto(id)`; после добавления и после удаления любого эталона кнопка переоценивается. Миниатюры в `#faceRefsList` рисуются через локальный `studentThumbSrc()` (`/uploads/thumb/<name>`), а не полные оригиналы; тем же хелпером идут миниатюры строки ученика (`student-avatar`), аватара профиля (`#pfHeadAvatar`), фото профиля (`#pfPhotos`), найденных и похожих лиц (`.face-shot`)
- **Фильтры** — и в галерее группы, и в глобальном `/api/photos`: `student_id` и `unassigned_faces=1` через `EXISTS` по `photo_faces`. В `/api/photos` матчинг идёт **по `pf.photo_path = t.path`, а не по id**: в этом агрегаторе `source_id` для `group_photo` — это `group_id`, а для `entry` — `id` записи, так что сопоставление с `photo_faces.source_id` (там id фото) даёт ложные совпадения и молча теряет результат. Путь фото — единственный общий ключ. В галерее группы (`GET /api/groups/:id/photos`) матчинг по `pf.source_id = gp.id` корректен
- **Бэкап и sweep**: `student_face_refs` + `photo_faces` в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, в `normalizeRestoreData` и restore-INSERT (с проверкой FK: фото → `group_photos`/`entry_photos`, `student_id` → `students`). `student_face_refs.photo_path` **обязан** быть в `sweepOrphanedUploads`, иначе файлы эталонов снесутся как сироты сразу после restore
- **Фронт**: `students.html`/`students.js` — «Библиотека лиц» в `#studentFacesModal` (открывается из `#profileDataModal`, таб «Фото и лица»), клик по похожему лицу в `#faceSimilarList` открывает тот же оверлей `.face-box`, что и в галерее, но в собственных модалках `#faceViewerModal`/`#faceAssignModal` страницы (`openFaceViewer(sourceType, photoId, path)`); для этого `GET /api/students/:id/face-photos` отдаёт `photo_id` — сырой `photo_faces.source_id` (id `group_photos`/`entry_photos`), потому что `source_id` в ответе перепроецирован на id группы/записи и для вьюера не годится; `groups.html`/`groups.js` — оверлей `.face-box` (`.face-box--matched` / `.face-box--candidate` / `.face-box--unassigned`) в модалке `#faceViewerModal`, привязка в `#faceAssignModal`, селект-фильтр и кнопка «Найти лица»; `photos.html`/`photos.js` — фильтр «По лицам»; настройки — карточка `#sec-faces`. CSS в `public/admin.css`, блок `/* --- Библиотека лиц --- */`
- **Отдельная модалка лица ученика** — `#studentFacesModal` в `students.html`, кнопка «Лица» в строке ученика (`data-faces-student` + `data-faces-name`, делегирование в `students.js` рядом с `[data-profile-data]`) и `#pfFacesBtn` из окна профиля. Показывает эталоны, найденные фото и похожие непривязанные (`similar` из `GET /api/students/:id/face-photos`, счётчики в `#faceFoundCount`/`#faceSimilarCount`). Эталоны живут **здесь**, а не в `#profileDataModal` — не дублируйте `faceRefsList`/`facePhotosList` между двумя модалками, id должны быть в документе ровно один раз. В `#pfFacesBtn` id ученика читается **до** `closeProfileData()`: та обнуляет `profileDataId`, и передача после неё отправила бы запросы на `/api/students/null/...`. `closeProfileData()` возвращает `false`, если пользователь отказался от закрытия при несохранённых изменениях, поэтому вызов оборачивают в `if (closeProfileData()) …` — иначе модалка лиц откроется поверх несохранённой формы
- **Список учеников для привязки — по всем группам, не по текущей**: на фото может быть ученик из другой группы, поэтому `#faceAssignSearch` ищет по `allStudents` (`GET /api/students`, уже ограниченный филиалами на сервере) по имени **и по названию группы**, сортировка — сначала ученики текущей группы, в строке видно `.attach-sub` с группой. Не сужайте список до `currentGroupId`. Селект-фильтр `#faceStudentFilter` в тулбаре, наоборот, остаётся по текущей группе и пересобирается в `renderFaceStudentFilter()` при каждом `openPhotos()` — данные учеников грузятся один раз (`allStudentsLoaded`) и не должны перечитываться под текущую группу
- **Новую `FACE_ID_*` документируют в трёх местах**: `.env.example`, `README.md` (раздел «Библиотека лиц») и здесь

### 3m. Модалка профиля ученика (`students.html`, `students.js`, `admin.css`)

- **Контракт с сервером не менялся**: `GET`/`PUT /api/students/:id/profile` по-прежнему принимает плоский объект профиля (`role`, `status`, `status_note`, `city`, `mentor`, `joined`, `bio`, `quote`, `tags[]`, `contacts[]`, `skills[]`, `achievements[]`, `experience[]`, `education[]`). Правка только фронтовая — правьте `sanitizeStudentProfile` в `backup-restore.js` только вместе с `collectProfile()`
- **Источник истины — `pfState`, не DOM**: объект `{ tags, contacts, skills, achievements, experience, education }` в `students.js`. Простые поля (`pfRole`, `pfBio`, …) читаются из DOM в `collectProfile()`, массивы — из `pfState`. Рендер строк (`pfRenderSkills` и остальные) перестраивает `innerHTML` списка **целиком**, поэтому не завязывайтесь на сохранение фокуса/выделения при перерисовке — после `add`/`delete` фокус ставится заново на последнюю строку
- **`data-pf-kind` обязан совпадать с ключом в `pfState`** (`skills`, `achievements`, `experience`, `education`, `contacts`). По нему работает `pfReadRowControl` (запись в состояние) и обработчик удаления строки. Единственное число (`skill`) вместо множественного (`skills`) молча ломает синхронизацию — поля заполняются, а в `pfState` остаются пустыми, и после сохранения данные пропадают
- **`data-pf="<kind>.<idx>.<field>"`** на каждом контроле строки — единственный способ записи в состояние. `<select>` пишет через `change`, остальные — через `input`
- **Атрибут `data-pf-num`** помечает процентные поля: их значение проходит через `pfInt()` (целое 0–100), а `.pf-meter` перерисовывается из `data-pf-meter="<kind>.<idx>.<field>"`. Тот же путь использует `pfValidate()` — без него сервер вернёт 400 на нецелом числе
- **`pfValidate()`** проверяет проценты и `href` контактов (`PF_HREF_RE` / `PF_EMAIL_RE` продублированы из `backup-restore.js` — правьте оба места). При ошибке ставит `.is-invalid` на строку и `.invalid` на контрол, переключает таб по `data-pf-kind` и фокусирует поле. Дублировать regex в новом месте нельзя: сервер тихо обнулит невалидную ссылку через `profHref`
- **Dirty-состояние**: `pfBaseline` — JSON `collectProfile()` на момент открытия, `pfMarkDirty()` сравнивает и пишет подсказку в `#pfSaveHint`. Любое закрытие (`Esc`, оверлей, крестик, «Отмена») идёт через `closeProfileData()`, который спрашивает подтверждение при расхождении и **возвращает `false`, если пользователь отказался**
- **Экранирование атрибутов**: `pfE()` — это `esc()` плюс замена `"` на `&quot;`. `esc()` из `admin.js` экранирует только текст и **не трогает кавычки**, поэтому в `value="…"` зовите именно `pfE()`, а не `esc()`
- **Теги — чипы, а не строка**: `#pfTagsInput` (Enter или запятая добавляет, до 20 штук) + контейнер `#pfTags`. Поле `#pfTagsInput` очищается в `fillProfileForm`
- **`#pfStatus` занят полем «Статус»** в самой модалке. Подпись в футере — `#pfSaveHint`, не переименовывайте `pfStatus` обратно
- **Лимиты строк** в `pfAddRow` повторяют `profList` из `sanitizeStudentProfile` (навыки 80, достижения 40, опыт 30, модули 60, контакты 20). Сервер молча обрезает список по лимиту — фронт должен сказать об этом заранее
- **Состояние загрузки**: `openProfileData` сразу ставит имя из `allStudents` и **блокирует «Сохранить»** до успешного ответа; при ошибке кнопка остаётся заблокированной, чтобы не затереть профиль пустым объектом (как делал прежний `.catch(() => fillProfileForm(null, …))`)
- **Фото в модалке**: `renderStudentPhotos()` обновляет аватар в шапке (`pfRenderHeadAvatar`) и использует `thumbSrc()`. Кнопка удаления фото — `data-pf-del-photo` (не `data-pf-del`, который занят удалением строки профиля)
- **CSS**: блок `/* --- Профиль ученика (#profileDataModal) --- */` в `public/admin.css`, сразу после `/* --- Библиотека лиц --- */`. Сетка строк — 12 колонок, ширины полей заданы классами `.pf-mid` (3), `.pf-media` (2), `.pf-media-lg` (4), `.pf-row-wide` (12); на ширине до 820px всё складывается в одну колонку
- **Иконки**: `renderIcons()` звать после каждой перерисовки списков — `pfRenderAll()` и `pfAddRow` уже это делают. Новые `<i data-lucide="…">` добавляйте с существующими именами из `public/vendor/lucide.min.js`

### 3n. Страница ученика (`student.html`, `js/student.js`, `server.js`)

- **Роут** `GET /api/students/:id/overview` (`requireAuth`) — единственный агрегат для страницы. Отдаёт `{ student: { …students, group_name, profile }, entries: { items, total }, feedbacks: { items, total }, shorts: { items, total }, photos: { items, photo_path }, faces: { refs, found, similar } }`. Списки ограничены 200 последними строками (`total` — полное число), фото записей подмешиваются в `entries.items[].photos`
- **Идентификация ученика — по имени, не по `student_id`**: `entries.student_name`, `feedbacks.resident`, `short_messages.resident` — свободный текст, FK на `students` нет. Совпадение **точное** (`=`), как в `GET /api/export/student`; не заменяйте на `ILIKE` — в выборку попадут однофамильцы. `student_photos`/`student_face_refs`/`photo_faces` привязаны по `student_id`
- **Филиалы**: доступ к ученику — `studentProfileAccess`; записи и отзывы фильтруются `branchScope` (у не-admin с пустым списком филиалов → `1 = 0`). Короткие сообщения — как в `GET /api/shorts`, без фильтра по филиалам
- **Страница** `public/student.html` + `public/js/student.js` (`data-page="students"`, в сайдбаре активен пункт «Ученики»). Шапка (аватар, имя, группа, мета), карточки-счётчики (клик переключает таб), блок «Профиль» из `students.profile`, табы: Журнал / Короткие сообщения / Обратная связь / Фото / Лица. Лица подгружаются лениво через `GET /api/students/:id/face-photos` при первом открытии таба
- **Даты — только через `public/js/datetime.js`**: `fmtDateTime` для `TIMESTAMPTZ` (`entries.created_at`), `fmtDateLong` для `student.created_at`, `fmtDateOnlyIso` для чистых DATE (`lesson_date`, `feedback_date`). Прямых `toLocale*`/`new Date` в `student.js` быть не должно
- **Кнопка входа** — `<button class="btn-link" data-open-student="<id>">Страница</button>` в строке ученика (`renderStudents()`), делегирование в `students.js` (`location.href = 'student.html?id=…'`). Кнопка «Скачать профиль» на странице дёргает `GET /api/export/student?name=`
- **ИИ-фото: обработанное сверху, оригинал выглядывает**: `photoTile(path, cls, original)` в `js/student.js` — при переданном `original` рисуется стек `.sp-stack` (`.sp-stack-under` — оригинал, `.sp-stack-over` — обработанное, бейдж `.sp-ai-tag`); при наведении оригинал выезжает и чуть увеличивается, клик открывает **обработанное** в `#imgModal`. `sThumb` отдельно обрабатывает `/uploads/.originals/…` → `${API}${p}` (отдаётся webp-миниатюрой 480px через `GET /uploads/.originals/:name`), прочие `/uploads/…` → `/uploads/thumb/…`. Оригинал существует только у `entries.photo_original_path` (главное фото записи) и `group_photos.photo_original_path`; у `entry_photos` и `student_photos` его нет. `GET /api/students/:id/overview` отдаёт `photo_original_path` у записей, `GET /api/students/:id/face-photos` — у `photos`/`similar` (`COALESCE(gp.photo_original_path, CASE WHEN e.photo_path = pf.photo_path THEN e.photo_original_path END)`). **Дубликат главного фото не рисуется**: строки `entry_photos`/`student_photos` с `photo_path`, равным `entries.photo_path`/`students.photo_path`, отфильтровываются в `entriesHtml`/`photosHtml` — иначе одно и то же фото показывается и стеком, и отдельным `.sp-thumb` (главное фото часто хранится ещё и как строка `entry_photos`)
- **CSS** — page-local блок `.sp-*` в `<head>` `student.html`; карточки записей/отзывов/сообщений переиспользуют общие `.lesson-item` / `.lesson-*` / `.ai-badge` из `admin.css`

### 3o. Короткие сообщения (`server.js`, `public/shorts.html`, `public/js/shorts.js`)

- **Таблицы**: `short_messages` (сообщение тьютора: `resident`, `lesson_date`, `topic`, `message`, флаги `used`/`used_at`, `author_id`, `deleted_at`/`purge_at`) и `student_work_marks` (уровень работы: `student_id`, `group_id`, `author_id`, `short_message_id`, `delta SMALLINT CHECK (delta IN (-1,0,1))`, `created_at`) — одна строка отметки на сообщение. Схема в четырёх местах: `db/init.sql`, `db/migration.sql`, `ensureShortMessagesTable()` и `ensureStudentWorkMarksTable()` в `server.js`
- **Настройка** `short_messages_retention_days` (сид в обоих SQL) — TTL мягкого удаления в `DELETE /api/shorts/:id`; финальную чистку делает общий `purgeScheduledDeletions()` (`DELETE FROM short_messages WHERE purge_at <= now()`, раз в час)
- **Отметка «использовано»** выставляется только `shortsMarkUsed`/`shortsRelease` (`SHORTS_MARK_USED_SQL`/`SHORTS_RELEASE_SQL`, `server.js`), и зовут их **маршруты отзывов, а не сообщений**: `PUT /api/feedbacks/:id` (только если отзыв уже был отправлен), `PUT /api/feedbacks/:id/sent`, delete/restore/permanent. `POST /api/feedbacks` флаг не трогает — отзыв ещё не отправлен. `release` не снимает флаг, если сообщение задействовано в другом **отправленном** отзыве (`NOT EXISTS ... sent_at IS NOT NULL`); после мутаций — `invalidateShorts()`
- **`used_at` — дата в зоне приложения**: `SHORTS_MARK_USED_SQL` берёт «сегодня» через `tzWall()` + `bindTz` (плейсхолдер `$TZ$`); `CURRENT_DATE` запрещён (см. 3e) — в UTC-контейнере дата уезжала на день. JS-путь (`PUT /api/shorts/:id`, ветка `used && !used_at`) считает через `appTodayIso()`. Обратимая связь: `used_at` без `used` включает `used`, `used: false` обнуляет дату
- **`student_work_marks.author_id` nullable** (`REFERENCES users(id) ON DELETE SET NULL` **без** `NOT NULL`) — иначе `DELETE /api/users/:id` падает на NOT NULL, когда Postgres пытается обнулить автора, а restore молча терял такие строки. Restore пишет `okUser ? x.author_id : null`, как у `short_messages`; строка пропускается только без ученика или без сообщения. Для существующих БД — идемпотентный `ALTER TABLE student_work_marks ALTER COLUMN author_id DROP NOT NULL` в `migration.sql` и в `ensureStudentWorkMarksTable()`
- **Миграция флагов**: в `db/migration.sql` бэкфилл снимает ложный `used` у сообщений из неотправленных отзывов и **доставляет** `used = TRUE` тем, что задействованы в уже отправленных (без `used_at` — прежняя дата использования неизвестна). В `db/init.sql` ничего не нужно — он выполняется только на пустой БД
- **Дельта** `+1`/`-1`: `POST /api/shorts` разбирает суффиксы в массовом вводе, `PUT /api/shorts/:id` принимает `delta`. Обе точки ищут ученика по `TRIM(name) = resident LIMIT 1` — при однофамильцах берётся первый, при неизвестном резиденте отметка молча не создаётся. `syncShortMessageMark()` делает DELETE+INSERT; в create-руте вставка продублирована внутри транзакции, чтобы не тянуть `pool` ради sync
- **Бэкап**: `short_messages` и `student_work_marks` в `BACKUP_TABLES` + `BACKUP_SEQUENCE_TABLES`, нормализация в `normalizeRestoreData` (`used`/`used_at`/`purge_at`, `feedbacks.short_message_ids`, `delta` вне -1/0/1 → строка отбрасывается)
- **Дашборд** (`GET /api/dashboard`, ключ ответа `work_marks`): блок «Динамика работы за 2 недели» — 6 строк, набираются тремя порциями по 2 через `ROW_NUMBER() OVER (PARTITION BY знак суммы)`: сначала студенты с минимальным `SUM(delta)`, потом с нулём («плюсы и минусы уравновесили друг друга»), потом с максимальным. Окно — `created_at >= ((tzWall())::date - interval '14 days') AT TIME ZONE $TZ$`, граница дня считается в зоне приложения (`CURRENT_DATE` и `::date` по зоне контейнера запрещены, см. 3е). Филиал не-admin — `s.group_id IS NULL OR g.branch_id = ANY($2::int[])`, пустой список → `AND 1 = 0`. Весь ответ кэшируется на `STATS_TTL_MS` (15 с) под `dashboard:<scopeKey>`, поэтому свежесть рейтинга ограничена этим TTL — как и у остальных виджетов дашборда
- **UI**: таблица `public/shorts.html`, колонка «Использовано» с inline-переключателем `.used-check` (`PUT {used, used_at}`), поля `#shortsUsed`/`#shortsUsedAt` и сегмент дельты `#shortsDeltaField` (−1/0/+1) — только в режиме правки, бейдж `delta-badge` в строках. Даты — `fmtDateOnlyIso` (чистая DATE, см. 3e)
- **Сводка отметок для полоски в модалке отзыва** — `GET /api/feedbacks/work-marks` (`requireAuth`, регистрируется до `/api/feedbacks/:id`): `{ items: [{ name, total, marks }] }` — сумма `delta` по каждому ученику за **всё время**, без временного окна (в отличие от виджета дашборда с его 14 днями). Не-admin фильтруется по филиалам (`s.group_id IS NULL OR g.branch_id = ANY($1::int[])`, пустой список → `AND 1 = 0`), группировка `GROUP BY s.id, s.name ORDER BY s.id` — чтобы однофамилец по `TRIM(name)` резолвился так же, как `LIMIT 1` в `syncShortMessageMark`. Кэш — `stats:feedback-work-marks:<scopeKey>` на `STATS_TTL_MS`, поэтому мутации отметок (`POST /api/shorts`, `PUT /api/shorts/:id` при переданном `delta`) зовут `invalidateStats()`. Фронт — `#fbMarkStripe` **внутри `#fbResidentPhoto`** в `#feedbackModal` (`public/feedback.html`, span `.fb-mark-stripe` в кнопке-фото, стили page-local в `<style>`): кольцо `border:3px solid` по круглому краю фото (`#fbResidentPhoto .fb-mark-stripe`, `inset:0`, `pointer-events:none`, `z-index:3`) — клик по фото продолжает открывать лайтбокс. `applyResidentPhoto()` при каждой перезаписи `innerHTML` обязан возвращать span через `fbPhotoStripeHtml()`, иначе полоска исчезнет; порядок в `applyResidentContext()`/`resetForm()` — сначала `applyResidentPhoto()`, потом `applyMarkStripe()`. `applyMarkStripe` красит `border`/`box-shadow` (не `background` — span накрывает фото) и `title` вешает на кнопку `#fbResidentPhoto` (у span `pointer-events:none`, его tooltip не показывается). Цвет по `total` через HSL (−4 → красный, 0 → жёлтый, +4 → зелёный), студент без отметок — кольцо скрыто; обновляется на `input`/`change` резидента, в `resetForm()` и в `loadFeedback()`. Только графическое отображение, данные не меняет

### 3p. Личный кабинет (`server.js`, `public/profile.html`, `public/js/profile.js`)

- **Страница**: `public/profile.html` + `public/js/profile.js`, пункт сайдбара `profile` (`admin.js`). Личные данные, пароль, аватар, филиалы, личные модели ИИ и промпты. Ширина — как у `student.html`: контент идёт прямо в `.main` без ограничения ширины
- **Вкладки**: `general` / `password` / `ai` / `prompts` / `branches`. Переключение — по `data-tab` + `id="tab-<name>"`, активная вкладка в хеш-роуте (`location.hash`). Кнопка вкладки с несохранёнными изменениями помечается классом `dirty` (красная точка). Панель `branches` видна только админу — и для неё **обязательно** `.sp-tab[hidden]{display:none}` в page-local `<style>`: правило `.sp-tab{display:inline-flex}` сильнее UA-стиля `[hidden]{display:none}`, без этой строки скрытая вкладка всё равно рисуется у тьюторов. Первичный `activateTab()` идёт **до** загрузки профиля, когда вкладка `branches` ещё скрыта, поэтому ссылки вида `profile.html#branches` возвращают `general` — вкладку применяют повторно в `.then()` после `loadProfile()`
- **Счётчики на странице** — `GET /api/users/:id/stats` (`requireAuth`, self или admin, `400` на нечисловом id), пять независимых `count(*)::int` в `Promise.all` по образцу `GET /api/students/:id/overview`. **Колонки авторства у таблиц разные**: `short_messages.author_id`, `feedbacks.author_id`, `lesson_reports.author_id`, `groups.tutor_id`, а у `entries` колонки автора **нет вообще** — «Записей в журнале» считается как `entries JOIN groups … WHERE g.tutor_id = $1`. Фото и лица привязаны к `students`, а не к `users`, поэтому счётчиков «Фотографий»/«Найдено лиц» здесь нет; не добавляйте их без новой схемы. Карточки кликабельны и ведут на соответствующую страницу
- `safeUser()` отдаёт `created_at` — без него карточка «Создан» на странице вечно показывала «—» (в `loadUserByToken` колонки нет, поэтому из `/api/auth/me` придёт `null`)
- **Сохранение раздельное по вкладкам**: `general`/`password` → `PUT /api/users/:id/profile`, `ai` → `PUT /api/user-settings` с `feedback_profile` + `feedback_models`, `prompts` → с `feedback_prompt` + `feedback_prompts` (см. 3h). Не смешивайте: общий запрос на все ключи перетирает несвязанные разделы
- **Аватар**: `POST /api/users/:id/avatar` — сервер ресайзит и сохраняет в `users.avatar`; превью показывается через `thumbSrc`, полное изображение — `<img src>${API}${path}`
- **Проверка личной модели**: `POST /api/user-settings/models/test` (`requireAuth, aiLimiter`) — тело `{ model: { name, model, base_url, api_key, max_tokens } }`, **значения приходят от клиента, а не из БД**, поэтому кнопка «Проверить» работает и для ещё не сохранённой модели (в списке `#pfModelsList` — кнопка `data-mcheck="${i}"` + статус `.ai-test-status[data-mstat]`, в форме — `#pfMTest` + `#pfMTestStatus`). Сервер прогоняет тело через тот же `normalizeFeedbackModels()` (обёрнутое в список с заглушками `id`/`name`), так что проверка заодно показывает ошибки валидации, и ничего не пишет в `user_settings`. Ответ — всегда 200 `{ ok, latency_ms, sample }` / `{ ok:false, latency_ms, error }`, кроме 400 на битом теле. Сам запрос — `probeAiModel(model)` в `server.js`, общий для админского `POST /api/ai/profiles/test` (таймаут `AI_MODEL_TEST_TIMEOUT_MS`, дефолт 15000; тело `/v1/chat/completions`, `max_tokens: 8`)

---

### 3q. Сертификат и HTTPS (`entrypoint.sh`, `server.js`, `public/settings.html`, `install-whatido-cert.*`)

- **Один Express-сервер на двух портах**: `PORT` (3003, HTTP) и `HTTPS_PORT` (3443, HTTPS). Редиректа HTTP→HTTPS нет — HTTP остаётся полностью рабочим, поэтому раздел «Сертификат» на странице настроек честно пишет, что при открытии по HTTP предупреждения нет, но данные идут без шифрования
- **Двухуровневая схема**: `certs/root-ca.pem` + `certs/root-ca-key.pem` — внутренний корневой CA (10 лет, `basicConstraints=critical,CA:TRUE,pathlen:0`, `keyUsage=critical,keyCertSign,cRLSign`); `certs/cert.pem` + `certs/key.pem` — серверный сертификат (825 дней, `CA:FALSE`, `keyUsage=critical,digitalSignature,keyEncipherment`, `extendedKeyUsage=serverAuth`, SAN), подписанный корневым. Приложение отдаёт **только серверный**; в доверенные (вручную или через GPO) добавляется **только корневой**. Не делайте самоподписанный серверный сертификат с `CA:TRUE` — именно из-за этого Windows/Chrome могут не принять его даже после импорта
- **Генерация — только в `entrypoint.sh`**. Корневой CA создаётся один раз, если нет `root-ca.pem`/`root-ca-key.pem`. Серверный сертификат перевыпускается, если его файлов нет, если корневой CA только что создан, если хеш SAN в `certs/.san` не совпадает с текущим (изменился `CERT_HOSTNAMES`) или если `openssl verify -CAfile root-ca.pem cert.pem` не проходит. `certs/` смонтирован bind-mount'ом, поэтому пересборка образа сертификаты не трогает: **не добавляйте туда логику, которая срабатывает при каждом старте**. `https.createServer` читает файлы один раз при старте процесса — после подмены файла нужен рестарт контейнера
- **`CERT_HOSTNAMES`** (env, через `docker-compose.yml` → app) — адреса через запятую, попадают в SAN **серверного** сертификата: четыре точки → `IP:`, иначе `DNS:`. Первое значение становится CN серверного сертификата; на корневой CA это не влияет. Без переменной в SAN идут `localhost`, `127.0.0.1` и `192.168.88.100–200` (диапазон генерируется циклом, не хардкод-списком). Правило «что-то попало в сертификат» живёт только здесь — не дублируйте список SAN в JS
- **Расширения корневого CA обязательны**: `basicConstraints=critical,CA:TRUE,pathlen:0`, `keyUsage=critical,keyCertSign,cRLSign`, `subjectKeyIdentifier=hash`, `authorityKeyIdentifier=keyid:always`. **Расширения серверного**: `basicConstraints=critical,CA:FALSE`, `keyUsage=critical,digitalSignature,keyEncipherment`, `extendedKeyUsage=serverAuth`, `subjectAltName`, `subjectKeyIdentifier=hash`, `authorityKeyIdentifier=keyid,issuer`. Не удаляйте их при правках `entrypoint.sh`
- **`readTlsInfo()`** в `server.js` — читает `certs/cert.pem` (серверный) и `certs/root-ca.pem` (корневой) через `crypto.X509Certificate` **при каждом вызове**, а не из памяти. `crypto.X509Certificate` не требует новой зависимости (Node 22). По серверному отдаёт `subject`, `issuer`, `self_signed`, `is_ca`, `valid_from_iso`/`valid_to_iso` (`validFromDate`/`validToDate` → `toISOString()`, сырые `validFrom`/`validTo` — строки в формате OpenSSL, для парсинга на фронте не годятся), `days_left`, `fingerprint_sha256` и разобранный `san: [{type, value}]`; по корневому — объект `root_ca` с `subject`, `valid_to_iso`, `days_left`, `fingerprint_sha256`
- **SAN парсится функцией `parseCertSan()`**, потому что `cert.subjectAltName` приходит строкой `"DNS:localhost, IP Address:127.0.0.1"`. IP-типы нормализуются в `'IP'`. Фронт сверяет с `location.hostname` через `tlsCertCovers()` в `public/js/settings.js` и честно предупреждает, если текущий адрес в сертификат не попал — молчаливая 200-кнопка «скачать» тут бесполезна
- **Эндпоинт `GET /api/setup/tls-package`** под `requireAdmin` собирает ZIP через `createZipWriter()` из `student-report.js` (zero-dependency writer, общий с экспортом профиля ученика и группы — новую библиотеку для ZIP не добавляйте). При наличии корневого CA внутри: `whatido-root-ca.pem`, `whatido-root-ca.cer` (`Buffer.from(root.raw)` — DER, именно его умеет `X509Certificate2` в Windows PowerShell 5.1), `whatido-server.pem` (серверный, только для диагностики), `install-cert.cmd`, `install-whatido-cert.ps1` из корня репозитория (в `module.exports` не экспортируются, читаются `fs.readFileSync(path.join(__dirname, ...))`) и `README.txt` из `tlsPackageReadme(tls, tls.root_ca)`. Без корневого CA — legacy-набор `whatido-cert.pem`/`whatido-cert.cer`. Аудит `setup.tls_package`. **`key.pem` и `root-ca-key.pem` в архив не попадают никогда**
- **Роуты `/certs/cert.pem` и `/certs/root-ca.pem`** (`server.js`) остаются публичными и без авторизации — их использует `install-whatido-cert.ps1` как fallback, когда рядом нет файла. Не меняйте их на `requireAdmin`: скрипт-установщик должен работать до авторизации
- **Скрипт установки** (`install-whatido-cert.ps1` + обёртка `.cmd` в CRLF) — единственный пользовательский артефакт с комментариями, это исключение из правила «без комментариев». Порядок: файл `-CertPath` → `whatido-root-ca.cer`/`whatido-root-ca.pem` → legacy `whatido-cert.cer`/`whatido-cert.pem` рядом со скриптом → загрузка `-CertUrl` (по умолчанию `/certs/root-ca.pem`). Устанавливается **только корневой** сертификат; `whatido-server.pem` не импортируется. PEM конвертируется в DER функцией `ConvertFrom-PemToDer`, потому что .NET Framework не читает PEM. Идемпотентность — по thumbprint, импорт — через `X509Store.Add()` (в отличие от `certutil -addstore`, не показывает системный диалог). После импорта проверяется `X509Chain.Build()`; `.cmd` сам запрашивает UAC (кроме `-StoreLocation CurrentUser`) и передаёт аргументы. `-Uninstall` ищет по thumbprint, Subject и `O=WhatIDo`
- **Распространение через GPO**: в «Trusted Root Certification Authorities» разворачивается только `whatido-root-ca.cer`. Старый самоподписанный серверный сертификат из политики нужно удалить. Firefox на Windows может требовать `security.enterprise_roots.enabled=true`; Chrome/Edge/Яндекс.Браузер используют хранилище Windows
- **Раздел `sec-tls`** в `settings.html`: якорь добавляется **в двух местах** — в `#settingsNav` (`data-nav="sec-tls"`) и в `SECTION_IDS` в `public/js/settings.js`, иначе scroll-spy его не подсветит. Иконка — `key-round` (в `public/vendor/lucide.min.js` имена минифицированы, сверяйтесь списком уже используемых `data-lucide` в `public/`, а не grep'ом по бандлу). Состояние приходит из `loadSystemInfo()` → `renderTlsInfo()`, кнопки — `tlsPackageBtn` / `tlsPemBtn` / `tlsRefreshBtn`, скачивание — общий `downloadBlob()` из `admin.js`
- **`certs/` не входит в бэкап приложения**: `root-ca-key.pem` и `root-ca.pem` нужно хранить отдельно. Потеря корневого CA означает выпуск нового и повторную раздачу всем клиентам через GPO
- **Новую переменную `CERT_*` документируют в четырёх местах**: `entrypoint.sh`, `docker-compose.yml` (app → `environment`), `.env.example`, `README.md` (раздел «Сертификат и HTTPS») и здесь
- **Перевыпуск серверного сертификата** = `rm certs/cert.pem certs/key.pem && docker compose up -d --force-recreate app` (или изменение `CERT_HOSTNAMES` — хеш в `certs/.san` заставит entrypoint перевыпустить его сам). Корневой CA остаётся тем же, поэтому доверие у клиентов не теряется и GPO менять не нужно. **Полная замена корневого CA** = удалить `root-ca.pem`, `root-ca-key.pem`, `cert.pem`, `key.pem` и пересоздать контейнер; после этого старый корневой сертификат в GPO/хранилищах надо удалить, а новый — раздать заново. Если меняете SAN или корневой CA у себя на стенде — предупредите пользователя явно, а не меняйте молча

### 3r. Документация (`lib/docs.js`, `server.js`, `public/docs.html`, `public/js/md.js`)

- **Назначение**: внутренняя справка — дерево разделов и статьи в Markdown. Структуру (разделы, порядок) создаёт только админ; писать статьи может админ и тьютор в разделах с `tutor_edit = true`. Публичный доступ по умолчанию выключен, но есть флаг `is_public` и страница `docs-public.html`
- **Таблицы**:
  - `doc_sections` (`parent_id` — самоссылка `ON DELETE CASCADE`, `title`, `sort_order`, `tutor_edit`, `is_public`) — дерево любой глубины
  - `doc_articles` (`section_id`, `slug UNIQUE`, `title`, `body` — Markdown, `sort_order`, `is_published`, `is_public`, `author_id` c `ON DELETE SET NULL`)
  - `doc_images` (`article_id` **nullable**, `path`, `uploaded_by`) — реестр картинок для `sweepOrphanedUploads()`
- **Схема в двух местах**: `db/migration.sql` (DDL для существующих БД) и `ensureDocsTables(pool)` в `lib/docs.js` — вызывается с аргументом `pool` (без него падает `Cannot read properties of undefined (reading 'query')`). `db/init.sql` doc-таблиц **не содержит**: `ensureDocsTables` создаёт их и на свежих, и на существующих БД
- **Сид**: если `doc_sections` пуста, `ensureDocsTables` засеивает 12 служебных разделов с обзорными статьями из константы `DOC_SECTIONS` (сортировка `(i + 1) * 10`). Повторно не перезаписывает — содержимое уже существующих статей (в т.ч. с картинками) остаётся источником правды
- **Данные по разделу documentation в SQL запрещены**: `db/migration.sql` содержит только DDL, без `INSERT`/контент-`UPDATE`. Обновление дефолтных тел статей — рантайм-механизм `DOC_ARTICLE_BODY_UPDATES` + `refreshDefaultArticleBodies(pool)` в `lib/docs.js`: guarded `UPDATE` срабатывает только если тело статьи точно равно одному из старых дефолтов — отредактированные пользователем статьи и статьи с вставленными скриншотами не трогаются. Вызывается из `ensureDocsTables` при непустой `doc_sections`; сюда же добавляются исторические варианты старых дефолтов (включая испорченные), если их надо перевести на новый текст
- **Права** (в `lib/docs.js`: `canWriteSection`, `canEditArticle`, проверки внутри `createArticle`/`updateArticle`/`deleteArticle`):
  - админ — любые разделы и статьи, управление структурой и `is_public`;
  - тьютор — создаёт статью только в разделе с `tutor_edit = true`, правит/удаляет **только свои** статьи в таком разделе; `is_public` ему недоступен (сервер сохраняет текущее значение);
  - `can_edit`/`can_write` приходят в `GET /api/docs/tree`, фронт по ним рисует кнопки, но сервер проверяет права заново;
  - не-admin видит только `is_published = true` или свои черновики
- **Роуты** (валидация в `server.js`, логика в `lib/docs.js`, ошибки через `docsError`):
  - `GET /api/docs/tree`, `GET /api/docs/search?q=`, `GET /api/docs/articles/:slug|:id`
  - `POST/PUT/DELETE /api/docs/sections…` + `PUT /api/docs/sections/reorder` — `requireAdmin`; `reorder` **регистрируется до** `/:id`
  - `POST/PUT/DELETE /api/docs/articles…` + `PUT /api/docs/articles/reorder` — `requireAuth`; `reorder` до `/:id`
  - `POST /api/docs/images` — `requireAuth`, multer `upload.single('image')`, `convertPhoto`, `registerDocImage`; файл сохраняется в `uploads/` (как обычно) и строкой в `doc_images` с `article_id = NULL`
  - `GET /api/docs/public/tree`, `GET /api/docs/public/articles/:slug` — **без авторизации**, под `apiLimiter`; статья отдаётся только если `is_public` у статьи, у её раздела и у всех родителей
- **Связывание картинок с статьёй — по пути**: при `POST/PUT` статьи `linkImages()` обновляет `doc_images.article_id` для всех `NULL`-строк, чей `path` встречается в теле (`/uploads/<name>`); `pruneImages()` удаляет строки статьи, которых больше нет в Markdown, и возвращает пути — роут вызывает `safeUnlink` + `thumbUnlinkFor`. Поэтому картинку можно вставить до первого сохранения статьи (в том числе из буфера обмена), и она не потеряется
- **`doc_images.path` и `doc_files.path` обязательны в `sweepOrphanedUploads()`** и в `BROKEN_IMAGE_SOURCES` — иначе sweep удалит файлы, на которые ссылается документация, или они не попадут в отчёт о битых изображениях
- **Картинка — всегда `doc_images`, а не `doc_files`**: загрузка через «Картинка»/Ctrl+V/drag&drop идёт в `POST /api/docs/images` (`uploadImage`), поэтому у каждой картинки есть `caption` и строка с полем подписи. `ensureDocsTables()` при старте конвертирует legacy-строки `doc_files` с картинкой (mime `image/%` или расширение) в `doc_images` с тем же `path`/`article_id` — не возвращайте картинки в `doc_files` и не убирайте этот перенос, иначе у них снова пропадёт подпись
- **Подпись картинки — `docs-caption-input`**: поле есть у каждой картинки и в таблице «Вложения» редактора (включая картинки, которые встречаются в теле, но ещё не зарегистрированы — у них `data-file-id="body:<path>"`), и у блока «Картинки» в просмотре статьи (только `can_edit`). Сохранение идёт `PUT /api/docs/images/:id`, сервер синхронизирует `caption` в alt Markdown (`![подпись](path)`, пустая подпись → `![](path)`); для строк без записи в `doc_images` alt правится локально в теле. Новые картинки вставляются как `![](path)` — имя файла подписью не становится
- **Бэкап**: `doc_sections`/`doc_articles`/`doc_images`/`doc_files` входят в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, в `buildBackupArchive` (у `doc_files` там же отдельный `SELECT` — таблица была добавлена в списки нормализации раньше выгрузки, и архив молча отдаёт `doc_files: []`), в `normalizeRestoreData` (`docSections`/`docArticles`/`docImages`/`docFiles`, путь — `optUploadPath`) и в restore. Restore вставляет разделы сначала с `parent_id = NULL`, затем отдельным проходом проставляет родителей (иначе FK на ещё не вставленного родителя); у статей `author_id` и у картинок `article_id`/`uploaded_by` берутся через `(SELECT id …)`, отсутствующая ссылка даёт `NULL` (колонки nullable). `doc_images`/`doc_files` удаляются/вставляются вместе с остальными таблицами и до `users`
- **`photo_jobs` в restore вставляются после `entry_photos`/`group_photos`**: существование `group_photo_id` проверяется селектом по `group_photos` — если цикл идёт раньше вставки самих групповых фото, все job'ы по фото групп молча пропускаются, а их `before_path`/`after_path` потом уносит `sweepOrphanedUploads`. Изменение состава `photo_jobs` или порядка restore-INSERT синхронизируй с этим правилом
- **Markdown-рендерер — свой, без зависимостей**: `public/js/md.js` (`window.WhatIDoMD.render`). Разрешены заголовки h1–h4, параграфы, списки (в т.ч. вложенные и чекбоксы), цитаты, код (inline и блок), таблицы, `hr`, ссылки и картинки. HTML экранируется **до** разметки, URL пропускает только `http(s)` и `/uploads/<name>` — хранимый XSS через тело статьи невозможен, `DOMPurify`/`marked` не нужны. Картинки рендерятся через `thumbUrl()` (`thumbSrc`, если доступен) с полным путём в `data-img` — лайтбокс открывает оригинал
- **Страницы**:
  - `public/docs.html` + `public/js/docs.js` — дерево слева (сворачивание в `localStorage`, поиск, стрелки порядка у админа), просмотр статьи справа, инлайн-редактор с панелью Markdown и живым предпросмотром. Картинки вставляются кнопкой, Ctrl+V и drag&drop; `Ctrl/Cmd+S` сохраняет, `beforeunload` предупреждает о несохранённых правках. Статья в адресе — `#a=<slug>`
  - `public/docs-public.html` + `public/js/docs-public.js` — самостоятельная публичная страница без `admin.js`, тот же рендерер; `?slug=`
  - пункт сайдбара `docs` («Документация», иконка `book-open-text`) — в массиве `base` в `public/admin.js`
- **Новая страница/поле**: не забудьте про `data-page="docs"`, `buildSidebar()` и `renderIcons()` после перерисовки дерева; иконки для `data-lucide` брать из уже используемых в `public/` имён (бандл Lucide 1.44 — PascalCase-экспорты)

### 3s. Календарь (`lib/calendar.js`, `server.js`, `public/calendar.html`, `public/js/calendar.js`)
- **Страница** — 4 вида ( Day / Week / Month / Agenda ), неделя основная. Первый день недели и отображаемый диапазон времени настраиваются в разделе «Календарь» на `settings.html`: `calendar_week_start` (`0..6`, по умолчанию `1` — понедельник) и `calendar_day_start`/`calendar_day_end` (по умолчанию `08:00`/`21:00`). Календарь читает их из `GET /api/public-settings`; сетка расширяется за пределы диапазона, если событие выходит раньше начала или позже конца. Валидация — `normalizeCalendarWeekStart`/`normalizeCalendarDayTime`/`calendarDayRange` в `lib/calendar.js`. Никаких новых библиотек и `public/vendor/fullcalendar*` — сетка на CSS Grid + ванильный JS. Пункт сайдбара `calendar` между «Журналом» и «Отчётами»: сид в `lib/sidebar.js` и fallback в `public/admin.js` (иконка `calendar-days`), `data-page="calendar"`
- **Личные события** — `calendar_events.user_id`, только владелец видит и меняет свои события, админ **не** видит чужие. Мутации чужого id — 404 (не 403). Мягкое удаление (`deleted_at`/`purge_at` через `trashPurgeDays()`), физическая чистка в `purgeScheduledDeletions()`. Восстановление — `PUT /api/calendar/events/:id/restore`, признак удалённого EVENTS не рассылается
- **Конвенция `all_day`** — локальная полночь дня начала → локальные `23:59` того же дня; на клиенте `dtInputToIso('<date>T00:00')` / `dtInputToIso('<date>T23:59')`; в сетке такие события идут в строку «Весь день», а не в часовую сетку. Событие через полночь режется по дням (`↔` в плашке), а не рисуется за пределами колонки
- **Повторение** — `none|daily|weekly|monthly|yearly` + опциональный `repeat_until DATE`. Разворачивание серии — **на сервере** в `listCalendarEvents()` SQL через `generate_series` + `LATERAL`; генерация начинается от локального начала серии (`starts_at AT TIME ZONE $TZ$`), а не от начала окна, иначе съедет фаза недельных/месячных повторов. Границы окна для `TIMESTAMPTZ` — только `$TZ$` + `bindTz`, зона приходит из `appTimezone()`. Редактирование/удаление меняет всю серию (исключений в MVP нет); клиент при редактировании должен подставлять `starts_at`/`ends_at` серии, а не дату конкретного вхождения. Месячное повторение 31-го числа в коротких месяцах прыгает по правилам Postgres — допустимо
- **Read-only источники «Из системы»** — `groups` (занятия по `day_of_week`/`time_start`/`time_end`), `lesson_reports` (DATE + TIME), `digests` (опубликованные, не скрытые `hide_at`). Список приходит в `{ sources }` того же `GET /api/calendar/events`, цвета `green`/`purple`/`orange`, клик ведёт в `groups.html` / `lessons.html` / `digest.html`, а не в редактор. Не-admin фильтруется `branchScope` (пустой список филиалов → `1 = 0`); digests видны всем авторизованным. Чекбоксы источников и личного календаря хранятся в `localStorage.calSources` как список **скрытых** id (включая `personal`); вид и якорь — `calView`/`calAnchor`
- **REST вместо SSE** — `/api/events` уже занят SSE, календарные роуты только `/api/calendar/events*` и admin-роуты `/api/calendar/history*` (`apiLimiter` только на GET). Нового SSE-канала и Redis-кэша нет: данных мало, а инвалидация на каждую мутацию — лишний риск и лишнее соединение в бюджете HTTP/1.1. Все даты/время на клиенте — только хелперы `public/js/datetime.js`: `todayIso`, `isoAddDays`, `isoDow`, `fmtHmStr`, `fmtDateOnlyLongIso`, `fmtDayMonthIso`, `fmtMonthYearIso`, `dtToLocalInput`, `dtInputToIso`. Прямых `toLocale*`/`new Date('YYYY-MM-DD')` в `calendar.js` быть не должно; «сейчас» и красная линия — по зоне приложения (`nowHm()`), обновляются раз в минуту
- **Бэкап** — `calendar_events` в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES`, выгружается в `buildBackupArchive`, нормализуется в `backup-restore.js` (цвет/повтор/напоминания по allowlist, `deleted_at`/`purge_at` сохраняются), в restore удаляется до `DELETE FROM users` и вставляется после пользователей с проверкой владельца; проверка — `backup.selftest.js`
- **Напоминания** — `reminder_minutes` (0/5/10/15/30/60/120/1440, максимум 5) доставляются воркером `createCalendarReminderWorker` из `lib/calendar.js`: тик раз в 60 с, окно 24 ч назад, зона через `bindTz`/`appTimezone()`. Дедупликация — таблица `calendar_reminder_sent(event_id, user_id, occurrence_at, minutes)`, строки старше 7 суток чистятся; при ошибке доставки запись удаляется, чтобы тик мог повторить. Удалённые события и прошедшие вхождения не отправляются. Уведомление персональное (`userId` владельца, иконка `bell-ring`, `link: 'calendar.html'`), идёт через общий SSE уведомлений; новый SSE-канал и Redis-кэш не заводятся. Производная таблица `calendar_reminder_sent` в бэкап не входит
- **История действий** — таблица `calendar_action_log` (`event_ids INT[]`, `user_id` с `ON DELETE SET NULL` + снимок `user_name`, `action`, `before_state`/`after_state` JSONB со снимками событий, `created_at`). Логируются действия **всех** пользователей, но читать историю и отменять может только админ: `GET /api/calendar/history?limit=&offset=&user_id=`, `GET /api/calendar/history/:id`, `POST /api/calendar/history/:id/undo` — все под `requireAdmin`. Типы: `created|updated|deleted|restored|permanent_deleted|undone`; запись пишется внутри `lib/calendar.js` в тех же транзакциях, что и мутация (актор передаётся из роута как `actor: req.user`), одна строка на HTTP-действие (создание для нескольких пользователей — одна запись с несколькими снимками). Отмена любой записи — `undoCalendarAction()`: состояние приводится к `before_state` (создание → мягкое удаление, удаление → restore, физическое удаление → вставка строки с тем же id и `setval`), сама отмена тоже пишется как `undone`. Панель в `.cal-side` видна только админу, показывает 10 последних действий, подсказка справа, «Вся история» — модалка с постраничной загрузкой и фильтром по автору, клик по строке — модалка «Было/Стало» с кнопкой отмены. DDL — в `db/init.sql`, `db/migration.sql` и `ensureCalendarEventsTable()`; таблица входит в бэкап/restore и проверяется в `backup.selftest.js`

### 4. API Patterns
- **Middleware**: `requireAuth` — читает `X-Auth-Token`, 401 без валидной активной сессии. `requireAdmin` — самодостаточный (внутри вызывает `requireAuth`, если `req.user` ещё нет), 403 при `role !== 'admin'`. `optionalAuth` — для публичных страниц с персонализацией
- **Кэш браузера ослаблен: все ответы (страницы, `/api/*`, статика из `public/`) получают `Cache-Control: no-store`** (middleware перед `express.static`, исключения — только `/uploads/*` и `/vendor/*`), и `app.set('etag', false)` отключает ETag-ревалидацию. Причина: в части браузеров `no-cache` + ETag + HTTP/1.1-лимит соединений (страница держит до 3 постоянных SSE: `/api/events`, `chat`, `notifications`) приводил к вечному «Загрузка...». Хендлеры, задающие свой заголовок позже (`sendImageThumb` — `immutable` на год, `/uploads/*`, `/api/files/:token`, favicon, SSE `no-cache, no-transform`), его перебивают — не «чините» это. Фронтенд-загрузчики (`journal.js`, `modules.js`) обязаны обрабатывать сбой запроса и показывать ошибку с кнопкой «Повторить», а не оставлять «Загрузка...» навсегда. SSE-бюджет на вкладку критичен: браузер лимитирует 6 соединений на хост для HTTP/1.1, каждая вкладка держит 1-2 постоянных SSE (`/api/events` страницы + `/api/notifications/stream` в `admin.js`, отложен на 3 с). Поэтому `connectChatStream()` в `admin.js` вызывается **только при** `document.body.dataset.page === 'chat'` (бейдж непрочитанных чата на остальных страницах живёт `setInterval(loadChatUnread, 30000)`). Новые постоянные соединения на страницах не заводить без пересчёта бюджета: при дефиците слотов мутационные запросы (например, `PUT /api/entries/:id/photo/enhance`) молча встают в очередь браузера и гаснут по клиентскому таймауту («The operation was aborted», 0 байт передано). Скрипт `scripts/build.sh` собирает app через buildx bake
- **Филиалы**: `branchScope(user)` / `branchWhere(user, alias)` — для не-admin `user.branch_ids` (из `user_branches`) ограничивают выборку; у `admin` `ids = null` и фильтр не добавляется
- **Public routes**: `apiLimiter` (300/15min), `entryLimiter` (10/15min), `fileLimiter` (`FILE_LIMIT_MAX`, по умолчанию 1200/15min — применяется к миниатюрам `/uploads/thumb`, отдаче файлов `/api/files/:token`, вложениям чата и share; слишком низкое значение даёт 429 и заглушки «Нет фото» в карточках журнала/галереи) — все на `cache.rateLimitStore(...)`, не на `MemoryStore`
- **Responses**: JSON, `{ error: 'message' }` on failure, data directly on success
- **Pagination**: `limit` / `offset` query params, return `{ items, total }` or `{ entries, total }`
- **Filters**: `group_id`, `date_from`, `date_to`, `student_name`, `search`, `deleted`

### 5. Frontend (public/)
- Vanilla HTML/CSS/JS, no build step
- Each page = single HTML file + shared `admin.js` / `admin.css`
- API calls via `fetch` with `X-Auth-Token` (токен из `localStorage`); `X-Admin-Token` больше не используется и не работает
- Share pages (`share.html`, `links.html`) work without auth
- **Миниатюры фото — только `thumbSrc(p)`** из `public/admin.js` (`/uploads/...` → `/uploads/thumb/<name>`, `/api/files/...` → `?thumb=1`, `.originals/...` отдаёт `/uploads/.originals/<name>` — серверный роут уже уменьшает). В карточках, сетках и списках `<img src>` **обязан** идти через него; сервер кэширует результат в `uploads/.thumbs/` и отдаёт `immutable`. Ручной `${API}/uploads/thumb/...` в страничных хелперах (`photoThumb`, `sThumb`, `dashThumb`, `fbStudentThumb`, `studentThumbSrc`) — историческое дублирование, новому коду оно не нужно
- **`data-img` — это лайтбокс, а не миниатюра**: в него кладут полный путь (`${API}${p}`), иначе клик по фото открывает 480px вместо оригинала. `thumbSrc` в `data-img` — баг: `.journal-cards`/`.journal-card` (`public/js/journal.js`), `.group-cover` (`public/js/groups.js`) уже на этом падали

### 6. Docker / Compose
- **Dockerfile**: Node 22 Alpine, installs deps; внутренний корневой CA создаётся один раз, серверный сертификат выпускается/перевыпускается **в entrypoint** (`entrypoint.sh`) в `certs/`
- **docker-compose.yml**: сервисы `db`, `app`, `redis`, `s3` (+ опционально `tailscale`, `cloudflared`, `text-corrector`, `photo-ai`, `face-id`)
  - `db`: postgres:16-alpine, healthcheck, init.sql mounted
  - `redis`: redis:7-alpine, `--requirepass`, AOF, `maxmemory` + `allkeys-lru`, healthcheck, том `redis-data`, порт только на `127.0.0.1`
  - `app`: builds from Dockerfile, exposes 3003/3443, mounts `uploads` и `certs` (bind mount — сертификат переживает пересборку образа; **не** генерируется заново при каждом `--build`, иначе браузеры теряют принятый сертификат и сайт перестаёт открываться по HTTPS)
  - `tailscale`: host network, NET_ADMIN, runs `start-tailscale.sh` (funnel to 127.0.0.1:3443)
- **Env vars** (required): `ADMIN_PASSWORD`, `DB_PASSWORD`, `REDIS_PASSWORD`
- **Env vars** (optional): `REDIS_PREFIX` (default `whatido`), `REDIS_MAXMEMORY` (default `256mb`), `REDIS_CONNECT_TIMEOUT_MS` (default `5000`)
- **Port 443 on host** must be free (tailscale listens directly)

### 7. Tailscale Publication
- No external IP / port forwarding needed
- Access: `https://whatido.<tailnet>.ts.net` (inside tailnet + internet via Funnel)
- First run: `docker exec -it whatido-tailscale-1 tailscale up --hostname=whatido` → authorize in browser
- Enable Serve/Funnel in Tailscale admin console for the node
- Cert: корневой CA и серверный сертификат лежат в `certs/` (bind mount в app), создаются в `entrypoint.sh` и **не меняются** при пересборке; корневой CA раздаётся клиентам/GPO, в tailscale-контейнер монтируется read-only только `root-ca.pem`

### 8. Backup / Restore
- **Admin UI**: `POST /api/backup` — **фоновое задание**: роут создаёт запись `backup_tickets` со `status='building'`, отвечает `{ token, status: 'building', format_version }` сразу, а `setImmediate` запускает `runBackupJob(pool, token, deps)` (в `lib/backup-tickets.js`; deps: `buildBackupArchive`, `logAudit`, `pushNotification`). Повторный `POST` при незавершённом построении — 409. Ссылка `GET /api/backup/:token` живёт `BACKUP_TTL_MS` (30 мин), скачание можно повторять; не «сжигать» тикет `HEAD`-пробой, Express 4 отдаёт HEAD через GET-хендлер. `POST /api/restore` (upload `.tar.gz`) — как и раньше, ждёт загрузку
- **Хранение тикетов**: таблица `backup_tickets` (`status` = `building | ready | error`, `error`, `pinned`, `expires_at`; DDL в `db/init.sql` + `db/migration.sql` + `ensureBackupTicketsTable(pool)` из `lib/backup-tickets.js`, вызывается из `ensureUsersAndFirstAdmin()`), **в бэкап не входит** (как `sessions`/`api_keys`). Успех задания: `finishBackupJob` (файл/размер, `status='ready'`, `expires_at` заново на полные 30 мин) + аудит `backup.create` + уведомление `backup.create` (admin_only); сбой: `failBackupJob` (`status='error'`, `error` ≤500) + аудит `backup.create.error`, без уведомления. `pruneBackupTickets(pool)` удаляет истёкшие не-pinned записи (`building` не трогает) и держит не больше `BACKUP_TICKETS_MAX` = 3; `sweepBackupStorage(pool)` удаляет файлы старше TTL+5 мин, на которые не ссылается живая запись. Источник истины — БД, ссылка переживает перезапуск процесса
- **История бэкапов**: `GET /api/backup/tickets` (`requireAdmin`) — последние `BACKUP_HISTORY_LIMIT` (10) записей с `created_at`, `size`, `pinned`, `status`, `error`, `counts`, `file_exists`; это же источник статуса «формируется…» для UI — `settings.js` опрашивает раз в 30 с, при `building` раз в 2 с и блокирует `#backupBtn`; ответ `GET /:token` для `building` — 409, для `error` — 500 с текстом ошибки. `finishBackupJob` сохраняет состав архива в колонку `backup_tickets.counts` (JSONB, contents `counts` из `buildBackupArchive` — таблицы + `files`); по клику на бэкап UI раскрывает компактную сводку «таблица → строк» (two-column grid, `formatCount`). `POST /api/backup/tickets/:token/pin` ({ pinned: true | false }) — фиксация: pinned бэкап не удаляется ни `pruneBackupTickets`, ни `sweepBackupStorage`, срок жизни не считается; `DELETE /api/backup/tickets/:token` — удаляет запись и файл (`fs.rmSync`), штатный способ убрать pinned-архив. Аудит: `backup.pin` / `backup.unpin` / `backup.ticket.delete`. Файл — внутри контейнера, поэтому pinned-архив переживает `restart`, но не пересоздание контейнера. Одна `building`-запись разрешена (`hasBuildingJob`); оборванные рестартом задания `ensureBackupTicketsTable` переводит в `error` при старте. Маршруты `/api/backup/tickets*` регистрируются **до** `GET /api/backup/:token`; UI — chips по образцу bans-list (two-step confirm у удаления)
- **Scripts**: `scripts/backup.sh`, `scripts/restore.sh` (host-level)
- Формат архива: `tar.gz` с `data.json` + `uploads/`. Версия формата — `BACKUP_FORMAT_VERSION` в `backup-restore.js` (сейчас `2`), принимаются версии `1..2`; версия пишется в `data.json.version` и возвращается в ответе `POST /api/backup` и `POST /api/restore`
- `data.json` содержит `version`, `created_at`, `app` (версия/коммит), `counts` (строки по таблицам + `files`) и сами данные. Таблицы перечислены в `BACKUP_TABLES` — **при добавлении таблицы править её и в `buildBackupArchive`, и здесь**
- `sessions` в бэкап **не входит** намеренно: после restore все токены должны умереть. `audit_log`, `notifications`, `notification_reads`, `banned_ips`, `user_settings`, `user_notes` — входят
- Файлы: `storage.downloadAll` кладёт в архив всё, кроме регенерируемых `.thumbs/` и `.cache/`; `.originals/` (оригиналы фото до ИИ-обработки) **входят** и восстанавливаются через `uploadTree`
- Restore: валидация всего через `normalizeRestoreData` (`backup-restore.js`), транзакция с `DELETE` в FK-безопасном порядке → `INSERT` → `setval` по `BACKUP_SEQUENCE_TABLES` → файлы → `sweepOrphanedUploads()` → `loadBans()` → `invalidateAll()`
- **Большой архив и удалённый сервер**: `BACKUP_UPLOAD_LIMIT_MB` по умолчанию `0` — **без ограничения** (реальный предел задаёт диск); положительное значение включает `limits.fileSize` в multer. До загрузки `backupUploadGuard` сверяет `Content-Length` с лимитом (`413`) и вызывает `assertRestoreUploadSpace()` из `lib/restore.js` (нужно ~3× архива: загрузка + распаковка, иначе `507`). `UPLOAD_REQUEST_TIMEOUT_MS` в авто-режиме: максимум из `UPLOAD_TOTAL_LIMIT_MB * 7500` и `BACKUP_UPLOAD_LIMIT_MB * 7500`, а при `0` — 24 часа (`backupRequestTimeoutMs()`); `headersTimeout` ограничен 120 с. До распаковки `assertRestoreSpace()` проверяет свободное место ещё раз (~2× архива при уже загруженном файле); `tar.x` идёт с `tarEntryFilter()` (никаких `..` и symlink/hardlink). Ошибки распаковки больше не маскируются под «Неверный файл бэкапа»: `ENOSPC`/`EDQUOT` → `507`, битый архив → `400`. Если файлы не загрузились уже **после** `COMMIT`, сервер отвечает `500` с `data_restored: true` (БД восстановлена), а не молчит. Временные каталоги `wido-up-*`/`wido-rst-*` в `os.tmpdir()` подчищаются в `cleanupUpload()` и на старте (`sweepRestoreTempDirs()`), включая недописанные multer-загрузки (`req._uploadDir`). Через Cloudflare Tunnel/Tailscale Funnel большие архивы могут не дойти (лимит тела/таймаут прокси) — в README описан обход через loopback `curl` на самом сервере
- **Колонки, которые normalizeRestoreData обязана сохранять**: `groups.deleted_at`/`purge_at`, `entries.purge_at`. Потеря `deleted_at` воскрешает мягко удалённые группы как активные — это не «мелочь», а порча данных. `user_notes.sort_order` терять нельзя тоже: без неё порядок карточек схлопнется в сортировку по `updated_at`
- `sweepOrphanedUploads()` считает ссылками фото из `entries.photo_path`/`photo_original_path`, `project_files.path`, `group_photos`, `entry_photos`, `student_photos`, `modules.photo_path`, `students.photo_path`, `groups.cover_path`, `photo_jobs.before_path`/`after_path`, `settings.system_logo`, `chat_attachments.path`, `bookmarks.photo_path`, `student_face_refs.photo_path`, **`users.avatar`**, `digest_images.path`, `digests.preview_path` (не `users.photo_path` — такой колонки нет, опечатка валила весь `Promise.all` и отключала sweep целиком). **Каждая новая таблица/колонка с путём к файлу обязательно добавляется в `sweepOrphanedUploads()` и в `BROKEN_IMAGE_SOURCES`**, иначе sweep снесёт файлы как «сироты» при следующем рестарте контейнера (как уже было с картинками дайджеста). **Ошибка в любом из запросов глушит весь sweep**: `Promise.all` отклоняется, и «сироты» не удаляются ни в S3, ни локально. Правя список, сначала прогоняй его «на сухую» (собрать `refs` из тех же запросов и сравнить с `storage.listAll('')` + `fs.readdirSync(uploads)`), а не сразу рестартить с боевым sweep

---

## Common Tasks

Каждый рецепт ниже начинается с субагента-разведки (см. [Agent Workflow](#agent-workflow-обязательные-правила-работы)): пусть он найдёт нужные места и вернёт `путь:строка`, а правки вносит основной агент.

### Add a new API endpoint
1. Add route in `server.js` (group with related routes)
2. Use `requireAdmin` for admin, `apiLimiter`/`fileLimiter` for public
3. Validate input with helper functions
4. Use parameterized queries, transactions if multi-table
5. Call `logAudit(req, 'action.name', { ... })` for mutations
6. Return JSON, handle errors with appropriate status codes

### Add a database column/table
1. Update `db/init.sql` (CREATE TABLE / ALTER TABLE)
2. Update `db/migration.sql` (idempotent ALTERs)
3. Update `server.js` queries that SELECT/INSERT the table
4. Test: `docker compose down  && docker compose up -d --build`

### Add a frontend page
1. Create `public/newpage.html` (copy structure from existing)
2. Link in `public/admin.html` navigation if admin page
3. Use `admin.js` utilities: `api()`, `requireAuth()`, `formatDate()`, etc.
4. No build step — just refresh browser

### Modify file upload rules
- Edit `BLOCKED_EXT`, `ALLOWED_IMAGE_EXT`, `ADMIN_ALLOWED_EXT` constants
- Update Multer `fileFilter` functions
- Keep `MAX_TOTAL_UPLOAD_BYTES` and per-file limit in sync

### Migrate files to S3 / switch storage driver
1. `docker compose up -d s3`
2. `docker compose exec -T app node scripts/migrate-to-s3.js --dry-run` then without the flag (idempotent, size-checked, keeps local files)
3. `docker compose exec -T app node scripts/migrate-to-s3.js --verify-only`
4. Set `STORAGE_DRIVER=s3` in `.env`, `docker compose up -d app`
5. After verification: `docker compose exec -T app node scripts/migrate-to-s3.js --delete-local`
- Rollback: `STORAGE_DRIVER=local` + `docker compose up -d app`
- Do not run `--delete-local` before the app serves reads from S3 and the verification passes

---

## Testing & Verification

No automated test suite exists. Verify manually:

```bash
# Start stack
docker compose up -d --build

# Check logs
docker compose logs -f app

# Test API (replace LOGIN/PASS; X-Admin-Token больше не работает)
TOKEN=$(curl -s -X POST http://localhost:3003/api/auth/login \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"$LOGIN\",\"password\":\"$PASS\"}" | sed -E 's/.*"token":"([a-f0-9]+)".*/\1/')
curl -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/auth/me
# /api/groups — публичный (optionalAuth), 200 даже без токена:
# для проверки авторизации берите /api/auth/me или /api/users

# Run backup/restore scripts
./scripts/backup.sh
./scripts/restore.sh backups/whatido-backup-<date>.tar.gz

# Storage checks
docker compose up -d s3
docker compose exec -T app node scripts/migrate-to-s3.js --dry-run
docker compose exec -T app node scripts/migrate-to-s3.js --verify-only

# Redis checks
node redis.selftest.js                                  # unit + degradation, needs redis on 127.0.0.1:6379
node api.smoketest.js                                   # e2e, needs running stack
docker compose exec redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning INFO
docker compose stop redis && node api.smoketest.js      # app must keep working in-memory

# Backup checks
node backup.selftest.js                                 # unit, no stack needed
curl -sk -X POST https://127.0.0.1:3443/api/backup -H "X-Auth-Token: $TOKEN"   # -> {token, status:'building'}; готовность/counts — GET /api/backup/tickets
docker compose start redis                              # app reconnects on its own

# Audit diff checks
node diff.selftest.js                                   # unit, no stack needed

# External API checks
node api-keys.selftest.js                               # e2e, needs running stack
curl -H "X-Api-Key: wsk_..." http://localhost:3003/api/v1/me

# Chat checks (live tutor↔admin, attachments, isolation)
curl -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/chat/threads
curl -N "http://localhost:3003/api/chat/stream?token=$TOKEN"   # SSE, first frame is `ready`
curl -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/chat/unread
curl -X PUT    -H "X-Auth-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"body":"исправленный текст"}' http://localhost:3003/api/chat/threads/1/messages/42   # правка (только автор)
curl -X DELETE -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/chat/threads/1/messages/42  # удаление (автор или админ)
```

`diff.js` builds the audit payload for text changes: word-level segments
(`eq`/`del`/`add`), per-step stats (`added_words`, `removed_words`, `chars_before/after`) and a
light `summarizeChanges`/`stripDiffs` pair for the audit list. Two rules to keep:
the diff payload stored in `audit_log.target` must stay capped (it is rendered raw in the audit
UI), and `GET /api/audit` must keep stripping `diff` while `GET /api/audit/:id` returns it —
otherwise the list endpoint ships kilobytes of text per row.

Verify Redis state through `GET /api/system-info` → `cache` (`driver`, `ready`, `hits`, `misses`,
`fallbackOps`, `used_memory_human`, `keys`).

`GET /api/system-info` also returns a `stack` block (built by `getStackInfo()`, outside the
response cache so versions and load stay fresh): `app` (Node, PID, RSS/heap, uptime, version from
`package.json` + `public/version.json`), `deps` (installed versions of the main packages), `runtime`
(OS from `/etc/os-release`, kernel, arch, CPU count/model, loadavg, memory, container detection),
`database` (PostgreSQL version, host, pool counters), `cache` (driver, version, ready, keys, memory,
hits/misses, fallback ops) and `storage` (driver, endpoint, bucket). Hosts come from `URL.hostname`
only — credentials from `DATABASE_URL`/`REDIS_URL` must never reach the payload. The «Статус стека»
block on `public/settings.html` renders exactly this payload.

`api.smoketest.js` also locks the auth contract: only `X-Auth-Token` with a session token
authenticates, while `X-Admin-Token`, `Authorization: Bearer` and `ADMIN_PASSWORD` used as a
token must all be rejected with 401. If you change the auth scheme, update this test and the
Auth notes in this file together — a doc that drifts from the code is the failure mode this
guards against.

---

## Security Checklist (before any change)
- [ ] No SQL interpolation — only `$1`, `$2`...
- [ ] Upload path validation via `isSafeUploadPath` / `safeUnlink`
- [ ] File I/O через `storage.*`, ключи объектов не выходят за пределы бакета/`uploads/`
- [ ] Rate limiter on new public routes
- [ ] Admin routes behind `requireAdmin`
- [ ] New auth paths checked against the contract in `api.smoketest.js`, docs updated in the same change
- [ ] API-ключи: в БД только хеш+префикс, секрет возвращается один раз; любая мутация ключа зовёт `invalidateApiKeys()`
- [ ] No secrets in code — only via env vars
- [ ] Helmet headers present (already global)
- [ ] CORS disabled (no `cors` middleware)

---

## File Map (key files)

| File | Purpose |
|------|---------|
| `server.js` | Entire backend (Express, routes, DB, uploads, backup) |
| `storage.js` | Storage abstraction: `local` and `s3` drivers, key normalization, cache/thumb helpers |
| `redis.js` | Redis abstraction: cache, counters, rate-limit store, pub/sub, in-memory fallback |
| `redis.selftest.js` | Self-tests for `redis.js`, including behaviour with Redis unavailable |
| `diff.js` / `diff.selftest.js` | Word-level text diff and audit change payload; self-tests |
| `backup-restore.js` / `backup.selftest.js` | Backup format version, `normalizeRestoreData` validation of restore payloads, backup table lists; self-tests |
| `lib/backup-tickets.js` | Бэкап-тикеты: таблица `backup_tickets`, создание/поиск/удаление, prune (TTL + Cap 3), sweep каталога архивов с защитой pinned, эндпоинты истории/фиксации у роутов в `server.js` |
| `api.smoketest.js` | End-to-end API smoke test against a running stack |
| `api-keys.selftest.js` | Self-tests for external API: `X-Api-Key` auth, scopes, branch scoping, rate limit, rotate/revoke |
| `worker.js` | Background AI auto-check workers: entry messages, lesson-report template check, photo enhance |
| `db/init.sql` | Initial schema (runs on fresh DB) |
| `db/migration.sql` | Idempotent migrations for existing DBs |
| `docker-compose.yml` | Service definitions (app, db, s3, tailscale) |
| `docker-compose.minio.yml` | Override: S3 service backed by MinIO instead of SeaweedFS |
| `Dockerfile` | App image build |
| `entrypoint.sh` | Container entrypoint: creates the internal root CA once and issues/reissues the server leaf in `certs/` from `CERT_HOSTNAMES` |
| `install-whatido-cert.ps1` / `install-whatido-cert.cmd` | Windows installer for the **root CA** into Trusted Root; shipped inside the ZIP from `/api/setup/tls-package` |
| `public/*.html` | Frontend pages |
| `public/admin.js` | Shared frontend logic, модалка отчёта о занятии (`openLessonModal`), рендер сайдбара (`buildSidebar`) |
| `public/js/datetime.js` | Единая точка форматирования дат/времени: часовой пояс + 24h/12h. Подключается на всех страницах |
| `public/lessons.html` | Отчёты о занятиях: список, фильтры, редактирование |
| `public/chat.html` | Чат тьютор↔админ: список диалогов, лента сообщений, вложения (Ctrl+V) |
| `public/js/chat.js` | Логика чата: загрузка треда/сообщений, отправка, вставка файлов из буфера |
| `public/feedback.html` | Страница обратной связи (отзывы тьютора) |
| `public/shorts.html` | Короткие сообщения: журнал, отметка «Использовано», оценка уровня работы |
| `public/js/shorts.js` | Логика коротких сообщений: список, массовый ввод с дельтой, inline-переключатель used |
| `public/student.html` | Страница одного ученика: профиль, журнал, короткие сообщения, обратная связь, фото и лица (агрегат `GET /api/students/:id/overview`) |
| `public/js/student.js` | Логика страницы ученика: загрузка агрегата, вкладки, ленивая загрузка лиц |
| `public/notes.html` | Заметки: сетка карточек 4 в ряд, инлайн-стили `.note-*`, модалка редактирования |
| `public/js/notes.js` | Заметки: рендер карточек, CRUD, drag-and-drop порядок (`bindDrag`/`persistNoteOrder`) |
| `public/bookmarks.html` | Закладки: сетка карточек (логотип/обложка), поиск, drag-and-drop порядок |
| `public/js/bookmarks.js` | Закладки: CRUD, загрузка картинки, скрытие и порядок карточек |
| `public/digest.html` | Дайджест: список важных сообщений, модалка создания/редактирования |
| `public/js/digest.js` | Дайджест: загрузка, создание, редактирование, удаление, закрепление сообщений |
| `lib/digest.js` | Бизнес-логика дайджеста: таблица `digests`, CRUD, права доступа, закрепление |
| `lib/calendar.js` | Календарь: таблица `calendar_events`, валидация, повторение через `generate_series`, личные события и источники «Из системы» |
| `public/calendar.html` | Календарь: 4 вида (день/неделя/месяц/повестка), мини-календарь, источники, модалка события (page-local CSS) |
| `public/js/calendar.js` | Календарь: сетка CSS Grid, drag-to-create, раскладка пересечений, CRUD, localStorage (`calView`/`calAnchor`/`calSources`) |
| `lib/sidebar.js` | Дефолтные пункты сайдбара (`DEFAULT_ITEMS`), таблица `sidebar_items` |
| `face-id/app.py` | Face-ID сервис: детект лиц и эмбеддинги (insightface / ArcFace), `/health`, `/detect`, `/compare` |
| `public/js/feedback.js` | Логика обратной связи: список, модалка, выбор short_messages, ИИ-очередь |
| `scripts/backup.sh` | Host-level backup script (DB dump + storage export) |
| `scripts/restore.sh` | Host-level restore script (DB dump + storage import) |
| `scripts/storage-sync.js` | Export/import all storage objects (used by backup/restore) |
| `scripts/migrate-to-s3.js` | One-off/idempotent migration `uploads/` -> S3 bucket |
| `scripts/deploy.sh` | Deploy script (pull master, build image with commit version, restart app) |
| `scripts/build.sh` | Локальная сборка образа app через buildx bake (`--allow=network.host`) без git pull, затем `up -d --force-recreate app` |
| `start-tailscale.sh` | Tailscale container entrypoint |
| `.env.example` | Env var template |

---

## Do Not

- ❌ Add dependencies without updating `package.json` and rebuilding
- ❌ Write files outside `uploads/` or `certs/`
- ❌ Touch `uploads/` with `fs.*` in request/worker code — use `storage.*` (files may live only in S3)
- ❌ Run `migrate-to-s3.js --delete-local` before verification and cutover
- ❌ Expose the S3 API port publicly (only `127.0.0.1` in compose)
- ❌ Expose the Redis port publicly (only `127.0.0.1` in compose)
- ❌ Call `fs.*`/`pg` directly for cache, counters or pub/sub — use `redis.js`
- ❌ Make Redis a hard dependency: any new Redis-backed path must keep the in-memory fallback
- ❌ `await client.connect()` without a timeout — it never rejects while Redis is unreachable
- ❌ Cache authorization-relevant data without an invalidation path on the mutation
- ❌ Commit `.env`, `certs/`, `uploads/`, `backups/`, `node_modules/`
- ❌ Expose DB port (5432) outside docker network
- ❌ Use `eval`, `Function` constructor, or dynamic code execution
- ❌ Add comments to code (this file excepted)
- ❌ Добавлять новую логику/функции в `server.js` — выносить в `lib/<домен>.js` и подключать `require`'ом (см. 1a)
- ❌ Read/search the repo in the main agent when the work can be delegated to a subagent
- ❌ Load whole files (`server.js`, `worker.js`, `storage.js`, `redis.js`, `public/js/*.js`, `README.md`) or raw command output into the main context — delegate and filter (`grep -n`, `head`, line ranges)
- ❌ Give a subagent an open-ended "explore the whole project" task, or omit the project rules from its `systemPrompt` — it does not inherit the main context
- ❌ Treat a subagent report as the final word: coordinate, edit and verify the result yourself (`git diff`)

---

## Quick Commands

```bash
# Обновление приложения: собирается только app, photo-ai/face-id не трогаются.
# Не «docker compose up -d --build app»: build network: host в docker-compose.yml требует
# привилегии --allow=network.host, которых docker compose build не передаёт
# (новые BuildKit отвечают «additional privileges requested»). Скрипт делает сборку
# через buildx bake из `docker compose build --print` и затем перезапускает app
./scripts/build.sh

# Полная пересборка всех образов (включая photo-ai/face-id) — тоже без --allow упадёт на новых BuildKit;
# собирайте по одному сервису: ./scripts/build.sh для app, вручную docker buildx bake для прочих.
# Не использовать для деплоя: у photo-ai тяжёлый слой с весами, а `down` перед ним останавливает сайт на всё время сборки
docker compose up -d --build

# Обновление на сервере (pull master + сборка образа с версией коммита + перезапуск app)
./scripts/deploy.sh

# App logs
docker compose logs -f app

# DB shell
docker compose exec db psql -U app -d whereldo

# Redis status and cache keys
docker compose exec redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning DBSIZE
docker compose exec redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning KEYS 'whatido:*'

# S3 storage status and migration verification
docker compose up -d s3
docker compose exec -T app node scripts/migrate-to-s3.js --verify-only
docker compose exec -T app node scripts/migrate-to-s3.js --delete-local

# Tailscale status
docker exec -it whatido-tailscale-1 tailscale status

# Manual funnel restart
docker exec whatido-tailscale-1 tailscale funnel --bg --yes https://127.0.0.1:3443
```
