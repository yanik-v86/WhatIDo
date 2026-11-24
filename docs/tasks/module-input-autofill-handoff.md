# Передаточный документ: автозаполнение «Темы модуля» на главной странице

**Ветка:** `feature/module-input-autofill` (создать от `master`)
**Дата постановки:** 2026-11-24
**Статус:** реализовано; `node -c` по изменённым JS, SQL на живой БД и `node api.smoketest.js` (включая новые проверки) — PASS; app пересобран через `./scripts/build.sh`
**Исполнитель:** следующий агент/разработчик. Этот документ — источник требований; при расхождении с `AGENTS.md` приоритет у `AGENTS.md`, расхождение отметить в финальном отчёте.
**План действий:** [`PLAN_MODULE_INPUT_AUTOFILL.md`](../../PLAN_MODULE_INPUT_AUTOFILL.md) — краткая версия плана.

**Что сделано:** разведка репозитория (точки правки сверены точечными чтениями), решения D1–D11, реализация по ним, документация API и проверки в `api.smoketest.js`. Изменённые файлы: `lib/lesson-reports.js`, `server.js`, `public/js/index.js`, `api.smoketest.js`, `API.md`. Схема БД, бэкап и SSE не тронуты.

---

## 0. Как читать документ

1. Прочитать `AGENTS.md`, особенно п. 1a (модульность `lib/`), 2 (БД), 3d (отчёты о занятии), 3e (дата/время/зона), 4 (middleware, rate limits, SSE-бюджет), 5 (фронтенд), 8 (бэкап).
2. §§1–3 — требование, интерпретации, текущее состояние. §§4–5 — конкретные точки правки. §6 — запреты. §§7–9 — проверки и Definition of Done. §10 — вопросы на подтверждение.
3. Номера строк — снимок на 2026-11-24; искать по имени функции/маркера, а не только по номеру.

---

## 1. Требование и критерии приёмки

**Пользовательская формулировка:** заполнять темой модуля поле `id="moduleInput"` на главной, если для текущей группы уже создана запись на странице `lessons.html` и совпадает время и группа пользователя; иначе давать тему ввести вручную. Тема модуля идёт без нумерации, только название. Поле должно быть изменяемым.

Критерии приёмки:

- [ ] При наличии «актуального» отчёта о занятии (`lesson_reports`) для выбранной группы `#groupInput` в `#moduleInput` появляется **чистое** название темы (например, `Photoshop 3/5` → `Photoshop`).
- [ ] При отсутствии совпадения поле остаётся пустым, пользователь вводит тему вручную как раньше.
- [ ] Поле остаётся редактируемым: нет `disabled`/`readonly`, уже введённый текст не перезаписывается, после очистки/смены группы поведение предсказуемо (см. D5, D9).
- [ ] Подставленное значение проходит существующую проверку сабмита (`resolveModuleId`) и отправка записи не ломается.
- [ ] Главная страница остаётся публичной: новый запрос не требует `X-Auth-Token` и не возвращает текст/автора отчёта, данные учеников и прочую приватную информацию.

---

## 2. Термины и принятые интерпретации

| # | Решение | Детали |
|---|---|---|
| D1 | «Текущая группа» = `groupInput.value` | На `public/index.html` нет авторизации и нет `currentUser`; `admin.js` не подключён. Понятие «группа пользователя» (`user_branches`, `groups.tutor_id`) к этой странице неприменимо. Группа берётся из DOM-селекта: `public/js/index.js:6, 611`. |
| D2 | «Запись на странице lessons.html» = строка `lesson_reports` | `lessons.html` — «Отчёты о занятиях», источник — таблица `lesson_reports` (`public/js/lessons.js:80-108`). Записи журнала (`entries`) на этой странице не живут. |
| D3 | «Совпадает время» = отчёт на сегодня + `lesson_time` в окне ±60 минут от локального «сейчас» | Дата и время считаются **на сервере** в зоне приложения: `(now() AT TIME ZONE $1)`. Точное совпадение `HH:MM` слишком хрупкое: `#lessonTime` в модалке (`public/admin.js:766`) редактируемо. При нескольких строках — ближайшая по времени, затем бо́льший `id`. Окно — константа в `lib/lesson-reports.js` (на старте 3600 с). Альтернативы (окно `time_start..time_end` группы, точное `HH:MM`) — §10. |
| D4 | «Совпадает группа» = `lesson_reports.group_id = groupInput.value` | Тип `INT`; значение из селекта валидируется через `reqInt`. |
| D5 | Нумерация снимается на сервере | Правило: убрать **только завершающий** суффикс вида `3/5` (с произвольными пробелами): `\s*\d+\s*\/\s*\d+\s*$`. Та же логика, что в `worker.js:859-873` (`lessonTopicPosition`), но без комментария «Позиция темы». Примеры: `Photoshop 3/5` → `Photoshop`; `Циклы for и while` → без изменений; `3/5` → `''` → не подставлять. Ведущую нумерацию (`1. Photoshop`) не трогаем. |
| D6 | Подстановка только если название совпадает с активным модулем | Иначе сабмит упадёт: `public/js/index.js:584-590` блокирует отправку, если `resolveModuleId` не нашёл модуль. Проверка через уже загруженный `findModuleId` (`index.js:369-376`) + список из `GET /api/modules?active=1&limit=1000`. При отсутствии — оставить пустое поле. |
| D7 | Не перезаписывать пользовательский ввод | Условие подстановки: `moduleInput.value.trim() === ''` **и** флаг `moduleTouched === false` **и** запрос ещё актуален (sequence guard). Флаг выставляется на первом `input`/`change` поля. |
| D8 | Новый публичный маршрут с минимальным payload | `GET /api/public/lesson-topic?group_id=<id>`, `apiLimiter`, без `requireAuth`. Ответ `{ topic: "Photoshop" }` либо `{ topic: null }`. Никаких `id`, `text`, `author_name`, `group_name`, данных учеников. Все `/api/lesson-reports*` — `requireAuth` (`server.js:9748-9821`), главная их вызывать не может. |
| D9 | При смене группы подставлять заново только если поле пусто | Слушатель `groupInput.addEventListener('change', …)`; если пользователь уже набрал тему — не трогаем. |
| D10 | Без изменений схемы БД, бэкапа, SSE и Redis | Читаем существующие колонки. При добавлении кэша — только `lessons:`-префикс, он уже сбрасывается `invalidateLessonReports()` (`server.js:220-223`). |
| D11 | Логика в `lib/lesson-reports.js`, роут тонкий | Модуль уже подключён (`server.js:66`) и содержит 16 строк; расширяем его, не создавая новый файл и не добавляя код в `server.js` сверх валидации и вызова (правило `AGENTS.md` п. 1a). |

---

## 3. Текущее состояние — точные точки

### 3.1. Фронтенд главной

- `public/index.html:167-172` — `#groupInput` (`<select required>`, опции заполняются JS).
- `public/index.html:174-178` — `#moduleField` (скрыт до загрузки списка модулей), `#moduleInput`, `#moduleInputList`. **`disabled`/`readonly` отсутствуют — менять разметку не нужно.**
- `public/js/index.js:6-14` — объявления элементов и состояния (`moduleNames`, `moduleAttachments`, `moduleSearchTimer`, `moduleSearchSeq`, `moduleOptionsKey`).
- `public/js/index.js:330-338` — единственный URL-параметр `?nameInput=`; при совпадении группа фиксируется.
- `public/js/index.js:340-360` — `rememberModules()` / `renderModuleOptions()`: заполняют `datalist` и кэш имён из `GET /api/modules?active=1&limit=1000`.
- `public/js/index.js:369-376` — `findModuleId(name)` — уже есть, искомый хелпер для D6.
- `public/js/index.js:396-406` — `resolveModuleId(name)` — используется при сабмите.
- `public/js/index.js:408-472` — инициализация: модули (`:410-420`), `/api/students` (`:421-426`), `/api/groups/active` (`:428-439`), public-settings (`:440-469`), `checkPreviousSend()` / `checkPendingEntry()` (`:470-471`). **Вставка autofill — после `:439`, до `:440`.**
- `public/js/index.js:582-600` — сабмит: резолв `module_id`, блокировка при неизвестной теме и требование вложений.
- `public/js/index.js:611` — `fd.append('group_id', groupInput.value)`.
- `public/js/index.js:678-701` — обработчики `input` / `change` / `focus` поля темы; **не удалять и не переписывать**, только добавить установку `moduleTouched` и новый слушатель на группу.
- На главной **нет** полей даты/времени: время записи — `created_at` БД (`server.js:13379-13381`).
- Образец autofill для поля модуля: `public/js/journal.js:719-725` (`fillEditModuleInput`).

### 3.2. Бэкенд

- `lib/lesson-reports.js:1-16` — 현재 только права на редактирование, `module.exports = { LESSON_REPORT_EDIT_DENIED, lessonReportEditable, lessonReportWriteBlocked }`.
- `server.js:66` — `const { lessonReportWriteBlocked } = require('./lib/lesson-reports');` — расширить деструктуризацию.
- `server.js:8606-8622` — `GET /api/groups/active` (публичный, `apiLimiter`, зона через `await appTimezone()`); новый маршрут поставить сразу после.
- `server.js:1703` — `appTimezone()`; `:1720` — `tzWall()` возвращает `(now() AT TIME ZONE $TZ$)`; `:1722` — `bindTz(sql, params, tz)`. **В новом запросе `$TZ$` не используется**, поэтому `bindTz` вызывать нельзя (иначе лишний параметр и зависший запрос — `AGENTS.md` п. 3e). Зона передаётся обычным параметром `$1`.
- `server.js:9748-9782` — `GET /api/lesson-reports` (`requireAuth`, фильтры `group_id`/даты/`search`, нет фильтра по времени); `:9784-9821` — `/topics` и `/by-topic` (тоже `requireAuth`). Для публичной главной не подходят.
- `db/init.sql:345-364`, `db/migration.sql:510-530`, `server.js:2171-2200` — схема `lesson_reports`: `lesson_date DATE NOT NULL`, `lesson_time TIME`, `topic TEXT`, уникальность `(group_id, lesson_date)`.
- `worker.js:859-873` — `lessonTopicPosition(topic)`, единственный разбор `N/M`; `:2415` — экспорт для тестов.

---

## 4. Бэкенд: реализация

### 4.1. `lib/lesson-reports.js`

Добавить (CommonJS, без глобального состояния, без комментариев в коде):

```js
const LESSON_TOPIC_MATCH_WINDOW_SEC = 3600;

function stripLessonTopicNumber(topic) {
  return String(topic || '').trim().replace(/\s*\d+\s*\/\s*\d+\s*$/, '').trim();
}

async function findCurrentLessonTopic(pool, { groupId, timezone, windowSec = LESSON_TOPIC_MATCH_WINDOW_SEC }) {
  const { rows } = await pool.query(`
    SELECT lr.topic
    FROM lesson_reports lr
    WHERE lr.group_id = $2
      AND lr.lesson_date = (now() AT TIME ZONE $1)::date
      AND lr.lesson_time IS NOT NULL
      AND ABS(EXTRACT(EPOCH FROM (lr.lesson_time - (now() AT TIME ZONE $1)::time))) <= $3
    ORDER BY ABS(EXTRACT(EPOCH FROM (lr.lesson_time - (now() AT TIME ZONE $1)::time))) ASC, lr.id DESC
    LIMIT 1
  `, [timezone, groupId, windowSec]);
  return rows.length ? stripLessonTopicNumber(rows[0].topic) || null : null;
}

module.exports = {
  LESSON_REPORT_EDIT_DENIED, LESSON_TOPIC_MATCH_WINDOW_SEC,
  lessonReportEditable, lessonReportWriteBlocked,
  stripLessonTopicNumber, findCurrentLessonTopic
};
```

Пояснения к SQL (в код не переносить):

- `lesson_date` — `DATE`, сравнивается напрямую с `(now() AT TIME ZONE $1)::date`; зона приходит параметром, хардкода нет.
- `lesson_time` — `TIME`, разница считается в секундах через `EXTRACT(EPOCH FROM interval)`; границы суток при `ABS` обрабатываются корректно.
- Параметров ровно три; `$TZ$` нет → `bindTz` не нужен.
- Никаких `cacheWrap` в v1 (D10). Если позже понадобится кэш — ключ вида `lessons:public-topic:<groupId>:<timezone>`, TTL 30 с; префикс `lessons:` уже сбрасывается.

### 4.2. `server.js`

1. Строка 66: добавить `findCurrentLessonTopic` в деструктурированный `require`.
2. Сразу после `GET /api/groups/active` (после строки 8622):

```js
app.get('/api/public/lesson-topic', apiLimiter, async (req, res) => {
  let groupId;
  try {
    groupId = reqInt(req.query.group_id, 'group_id');
  } catch (e) {
    res.status(400).json({ error: e.message || 'Некорректный group_id' });
    return;
  }
  try {
    const topic = await findCurrentLessonTopic(pool, { groupId, timezone: await appTimezone() });
    res.json({ topic });
  } catch (e) {
    console.error('public lesson-topic failed', e);
    res.status(500).json({ error: 'Не удалось получить тему занятия' });
  }
});
```

Контракт ответа: `200 { topic: string | null }`; `400` на нечисловой `group_id`; `500` на ошибку БД. Авторизация **не требуется**, заголовок токена не читается. Маршрут с префиксом `/api/public/` выбран намеренно: не конфликтует с `/api/lesson-reports/:id` и сразу видно, что это публичное чтение без мутаций.

---

## 5. Фронтенд: реализация в `public/js/index.js`

1. Возле объявлений (строки 6-14) добавить `let moduleTouched = false; let moduleAutofillSeq = 0;`.
2. Добавить функцию рядом с `resolveModuleId()` (после строки 406):

```js
async function applyModuleTopicAutofill() {
  const groupId = parseInt(groupInput.value, 10);
  if (!Number.isFinite(groupId) || groupId <= 0) return;
  const seq = ++moduleAutofillSeq;
  try {
    const res = await fetch(`${API}/api/public/lesson-topic?group_id=${groupId}`);
    if (!res.ok) return;
    const data = await res.json();
    const bare = String((data && data.topic) || '').trim();
    if (seq !== moduleAutofillSeq || moduleTouched || moduleInput.value.trim() || !bare) return;
    if (!findModuleId(bare)) return;
    moduleInput.value = bare;
    updateAttachHint();
  } catch (e) { return; }
}
```

3. В IIFE инициализации **после** заполнения/фиксации группы (после строки 439, до блока public-settings) добавить `await applyModuleTopicAutofill();`. Важно: при `?nameInput=` группа выставляется программно в `:424-426`, поэтому вызов должен идти после этой ветки.
4. В блок слушателей (строки 678-701):
   - в `moduleInput.addEventListener('input', …)` первым оператором поставить `moduleTouched = true;`;
   - в `moduleInput.addEventListener('change', …)` тоже поставить `moduleTouched = true;`;
   - добавить `groupInput.addEventListener('change', applyModuleTopicAutofill);`.
5. Не трогать: `renderModuleOptions` (`:347-360`), `updateAttachHint` (`:362-365`), `fetchModules`/`resolveModuleId` (`:378-406`), логику `moduleInput.required` и `moduleField.style.display` (`:415-418`), обработчик `submit` (`:574-666`) и все три существующих обработчика поля темы. Заполнение значения не должно включать/скрывать поле: видимость по-прежнему определяется наличием модулей.

Примечание: сервер уже возвращает «голое» название, поэтому дублировать regex `N/M` на фронте **не нужно**.

---

## 6. Что НЕ делать

- Не добавлять `disabled`/`readonly` в `public/index.html:176` и не переписывать разметку поля.
- Не вызывать `/api/lesson-reports`, `/api/lesson-reports/topics`, `/api/lesson-reports/by-topic` с главной — они под `requireAuth`.
- Не возвращать в новом эндпоинте `text`, `id`, `author_*`, данные учеников: страница публичная.
- Не использовать `$TZ$`/`bindTz` в новом SQL (параметризованная зона `$1` уже решает задачу); не хардкодить `'Europe/Moscow'`.
- Не добавлять новые поля даты/времени на главную: «сейчас» считается сервером.
- Не мигрировать БД, не править `BACKUP_TABLES`/`normalizeRestoreData`/`sweepOrphanedUploads`, не заводить новый SSE-тип и Redis-ключ (D10).
- Не перезаписывать введённый пользователем текст и не блокировать сабмит при отсутствии совпадения.
- Не добавлять зависимости и комментарии в код.

---

## 7. Проверки

1. Синтаксис: `node -c server.js && node -c lib/lesson-reports.js && node -c public/js/index.js`.
2. Юнит-проверки хелпера (можно через `node -e` без new-файлов): `stripLessonTopicNumber('Photoshop 3/5') === 'Photoshop'`, `'Photoshop 3 / 5'`, `'Циклы for и while'` без изменений, `'3/5' === ''`, `null` → `''`.
3. `node api.smoketest.js` с запущенным стеком; добавить в lesson-report-блок (`api.smoketest.js:234-319`):
   - `GET /api/public/lesson-topic?group_id=<id>` **без токена** → `200`;
   - `group_id=abc` → `400`;
   - группа с отчётом на сегодня и `lesson_time` около «сейчас» → `topic` **без** суффикса `N/M`;
   - группа без отчёта → `{ topic: null }`.
4. Ручной smoke в браузере на `/` (включая `?nameInput=…`):
   - подстановка появилась; в поле можно печатать, удалять и менять текст;
   - смена группы на группу без отчёта оставляет введённую тему нетронутой;
   - отправка записи с подставленной темой проходит (module_id резолвится);
   - отчёт с `topic='3/5'` → поле пустое, ввод вручную работает;
   - консоль без ошибок, нет вечного «Загрузка...» (правило `AGENTS.md` п. 4).
5. `git diff --check`, сверка security-чеклиста `AGENTS.md`: параметризованный SQL, `apiLimiter`, минимальный payload, отсутствие новых зависимостей/секретов.

---

## 8. Порядок работ

1. Ветка `feature/module-input-autofill` от `master`.
2. `lib/lesson-reports.js` → `server.js` (require + роут) → `public/js/index.js`.
3. Тесты в `api.smoketest.js`, доку `API.md` рядом с `1318-1325` (новый публичный маршрут и формат ответа).
4. Проверки §7 → коммит с осмысленным сообщением.

---

## 9. Definition of Done

- Все критерии §1 выполнены и проверены по §7.
- Схема БД, бэкап, SSE, Redis и разметка поля не изменены.
- `git diff` содержит только: `lib/lesson-reports.js`, `server.js`, `public/js/index.js`, `api.smoketest.js`, `API.md`.
- В финальном отчёте указано, как именно интерпретировано «совпадает время», и подтверждены/оставлены открытыми вопросы §10.

---

## 10. Открытые вопросы (реализовать по умолчанию, если ответа нет)

1. **«Группа пользователя»** — подтвердить, что речь о выбранной в `#groupInput` группе (авторизации на главной нет). Если заказчик имел в виду группу залогиненного тьютора, потребуется отдельная авторизованная страница/эндпоинт — это другая задача.
2. **Окно времени** — ±60 минут от локального «сейчас» vs точное `HH:MM` vs попадание в `time_start..time_end` группы. По умолчанию ±60 мин как наиболее устойчивый к ручной правке `#lessonTime` вариант.
3. **Поведение при смене группы** — перезаполнять только пустое поле (D9) vs всегда перезаписывать. По умолчанию только пустое.
4. **Название не найдено среди активных модулей** — оставить пустое поле (D6) vs всё же подставить и показать подсказку. По умолчанию оставить пустое.
