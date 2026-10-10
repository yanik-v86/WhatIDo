# face-id

Сервис распознавания лиц для WhatIDo. Детектирует лица на фотографии и возвращает
512-мерные эмбеддинги (ArcFace, набор `buffalo_l` из insightface). По эмбеддингам
можно сравнивать лица между собой (косинусная близость) — например, искать одни и
те же люди на групповых фото.

- FastAPI + uvicorn, порт **8080**
- Только CPU: `onnxruntime` (не GPU-сборка)
- Модель грузится лениво: контейнер стартует быстро, `GET /health` отвечает `200`
  ещё во время загрузки (`"ready": false`, `"status": "loading"`)
- Веса модели **не зашиты в образ**: при первом запросе `buffalo_l` (~330 МБ)
  скачивается в том `/models` (в compose — `face-id-models`), дальше переиспользуется

## Переменные окружения

| Переменная | По умолчанию | Описание |
|---|---|---|
| `FACE_ID_MODEL` | `buffalo_l` | имя набора модели insightface |
| `FACE_ID_MODELS_DIR` | `/models` | каталог весов (том) |
| `FACE_ID_DET_SIZE` | `640,640` | размер входа детектора, формат `ширина,высота` |
| `FACE_ID_MIN_SIZE` | `40` | лица с bbox меньше N px отбрасываются |
| `FACE_ID_THRESHOLD` | `0.6` | порог косинусной близости для `match` |

## Эндпоинты

### `GET /health`

```bash
curl http://127.0.0.1:8080/health
```

```json
{
  "ok": true,
  "model": "buffalo_l",
  "ready": true,
  "providers": ["AzureExecutionProvider", "CPUExecutionProvider"],
  "status": "ready",
  "det_size": [640, 640],
  "min_size": 40,
  "threshold": 0.6,
  "error": ""
}
```

`status`: `idle` → `loading` → `ready` | `error`. Если `ready: false`, `/detect` и
`/compare` отвечают `503` с заголовком `Retry-After: 5`.

### `POST /detect`

multipart, поле `file` — изображение (jpg/png/webp/…).

```bash
curl -X POST http://127.0.0.1:8080/detect \
  -F "file=@/path/to/photo.jpg"
```

```json
{
  "faces": [
    {
      "bbox": [120, 85, 140, 140],
      "det_score": 0.998764,
      "embedding": [0.012345, -0.023456, "... 512 чисел ..."]
    }
  ],
  "width": 1280,
  "height": 720
}
```

- `bbox` — `[x, y, w, h]` в пикселях, целые
- `embedding` — 512 float, округлено до 6 знаков
- лица отсортированы по `bbox.x`, затем `bbox.y` — порядок детерминирован
- лицо мельче `FACE_ID_MIN_SIZE` в ответ не попадает
- нет лиц — `"faces": []`

### `POST /compare`

multipart: `file` + опциональное поле `refs` — JSON-строка, массив эталонных
эмбеддингов (`[[...512 float...], [...]]`).

```bash
curl -X POST http://127.0.0.1:8080/compare \
  -F "file=@/path/to/photo.jpg" \
  -F 'refs=[[0.012345, -0.023456, ...], [0.1, 0.2, ...]]'
```

Каждый элемент `faces` — как в `/detect`, плюс три поля:

```json
{
  "faces": [
    {
      "bbox": [120, 85, 140, 140],
      "det_score": 0.998764,
      "embedding": [0.012345, "... 512 float ..."],
      "best_score": 0.731245,
      "scores": [0.731245, 0.183902],
      "match": true
    }
  ],
  "width": 1280,
  "height": 720
}
```

- `scores[i]` — косинусная близость лица с `refs[i]`
- `best_score` — максимум из `scores`
- `match` — `best_score >= FACE_ID_THRESHOLD`
- `refs` отсутствует, пуст или `[]` → `scores: []`, `best_score: 0.0`, `match: false`

### Ошибки

Всегда JSON `{"error": "..."}`, без HTML и без путей в трейсбеках:

- `400` — битый файл/неизображение, невалидный `refs`, не та размерность `refs`
- `503` — модель ещё не загружена (заголовок `Retry-After: 5`)
- `500` — внутренняя ошибка (подробности только в логе сервиса)

## Запуск

```bash
docker compose up -d face-id
```

**Сервис опционален**: WhatIDo работает без него — если `face-id` недоступен или
отвечает `503`, приложение считает, что лица не отсканированы, и не падает.
Порт публикуется только на `127.0.0.1` — внешний доступ не нужен и не открывается.
