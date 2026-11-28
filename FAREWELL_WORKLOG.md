# Ворклог: «Прощальное сообщение» (farewell message)

> Отчёт для передачи работы между агентами. Обновлять после каждого шага.
> Дата старта: 2026-11-12. Статус: **завершено, задеплоено** (коммит 887e461, сборка app от 2026-11-12T10:15+03).

## Задача (как поставлена пользователем)

На страницу `feedback.html` добавить кнопку открытия модалки «Прощальное сообщение».
Поля модалки:

1. Фамилия имя (резидент).
2. Тема.
3. Кнопка «Выберите отзывы для прощального сообщения (отмечены все)» — список всех
   отзывов по этому ученику, каждая строка: **дата — тема — короткое начало текста в две строки**,
   чекбоксы, отмечены все по умолчанию.
4. «Шаблон / пожелания для прощального сообщения» — ранее написанные прощальные сообщения
   про этого же ученика: последние 5, выбор кнопками с датами; плюс выбор модели и промпта
   для генерации (параметры — через кнопку настроек, как у отзыва).
5. Кнопка «Отправить в очередь» (очередь ИИ, как у отзыва).

Окно работает по аналогии с `#feedbackModal`. Система на любом шаге не должна ломать сайт.

## Принятые архитектурные решения

- Новая таблица **`farewell_messages`** (не мешает существующим): `id, resident, topic,
  source_feedback_ids INT[]`, `template_id INT NULL` (ссылка на прежнее прощальное),
  `template_text TEXT` (снимок текста шаблона — не пропадает при удалении оригинала),
  `prompt TEXT` (пожелания/инструкции из модалки), `ai_profile TEXT`, `ai_status`
  (`pending|processing|done|error`), `text`, `ai_error`, `ai_prompt`, `ai_model`,
  `ai_duration_ms`, `author_id` (FK users ON DELETE SET NULL), `created_at, updated_at`.
- Логика — в новом модуле **`lib/farewell.js`** (CommonJS, по правилу 1a AGENTS.md).
  Роуты в `server.js` — тонкие (валидация + вызов lib).
- Схема в трёх местах: `db/init.sql`, `db/migration.sql`, `ensureFarewellTable(pool)`
  (вызов из `ensureUsersAndFirstAdmin()` в server.js).
- Воркер **`createFarewellWorker`** в `worker.js` (там живут все ИИ-воркеры):
  claim `FOR UPDATE SKIP LOCKED`, `pending → processing → done|error`, MAX_ATTEMPTS 3,
  самодостаточные копии `resolveActiveProfile`/`callModel` (в feedback-воркере они в замыкании —
  сознательно не трогаем существующий код, чтобы не сломать отзывы).
- Видимость: админ видит все; не-admin — только **свои** (`author_id = user.id`).
  Уведомления — `admin: true` (у прощальных нет branch_id, не-admin-фид было бы утечкой).
- Кэш на список прощальных v1 — **нет** (мелкий запрос, исключает класс багов «устаревший кэш»).
- SSE: новое событие `farewell_status` на `EVENTS_CHANNEL`, фронт слушает в `connectFeedbackLive()`.
- Уведомления: `farewell.ai.done` + `farewell.ai.error` (NOTIFY_TYPES + сиды в обоих SQL).
- Глобальной настройки промпта v1 **нет**: промпт приходит из модалки; дефолт — константа
  `FAREWELL_AI_DEFAULT_PROMPT` в `lib/farewell.js`. (TODO-кандидат: настройка `farewell_ai_prompt`.)

## Шаги

| # | Шаг | Статус |
|---|-----|--------|
| 1 | Ворклог создан | ✅ сделано |
| 2 | `lib/farewell.js`: константа промпта, `ensureFarewellTable(pool)`, create/list/templates/retry/find, валидация source_feedback_ids | ✅ сделано |
| 3 | `db/init.sql` + `db/migration.sql`: DDL таблицы + сиды `notify_farewell_*` | ✅ сделано |
| 4 | `server.js`: require lib и воркера, NOTIFY_TYPES, SSE-ветка `farewell_status`, роуты GET/POST `/api/farewells`, `/api/farewells/templates`, `/api/farewells/:id/ai/retry`, FAREWELL_WAKE_CHANNEL, `onFarewellDone`, старт воркера | ✅ сделано |
| 5 | `worker.js`: `createFarewellWorker` + экспорт | ✅ сделано |
| 6 | `public/feedback.html`: кнопка `#farewellBtn`, модалка `#farewellModal`, модалка настроек `#fwSettingsModal`, блок списка прощальных, page-local CSS | ✅ сделано |
| 7 | `public/js/feedback.js`: открытие/сброс модалки, загрузка отзывов ученика (точный матч имени), шаблоны (5 кнопок с датами), синк моделей из `#fbModel`, отправка, список + SSE `farewell_status`, retry | ✅ сделано |
| 8 | Проверки: `node --check` всех затронутых файлов; прогон миграции в транзакции с ROLLBACK (если стек поднят) | ✅ сделано (см. «Проверки») |
| 9 | Бэкап/restore: `farewell_messages` в `BACKUP_TABLES` + `BACKUP_SEQUENCE_TABLES`, `normalizeRestoreData`, `buildBackupArchive`, DELETE/INSERT в restore; `backup.selftest.js` PASS | ✅ сделано |
| 10 | Обновить этот ворклог финальным резюме | ✅ сделано (этот блок) |

## Точки правки (быстрая карта для следующего агента)

- `lib/farewell.js` — весь домен: `FAREWELL_AI_DEFAULT_PROMPT`, `ensureFarewellTable(pool)`,
  `createFarewell`, `listFarewells`, `listFarewellTemplates`, `findFarewell`, `setFarewellStatus`,
  `FAREWELL_RESIDENT_MAX=200`, `FAREWELL_TOPIC_MAX=500`, `FAREWELL_PROMPT_MAX=15000`.
- `server.js`:
  - строка ~9: require воркеров (+ `createFarewellWorker`);
  - строки ~65-71: require lib-модулей (+ `./lib/farewell`);
  - строка ~225: `FAREWELL_WAKE_CHANNEL`;
  - `NOTIFY_TYPES` (~строка 376): `farewell.ai.done`, `farewell.ai.error` (admin: true);
  - `dispatchEvent` (~строка 260): ветка `farewell_status`;
  - `onFarewellDone` (рядом с `onFeedbackDone`, ~строка 7052);
  - роуты `/api/farewells*` (рядом с feedback-роутами, `templates` зарегистрирован до любого `/:id`);
  - старт воркера в IIFE (~строка 15484, после `feedbackWorker`).
- `worker.js`: `createFarewellWorker` (рядом с `createFeedbackWriter`, ~1148) + `module.exports`.
- `db/init.sql`: DDL `farewell_messages` + сиды notify (рядом с feedback-сидами ~598).
- `db/migration.sql`: DDL + сиды (рядом с feedback-блоком ~777-860).
- `public/feedback.html`: кнопка в `.filters`, секция списка, `#farewellModal`, `#fwSettingsModal`, CSS.
- `public/js/feedback.js`: блок `fw*` функций (открытие/загрузка/отправка/список/SSE) + биндинги в DOMContentLoaded.

## Контракты API (для фронта и внешних интеграций)

- `GET /api/farewells?limit=&offset=&resident=&deleted=&sent=` → `{ items, total }`
  (item: все поля строки; админ — все, не-admin — свои; `sent=1|0` — только отправленные/неотправленные).
- `GET /api/farewells/templates?resident=` → `{ items: [{ id, created_at, text }] }` —
  последние 5 `done`-записей по резиденту (ILIKE), для кнопок-шаблонов.
- `POST /api/farewells` `{ resident, topic?, source_feedback_ids[], template_id?, prompt?, ai_profile? }`
  → 201 + строка (всегда в очередь, `ai_status='pending'`). Валидация: resident обязателен,
  ids — положительные int, у не-admin каждый id проверяется на доступность филиала.
- `POST /api/farewells/:id/ai/retry` → `{ ok: true }` (автор или админ).

## Проверки

- `node --check server.js worker.js lib/farewell.js backup-restore.js public/js/feedback.js public/admin.js` — без ошибок.
- `node backup.selftest.js` — OK.
- `psql` прогон `db/migration.sql` в транзакции с ROLLBACK + контрольные SELECT — ошибок нет,
  таблица и сиды `notify_farewell_*` создаются корректно (откат сделан, БД не тронута).
- Проверка живого стека после деплоя — ✅ выполнена (логи старта чистые, таблица создана,
  роуты зарегистрированы, разметка страницы отдаётся). Интерактивную проверку в браузере
  (кнопка → модалка → отправка → статус в списке) — сделать руками у пользователя/агента
  с доступом к UI: остальное проверено на уровне API и БД.

## Шаги (дополнение: сохраняемый промпт, 2026-11-12, вторая итерация)

| # | Шаг | Статус |
|---|-----|--------|
| 11 | Промпт прощального стал сохраняемым (персональный, как в отзывах): ключи `farewell_prompt` / `farewell_prompts` / `farewell_profile` в `user_settings`; allowlist+лимиты в `server.js` (`USER_SETTINGS_KEYS/LIMITS`), зеркало `farewell_prompts` → `farewell_prompt` в `PUT /api/user-settings`, дефолт в `GET /api/user-settings`; лимиты в `USER_SETTING_VALUE_MAX` (backup-restore.js) | ✅ |
| 12 | Воркер: `resolveFarewellPrompt(row)` — личный промпт автора → константа; ключи `{resident} {topic} {wishes} {context}` (есть ключи — подстановка, нет — wishes добавляются в system, контекст уходит в user) | ✅ |
| 13 | Модалка настроек `#fwSettingsModal` расширена: модель ИИ (сохраняется как `farewell_profile`), редактор шаблонов промпта (select/имя/добавить/удалить), счётчик 15000, ключи с клик-вставкой, «Сбросить»/«Сохранить» | ✅ |
| 14 | Проверки `node --check` + `backup.selftest.js`, деплой и живая проверка | ✅ (коммит a853c2e, сборка 2026-11-12T10:34+03: логи старта чистые, разметка редактора промпта на странице отдаётся) |

Как это работает теперь:
- Поле «Шаблон / пожелания» в модалке прощального — разовые пожелания (`{wishes}` / «ПОЖЕЛАНИЯ АВТОРА»).
- Постоянный промпт редактируется кнопкой настроек (шестерёнка) в модалке прощального:
  шаблоны сохраняются в `user_settings` пользователя и подставляются при каждой генерации.
- Модель из настроек сохраняется (`farewell_profile`) и предвыбирается при открытии модалки.

## Шаги (третья итерация: отдельный ключ `{feedbacks}`, 2026-11-12)

Задача пользователя: отдельный ключ подстановки для отзывов, отмеченных галочками; блок
«Отзывы по пройденным модулям резидента (используй как основу содержания)», записи
хронологически от старого к новому, каждая с датой `[ДД.ММ.ГГГГ]`.

| # | Шаг | Статус |
|---|-----|--------|
| 15 | `worker.js` `processOne`: SELECT отзывов с `ORDER BY f.feedback_date ASC, f.id ASC` (хронология старый→новый); блок `feedbacksBlock` с заголовком «Отзывы по пройденным модулям резидента (используй как основу содержания):» + пояснение про хронологию; формат записи `[ДД.ММ.ГГГГ] - Тема - Текст отзыва` (одна строка, текст в одну строку через `replace(/\s+/g,' ')`, обрезан `FEEDBACK_TEXT_CAP`, без темы — `без темы`); пусто → «…не выбраны»; ключ `feedbacks` в `keys` и в regex `hasKeys`; `context` собирается как раньше (блок входит в `{context}`) | ✅ |
| 16 | `public/feedback.html` `#fwPromptKeys`: чип `<code>{feedbacks}</code>` с описанием (клик-вставка работает автоматически — обработчик берёт текст из `code`) | ✅ |
| 17 | Проверки `node --check worker.js` + `backup.selftest.js` | ✅ |
| 18 | Деплой `./scripts/build.sh`, живая проверка логов | ✅ (см. «Проверки») |

Примечания:
- Формат даты `[ДД.ММ.ГГГГ]` — строковый срез чистой DATE-строки `YYYY-MM-DD` (`fmtDateRu` в
  `processOne`), без `new Date()` (правило 3e из AGENTS.md).
- `{feedbacks}` — то же содержимое, что входит в `feedbacksBlock` контекста; в промпте можно
  использовать и ключ, и просто `{context}`.
- Промпт с ключами перезаписывать в `user_settings` не нужно: новый ключ подставляется при
  следующей генерации, если пользователь вставит `{feedbacks}` в свой шаблон.

## Известные ограничения / TODO (не блокируют работу сайта)

- Нет мягкого удаления прощальных (`deleted_at`) и страницы/фильтров по ним — по мере надобности.
- Глобального промпта прощального в настройках админки нет — только персональные шаблоны
  и дефолтная константа; нет выключателя
  `farewell_ai_enabled` (воркер всегда включён; уведомления отключаются штатно в настройках).
- Список отзывов в модалке: сервер фильтрует по ILIKE `resident`, клиент уточняет точным
  совпадением имени (`normName`); отправленные отзывы берутся отдельным запросом
  (`status=sent`), т.к. без `status` API отдаёт только неотправленные. Лимит 100+100, берём последние 60.
- Список отзывов в модалке использует кэш `feedbacks:list` (FEEDBACK_LIST_TTL_MS) —
  только что созданный отзыв появится там с задержкой TTL.
- Внешний API `/api/v1` для прощальных не заведён (сознательно, v1).
- Контейнер пересобран и перезапущен `./scripts/build.sh` (коммит 887e461). Проверено на живом
  стеке: `Farewell AI worker started` в логах без ошибок, таблица `farewell_messages` создана
  при старте (17 колонок, DDL ниже в SQL-файлах), сиды `notify_farewell_*` в settings,
  роуты `/api/farewells*` отвечают 401 без токена (т.е. зарегистрированы и под requireAuth),
  `feedback.html` отдаёт разметку модалок.
- Иконки `mail-x`/`mail-warning` добавлены в `NOTIFY_ICONS` (public/admin.js) — при смене
  имён сверять с бандлом Lucide 1.44.
