# План миграции server.js в lib/ (для передачи между агентами)

## Декларация цели

Миграция кода из монолита `server.js` (13 219 строк) в модули `lib/<domain>.js` по принципу **«копия → переключение»**. Цель — сохранить поведение **без изменений**, постепенно вывести домены в CommonJS-модули, чтобы не раздувать `server.js`.

Этот файл — снимок состояния + план действий, чтобы продолжить работу с текущего места другому агенту.

---

## Текущее состояние

### Факты
- `server.js` — 13 219 строк. `lib/` **не существует**.
- `server.js` **не** имеет `module.exports`. Существующие тесты: `api.smoketest.js` + `api-keys.selftest.js` ходят по HTTP; `redis.selftest.js`, `backup.selftest.js`, `diff.selftest.js` тестируют корневые модули. Ни один не делает `require('./server.js')`.
- Корневые модули: `storage.js`, `redis.js`, `diff.js`, `backup-restore.js`, `worker.js`, `student-report.js`.
- `worker.js` единственный в корне, кто зависит от другого корневого (`./diff`).

### Ключевые зависимости, которые будет тащить каждый lib-модуль
Из `server.js`:
- `pool`, `cache`, `storage`
- `logAudit`, `getSetting`, `trashPurgeDays`, `getAiPrompt`, `getAiProfiles`, `appTodayIso`, `tzWall`, `bindTz`, `tzDayStart`, `tzDayEnd`, `appHour12`, `appTimezone`
- `branchScope`, `branchWhere`, `assertAccessToGroup`, `groupBelongsToBranches`, `entryAccessible`, `studentProfileAccess`
- `safeUnlink`, `removeUpload`, `sweepOrphanedUploads`, `convertPhoto`
- `invalidateSettings/Students/Groups/Entries/LessonReports/Feedbacks/Sessions/ApiKeys/Shorts/Stats`, `invalidateShare`, `invalidateAll`
- SSE: `createWorkerBus`, `writeFrame`/`writeChatFrame`/`writeNotifyFrame`, `dispatchEvent`, `broadcastEntryChanged`, `broadcastLessonChanged`, `broadcastFeedbackChanged`, `broadcastNotesChanged`, `broadcastAiStatus`, `publishChat`, `publishNotification`
- Баны/лимитеры/worker handles (`entryAutoChecker`, `photoWorker`, `lessonAiChecker`, `feedbackWorker`, `noteAiWorker`, `faceScanWorker`), `backupTickets`, `sseClients`/`notifyClients`/`chatClients`, `seededBans`, `sharp` (lazy)

### Ловушки порядка роутов
- `GET /api/events` (`server.js:241`) — зарегистрирован **до** helmet/json/ipGuard. Нельзя переносить в модуль и монтировать позже без сохранения момента регистрации.
- `PUT /api/notes/reorder` (`4587`) < `PUT /api/notes/:id` (`4624`)
- `PUT /api/bookmarks/reorder` (`4787`) < `PUT /api/bookmarks/:id` (`4821`)
- `GET /api/feedbacks/work-marks` (`4181`) < `GET /api/feedbacks/:id` (`4207`)
- `apiV1` — читатели до общих `/:id`

### Примечания
- `SHORTS_MARK_USED_SQL` (`4046`) зашивает `tzWall()` при инициализации — если трогать, нельзя менять поведение.
- `require` mid-file: `sharp` (`778`), `tar/zlib/os` в бэкапе (`5632–5635`) — переносить вместе с тем блоком, откуда они используются.
- Никаких `module.exports` в `server.js` — можно не бояться реэкспорта.

---

## Стратегия: «копия → переключение»

На **каждый** домен делать ровно два коммита:

1. **КОПИЯ (unwired).** Создать `lib/<domain>.js` с фабрикой `module.exports = function createX(opts){ ... return { ... } }`. Тело функций **дословно** копируется из `server.js`. `server.js` не править. Коммит 1 — доказывает, что модуль валиден и ничего не сломал.
2. **ПЕРЕКЛЮЧЕНИЕ.** В `server.js` удалить блок и заменить на `require('./lib/<domain>')(deps)` + вызов методов. После этого поведение только из модуля. Коммит 2 — сверяется с baseline.

### Правила копирования
- Механический cut↔paste. Без рефакторинга, без переименований без нужды.
- Меняется только сигнатура: замыкание → явные `opts/deps`.
- Сохранять parameterized SQL, без комментариев, CommonJS.
- Состояние — в замыкании фабрики. Внешний API — чистый объект.
- Если модуль возвращает только утилиты — можно не фабрикой, а просто `module.exports = { ... }`.

### Роуты vs хелперы
Сначала **хелперы/функции-бизнес-логика** (не Express-router). Роуты держим в `server.js` тонкими: валидация + вызов модуля + ответ. Позже, отдельной волной, можно вынести `express.Router()` с сохранением порядка middleware.

---

## Порядок волн

| Волна | Цель | Статус | Примечание |
|---|---|---|---|
| **0** | Снять baseline HTTP | **НЕ НАЧАТО** | См. чек-лист |
| **1** | `lib/bytes.js`, `lib/text.js` (листья, 0 deps) | **НЕ НАЧАТО** | `formatBytes(863)`, `parseByteRange(9508)`, `escapeHtml/renderErrorPage(13049+)`, `fixFilename(1401)`, `isImageName/isVideoName(9461+)` |
| **2** | `lib/datetime-sql.js` | **НЕ НАЧАТО** | Блок `1484–1513`. Проверить зависимости от `getSetting`. Важно из-за `tzWall()`/`SHORTS_MARK_USED_SQL` |
| **3** | `lib/audit.js`, `lib/access.js` | **НЕ НАЧАТО** | `logAudit(2706)`, филиальные хелперы (`1361–1399`, `8462`), `getSetting`/`trashPurgeDays`-зависимости |
| **4** | `lib/sse.js`, `lib/cache-invalidate.js` | **НЕ НАЧАТО** | `sseClients`/`notifyClients`/`chatClients`, `createWorkerBus`, `dispatchEvent`, `broadcast*`, `publish*`, `invalidate*` |
| **5** | `lib/notifications.js` | **НЕ НАЧАТО** | (`266–608`) |
| **6** | `lib/auth.js`, `lib/api-keys.js` | **НЕ НАЧАТО** | (`1136–1359`, `1218–1360`, admin-часть `5126–5148`) |
| **7** | Мелкий CRUD | **НЕ НАЧАТО** | `lib/notes.js`, `lib/bookmarks.js`, `lib/branches.js`, `lib/modules.js`, `lib/ip-bans.js` |
| **8** | Средний | **НЕ НАЧАТО** | `lib/shorts.js`, `lib/feedbacks.js`, `lib/lesson-reports.js`, `lib/share.js`, `lib/chat.js`, `lib/groups.js` (+photos-блок) |
| **9** | Крупный | **В ПРОЦЕССЕ** | `lib/students.js` (сделано: `STUDENT_STATUSES`, `normalizeStudentStatus`, `ensureStudentsTable`; CRUD/профиль ещё в `server.js`), `lib/entries.js` (+photos/AI), `lib/faces.js`, `lib/backup.js` (блок `5631–6471`), `lib/settings.js`, `lib/api-v1.js` (`12473–13041`) |
| **10** | Bootstrap финал | **НЕ НАЧАТО** | `ensure*`, startup IIFE (`13115–13219`), worker-wiring, листенеры SIGTERM |

---

## Базовый чек-лист перед волной 0

Выполнить до первого коммита:

- [ ] Создать рабочую ветку: `git checkout -b refactor/lib-extract`
- [ ] Сохранить хеш текущего состояния: `git rev-parse HEAD > .migration-baseline-commit`
- [ ] Снять HTTP-baseline (минимум): залогиниться, сохранить токен, прогнать ключевые эндпоинты в `baseline/`:
  ```bash
  TOKEN=...
  mkdir -p baseline
  for ep in /api/auth/me /api/groups /api/students /api/entries?limit=5 /api/notes /api/notifications /api/dashboard /api/settings/public-settings; do
    out="baseline/$(echo "$ep" | tr '/?&=' '____').json"
    curl -s -H "X-Auth-Token: $TOKEN" "http://localhost:3003$ep" > "$out"
  done
  ```
- [ ] Проверить, что стек зелёный: `docker compose logs app | tail -20`; `node api.smoketest.js`; `node api-keys.selftest.js`
- [ ] `git status` чистый

После каждого **переключения** (коммит 2): повторить curl тех же эндпоинтов в `baseline_after/`, сделать `diff -r baseline baseline_after`. Разница **только** в метках времени/nonce, если они есть — допустимо. Иначе — реверт коммита 2.

---

## Шаблоны

### Шаблон lib-модуля с фабрикой
```js
'use strict';

module.exports = function createDomain({ pool, cache, storage, logAudit, getSetting, tzWall, bindTz }) {
  async function someOp(user, id) {
    // дословно из server.js
  }

  return { someOp };
};
```

### Подключение в server.js
```js
const createDomain = require('./lib/domain');
const domain = createDomain({ pool, cache, storage, logAudit, getSetting, tzWall, bindTz });

app.get('/api/domain/:id', requireAuth, asyncRoute(async (req,res)=>{
  const r = await domain.someOp(req.user, req.params.id);
  res.json(r);
}));
```

### Для чистых утилит (волна 1)
```js
// lib/bytes.js
function formatBytes(n){ /* 1:1 */ }
function parseByteRange(h,size){ /* 1:1 */ }
module.exports = { formatBytes, parseByteRange };
```

```js
const { formatBytes, parseByteRange } = require('./lib/bytes');
```

### .selftest.js (root) по образцу diff.selftest.js
```js
const assert = require('assert');
const { formatBytes } = require('./lib/bytes');
assert.equal(formatBytes(1024), '1.0 KB');
console.log('lib-bytes.selftest: OK');
```

```bash
node lib-bytes.selftest.js
```

---

## Практические правила

- **Верbatim first.** Никаких косметических правок в коммите копирования/переключения. Если хочется причесать — после того, как оба коммита зелёные и baseline совпал.
- **git diff -w.** Перед `git add` проверяйте, что тело функции не менялось пробельно/семантично. Идеально — ноль не-пробельных отличий от исходного блока.
- **Малый инкремент.** Одна доменная единица за раз. Лучше 10 маленьких пар коммитов, чем 1 огромный.
- **Синтаксис всегда.** `node --check server.js` + `node --check lib/*.js` после каждого шага.
- **Смоки после переключения.** `node api.smoketest.js && node api-keys.selftest.js` обязателен.
- **Порядок роутов — неприкасаемый.** Если при выносе есть риск сдвинуть регистрацию — не выносите роутер, выносите только хелперы.
- **Worker callbacks.** Хуки `onDone`/`scan`/`notifyEvent` — либо передавать явно в фабрику, либо держать в `server.js`. Не выносить их вместе с роутами.
- **Зависимости tz.** Волна 2 требует аккуратности: не вызывать `getSetting` асинхронно из синхронного SQL-шаблона. Передать уже вычисленное или колбэк.

---

## Стартовое действие (единственное, что надо сделать сейчас)

Следующий агент должен начать с **волны 0**:

1. Убедиться, что ветка создана, baseline снят, смоки зелёные.
2. Перейти к **волне 1**: выделить чистые листья из `server.js` (по номерам строк выше), создать `lib/bytes.js` и `lib/text.js` **unwired** (коммит 1), прогнать `node --check` и смоки. Только после этого — коммит 2 (подключение) + golden-дифф.

Файл `MIGRATION_LIB_PLAN.md` создан в корне репозитория именно для передачи состояния между агентами.