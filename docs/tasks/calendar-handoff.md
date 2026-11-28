# Передаточный документ: страница «Календарь»

**Ветка:** `feature/calendar-page` (создана от `master`, коммит `3dcc4ac`)
**Дата постановки:** 2026-11-24
**Статус:** реализовано, коммит `bcd3738` (ветка `feature/calendar-page`); приложение пересобрано и запущено
**Исполнитель:** следующий агент/разработчик. Этот документ — единственный источник требований; при расхождении с `AGENTS.md` приоритет у `AGENTS.md`, а расхождение нужно отдельно отметить в финальном отчёте.

**Что проверено после реализации:** `node -c` по всем изменённым JS, `node backup.selftest.js`, миграция в откатываемой транзакции, SQL повторений и источников на живой БД, HTTP CRUD `/api/calendar/events` (401/400/POST/GET/PUT/soft-delete/restore/permanent), изоляция чужих событий, загрузка `calendar.html`/`js/calendar.js`. Напоминания доставляются личными уведомлениями `calendar.reminder` (см. §7.2).

---

## 0. Как читать документ

1. Сначала прочитайте `AGENTS.md` целиком — особенно разделы 1a (модульность `lib/`), 2 (БД и миграции), 3e (дата/время/таймзона), 4 (middleware/API/SSE), 5 (фронтенд), 8 (бэкап).
2. Разделы 1–3 — что строим и какие решения уже приняты.
3. Разделы 4–7 — конкретные точки правки с путями и номерами строк.
4. Раздел 8 — порядок работ, раздел 9 — проверки, раздел 10 — Definition of Done.
5. Номера строк в этом документе — снимок на момент постановки; они могут сдвинуться. Ищите по имени функции/маркера, а не только по номеру.

**Референсы дизайна** (скопированы из `tmp/`, чтобы не зависеть от gitignored-каталога):

| Файл | Что на нём |
|---|---|
| `docs/tasks/calendar-refs/week.png` | недельный вид, 7 колонок, сетка часов, красная линия «сейчас» |
| `docs/tasks/calendar-refs/week-new-event.png` | недельный вид + модалка создания события (перетаскивание области в сетке) |
| `docs/tasks/calendar-refs/day.png` | дневной вид |
| `docs/tasks/calendar-refs/day-new-event.png` | дневной вид + модалка |
| `docs/tasks/calendar-refs/month.png` | месячный вид |
| `docs/tasks/calendar-refs/month-new-event.png` | месячный вид + модалка |
| `docs/tasks/calendar-refs/agenda.png` | agenda-вид (список по дням) |

Референс — это **Notion Calendar**: светлая тема, синий акцент, минималистичная сетка. Копировать нужно структуру и поведение, а не пиксели: цвета и типографика берутся из `public/admin.css`.

---

## 1. Цель и объём

Нужна новая страница «Календарь» в общем сайдбаре (пункт между «Журналом» и «Отчётами о занятиях»):

- **4 вида:** Day / Week / Month / Agenda. Неделя — основная.
- **Личные события** пользователя: создание, редактирование, удаление, цвет, место, заметки, повтор, напоминания (хранение и доставка личными уведомлениями).
- **Создание перетаскиванием** по сетке (dashed-выделение, как на `week-new-event.png`) и кнопкой «Новое событие».
- **Read-only слои из системы** («Из системы» в левой панели) — занятия групп, отчёты о занятиях, дайджест. Включаются/выключаются чекбоксами.
- **Мини-календарь** месяца в левой панели, навигация «Сегодня / ← / →», текущая дата и красная линия «сейчас».
- UI на русском, даты и время — только через `public/js/datetime.js`.

### Принятые решения (согласованы с заказчиком)

| Вопрос | Решение |
|---|---|
| Реализация | **Своя vanilla-реализация.** Никаких новых библиотек, npm-зависимостей и `public/vendor/fullcalendar*`. Сетка — CSS Grid + чистый JS. |
| Виды | **Все 4** (day/week/month/agenda) в первой итерации. |
| Начало недели | **Понедельник по умолчанию.** Настраивается в разделе «Календарь» на `settings.html` (`calendar_week_start`, `0` = воскресенье), читается из `GET /api/public-settings`. |
| Чьи события | **Личные** (`calendar_events.user_id`), как заметки: пользователь видит и правит только свои, админ — тоже только свои. Чужие личные события не показываются никому. |
| Системные слои | Read-only, фильтруются по филиалам через `branchScope(user)`. |
| Кэш | **Не кэшировать** календарь в Redis: данных мало, а инвалидация на каждую мутацию — лишний риск. Запрос идёт в БД при каждой смене диапазона. |
| SSE | **Не добавлять** новый SSE-канал: личные данные, изменения приходят только от самого пользователя. Вкладка уже держит `/api/events` + `/api/notifications/stream`, бюджет соединений трогать нельзя. |
| Хранение настроек вида | `localStorage` (`calView`, `calAnchor`, `calSources`) — это персональные предпочтения браузера, не данные БД. |

---

## 2. UX-спецификация

### 2.1. Каркас страницы

```
.layout
├── .sidebar#sidebar                 (общий, buildSidebar)
└── .main.cal-main
    └── .cal-app
        ├── aside.cal-side
        │   ├── .cal-mini          мини-календарь месяца (#calMini)
        │   ├── .cal-side-block    «Мои календари» (#calCalendars)
        │   ├── .cal-side-block    «Из системы» (#calSources)
        │   └── .cal-side-foot     подсказка/напоминания (#calFoot)
        └── section.cal-view
            ├── header.cal-head
            │   ├── .cal-head-left: #calToday, #calPrev, #calNext, #calLabel
            │   ├── .cal-head-right: .cal-views[data-view], #calNewBtn
            └── .cal-body (#calBody)  ← сюда рендерится активный вид
```

**Шапка:** `Сегодня` (кнопка), `←`, `→`, крупный заголовок периода (`Ноябрь 2026`, `24 ноября 2026`, для agenda — `24 ноя — 7 дек`), справа сегментированный переключатель `День · Неделя · Месяц · Повестка`, справа синяя кнопка `+ Новое событие`. В референсе ещё есть иконка поиска — её **не делаем** в первой итерации (поиска по событиям нет).

**Левая панель:**

- Мини-календарь: 7 колонок (`Пн … Вс`), 6 строк, дни вне месяца приглушены. «Сегодня» — синий залитый круг, выбранный день — синий контур/подчёркивание. Клик по дню меняет `anchor`; вид не меняется.
- «Мои календари»: один пункт «Личный» с цветной точкой и чекбоксом (видимость личных событий). Кнопку «Новый календарь» **не делаем** (см. этап 2).
- «Из системы»: чекбоксы источников с цветной точкой и иконкой; рядом серые счётчики событий в текущем диапазоне. Источники описаны в §3.3.
- Низ панели: статичная подпись про напоминания (без функционала в MVP) либо пустая, если напоминаний нет.

### 2.2. Недельный вид (`week.png`)

- Сетка: `64px` жёлоб времени + 7 колонок равной ширины.
- Шапка дней: короткий день недели (`Пн`), под ним крупное число (`24`); сегодняшний день — число в синем круге и маленькая синяя точка рядом.
- Строка `Весь день` высотой ~28 px под шапкой. События `all_day` рисуются там плашками на всю ширину дня.
- Часовая шкала: подписи `08:00 … 23:00` (12h/24h — по `fmtHmStr`, см. 3e), горизонтальные линии через каждый час, полулинии на получасе (едва заметные).
- Высота часа `--cal-hour-h: 56px` (настраивается в CSS).
- Видимый диапазон часов — **динамический**: `от min(7, час_начала_событий)` до `max(23, час_конца_событий)`; по умолчанию 07:00–23:00. Пустые дни не должны терять высоту.
- Колонка «сегодня» слегка подсвечена (`rgba(37,99,235,.03)`), выходные — без отдельной заливки (в референсе их нет).
- Красная линия «сейчас»: горизонтальная линия `2px #ef4444` через все колонки, точка у левого края и подпись времени в жёлобе (`10:07`). Позиция обновляется раз в минуту. Линия видна только если сегодня попадает в диапазон (в day/week), в month/agenda не рисуется.
- События — цветные прямоугольники внутри дня, позиция `top = (минуты - startHour*60) / 60 * hourH`, высота пропорциональна длительности, минимум 20 px. Внутри: время + заголовок (если высота ≥ 34 px), иначе только заголовок. Пересекающиеся события раскладываются в колонки (lane-алгоритм, §6.5).
- События системных слоёв — бледнее (фон 10–12% цвета, текст цвета), с иконкой источника; клик открывает соответствующий раздел (`groups.html` / `lessons.html` / `digest.html`), а не редактор.
- `cursor: pointer` по сетке; при перетаскивании — dashed-рамка `1px dashed var(--accent)` + заливка `rgba(37,99,235,.12)`, шаг 30 минут.

### 2.3. Дневной вид (`day.png`)

То же, что неделя, одна колонка. Шапка: `Пн`, крупное `24`, при наличии — бейдж «сегодня». Ширина колонки — вся доступная область.

### 2.4. Месячный вид (`month.png`)

- 7 колонок × 6 строк, ячейка `min-height: 120px`, номер дня в левом верхнем углу, у первого дня месяца — `1 нояб`.
- Сегодняшнее число — синий залитый круг.
- События — компактные чипы (`11:00 Заголовок`, для all_day — без времени), не больше 3 на ячейку, затем `+N ещё`.
- Клик по ячейке → модалка создания с датой этого дня (all_day по умолчанию для пустой ячейки); клик по событию → модалка редактирования; клик по номеру дня → дневной вид этой даты.
- В референсе есть drag-выделение диапазона в месяце — в MVP не требуется.

### 2.5. Повестка (`agenda.png`)

- Заголовок периода и список по дням, начиная с `anchor`, вперёд на 30 дней (день с событиями — с датой и числом, пустые дни **не** выводятся, как в референсе).
- Каждая строка: время (или `Весь день`), цветная точка, заголовок, место/заметка серым. Клик — редактирование/переход.
- Пустое состояние: «На этот период событий нет».

### 2.6. Модалка события (`week-new-event.png`, `month-new-event.png`)

Попап-карточка шириной `520px`, поверх затемнения или прямо поверх сетки (в референсе — поверх, без затемнения). Поля сверху вниз:

1. Заголовок `Новое событие` / `Событие` + крестик закрытия.
2. Большой input заголовка с плейсхолдером `Добавьте заголовок` (без рамки, крупный шрифт).
3. Дата+время начала, стрелка, дата+время конца. Визуально — текст `24.11.2026, 10:30`, по клику открываются нативные `<input type="date">` и `<input type="time">` (скрытые/прозрачные, чтобы работал календарь браузера).
4. Переключатель `Весь день` + селект повтора (`Не повторять`, `Каждый день`, `Каждую неделю`, `Каждый месяц`, `Каждый год`) + при повторе — поле «до» (`repeat_until`, опционально).
5. Строка «Личный календарь» + палитра цветов (8 кружков, выбранный — с кольцом).
6. `Добавить место` → input места.
7. `Добавить заметки` → textarea (автовысота, лимит 5000).
8. Напоминания: чипы `за 10 минут ×` + `+ Добавить напоминание` (набор: 0, 5, 10, 15, 30, 60, 120, 1440 минут). Доставляются уведомлением `calendar.reminder` владельцу события.
9. Футер: `Удалить` слева (только при редактировании), `Отмена`, `Сохранить`.

Поведение: `Esc` закрывает, фокус при открытии — в заголовок, `Ctrl/Cmd+Enter` — сохранить. Редактирование повторяющегося события меняет **всю серию** (исключений/«только это событие» в MVP нет).

### 2.7. Навигация и состояние

- `←`/`→`: day ±1 день, week ±7, month ±1 календарный месяц, agenda ±30 дней.
- «Сегодня» — `anchorIso = todayIso()`.
- Переключение вида сохраняет `anchorIso`.
- Заголовок периода: `fmtDateOnlyLongIso`/`fmtDayMonthIso`/собственная сборка месяца через `Intl.DateTimeFormat` с `DateTime.tz` (месяц + год), **без** `toLocale*` напрямую — см. §3.4.
- `localStorage`: `calView` (`day|week|month|agenda`), `calAnchor` (`YYYY-MM-DD`), `calSources` (JSON-массив id выключенных источников или включённых — зафиксируйте одно поведение и не меняйте).
- При `resize` перерисовывать только сетку (без перезагрузки данных).

---

## 3. Архитектурные решения и ограничения

### 3.1. Время и таймзона — главное место, где легко сломать

- Календарь живёт в **зоне приложения** (`settings.timezone`, на клиенте — `DateTime.tz` после `checkAuth()`), а не в зоне браузера.
- На клиенте все вычисления — по ISO-строкам `'YYYY-MM-DD'` и `'HH:MM'`:
  - `todayIso()`, `isoAddDays(iso, n)`, `isoDow(iso)` (0 = воскресенье), `nowHm()`, `fmtHmStr('HH:MM')`, `fmtDateOnlyIso`, `fmtDayMonthIso`, `fmtDateOnlyLongIso`.
  - **Запрещено** `new Date('YYYY-MM-DD')` для дат (сдвиг на день), `toLocaleDateString/toLocaleTimeString`, `new Date().toISOString().slice(0,10)`.
- Локальное «дата + время» → UTC instant перед отправкой: используйте алгоритм из `public/js/digest.js:80-116` (`tzOffsetMinutes` + `toLocalInput` + `inputToIso`). **Рекомендуется вынести его в `public/js/datetime.js`** как `dtTzOffsetMinutes(instant)`, `dtToLocalInput(iso)`, `dtInputToIso(local)` и переписать `digest.js` на новые имена (одна копия лучше двух). Если выносить не хотите — скопируйте функции в `calendar.js` и добавьте комментарий-ссылание в отчёт, но дублирование в `digest.js` останется техдолгом.
- Сервер: границы дней для `TIMESTAMPTZ` — только `tzDayStart`/`tzDayEnd` + `bindTz` (плейсхолдер `$TZ$`). Для повторяющихся событий сравнение идёт по **локальному** времени (`AT TIME ZONE $TZ$`), см. §5.2.
- `repeat_until` и `from`/`to` в API — чистые DATE-строки, зона к ним не применяется.

### 3.2. Модель повторения

`none | daily | weekly | monthly | yearly`, опционально `repeat_until DATE`. Разворачивание серии — на сервере в пределах запрошенного диапазона (§5.2). Неделя повторяется по тому же дню недели и тому же локальному времени (не UTC!). Известное ограничение: месячное повторение 31-го числа в коротких месяцах прыгает на 28/30 и дальше может «съезжать» (поведение Postgres `generate_series` с интервалом `1 month`); для MVP это допустимо, зафиксируйте в отчёте.

### 3.3. Источники «Из системы» (read-only)

Первая итерация — три источника:

| id | Подпись | Откуда | Дата/время | Фильтр |
|---|---|---|---|---|
| `groups` | `Занятия групп` | `groups.day_of_week/time_start/time_end` | разворачивается по дням диапазона | `deleted_at IS NULL AND hidden = false`, отделения по `branchScope` |
| `lesson_reports` | `Отчёты о занятиях` | `lesson_reports.lesson_date/lesson_time` | DATE + TIME | через `groups.branch_id` по `branchScope` |
| `digests` | `Дайджест` | `digests.post_at`/`published_at` | TIMESTAMPTZ | без отделений (виден всем) |

Цвет источника: `groups` — `green`, `lesson_reports` — `purple`, `digests` — `orange`. Иконки: `users`, `notebook-pen`, `newspaper` (все есть в бандле Lucide).

Логику разворачивания занятий по дням **не изобретать**: в `server.js` уже есть `buildPostLessonTasks(user, days)` (~`server.js:12764`), который раскладывает `groups.day_of_week` на конкретные даты. Возьмите оттуда разбор DOW/времени, но не вызывайте саму функцию (она про задачи после занятия).

Отдавать источник нужно только если у пользователя есть доступ к его данным (не-admin без филиалов → пустой список, как в остальных отчётах).

### 3.4. Заголовки месяцев

Месяц/год для шапки и мини-календаря — через `Intl.DateTimeFormat('ru-RU', { timeZone: DateTime.tz, month: 'long', year: 'numeric' })` от **локальной полуденной** даты (например, `${iso}T12:00:00`), а не сырым `toLocale*` по `Date`. Это единственное допустимое место с `Intl`, потому что готового хелпера «месяц + год» в `datetime.js` нет; при желании добавьте `fmtMonthYearIso(iso)` в `datetime.js` и используйте его (предпочтительно).

### 3.5. Права и приватность

- `calendar_events` — только владелец. Любая попытка `PUT`/`DELETE` чужого события → `404` (не `403`, чтобы не раскрывать существование id; в проекте для заметок используется `forbidden`/404 — сверьтесь с `lib/notes`-роутами и выберите один стиль, зафиксируйте в отчёте).
- Системные слои фильтруются филиалами; админ видит всё.
- Аудит: `calendar.event.create`, `calendar.event.update`, `calendar.event.delete` (+ `restore`, `permanent-delete` при реализации корзины). В `target` — `{ id, title, starts_at }`, без полного текста заметок; для изменения заметок/заголовка можно приложить `textDiff` (см. `server.js:3775-3784`), но это не обязательно для MVP.

---

## 4. База данных

### 4.1. `db/init.sql` — в конец файла

```sql
CREATE TABLE IF NOT EXISTS calendar_events (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  location VARCHAR(200) NOT NULL DEFAULT '',
  color VARCHAR(20) NOT NULL DEFAULT 'blue',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT false,
  repeat_rule VARCHAR(20) NOT NULL DEFAULT 'none',
  repeat_until DATE,
  reminder_minutes INT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_user_start
  ON calendar_events(user_id, starts_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_calendar_events_purge
  ON calendar_events(purge_at) WHERE purge_at IS NOT NULL;
```

`db/init.sql` выполняется только на пустой БД — там достаточно `CREATE TABLE`.

### 4.2. `db/migration.sql` — в конец файла, идемпотентно

Тот же `CREATE TABLE IF NOT EXISTS` + `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` для каждой колонки, добавленной позже первой версии (на будущее), + оба индекса. Порядок обязателен: `ADD COLUMN` **до** `CREATE INDEX` по этой колонке.

Настройки на этом этапе не добавляются (нет новых ключей `settings`). Если появятся (`calendar_enabled`, `calendar_day_start_hour` и т.п.) — `INSERT ... ON CONFLICT (key) DO NOTHING` в оба файла, а при смене дефолта — ещё и охранный `UPDATE ... WHERE value IN ('<старый>')`.

### 4.3. `ensureCalendarEventsTable(pool)`

В `lib/calendar.js`, стиль `ensureDigestTable` (`lib/digest.js:13`): `CREATE TABLE IF NOT EXISTS ...; CREATE INDEX ...;` одним `pool.query`. Вызвать из `ensureUsersAndFirstAdmin()` (`server.js:2951-2963`) строкой `await ensureCalendarEventsTable(pool);` рядом с `ensureDigestTable(pool)`.

---

## 5. Бэкенд

### 5.1. Новый модуль `lib/calendar.js`

CommonJS, без `require('../server')`, `pool` и зависимости — параметрами. Экспорт:

```
ensureCalendarEventsTable(pool)
CALENDAR_COLORS            // ['blue','green','orange','red','purple','pink','teal','brown']
CALENDAR_REPEAT            // ['none','daily','weekly','monthly','yearly']
CALENDAR_REMINDERS         // [0,5,10,15,30,60,120,1440]
CALENDAR_TITLE_MAX         // 200
CALENDAR_NOTES_MAX         // 5000
CALENDAR_LOCATION_MAX      // 200
validateCalendarEvent(body, { partial })   // → нормализованный объект, throw Error('...')
listCalendarEvents(pool, { userId, fromIso, toIso, tz })
createCalendarEvent(pool, { userId, ...fields })
updateCalendarEvent(pool, { userId, id, ...fields })
deleteCalendarEvent(pool, { userId, id, purgeDays })
restoreCalendarEvent(pool, { userId, id })          // этап 2/корзина, можно сразу
purgeCalendarEvent(pool, { userId, id })            // физическое удаление, можно сразу
listWorkspaceSources(pool, { user, fromIso, toIso })
```

Требования к валидации (`validateCalendarEvent`):

- `title`: trim, 1…200, обязателен.
- `notes` ≤ 5000, `location` ≤ 200 (допустимы пустые).
- `color` — из `CALENDAR_COLORS`, дефолт `blue`.
- `starts_at`/`ends_at` — валидные ISO-инстанты (`new Date(...)` не `Invalid`); `ends_at > starts_at`; длительность ≤ 31 день; для `all_day` — обе даты обязательны, время игнорируется (см. §5.4).
- `repeat_rule` — из списка; если `none`, `repeat_until` принудительно `null`; если повтор есть и `repeat_until` задан — `repeat_until >= дата начала (локальная)`.
- `reminder_minutes` — массив целых из `CALENDAR_REMINDERS`, без дублей, ≤ 5, сортировка по возрастанию; не-массив → `[]`.
- `all_day` — строго boolean (`!!`).
- Ошибка — `Error` с русским текстом, роут отдаёт `400 { error: e.message }`. Не смешивайте стили `{ http }` и `httpError` из `lib/docs.js` в одном модуле.

### 5.2. Выборка с разворачиванием повторов

Один SQL на собственные события. Схема (используйте `bindTz`, маркер `$TZ$`, и **не** подставляйте зону строкой):

```sql
SELECT e.id, e.title, e.notes, e.location, e.color, e.all_day,
       e.repeat_rule, e.repeat_until, e.reminder_minutes,
       e.starts_at AS series_start,
       occ.occ_start, occ.occ_end
FROM calendar_events e
CROSS JOIN LATERAL (
  SELECT s.local_start AT TIME ZONE $TZ$                  AS occ_start,
         (s.local_start + (e.ends_at - e.starts_at)) AT TIME ZONE $TZ$ AS occ_end
  FROM (
    SELECT g AS local_start
    FROM generate_series(
           (e.starts_at AT TIME ZONE $TZ$),
           (($2::date + 1)::timestamp),
           CASE e.repeat_rule
             WHEN 'daily'   THEN interval '1 day'
             WHEN 'weekly'  THEN interval '1 week'
             WHEN 'monthly' THEN interval '1 month'
             WHEN 'yearly'  THEN interval '1 year'
           END
         ) g
    WHERE e.repeat_rule <> 'none'
  ) s
  WHERE (e.repeat_until IS NULL OR s.local_start::date <= e.repeat_until)
  UNION ALL
  SELECT e.starts_at, e.ends_at
  WHERE e.repeat_rule = 'none'
) occ
WHERE e.user_id = $1
  AND e.deleted_at IS NULL
  AND occ.occ_end   >= ($2::date::timestamp AT TIME ZONE $TZ$)
  AND occ.occ_start <  (($3::date + 1)::timestamp AT TIME ZONE $TZ$)
ORDER BY occ.occ_start, e.id;
```

Критично: `generate_series` для повторов **начинается от локального начала серии**, а не от начала окна. Если «прижать» его к `$2`, фаза недельного/месячного повтора съедет (понедельничное событие начнёт приходить по средам). Фильтр по окну — только в `WHERE`.

Ответ для каждой строки: `id` (id серии), `occurrence_start`, `occurrence_end`, `starts_at` (серия), `ends_at` (серия), остальные поля. Фронт редактирует серию по `id`.

Валидация диапазона в роуте: `from`/`to` строго `^\d{4}-\d{2}-\d{2}$`, `from <= to`, максимум **62 дня** — иначе `400`. По умолчанию (без параметров) — текущая неделя.

### 5.3. Рабочие источники

`listWorkspaceSources(pool, { user, fromIso, toIso })`:

- `groups`: `SELECT g.id, g.name, g.day_of_week, g.time_start, g.time_end FROM groups g WHERE g.deleted_at IS NULL AND g.hidden = false` + `branchWhere(user, 'g')`; развернуть по датам окна, `day_of_week` групп — сверьтесь, как он хранится (0 = воскресенье или 1 = понедельник) в `buildPostLessonTasks`/`groups.js`, и используйте ту же семантику.
- `lesson_reports`: `lesson_date BETWEEN $from AND $to`, `JOIN groups g`, `branchWhere(user, 'g')`; заголовок — группа + тема (если есть), `link: 'lessons.html'`.
- `digests`: `COALESCE(post_at, created_at)` в окне, только опубликованные (сверьтесь с условиями `GET /api/digests`), `link: 'digest.html'`. Источник виден всем авторизованным.

Формат элемента: `{ source, id, title, starts_at, ends_at, all_day, color, link }`. Время — ISO-инстанты, чтобы фронт не занимался зоной.

### 5.4. `all_day` — конвенция

- `all_day = true` значит: `starts_at` — локальная полночь дня начала, `ends_at` — локальные `23:59:59` того же дня (или `00:00` следующего, если решите хранить эксклюзивный конец — **зафиксируйте одно и закомментируйте в отчёте**; код не комментировать).
- Фронт при сохранении собирает локальные даты через `dtInputToIso(`${date}T00:00`)` и `dtInputToIso(`${date}T23:59`)`.
- При отображении all_day-событие попадает в строку «Весь день» и не рисуется в часовой сетке.

### 5.5. Роуты в `server.js`

Отдельный блок `// --- Calendar ---` сразу после блока дайджеста (`app.get('/api/digests'` ~`server.js:5348`). В `server.js` только валидация параметров, вызов модуля, аудит и ответ.

| Метод и путь | Middleware | Тело/параметры | Ответ | Аудит |
|---|---|---|---|---|
| `GET /api/calendar/events` | `apiLimiter, requireAuth` | `?from=YYYY-MM-DD&to=YYYY-MM-DD` | `{ items, sources }` | — |
| `POST /api/calendar/events` | `requireAuth` | поля события | `{ item }` | `calendar.event.create` |
| `PUT /api/calendar/events/:id` | `requireAuth` | поля события | `{ item }` | `calendar.event.update` |
| `DELETE /api/calendar/events/:id` | `requireAuth` | — | `{ ok: true }` | `calendar.event.delete` |
| `PUT /api/calendar/events/:id/restore` | `requireAuth` | — | `{ ok: true }` | `calendar.event.restore` (если делаете корзину) |
| `DELETE /api/calendar/events/:id/permanent` | `requireAuth` | — | `{ ok: true }` | `calendar.event.permanent-delete` |

Правила:

- `id = parseInt(req.params.id, 10)`, не число/<1 → `400 { error: 'Invalid id' }`.
- Ошибки модуля: `400` для сообщений валидации, `404` для «не найдено/не ваше», `500 { error: 'Не удалось ...' }` с `console.error('calendar ...:', e)`.
- Мягкое удаление: `deleted_at = now()`, `purge_at = now() + ($days || ' days')::interval`; `days` — `await trashPurgeDays()` (`server.js:1677`). Добавить `DELETE FROM calendar_events WHERE purge_at <= now()` в `purgeScheduledDeletions()` (`server.js:1717`) рядом с остальными таблицами.
- **Никакой инвалидации кэша** не нужно (календарь не кэшируется). Не вызывайте `invalidateAll()`/`dropPrefix` «на всякий случай».
- `source` и системные события через API не редактируются — только `GET`.

### 5.6. Ответ `GET /api/calendar/events`

```json
{
  "items": [
    {
      "id": 7,
      "title": "Созвон с тьютором",
      "notes": "",
      "location": "Zoom",
      "color": "blue",
      "all_day": false,
      "repeat_rule": "weekly",
      "repeat_until": "2026-12-31",
      "reminder_minutes": [10],
      "starts_at": "2026-11-24T07:30:00.000Z",
      "ends_at": "2026-11-24T08:30:00.000Z",
      "occurrence_start": "2026-11-24T07:30:00.000Z",
      "occurrence_end": "2026-11-24T08:30:00.000Z"
    }
  ],
  "sources": [
    {
      "id": "groups",
      "label": "Занятия групп",
      "color": "green",
      "items": [
        { "id": "g:12:2026-11-24", "title": "Python 1/5", "starts_at": "...", "ends_at": "...", "all_day": false, "link": "groups.html" }
      ]
    }
  ]
}
```

`total` не нужен (диапазон ограничен 62 днями).

---

## 6. Фронтенд

### 6.1. Файлы

- `public/calendar.html` — каркас, page-local `<style>` в `<head>`, модалка, `#toast`.
- `public/js/calendar.js` — вся логика, IIFE + `init()`.
- Правки: `lib/sidebar.js` (пункт), `public/admin.js` (fallbackBase + при желании бейдж), `public/admin.css` (только если нужны общие токены; по правилам страничные стили — в `calendar.html`).
- `public/js/datetime.js` — по желанию: `dtTzOffsetMinutes`/`dtToLocalInput`/`dtInputToIso`/`fmtMonthYearIso` (см. §3.1, §3.4). Если добавляете — перепишите `digest.js`.

### 6.2. Подключение страницы

- `public/calendar.html`: `<body data-page="calendar">`.
- Сайдбар: `lib/sidebar.js` — `{ page: 'calendar', label: 'Календарь', icon: 'calendar-days', section: 'base', sort_order: 35, tutor_visible: true, enabled: true }` (встанет между «Журналом» 30 и «Отчётами» 40).
- `public/admin.js` `fallbackBase` (~строки 82–98) — добавить `{ page: 'calendar', label: 'Календарь', icon: 'calendar-days' }`.
- Проверить, что иконка `calendar-days` есть в `public/vendor/lucide.min.js` (имена минифицированы — ищите по PascalCase `CalendarDays`), иначе `calendar`.
- Сид `sidebar_items` идёт `ON CONFLICT (page) DO NOTHING` — после перезапуска пункт появится сам; отдельная миграция не нужна.

### 6.3. Порядок скриптов и инициализация

```html
<script src="vendor/lucide.min.js"></script>
<script src="js/datetime.js"></script>
<script src="admin.js"></script>
<script src="js/calendar.js"></script>
```

```js
(async function () {
  'use strict';
  const API = location.origin;
  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    bindUi();
    render();
    await loadRange(windowFrom(), windowTo());
  }
  init();
})();
```

`checkAuth()` уже вызывает `initDateTime()` — отдельно не вызывать. `renderIcons()` обязателен **после** каждого `innerHTML`, содержащего `<i data-lucide>`. Токен — в `sessionStorage` (не в `localStorage`, как устарело написано в `AGENTS.md`); используйте `hdr()`/`hdrJson()` из `admin.js`, своего `api()` в проекте нет.

### 6.4. Структура JS (функции)

```
state = { view, anchorIso, items, sources, hiddenSources:Set, editing:{id|null} }

loadRange(from, to)          fetch GET /api/calendar/events
windowFor(view, anchorIso)   day → [d,d]; week → [Mon, Sun]; month → [1, last]; agenda → [anchor, +29]
render()                     renderHead + renderMini + renderSide + renderBody
renderWeek() / renderDay()   общая функция renderGrid(days[])
renderMonth()
renderAgenda()
layoutLanes(eventsInDay)     раскладка пересечений по колонкам
eventHtml(item, {editable})  плашка события
sourceEventHtml(item)
openEditor(prefillOrOccurrence)
saveEditor()                 POST или PUT
removeEvent()
bindGridDrag(dayEl, dayIso)  pointerdown/move/up, ghost, snap 30 min
nowLineTick()                позиция линии «сейчас» (setInterval 60_000)
goPrev()/goNext()/goToday()/setView(v)
```

### 6.5. Алгоритм раскладки пересечений (обязателен)

1. Отсортировать события дня по `occurrence_start`, затем по убыванию длительности.
2. Разбить на кластеры: событие входит в текущий кластер, если `start < clusterEnd`.
3. Внутри кластера жадно распределить по дорожкам: первая дорожка, у которой `laneEnd <= start`; иначе новая.
4. Колонок в кластере `n`; событие получает `left = lane/n*100%`, `width = 100%/n`, `top/height` — по времени.

Минимальная высота 20 px; при наложении округлять вниз по времени, чтобы события не «наезжали» на следующий час визуально.

### 6.6. Drag-to-create

- `pointerdown` на пустой области дня (не на событии): запомнить `dayIso`, `startY`, вычислить время с шагом 30 минут от `visibleStartHour`.
- `pointermove` (на `document`, с `pointerId`): ghost-элемент `.cal-drag` в колонке, `top/height` по min/max, подсветка dashed.
- `pointerup`: если перемещение < 4 px — открыть модалку на 1 час от клика; иначе — на выделенный интервал (минимум 30 минут).
- `pointercancel`/`Escape` — убрать ghost.
- Не использовать HTML5 drag&drop: нужен точный пиксельный контроль и мобильный pointer.

### 6.7. Сохранение

- Значения полей: дата/время → `${date}T${time}` → `dtInputToIso` → ISO; `starts_at`/`ends_at`.
- `all_day`: скрыть время, использовать даты с `T00:00` / `T23:59`.
- Проверка на клиенте: заголовок не пуст, `ends_at > starts_at`, длина ≤ 31 день, `repeat_until >= дата начала` — те же правила, что на сервере, с понятным `showToast(..., true)`.
- После успеха — закрыть модалку, `loadRange` и `render`; ошибку показать тостом с текстом сервера.

### 6.8. CSS-спецификация (page-local)

Использовать только переменные `admin.css:2`: `--bg`, `--card`, `--border`, `--accent`, `--text`, `--muted`, `--radius`.

```css
.cal-app{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:calc(100vh - 64px);border:1px solid var(--border);border-radius:var(--radius);background:var(--card);overflow:hidden}
.cal-side{border-right:1px solid var(--border);padding:16px;display:flex;flex-direction:column;gap:18px;overflow:auto}
.cal-view{display:flex;flex-direction:column;min-width:0}
.cal-head{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border)}
.cal-grid{--cal-hour-h:56px;--cal-gutter:64px;display:grid;grid-template-columns:var(--cal-gutter) repeat(var(--cal-days),minmax(0,1fr));}
.cal-day{position:relative;background-image:linear-gradient(to bottom,var(--border) 1px,transparent 1px);background-size:100% var(--cal-hour-h)}
.cal-day.is-today{background-color:rgba(37,99,235,.03)}
.cal-event{position:absolute;border-radius:6px;padding:2px 6px;font-size:12px;line-height:1.25;overflow:hidden;cursor:pointer;border-left:3px solid var(--ev);background:color-mix(in srgb,var(--ev) 16%,#fff);color:var(--text)}
.cal-event.is-source{background:color-mix(in srgb,var(--ev) 10%,#fff);color:var(--muted)}
.cal-now{position:absolute;left:0;right:0;height:2px;background:#ef4444;z-index:5;pointer-events:none}
.cal-drag{position:absolute;left:4px;right:4px;border:1px dashed var(--accent);background:rgba(37,99,235,.12);border-radius:6px;pointer-events:none;z-index:6}
```

Палитра (hex для `--ev`): `blue #2563eb`, `green #16a34a`, `orange #ea580c`, `red #dc2626`, `purple #9333ea`, `pink #db2777`, `teal #0d9488`, `brown #78716c`. `color-mix` поддерживается современными браузерами; если нужна страховка — задавайте `background` с `rgba()` прямо в JS.

Модалка: переиспользовать `.modal-overlay` + `.edit-modal` (ширина 520px через page-local модификатор), `.settings-input`, `.btn-primary`, `.toggle` из `admin.css` (см. §5 у исследователя: `.modal-overlay` — `display:none` → `.open{display:flex}`, `.toggle` разметка в `notes.html:82-86`).

### 6.9. Мелочи, которые часто забывают

- `renderIcons()` после перерисовки — иначе иконки исчезнут.
- `aria-label` на `←`/`→`/крестик, `role="dialog"` у модалки, фокус-трап по желанию.
- «Сегодня» и красная линия — по **зоне приложения**, а не по `new Date().getHours()`.
- Часовые подписи — `fmtHmStr('08:00')`, а не `'8 AM'`/`'08:00'` руками: уважаем настройку `time_format`.
- `Escape` не должен закрывать страницу/сбрасывать состояние, только модалку/ghost.
- Никаких `console.log` в финальном коде; ошибки — `console.error`.

---

## 7. Интеграции, которые нельзя пропустить

### 7.1. Бэкап (`backup-restore.js`, `server.js`)

- `BACKUP_TABLES` (`backup-restore.js:18-26`) — добавить `'calendar_events'`.
- `BACKUP_SEQUENCE_TABLES` (`:27-33`) — добавить `'calendar_events'`.
- `buildBackupArchive` (`server.js:7380-7418`) — `pool.query('SELECT * FROM calendar_events ORDER BY id')` в общий `Promise.all`; ключ в `counts` и в payload (два места, `:7427-7446`).
- `normalizeRestoreData` (`backup-restore.js`) — новый ключ `calendarEvents`: `user_id` int, `title`/`notes`/`location` через `optText`, `color`/`repeat_rule` через allowlist (невалидное → дефолт), `starts_at`/`ends_at` через `optTs`, `all_day` boolean, `repeat_until` — `optDate` (DATE-строка), `reminder_minutes` — массив целых из allowlist, `deleted_at`/`purge_at` через `optTs`. Вернуть в общем объекте (`:788`).
- Restore: `DELETE FROM calendar_events;` в блоке удалений **до** `DELETE FROM users` (`server.js:7692-7731`); `INSERT` после пользователей (`:7752-7818`) с проверкой владельца через `(SELECT id FROM users WHERE id = $2)` — как у `user_notes`. Строку без существующего пользователя пропускать.
- `setval` подхватит таблицу автоматически из `BACKUP_SEQUENCE_TABLES` (`server.js:8056`).
- `backup.selftest.js` — добавить минимум одну проверку нормализации (`ok(...)`), чтобы регрессия ловилась.

**Файловых колонок у календаря нет** → `sweepOrphanedUploads()` и `BROKEN_IMAGE_SOURCES` трогать не нужно. Если в будущем появятся обложки/вложения — это отдельная задача с обязательной правкой обоих мест.

### 7.2. Уведомления и напоминания — реализовано

- `NOTIFY_TYPES['calendar.reminder']` в `server.js` (иконка `bell-ring`, `admin: false`), сид `notify_calendar_reminder` в `db/init.sql` + `db/migration.sql`.
- Доставка — личное уведомление: `pushNotification({ ..., userId })` пишет `notifications.user_id`; SSE-канал и маршруты уведомлений не менялись, кадры фильтруются по `notificationVisible` (личные видит только владелец, включая админа).
- Дедупликация — производная таблица `calendar_reminder_sent(event_id, user_id, occurrence_at, minutes, sent_at)` с `UNIQUE (event_id, user_id, minutes, occurrence_at)`; в бэкап не входит, строки старше 7 суток чистятся. При ошибке доставки запись удаляется, чтобы следующий тик повторил отправку.
- Планировщик — `createCalendarReminderWorker` в `lib/calendar.js`, запускается из `server.js`; тик раз в 60 с, окно сканирования 24 часа назад, зона через `bindTz`/`appTimezone()`, разворот повторов — тем же SQL, что в §5.2. После простоя дольше суток пропущенные напоминания не восстанавливаются.
- Удалённые события и прошедшие `occurrence` не отправлять; для общих событий (`is_common`) уведомление получают все активные пользователи.

### 7.3. Корзина

В MVP допустимо мягкое удаление без отдельной UI-корзины: событие исчезает и чистится по `purge_at`. Если добавляете корзину в `public/trash.html` — это отдельный блок, как у заметок; `GET /api/calendar/events?deleted=1` и восстановление уже предусмотрены в §5.5.

### 7.4. Документация проекта

- Добавить в `AGENTS.md` новый подраздел `### 3s. Календарь (...)` с инвариантами: личные события, конвенция `all_day`, разворачивание повторов на сервере, отсутствие кэша/SSE, `calendar_events` в бэкапе, источники «Из системы» и их фильтрация.
- Добавить строки в File Map: `public/calendar.html`, `public/js/calendar.js`, `lib/calendar.js`.
- Если новые эндпоинты/MVP-поведение меняют общую картину — обновить `README.md` (раздел про страницы) по факту, а не заранее.

---

## 8. Порядок работ (чеклист)

1. Ветка уже создана: `feature/calendar-page`. Убедиться, что рабочее дерево чистое (в нём может лежать пользовательский `.gitignore` — не трогать/не откатывать).
2. `lib/calendar.js`: `ensureCalendarEventsTable`, константы, валидатор, CRUD, `listCalendarEvents`, `listWorkspaceSources`. Юнит-проверка разворачивания повторов через прямой вызов с тестовым пулом не нужна — проверяйте запросами.
3. `db/init.sql` + `db/migration.sql` — DDL. Прогнать миграцию в транзакции с откатом (см. AGENTS §2) на живой БД, убедиться, что повторный прогон идемпотентен.
4. `server.js`: `require('./lib/calendar')`, `await ensureCalendarEventsTable(pool)` в `ensureUsersAndFirstAdmin()`, блок роутов, `DELETE` в `purgeScheduledDeletions()`.
5. `backup-restore.js` + restore в `server.js` + `backup.selftest.js`. Прогнать `node backup.selftest.js`.
6. `lib/sidebar.js` + `public/admin.js` fallbackBase.
7. `public/calendar.html` — каркас, стили, модалка.
8. `public/js/calendar.js` — state, загрузка, шапка, мини-календарь, неделя/день, потом месяц, потом agenda.
9. Drag-to-create, линия «сейчас», клавиатура, сохранение/удаление.
10. Системные слои (после того как личные события стабильны).
11. Ручные проверки §9, финальный `git diff`, отчёт.

Не начинайте с вёрстки модалки и «красоты»: сначала данные и сетка, иначе переделывать дважды.

---

## 9. Проверка

### 9.1. Ручной сценарий (обязательный)

1. Открыть `calendar.html` — пункт сайдбара активен, все 4 вида переключаются, состояние вида сохраняется после F5.
2. Создать событие мышью (drag 10:30–11:30) → в модалке подставлены дата/время → сохранить → плашка появилась, после F5 на месте.
3. Создать all-day событие → оно в строке «Весь день», не в часовой сетке.
4. Создать повтор «каждую неделю» на 3 недели вперёд → событие видно в каждой неделе в тот же день и время; правится/удаляется вся серия.
5. Событие через полночь (23:00–01:00) → корректно обрезается/переносится (зафиксируйте поведение: в MVP — обрезается по концу дня и продолжается в следующем дне либо рисуется цельным блоком с `top` за пределами — выберите и опишите).
6. Пересекающиеся события → две колонки, ничего не перекрывается.
7. Красная линия «сейчас» на сегодняшнем дне, время совпадает с системным в зоне приложения; в 12h-режиме подпись `10:07 AM`.
8. Переключить `timezone` в настройках на другую зону → время событий и линия «сейчас» пересчитались (после перезагрузки страницы — `initDateTime` тянет зону один раз).
9. Месяц: события-чипы, `+N ещё`, клик по дню открывает создание с этой датой, клик по номеру → дневной вид.
10. Повестка: только дни с событиями, пустое состояние.
11. Чужой пользователь не видит событий первого (проверить под тьютором), админ тоже не видит чужих личных.
12. Тьютор без филиала не получает занятия/отчёты чужих филиалов; админ получает все.
13. Удалить событие → исчезает; в БД `deleted_at IS NOT NULL`, `purge_at` заполнен.
14. Мобильная ширина/узкое окно (≤ 900 px): левая панель прячется, сетка не ломается (минимум — горизонтальный скролл, без «съезжания» событий).

### 9.2. API (заменить `$TOKEN`)

```bash
# создать
curl -s -X POST http://localhost:3003/api/calendar/events \
  -H "X-Auth-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Тест","starts_at":"2026-11-24T07:30:00.000Z","ends_at":"2026-11-24T08:30:00.000Z","color":"blue"}'

# список недели
curl -s -H "X-Auth-Token: $TOKEN" \
  'http://localhost:3003/api/calendar/events?from=2026-11-23&to=2026-11-29'

# повтор: создать weekly, repeat_until 2026-12-31, затем запросить декабрь — 5-6 вхождений
# чужой id → 404; невалидный диапазон (>62 дней) → 400; ends_at <= starts_at → 400

# удалить / восстановить
curl -s -X DELETE -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/calendar/events/1
curl -s -X PUT    -H "X-Auth-Token: $TOKEN" http://localhost:3003/api/calendar/events/1/restore
```

### 9.3. Регрессии

- `node backup.selftest.js` — зелёный, новые проверки на месте.
- `node api.smoketest.js` — не сломан (нужен запущенный стек; календарь новых обязательных полей в чужие ответы не добавляет).
- `docker compose logs -f app` — без ошибок `ensureCalendarEventsTable` и `calendar ...`.
- Сайдбар: пункт появился и у админа, и у тьютора; если пункт пропал при недоступном `/api/sidebar` — забыли `fallbackBase`.

### 9.4. Пустая БД

`docker compose down -v` (только на стенде!) → `up -d --build` → `db/init.sql` создал таблицу; `/api/calendar/events` отвечает пустым списком, создание работает. **Не** проверяйте это на боевой БД.

---

## 10. Definition of Done

- [ ] 4 вида работают, неделя — основная; переключение сохраняется.
- [ ] Личные события: создание/редактирование/удаление, цвет, место, заметки, повтор, напоминания (хранение и доставка).
- [ ] Drag-to-create с шагом 30 минут и ghost-выделением.
- [ ] Строка «Весь день», красная линия «сейчас», подсветка сегодня.
- [ ] Пересечения раскладываются по колонкам.
- [ ] Мини-календарь и навигация Today/prev/next работают.
- [ ] Три источника «Из системы» с фильтрацией по филиалам.
- [ ] Все даты/время — через `datetime.js`, зона приложения учитывается.
- [ ] Таблица в `db/init.sql` + `db/migration.sql` + `ensure...`, миграция идемпотентна.
- [ ] CRUD в `lib/calendar.js`, `server.js` без бизнес-логики.
- [ ] Аудит на всех мутациях, мягкое удаление + purge.
- [ ] Бэкап/restore включают `calendar_events`, self-test обновлён.
- [ ] Сайдбар: `lib/sidebar.js` + `fallbackBase` в `admin.js`.
- [ ] `AGENTS.md` (новый подраздел + File Map) обновлён.
- [ ] Нет новых зависимостей, нет комментариев в коде, нет `console.log`.
- [ ] §9 пройден, `git diff` просмотрен, в отчёте перечислены отклонения от документа (если были).

---

## 11. Открытые вопросы (решаются по ходу, не блокируют старт)

1. **Напоминания** — решено доставлять личными уведомлениями `calendar.reminder` (см. §7.2); окно сканирования 24 часа, дедупликация в `calendar_reminder_sent`.
2. **Событие через полночь** — обрезать по дню или рисовать «продолжение» в следующем дне? Для MVP допустим вариант «обрезать + пометка», но выбранный вариант нужно явно описать.
3. **Несколько календарей** («Новый календарь» в референсе) — не делаем. Один личный календарь.
4. **Шаринг/публичная ссылка** — не делаем.
5. **Отдельный SSE-канал для событий календаря** — не делаем, см. §3.5 и бюджет соединений в `AGENTS.md` §4; напоминания идут через существующий SSE уведомлений.
6. **Перетаскивание/ресайз существующих событий** — не в MVP (только создание перетаскиванием). Если останется время — ресайз за нижний край, но только после §9.

---

## 12. Грабли этого проекта (собрано по коду)

- `/api/events` — **уже занят SSE** (`server.js:333`). Новые REST-роуты — только `/api/calendar/...`.
- `bindTz(sql, params, tz)` добавляет параметр **только если** в SQL есть `$TZ$`. Забыли маркер → Postgres: `bind message supplies 1 parameters, but prepared statement requires 0`, и без global error handler запрос **висит**. Проверяйте запрос и с фильтрами, и без.
- `new Date('YYYY-MM-DD')` — UTC-полночь, сдвиг на день. Только `isoAddDays`/`isoDow`/`fmt*Iso`.
- `localStorage` в `admin.js` — устаревшее упоминание: токен в `sessionStorage`.
- `admin.js` не даёт `api()`; используйте `hdr()`/`hdrJson()`.
- `esc()` не экранирует кавычки — для `value="..."` нужен свой `escAttr`/`pfE`-подобный хелпер.
- `renderIcons()` после каждой перерисовки с `<i data-lucide>`.
- `ensureUsersAndFirstAdmin()` — единственная точка подключения `ensure*Table(pool)`; локальные `ensure*` без аргумента не подходят для `lib/`.
- Миграции: сначала `ADD COLUMN`, потом `CREATE INDEX` по колонке.
- `Promise.all` в `sweepOrphanedUploads()` падает целиком от одной ошибки — календарь там не участвует, не добавляйте его «на всякий случай».
- Сид сайдбара не перезаписывает существующие строки (`ON CONFLICT DO NOTHING`) — если пункт не появился, смотрите `sidebar_items` и `sort_order`, а не миграцию.
- Часовой бюджет SSE: 6 соединений на хост в HTTP/1.1, страница уже держит 1–2. Не добавляйте третий постоянный поток.
- Никаких комментариев в коде (исключение — `install-whatido-cert.ps1`, к календарю не относится).
