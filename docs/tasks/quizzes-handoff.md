# Передаточный документ: тесты и опросы

**Ветка:** `feature/quizzes` (создана от `master`, коммит `56f1601`)
**Дата постановки:** 2026-12-01
**Статус:** реализовано и проверено на локальном стенде (см. §8), включая drag&drop, Markdown-описание, анонимные опросы, продолжение попытки после перезагрузки, автопроверку текстовых ответов и подписи к медиа
**Заказчик:** пользователь. Документ ведётся по ходу реализации: раздел «Журнал работ» в конце обновляется после каждого шага.

---

## 0. Как читать документ

1. `AGENTS.md` — главный источник правил (1a модульность, 2 БД/миграции, 3e дата/время, 3 файлы/загрузки, 4 API, 5 фронтенд, 8 бэкап). При расхождении приоритет у `AGENTS.md`.
2. Разделы 1–3 — требования, принятые решения и модель данных.
3. Раздел 4 — точки правки по файлам.
4. Раздел 5 — API, раздел 6 — фронтенд, раздел 7 — бэкап/инварианты файлов.
5. Раздел 8 — проверки, раздел 9 — журнал работ, раздел 10 — что осталось/известные ограничения.

Номера строк — снимок на момент написания; ищите по именам функций и маркерам, а не только по номерам.

---

## 1. Цель и объём

Новая предметная область «Тесты и опросы» — конструктор проверочных работ и опросов внутри WhatIDo:

- **Два вида:** `test` (есть правильные ответы, считается балл) и `survey` (правильных ответов нет, собирается статистика ответов).
- **Типы вопросов:** `single` (радиокнопки), `multiple` (флажки), `select` (выпадающий список), `matching` (соответствие: пары «подпись — ответ», при прохождении у каждой строки выпадающий список из всех введённых ответов), `line` (строка), `text` (многострочный текст), `number` (число), `date` (дата). Свободные ответы (`line`/`text`/`number`/`date`) в тестах проверяются автоматически по списку принимаемых ответов; для `number` сравнение числовое, для `date` — по дате, для `line`/`text` — по строке (`exact`/`contains`).
- **Медиа в вопросе и в ответе:** картинка, аудио, видео, произвольный документ. У вопроса и у варианта ответа — свой набор медиа с подписью и порядком. Плюс текст и описание у вопроса и у варианта.
- **Правильные ответы и веса:** у варианта — `is_correct` и вес `weight` (0..100, 2 знака). У вопроса — множитель `weight` и режим `partial_credit`. У теста — `pass_percent`.
- **Текстовые ответы в тестах проверяются автоматически** по списку принимаемых ответов (`exact` / `contains`); если список пуст — вопрос проверяется вручную.
- **Прохождение:** пользователь проходит опубликованный тест/опрос, сервер считает балл, сохраняет попытку и ответы; автор и админ видят статистику, участник — свои попытки. Незавершённая попытка **продолжается** после перезагрузки страницы.
- **Анонимные опросы:** опрос (`survey`) можно разрешить проходить по прямой ссылке без входа; ответы сохраняются без имени, попытка защищена одноразовым токеном.
- **Три внутренние страницы + одна публичная:** список, конструктор, прохождение/результаты/статистика, публичная страница анонимного опроса.

### Принятые решения

| Вопрос | Решение |
|---|---|
| Хранение | Отдельные таблицы `quizzes`, `quiz_questions`, `quiz_options`, `quiz_assets`, `quiz_attempts`, `quiz_attempt_answers`, модуль `lib/quizzes.js` |
| Логика | Вся бизнес-логика в `lib/quizzes.js`; в `server.js` — только роуты, валидация и вызовы модуля (правило 1a) |
| Медиа | Свой `multer` (`quizMediaUpload`) с белым списком `QUIZ_MEDIA_EXT` → `uploads/` → общий хук `storage.persist`. Картинки — через `/uploads/<name>` и `thumbSrc()`; аудио/видео/документы — `GET /api/quizzes/files/:name` (inline, `?play=1` + Range). Для анонимных опросов — отдельный `GET /api/public-quizzes/files/:name`, который проверяет, что файл принадлежит опубликованному анонимному опросу |
| Медиа до сохранения структуры | Загрузка независима от структуры: `POST /api/quizzes/assets` кладёт файл в `quiz_assets` без владельца и возвращает `id`; при сохранении теста структура ссылается на `asset_ids`, сервер проставляет владельца. Брошенные непривязанные ассеты чистит фоновая уборка (6 ч, порог 24 ч) |
| Владелец ассета | `quiz_assets` — ровно один владелец: `quiz_id` (материал теста) **или** `question_id`, **или** `option_id` (CHECK `quiz_assets_one_owner`). Вопрос/вариант при привязке обнуляют `quiz_id` |
| Медиа-подписи | `quiz_assets.caption` редактируется прямо в конструкторе (поле под файлом), сохраняется сразу через `PUT /api/quizzes/assets/:id`; в прохождении подпись показывается под файлом |
| Мин. длина ответа | `quiz_questions.min_length` (0..2000) — только для `line`/`text` и только при `required = true`. Поле «Мин. длина» появляется в конструкторе после включения «Обязательный». Сервер проверяет длину в `performSubmit` и отвечает 400; клиент блокирует отправку. Для `number`/`date` и при `required = false` значение обнуляется |
| Раскладка вариантов | `quiz_questions.options_inline` (для `single`/`multiple`): тумблер «Ответы в строку» в конструкторе, на страницах прохождения варианты рендерятся в `.qz-opts.inline` (flex-wrap). На `select` не влияет |
| Описание | Markdown. В конструкторе — кнопка «Предпросмотр Markdown», на страницах прохождения и в анонимном опросе — рендер через `public/js/md.js` (`WhatIDoMD.render`, HTML экранируется, URL только `http(s)` и `/uploads/`) |
| Порядок | `sort_order` у вопросов и вариантов. В конструкторе — drag&drop за ручку `⠿` (вопросы и варианты) плюс кнопки «выше/ниже» как fallback для тач-устройств. Отдельного reorder-роута нет: порядок фиксируется массивом при сохранении |
| Кэш | Не кэшировать структуру и статистику в Redis: инвалидация на каждую мутацию дороже выгоды (как у календаря) |
| SSE | Новый канал не добавлять. Используется существующий `/api/events` с типом `quizzes_changed` (`broadcastQuizzesChanged()`), список перезагружается при событии |
| Права | Админ — всё; тьютор — создаёт и правит **свои** тесты, проходит любые опубликованные. Чужой тест: 403 на мутации и статистику, 404 на чтение неопубликованного |
| Результаты | Видят автор, админ и сам участник. `survey` не считает балл, но сохраняет ответы для статистики; анонимные попытки видны автору как «Аноним» |
| Анонимные опросы | Флаг `quizzes.allow_anonymous`, только для `kind = 'survey'` и только при `is_published`. Прямая ссылка `quiz-public.html?id=N`. Попытка создаётся с `user_id = NULL` и случайным `anon_token`; отправка требует совпадения токена (`crypto.timingSafeEqual`). Публичные роуты под `apiLimiter`/`fileLimiter`, структура отдаётся без правильных ответов |
| Soft-delete | Как у заметок/календаря: `deleted_at` + `purge_at` по `trashPurgeDays()`, физическая чистка в `purgeScheduledDeletions()`. Своя корзина в списке (`?deleted=1`), в общий `GET /api/trash` тесты не входят |
| Публикация | `is_published`; неопубликованный тест виден только автору и админу, проходить его нельзя |

---

## 2. Модель данных

DDL: `db/init.sql:914-1010`, `db/migration.sql:1204-1310` (+ guarded `DO`-блок для CHECK и идемпотентные `ALTER ... ADD COLUMN IF NOT EXISTS` для БД, созданных до расширения), `ensureQuizTables()` в `lib/quizzes.js:110`.

```
quizzes
  id            SERIAL PK
  title         VARCHAR(200) NOT NULL DEFAULT ''
  description   TEXT                                  -- Markdown
  kind          VARCHAR(16) NOT NULL DEFAULT 'test'   -- test | survey
  is_published  BOOLEAN NOT NULL DEFAULT false
  shuffle_questions BOOLEAN NOT NULL DEFAULT false
  shuffle_options   BOOLEAN NOT NULL DEFAULT false
  show_results      BOOLEAN NOT NULL DEFAULT true     -- разбор ответов после прохождения
  max_attempts      INT                               -- NULL = без ограничения
  time_limit_min    INT NOT NULL DEFAULT 0            -- 0 = без ограничения
  pass_percent      INT NOT NULL DEFAULT 60           -- только для test
  cover_path    TEXT                                  -- /uploads/<name>
  allow_anonymous BOOLEAN NOT NULL DEFAULT false      -- только для survey
  author_id     INT REFERENCES users(id) ON DELETE SET NULL
  created_at/updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  deleted_at/purge_at   TIMESTAMPTZ

quiz_questions
  id            SERIAL PK
  quiz_id       INT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE
  sort_order    INT NOT NULL DEFAULT 0
  kind          VARCHAR(16) NOT NULL DEFAULT 'single'  -- single | multiple | select | matching | line | text | number | date
  text          TEXT NOT NULL DEFAULT ''
  description   TEXT
  weight        NUMERIC(6,2) NOT NULL DEFAULT 1
  partial_credit BOOLEAN NOT NULL DEFAULT false
  required      BOOLEAN NOT NULL DEFAULT true
  min_length    INT NOT NULL DEFAULT 0                 -- минимальная длина ответа (line/text, required)
  options_inline BOOLEAN NOT NULL DEFAULT false        -- варианты в одну строку (single/multiple)
  text_match    VARCHAR(16) NOT NULL DEFAULT 'exact'   -- exact | contains
  accepted_answers TEXT[] NOT NULL DEFAULT '{}'        -- только для свободных типов (line/text/number/date) в тесте
  created_at/updated_at

quiz_options
  id            SERIAL PK
  question_id   INT NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE
  sort_order    INT NOT NULL DEFAULT 0
  text          TEXT NOT NULL DEFAULT ''
  description   TEXT
  is_correct    BOOLEAN NOT NULL DEFAULT false
  weight        NUMERIC(6,2) NOT NULL DEFAULT 1
  created_at/updated_at

quiz_assets
  id            SERIAL PK
  quiz_id       INT REFERENCES quizzes(id) ON DELETE CASCADE
  question_id   INT REFERENCES quiz_questions(id) ON DELETE CASCADE
  option_id     INT REFERENCES quiz_options(id) ON DELETE CASCADE
  kind          VARCHAR(16) NOT NULL DEFAULT 'file'   -- image | audio | video | file
  path          TEXT NOT NULL                          -- /uploads/<name>
  original_name TEXT
  mime          TEXT
  size_bytes    BIGINT
  caption       TEXT
  sort_order    INT NOT NULL DEFAULT 0
  created_by    INT REFERENCES users(id) ON DELETE SET NULL
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  CHECK (num_nonnulls(quiz_id, question_id, option_id) <= 1)

quiz_attempts
  id            SERIAL PK
  quiz_id       INT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE
  user_id       INT REFERENCES users(id) ON DELETE SET NULL   -- NULL = анонимная попытка
  status        VARCHAR(16) NOT NULL DEFAULT 'in_progress'   -- in_progress | done
  score         NUMERIC(8,2) NOT NULL DEFAULT 0
  max_score     NUMERIC(8,2) NOT NULL DEFAULT 0
  percent       NUMERIC(6,2) NOT NULL DEFAULT 0
  passed        BOOLEAN
  anon_token    TEXT                                         -- только для анонимных опросов
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  finished_at   TIMESTAMPTZ

quiz_attempt_answers
  id            SERIAL PK
  attempt_id    INT NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE
  question_id   INT REFERENCES quiz_questions(id) ON DELETE SET NULL
  question_text TEXT NOT NULL DEFAULT ''      -- снимок текста вопроса
  option_ids    INT[] NOT NULL DEFAULT '{}'
  answer_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb  -- вопрос + варианты на момент ответа
  text_answer   TEXT
  is_correct    BOOLEAN
  score         NUMERIC(8,2) NOT NULL DEFAULT 0
  max_score     NUMERIC(8,2) NOT NULL DEFAULT 0
```

### Правила подсчёта

- `single`: выбран ровно один вариант; верный → вес варианта, иначе 0.
- `multiple`, `partial_credit = false`: набор выбранных должен точно совпасть с набором правильных → сумма весов правильных, иначе 0.
- `multiple`, `partial_credit = true`: `sum(вес выбранных верных) − sum(вес выбранных неверных)`, обрезается в `0..sum(вес правильных)`.
- Балл вопроса = результат выше × `quiz_questions.weight`.
- `max_score` вопроса = `sum(вес правильных вариантов) × question.weight`.
- Свободные ответы (`line`/`text`/`number`/`date`) в тесте: если `accepted_answers` пуст → `score = 0`, `max_score = 0`, `is_correct = null` (ручная проверка). Иначе `max_score = question.weight`; `line`/`text` нормализуются (`normalizeAnswerText`: нижний регистр, `ё → е`, схлопывание пробелов, обрезка хвостовой пунктуации) и сравниваются по `text_match` (`exact` — полное совпадение, `contains` — принимаемый входит в ответ); `number` сравнивается как число (`normalizeNumberValue`: запятая и пробелы допустимы), `date` — как дата (`normalizeDateValue`: `ГГГГ-ММ-ДД` или `ДД.ММ.ГГГГ`); при совпадении `score = max_score`.
- `select` — выпадающий список с одним правильным вариантом; оценивается как `single`.
- `percent = max_score > 0 ? round(score / max_score * 100, 2) : 0`; `passed = kind = 'test' AND percent >= pass_percent`.
- `survey`: `is_correct` и `weight` при сохранении принудительно обнуляются, `score/max_score/percent = 0`, `passed = NULL`.

---

## 3. UX

### 3.1. `public/quizzes.html` — список

- Тулбар: поиск (название/описание), фильтр «Все / Тесты / Опросы», тумблеры «Только мои» и «Корзина».
- Кнопки «Новый тест» и «Новый опрос» в шапке: создают пустой тест и сразу открывают конструктор.
- Карточки: обложка или иконка, бейдж вида, название, описание (2 строки), число вопросов, попытки (`Попыток: N` / `Ответов: N`), автор, дата обновления, бейджи «Черновик/Опубликован», «Анонимный» (для анонимного опроса) и «Удалён».
- Действия: «Пройти» (опубликован), «Изменить», «Статистика» (автор/админ), «Удалить» (в корзину), «Восстановить» / «Удалить навсегда» в корзине.
- Клик по карточке открывает прохождение, клик по ссылке/действию не перехватывается карточкой.
- Пустое состояние и состояние ошибки с кнопкой «Повторить»; SSE `quizzes_changed` перезагружает список (дебаунс 400 мс).

### 3.2. `public/quiz-edit.html` — конструктор

- Липкая панель: «← К списку», название, бейдж «не сохранено», «Открыть» (предпросмотр) и «Сохранить».
- Сайдбар: название, описание (Markdown + «Предпросмотр Markdown»), тип (сегмент «Тест/Опрос»), порог сдачи (только тест), лимит попыток, лимит времени, тумблеры «Опубликован», «Перемешивать вопросы», «Перемешивать ответы», «Показывать результат», «Анонимное прохождение» (только опрос), обложка, материалы теста.
- Анонимный опрос: при `survey` появляется блок с чекбоксом и ссылкой `quiz-public.html?id=N` (кнопка «Копировать», «Открыть»). Ссылка показывается только после сохранения опубликованного опроса, иначе подсказка «Сохраните/опубликуйте».
- Вопросы: ручка drag&drop `⠿`, тип (`Один ответ`, `Несколько ответов`, `Выпадающий список`, `Строка`, `Многострочный текст`, `Число`, `Дата`), вес (только тест), текст, описание, «выше/ниже/удалить», вложения, «Частичный зачёт» (только тест + multiple), «Ответы в строку» (single/multiple), «Обязательный», «Мин. длина» (line/text при обязательном); для свободных типов в тесте — «Принимаемые ответы (по одному в строке)» и режим совпадения «Точное/Содержит» (для `number`/`date` сравнение всегда точное).
- Варианты: ручка drag&drop, текст, пояснение, чекбокс «верный» и вес (только тест), файлы, удаление. `single` автоматически снимает «верный» с остальных.
- Drag&drop: вопросы перетаскиваются за `⠿` в шапке карточки, варианты — за `⠿` в строке варианта; при перетаскивании подсвечивается цель, порядок сохраняется в состоянии и уходит на сервер при «Сохранить».
- Медиа: загрузка через `POST /api/quizzes/assets` (независимо от сохранения), подпись — поле под файлом (сохраняется сразу, `PUT /api/quizzes/assets/:id`), удаление сразу удаляет строку и файл; картинка открывается в `#imgModal`, аудио/видео — плеером, остальное — ссылкой.
- Сохранение: `PUT /api/quizzes/:id` целиком (структура + `asset_ids`); ответ сервера заменяет локальное состояние, «не сохранено» снимается.
- Валидация на клиенте повторяет серверную: минимум 2 варианта, все варианты заполнены, в тесте ровно один верный для `single` и хотя бы один для `multiple`.
- `Ctrl/Cmd+S` — сохранить, `beforeunload` — предупреждение, если есть несохранённые изменения.

### 3.3. `public/quiz.html` — прохождение, результаты, статистика

- Шапка: обложка, название, вид, вопросы, автор, лимиты, порог, бейджи; описание рендерится как Markdown; материалы теста.
- Вкладки: «Пройти», «Мои попытки», «Статистика» (только автор/админ).
- «Пройти»: если есть незавершённая попытка (`current_attempt`), она **сразу продолжается** — вопросы, прогресс и таймер считаются от её `started_at`. Иначе кнопка «Начать» → `POST /api/quizzes/:id/attempts`.
- Вопросы по типу: радиокнопки (`single`), флажки (`multiple`), выпадающий список (`select`), строка (`line`), многострочный текст (`text`), число (`number`), дата (`date`); варианты `single`/`multiple` могут идти в одну строку (`options_inline`); под обязательным `line`/`text` показывается подсказка «Минимум N символов», отправка короче лимита блокируется; прогресс «Отвечено: N из M», таймер (при `time_limit_min > 0`, авто-отправка по нулю), «Начать заново» (перезапуск текущей попытки) и «Отправить ответы» (подтверждение, если остались обязательные без ответа).
- После отправки: для теста — балл, процент, полоса, «Сдано/Не сдано», разбор по вопросам (если `show_results`), включая автопроверку текстовых; для опроса — «Ответы сохранены».
- «Мои попытки»: таблица своих (для автора — всех, анонимные подписаны «Аноним»), «Открыть» → разбор.
- «Статистика» (автор/админ): попытки, участники, средний процент, сдали; по каждому вопросу — распределение по вариантам с полосами и отметкой верного, принимаемые ответы текстовых вопросов и свободные ответы (до 20 в превью).

### 3.4. `public/quiz-public.html` — анонимный опрос

- Отдельная страница без `admin.js` и без входа: `js/md.js`, `js/theme.js`, локальные хелперы.
- Интро: обложка, название, число вопросов, время, Markdown-описание, медиа, кнопка «Начать»; предупреждение, что ответы сохраняются без имени.
- После «Начать» создаётся анонимная попытка с токеном; вопросы с медиа, прогресс и таймер; «Отправить ответы» → «Спасибо».
- Медиа отдаётся публичным файловым роутом (только для файлов опубликованного анонимного опроса).
- `beforeunload` предупреждает, если попытка начата и не отправлена.

---

## 4. Точки правки (файлы)

| Файл | Что сделано |
|---|---|
| `lib/quizzes.js` | Весь домен: константы, `ensureQuizTables`, `httpError`/`quizError`, `canEditQuiz`/`quizWriteBlocked`, `normalizeAnswerText`/`normalizeAcceptedAnswers`, `listQuizzes`, `createQuiz`, `getQuiz`, `saveQuiz`, `softDeleteQuiz`, `restoreQuiz`, `deleteQuizPermanent`, `setCover`, `addAsset`/`updateAsset`/`deleteAsset`, `scoreTextAnswer`/`scoreQuestion`, `startAttempt` (с продолжением), `restartAttempt`, `performSubmit`, `submitAttempt`, `getPublicSurvey`, `startAnonymousAttempt`, `submitAnonymousAttempt`, `listAttempts`, `getAttempt`, `quizStats`, `purgeQuizzes`, `cleanupQuizAssets`. `module.exports` — в конце файла |
| `server.js:72-99` | `require('./lib/quizzes')` с алиасами (`setCover: setQuizCover`, `startAttempt: startQuizAttempt`, `restartAttempt: restartQuizAttempt`, `getPublicSurvey`, `startAnonymousAttempt`, `submitAnonymousAttempt`, …) |
| `server.js:332` | `quizzes_changed` в общей ветке `dispatchEvent` |
| `server.js:371-373` | `broadcastQuizzesChanged()` |
| `server.js:3037` | `await ensureQuizTables(pool)` в `ensureUsersAndFirstAdmin()` |
| `server.js:1806-1808, 1831` | `purgeQuizzes` + `safeUnlink` в `purgeScheduledDeletions()`, `quizzes: qcount` в ответе |
| `server.js:1924-1925` | `quiz_assets.path` и `quizzes.cover_path` в `sweepOrphanedUploads()` (запрос + spread-массив) |
| `server.js:1969-1970` | те же колонки в `BROKEN_IMAGE_SOURCES` |
| `server.js:7626-7690` | дамп: деструктуризация `qz, qq, qo, qa, qat, qaa` и 6 `SELECT` |
| `server.js:7708, 7718` | `counts` и данные архива |
| `server.js:8005-8010` | `DELETE` в restore (FK-безопасный порядок) |
| `server.js:8118-8185` | `INSERT` в restore: тесты (`allow_anonymous`) → вопросы (`text_match`, `accepted_answers`) → варианты → ассеты → попытки → ответы, с проверками FK |
| `server.js:15326-15690` | блок «Тесты и опросы»: multer, файловые роуты, CRUD, обложка, попытки (включая `/restart`), статистика, публичные роуты `/api/public-quizzes*`, интервал уборки |
| `db/init.sql:914-1010` | DDL + индексы (свежая БД) |
| `db/migration.sql:1204-1310` | тот же DDL + `ALTER ... ADD COLUMN IF NOT EXISTS` и guarded `DO`-блок CHECK (существующие БД) |
| `backup-restore.js:27, 35` | таблицы в `BACKUP_TABLES` / `BACKUP_SEQUENCE_TABLES` |
| `backup-restore.js:853-975` | нормализация `quizzes`/`quizQuestions`/`quizOptions`/`quizAssets`/`quizAttempts`/`quizAttemptAnswers` (включая `allow_anonymous`, `text_match`/`accepted_answers` с дедупликацией, `anon_token = null`) |
| `backup.selftest.js` (конец) | проверки состава бэкапа, нормализации и отклонения путей |
| `quiz.selftest.js` | Юнит-проверки `scoreQuestion` (single/multiple/partial/text, `exact`/`contains`) и `normalizeAnswerText` |
| `lib/sidebar.js:6` | пункт `quizzes` («Тесты и опросы», `clipboard-list`, sort 37) |
| `public/admin.js:84` | тот же пункт в `fallbackBase` |
| `public/quizzes.html` + `public/js/quizzes.js` | список |
| `public/quiz-edit.html` + `public/js/quiz-edit.js` | конструктор: drag&drop, Markdown-предпросмотр, анонимный опрос, принимаемые ответы, подписи медиа |
| `public/quiz.html` + `public/js/quiz.js` | прохождение, продолжение попытки, результаты, статистика |
| `public/quiz-public.html` + `public/js/quiz-public.js` | анонимный опрос без входа |

---

## 5. API

Все роуты — под `requireAuth`, кроме `/api/public-quizzes*` (они публичные и ограничены `apiLimiter`/`fileLimiter`). Ошибки: `{ error }`, коды 400/403/404/409/500.

| Метод и путь | Что делает |
|---|---|
| `GET /api/quizzes?kind=&search=&mine=&deleted=&limit=&offset=` | Список: не-admin видит опубликованные + свои; `deleted=1` — корзина (не-admin только свои). Возврат `{ items, total }`, элементы содержат `can_edit`, `can_take`, `allow_anonymous`, `question_count`, `attempt_count`, `my_attempt_count`, `author_name` |
| `POST /api/quizzes` `{ kind }` | Создать пустой тест/опрос (название по умолчанию «Новый тест»/«Новый опрос»). Возврат `getQuiz(...)` |
| `GET /api/quizzes/:id` | Структура: `{ quiz, quiz_assets, questions, my_attempts, current_attempt, attempts_left, can_edit, can_take }`. Не-редактору правильные ответы, веса и принимаемые ответы вырезаны; неопубликованный чужой → 404 |
| `PUT /api/quizzes/:id` | Полное сохранение: мета + `questions[]` (с `options[]`, `asset_ids[]`, `text_match`, `accepted_answers`) + `asset_ids[]`. Возврат `{ ...getQuiz, removed: [paths] }`; `removed` сервер уже удалил из хранилища |
| `DELETE /api/quizzes/:id` | Soft-delete, `{ ok, purge_days }` |
| `PUT /api/quizzes/:id/restore` | Снять `deleted_at`/`purge_at` |
| `DELETE /api/quizzes/:id/permanent` | Физическое удаление + файлы (обложка и все ассеты теста) |
| `POST /api/quizzes/:id/cover` (multipart `photo`) | Обложка через общий `upload` + `convertPhoto`; возврат `{ item: { path } }` |
| `DELETE /api/quizzes/:id/cover` | Убрать обложку, старый файл удаляется |
| `POST /api/quizzes/assets` (multipart `file`) | Загрузить материал (белый список `QUIZ_MEDIA_EXT`), возврат `{ item }` с `id`/`kind`/`path`/`caption` |
| `PUT /api/quizzes/assets/:id` `{ caption }` | Подпись файла (автор файла или админ) |
| `DELETE /api/quizzes/assets/:id` | Удалить файл: строка + файл в хранилище |
| `POST /api/quizzes/:id/attempts` | Начать попытку. Если есть незавершённая — **возвращает её** (`resumed: true`) вместо создания новой. Проверяет публикацию и лимит попыток. Возврат `{ attempt, resumed, quiz }` |
| `POST /api/quizzes/:id/attempts/restart` | Удалить незавершённую попытку и создать новую (кнопка «Начать заново») |
| `GET /api/quizzes/:id/attempts?limit=&offset=` | Попытки: автор/админ — все (анонимные с `user_name = 'Аноним'`, `anonymous: true`), остальные — свои. `{ items, total }` |
| `GET /api/quizzes/:id/attempts/:attemptId` | Разбор попытки; участник/автор/админ. При `show_results = false` снимок ответа и правильные варианты скрыты (`revealed: false`) |
| `PUT /api/quizzes/:id/attempts/:attemptId` `{ answers: [{ question_id, option_ids, text }] }` | Завершить попытку: считает баллы (включая текстовые по `accepted_answers`), пишет `quiz_attempt_answers`, возвращает `{ attempt, result, revealed }`; `result = null`, если автор скрыл результаты |
| `GET /api/quizzes/:id/stats` | Только автор/админ: `{ totals: { attempts, users, avg_percent, passed }, questions: [{ id, kind, text, text_match, accepted_answers, options: [...count], texts }] }` |
| `GET /api/quizzes/files/:name?token=&play=1` | Отдача медиа. Авторизация по `X-Auth-Token` **или** `?token=` (нужно для `<audio>/<video>`). `play=1` + Range для аудио/видео, остальное — attachment (картинки inline) |
| `GET /api/public-quizzes/:id` | Публичная структура анонимного опроса (без ответов и весов). Доступно только при `kind = 'survey' AND allow_anonymous AND is_published AND deleted_at IS NULL`, иначе 404 |
| `POST /api/public-quizzes/:id/attempts` | Начать анонимную попытку: `{ attempt: { id, started_at, anon_token }, quiz }` |
| `PUT /api/public-quizzes/:id/attempts/:attemptId` `{ token, answers }` | Отправить ответы; токен обязателен и сравнивается через `timingSafeEqual`; возврат `{ attempt, anonymous: true }` |
| `GET /api/public-quizzes/files/:name?play=1` | Файл материала опубликованного анонимного опроса; проверка владельца ассета (тест/вопрос/вариант) через JOIN |

Особенности:

- `quiz_assets` — один владелец: `quiz_id`, `question_id` или `option_id`. При сохранении сначала привязываются ассеты вопросов/вариантов, затем материалы теста; один и тот же `asset_id` в двух владельцах — ошибка клиента, победит последняя привязка (в UI это невозможно).
- Текстовые ответы: `accepted_answers` нормализуются на сервере (trim, ≤200 символов, ≤50 штук, дедупликация без учёта регистра/`ё`/пробелов); пустой список = ручная проверка.
- Лимиты (`lib/quizzes.js`): название 200, описание 20000, текст вопроса/варианта 5000, ответ 2000, мин. длина 0..2000, подпись 300, вопросов 100, вариантов 25, ассетов на владельца 10, попыток 1..1000, время 0..1440, принимаемых ответов 50×200.
- `express.json({ limit: '1mb' })` — очень большой тест с длинными текстами может не пройти; уменьшайте число вопросов, а не лимит тела.
- Аудит: `quiz.create`, `quiz.update`, `quiz.delete`, `quiz.restore`, `quiz.permanent-delete`, `quiz.cover`, `quiz.cover.delete`, `quiz.asset.delete`. Анонимные действия не аудитятся (нет актора), но попытки видны в статистике.

---

## 6. Фронтенд

- Внутренние страницы используют общий каркас (`admin.css`, `admin-dark.css`, `js/theme.js`, `vendor/lucide.min.js`, `js/md.js`, `js/datetime.js`, `admin.js`) и собственный `js/*.js`; `data-page="quizzes"` — активный пункт сайдбара. Публичная страница `quiz-public.html` не подключает `admin.js` — у неё локальные `esc`/`thumb`/`toast`.
- Даты — только через `public/js/datetime.js`: `fmtDateTime` для `TIMESTAMPTZ` (`updated_at`, `started_at`, `finished_at`). Прямых `toLocale*`/`new Date('YYYY-MM-DD')` нет.
- Markdown — только `public/js/md.js` (`window.WhatIDoMD.render`): описание рендерится на странице прохождения, в публичном опросе и в предпросмотре конструктора; HTML экранируется до разметки.
- Миниатюры — `thumbSrc()`; лайтбокс — `data-img` с полным `${API}${path}` и общий `#imgModal`.
- Медиа `audio`/`video` строятся на `/api/quizzes/files/<name>?token=<token>&play=1` (авторизованно) и `/api/public-quizzes/files/<name>?play=1` (анонимно): `<audio src>` не умеет отправлять заголовок, поэтому токен идёт в query.
- SSE `quizzes_changed` слушает только список (`public/js/quizzes.js`); конструктор и страница прохождения обновляются при загрузке.
- `public/js/quiz.js` при загрузке подхватывает `current_attempt` и продолжает попытку; `beforeunload` предупреждает, если попытка начата и не отправлена. «Начать заново» вызывает `POST .../attempts/restart`.
- `public/js/quiz-edit.js` держит drag&drop на нативных HTML5-событиях (`dragstart`/`dragover`/`drop`) с ручками `⠿`; подписи медиа сохраняются по `change` без перерисовки; анонимная ссылка скрыта, пока опрос не сохранён/не опубликован.
- Перемешивание (`shuffle_questions`/`shuffle_options`) выполняется на клиенте при загрузке, чтобы сервер не хранил порядок конкретной попытки: `shuffle()` в `public/js/quiz.js` и `prepareQuestions()` в `public/js/quiz-public.js` (`init`/`start`). Вопросы с `quiz_questions.no_shuffle` (галочка «Не перемешивать») остаются в начале в исходном порядке, перемешивается только остаток.

---

## 7. Бэкап и файлы

- `quizzes`, `quiz_questions`, `quiz_options`, `quiz_assets`, `quiz_attempts`, `quiz_attempt_answers` входят в `BACKUP_TABLES` и `BACKUP_SEQUENCE_TABLES` (`backup-restore.js:27,35`), выгружаются в `buildBackupArchive` и восстанавливаются после `users` (иначе FK на автора/участника не разрешится).
- `normalizeRestoreData` сохраняет `deleted_at`/`purge_at` теста, `created_at`/`updated_at`, `allow_anonymous`, `text_match`, `accepted_answers` (с дедупликацией), `min_length` (кламп 0..2000) и `options_inline`, а `quiz_attempt_answers.question_text`/`answer_snapshot` — историю. `anon_token` при восстановлении **обнуляется** (токен — одноразовый секрет, после restore он бесполезен). Числа клампятся (`quizInt`), пути — `optUploadPath`.
- Файлы: `quiz_assets.path` и `quizzes.cover_path` обязаны быть в `sweepOrphanedUploads()` **и** в `BROKEN_IMAGE_SOURCES`, иначе sweep снесёт их как сироты.
- `purgeQuizzes` собирает пути всех ассетов теста (уровень теста, вопроса и варианта) и обложки; вызывающий (`purgeScheduledDeletions`) удаляет файлы через `safeUnlink`.
- Уборка брошенных загрузок: `cleanupQuizAssets(pool, 24)` раз в 6 часов удаляет `quiz_assets` без владельца старше 24 часов и возвращает пути для `safeUnlink`.
- Restore вставляет `quiz_assets` с проверкой владельца (`restoredQuizIds`/`restoredQuestionIds`/`restoredOptionIds`), `quiz_attempts` — только для восстановленных тестов, ответы — только для восстановленных попыток.

---

## 8. Проверки

Выполнено на локальном стенде (стек поднят, приложение пересобрано `./scripts/build.sh`):

```bash
node -c server.js
node -c lib/quizzes.js
node quiz.selftest.js            # QUIZ SELFTEST OK
node backup.selftest.js          # BACKUP SELFTEST OK
node api.smoketest.js            # API SMOKE DONE

# миграция в транзакции с откатом
docker compose exec -T db psql -U app -d whereldo -v ON_ERROR_STOP=1 \
  -c 'BEGIN;' -c '\i /dev/stdin' -c 'ROLLBACK;' < db/migration.sql
```

Юнит-проверки `quiz.selftest.js`: single/multiple/partial-credit, `select` как один ответ, свободные ответы `line`/`text` (`exact`: регистр, `ё`, пробелы, пунктуация; `contains`), `number` (числовое сравнение, запятая, пробелы), `date` (ISO и `ДД.ММ.ГГГГ`), отсутствие принимаемых ответов, нормализация, состав `QUESTION_KINDS` и `QUIZ_MEDIA_EXT`.

E2E по новым полям (`e2e-quiz-length`): `min_length`/`options_inline` сохраняются и возвращаются, короткий обязательный `line` отклоняется (`400`, «минимум N символов»), валидный ответ проходит, `min_length` обнуляется при `required = false`, публичный опрос сохраняет `options_inline`; отдельный E2E по типам проверяет `select/line/number/date/text` в подсчёте и анонимном опросе.

Полный API-E2E (все шаги прошли):

1. Survey с `allow_anonymous = true`, публикация, ассет у вопроса.
2. `GET /api/public-quizzes/:id` без входа → 200, ответы/веса вырезаны; файл вопроса → 200 без авторизации.
3. `POST /api/public-quizzes/:id/attempts` → токен; `PUT` с неверным токеном → 403, с верным → 200.
4. Автор видит анонимную попытку (`user_name = 'Аноним'`, `anonymous: true`) и её в статистике.
5. Выключение `allow_anonymous` → 404 на публичном роуте.
6. Тест с текстовым вопросом и `accepted_answers = ['4', 'четыре']`: неверный ответ → 0, « ЧЕТЫРЕ. » → 2/2, `passed = true`; пустой список принимаемых ответов сохраняется (ручная проверка).
7. Повторный `POST /attempts` возвращает ту же незавершённую попытку (`resumed: true`), `/attempts/restart` создаёт новую.
8. Тест нельзя открыть через публичный роут (404), даже если `allow_anonymous` пытались передать.

Ранее проверено и не менялось: soft-delete/restore/permanent с удалением файлов, права тьютора (403 на чужие мутации/статистику, вырезанные ответы), статистика и распределение вариантов, работа `node api.smoketest.js`.

Что перепроверять после правок: `scoreQuestion`/`scoreTextAnswer`, `stripAnswers`, `bindAssets`, порядок restore-INSERT, списки sweep/broken-image, `normalizeAnswerText`.

---

## 9. Журнал работ

| Дата | Шаг | Результат |
|---|---|---|
| 2026-12-01 | ветка `feature/quizzes` | создана от `master` (`56f1601`) |
| 2026-12-01 | разведка | 3 субагента: backend-плумбинг, фронтенд, бэкап/DDL |
| 2026-12-01 | модель и модуль | `lib/quizzes.js`, DDL в `init.sql`/`migration.sql`, нормализация бэкапа |
| 2026-12-01 | плумбинг `server.js` | require, `ensureQuizTables`, SSE-тип, purge, sweep, broken-image, backup/restore |
| 2026-12-01 | API | 18 роутов `/api/quizzes*` + файловый роут, аудит, `broadcastQuizzesChanged` |
| 2026-12-01 | фронтенд | `quizzes.html`, `quiz-edit.html`, `quiz.html` + три `js`-файла, пункт сайдбара |
| 2026-12-01 | проверки | selftest бэкапа, миграция с откатом, полный API-E2E, smoke-тест |
| 2026-12-01 | расширение | drag&drop, Markdown-описание с предпросмотром, анонимные опросы (публичная страница, токен), продолжение попытки и «Начать заново», автопроверка текстовых ответов, подписи медиа |
| 2026-12-01 | миграция расширения | `ALTER ... ADD COLUMN IF NOT EXISTS` для `allow_anonymous`, `text_match`, `accepted_answers`, `anon_token`; dry-run + применение |
| 2026-12-01 | проверки расширения | `quiz.selftest.js`, обновлённые `backup.selftest.js` и API-E2E, пересборка и smoke-тест |
| 2026-12-01 | типы ответов | `select`/`line`/`number`/`date` + автопроверка свободных ответов; миграция не требовалась (kind уже VARCHAR(16)) |
| 2026-12-01 | мин. длина и раскладка | `min_length` (line/text, required) и `options_inline` (single/multiple), проверка на сервере и клиенте, `ALTER ... IF NOT EXISTS`, E2E |
| 2026-12-01 | документация | этот файл, раздел 3t и File Map в `AGENTS.md` |
| 2026-12-18 | тип «соответствие» | `matching`: пары «подпись — ответ» (`pairs JSONB` на вопросе), банк ответов собирается из правой колонки (`syncPairBank`), общий выпадающий список на прохождении, балл за каждую верную строку (`partial_credit`), разбор построчно; `pairs` вырезается `stripAnswers` у не-авторов; `ALTER ... IF NOT EXISTS` в обоих SQL и `ensureQuizTables`, бэкап/restore, `quiz.selftest.js`, API-E2E |

---

## 10. Осталось / ограничения

1. **Порядок не сохраняется отдельным роутом** — drag&drop работает в браузере, на сервер порядок уходит только вместе с «Сохранить» (`PUT /api/quizzes/:id`).
2. **Описание — только у теста/опроса**; описания вопросов и вариантов остаются обычным текстом (Markdown не рендерится).
3. **Анонимные опросы не публикуются списком** — только прямая ссылка `quiz-public.html?id=N`; на публичной странице нет брендинга/логотипа системы.
4. **Анонимный опрос не ограничен по числу попыток**: `max_attempts` считается по пользователю, а у анонимной попытки пользователя нет. Защита — rate limit на IP (`apiLimiter`, 300 запросов / 15 мин).
5. **Незавершённая попытка живёт до 2 суток** (чистится `cleanupQuizAssets`); таймер при продолжении считается от `started_at`, просроченная попытка авто-отправляется клиентом при открытии.
6. **Свободные ответы в тестах** проверяются только по списку принимаемых значений: для `line`/`text` — строка (`exact`/`contains`, без учёта регистра, `ё`, лишних пробелов и хвостовой пунктуации), для `number` — число, для `date` — дата (`ГГГГ-ММ-ДД` или `ДД.ММ.ГГГГ`). Синонимы и опечатки не прощаются.
7. **`show_results = false`** скрывает разбор и на странице результата, но итоговый балл/процент участник всё равно видит (он приходит в `attempt`).
8. **Изменение структуры после попыток** не пересчитывает старые результаты: у попытки хранится снимок (`answer_snapshot`, `question_text`), отображение берёт текущий вопрос, если он ещё существует.
9. **Публикация наружу** (share-ссылки на тесты) не делалась — только внутренний контур и прямая ссылка анонимного опроса.
