import asyncio
import json
import logging
import math
import os
import sys
import threading

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from insightface.app import FaceAnalysis

try:
    import onnxruntime
    PROVIDERS = list(onnxruntime.get_available_providers())
except Exception:
    onnxruntime = None
    PROVIDERS = []

log = logging.getLogger('face-id')
if not log.handlers:
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(name)s %(message)s'))
    log.addHandler(handler)
log.setLevel(logging.INFO)
log.propagate = False

DEFAULT_DET_SIZE = (640, 640)
LOAD_TIMEOUT_SEC = 900


def env_text(name, default=''):
    value = os.environ.get(name)
    if value is None:
        return default
    value = value.strip()
    return value or default


def env_int(name, default):
    value = env_text(name)
    if not value:
        return default
    try:
        return int(value)
    except ValueError:
        log.warning('%s=%r не число, беру %s', name, value, default)
        return default


def env_float(name, default):
    value = env_text(name)
    if not value:
        return default
    try:
        return float(value)
    except ValueError:
        log.warning('%s=%r не число, беру %s', name, value, default)
        return default


def parse_det_size(value):
    parts = [p for p in value.replace('x', ',').split(',') if p.strip()]
    if len(parts) != 2:
        log.warning('FACE_ID_DET_SIZE=%r не разобрано, беру %s', value, DEFAULT_DET_SIZE)
        return DEFAULT_DET_SIZE
    try:
        size = (int(parts[0]), int(parts[1]))
    except ValueError:
        log.warning('FACE_ID_DET_SIZE=%r не числа, беру %s', value, DEFAULT_DET_SIZE)
        return DEFAULT_DET_SIZE
    if size[0] < 32 or size[1] < 32 or size[0] > 4096 or size[1] > 4096:
        log.warning('FACE_ID_DET_SIZE=%r вне 32..4096, беру %s', value, DEFAULT_DET_SIZE)
        return DEFAULT_DET_SIZE
    return size


MODEL_NAME = env_text('FACE_ID_MODEL', 'buffalo_l')
MODELS_DIR = env_text('FACE_ID_MODELS_DIR', '/models')
DET_SIZE = parse_det_size(env_text('FACE_ID_DET_SIZE', '640,640'))
MIN_SIZE = max(env_int('FACE_ID_MIN_SIZE', 40), 0)
THRESHOLD = min(max(env_float('FACE_ID_THRESHOLD', 0.6), -1.0), 1.0)

os.makedirs(MODELS_DIR, exist_ok=True)

_face_app = None
_load_lock = threading.Lock()
_load_done = threading.Event()
STATE = {'status': 'idle', 'error': ''}


class FaceError(Exception):
    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def error_response(status_code, message, headers=None):
    return JSONResponse(status_code=status_code, content={'error': message}, headers=headers)


def load_model():
    global _face_app
    if _face_app is not None:
        return _face_app
    with _load_lock:
        if _face_app is not None:
            return _face_app
        if STATE['status'] == 'loading':
            _load_done.wait(LOAD_TIMEOUT_SEC)
            if _face_app is None:
                raise FaceError(503, 'модель %s ещё не готова: %s'
                                % (MODEL_NAME, STATE['error'] or 'идёт загрузка'))
            return _face_app
        STATE['status'] = 'loading'
        STATE['error'] = ''
        _load_done.clear()
        try:
            app = FaceAnalysis(name=MODEL_NAME, root=MODELS_DIR,
                               allowed_modules=('detection', 'recognition'))
            app.prepare(ctx_id=-1, det_size=DET_SIZE)
        except Exception as err:
            STATE['status'] = 'error'
            STATE['error'] = str(err)
            _load_done.set()
            log.error('модель %s не загрузилась: %s', MODEL_NAME, err)
            raise
        _face_app = app
        STATE['status'] = 'ready'
        _load_done.set()
        log.info('модель %s готова, детект %dx%d, порог %s',
                 MODEL_NAME, DET_SIZE[0], DET_SIZE[1], THRESHOLD)
        return _face_app


def preload():
    try:
        load_model()
    except Exception:
        pass


async def read_image(file):
    data = await file.read()
    if not data:
        raise FaceError(400, 'файл изображения пустой')
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise FaceError(400, 'не удалось разобрать изображение')
    return img


def parse_refs(raw):
    text = (raw or '').strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
    except ValueError as err:
        raise FaceError(400, 'refs: невалидный JSON (%s)' % err)
    if not isinstance(parsed, list) or any(not isinstance(item, list) for item in parsed):
        raise FaceError(400, 'refs должен быть массивом массивов чисел')
    refs = []
    for index, item in enumerate(parsed):
        vector = []
        for value in item:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise FaceError(400, 'refs[%d]: ожидались числа' % index)
            number = float(value)
            if not math.isfinite(number):
                raise FaceError(400, 'refs[%d]: недопустимое значение' % index)
            vector.append(number)
        if not vector:
            raise FaceError(400, 'refs[%d]: пустой эталон' % index)
        refs.append(vector)
    return refs


def analyze(img, refs=None):
    app = load_model()
    compare = refs is not None
    ref_matrix = np.asarray(refs, dtype=np.float32) if compare and refs else None
    items = []
    for face in app.get(img):
        x1, y1, x2, y2 = (float(v) for v in face.bbox)
        width = int(round(x2 - x1))
        height = int(round(y2 - y1))
        if width < MIN_SIZE or height < MIN_SIZE:
            continue
        raw = getattr(face, 'normed_embedding', None)
        if raw is None:
            raw = face.embedding
        embedding = np.asarray(raw, dtype=np.float32).ravel()
        item = {
            'bbox': [int(round(x1)), int(round(y1)), width, height],
            'det_score': round(float(face.det_score or 0.0), 6),
            'embedding': [round(float(v), 6) for v in embedding],
        }
        if compare:
            scores = []
            if ref_matrix is not None:
                if ref_matrix.shape[1] != embedding.shape[0]:
                    raise FaceError(400, 'refs: размерность %d, а у лица %d'
                                    % (ref_matrix.shape[1], embedding.shape[0]))
                denom = np.linalg.norm(ref_matrix, axis=1) * float(np.linalg.norm(embedding))
                safe = np.where(denom > 0, denom, 1.0)
                dots = ref_matrix @ embedding
                scores = [round(float(s), 6) for s in np.where(denom > 0, dots / safe, 0.0)]
            best = max(scores) if scores else 0.0
            item['best_score'] = best
            item['scores'] = scores
            item['match'] = best >= THRESHOLD
        items.append(item)
    items.sort(key=lambda item: (item['bbox'][0], item['bbox'][1]))
    return items


app = FastAPI()


@app.on_event('startup')
async def startup():
    log.info('модель %s, каталог %s, детект %dx%d, мин. размер %d, порог %s, провайдеры %s',
             MODEL_NAME, MODELS_DIR, DET_SIZE[0], DET_SIZE[1], MIN_SIZE, THRESHOLD, PROVIDERS)
    threading.Thread(target=preload, name='face-id-preload', daemon=True).start()


@app.get('/health')
def health():
    return {
        'ok': True,
        'model': MODEL_NAME,
        'ready': _face_app is not None,
        'providers': PROVIDERS,
        'status': STATE['status'],
        'det_size': [DET_SIZE[0], DET_SIZE[1]],
        'min_size': MIN_SIZE,
        'threshold': THRESHOLD,
        'error': STATE['error'],
    }


@app.post('/detect')
async def detect(file: UploadFile = File(...)):
    img = await read_image(file)
    faces = await asyncio.to_thread(analyze, img, None)
    return {'faces': faces, 'width': int(img.shape[1]), 'height': int(img.shape[0])}


@app.post('/compare')
async def compare(file: UploadFile = File(...), refs: str = Form('')):
    img = await read_image(file)
    ref_list = parse_refs(refs)
    faces = await asyncio.to_thread(analyze, img, ref_list)
    return {'faces': faces, 'width': int(img.shape[1]), 'height': int(img.shape[0])}


@app.exception_handler(FaceError)
async def handle_face_error(request: Request, exc: FaceError):
    headers = {'Retry-After': '5'} if exc.status_code == 503 else None
    return error_response(exc.status_code, exc.message, headers)


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, exc: RequestValidationError):
    fields = ', '.join('.'.join(str(p) for p in err['loc'][1:]) or 'тело' for err in exc.errors())
    return error_response(400, 'некорректный запрос: %s' % (fields or 'проверьте поля формы'))


@app.exception_handler(HTTPException)
async def handle_http_exception(request: Request, exc: HTTPException):
    return error_response(exc.status_code, exc.detail)


@app.exception_handler(Exception)
async def handle_unexpected(request: Request, exc: Exception):
    log.exception('необработанная ошибка: %s', exc)
    return error_response(500, 'внутренняя ошибка сервиса')
