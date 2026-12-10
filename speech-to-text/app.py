import os
import tempfile
import threading

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

MODEL_NAME = os.environ.get("STT_MODEL", "small")
DEVICE = os.environ.get("STT_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("STT_COMPUTE_TYPE", "int8")
MODEL_DIR = os.environ.get("STT_MODELS_DIR", "/models")
DEFAULT_LANGUAGE = os.environ.get("STT_LANGUAGE", "ru")
MAX_BYTES = int(os.environ.get("STT_MAX_BYTES", str(25 * 1024 * 1024)))
BEAM_SIZE = int(os.environ.get("STT_BEAM_SIZE", "5"))

app = FastAPI()
_model = None
_lock = threading.Lock()
_state = {"ready": False, "error": ""}


def _load_model():
    global _model
    try:
        from faster_whisper import WhisperModel

        _model = WhisperModel(
            MODEL_NAME,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            download_root=MODEL_DIR,
        )
        _state["ready"] = True
    except Exception as exc:
        _state["error"] = str(exc)


@app.on_event("startup")
def _startup():
    threading.Thread(target=_load_model, daemon=True).start()


@app.get("/health")
def health():
    return {
        "ok": True,
        "ready": _state["ready"],
        "model": MODEL_NAME,
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
        "language": DEFAULT_LANGUAGE,
        "error": _state["error"],
    }


@app.post("/transcribe")
def transcribe(file: UploadFile = File(...), language: str = Form("")):
    if not _state["ready"]:
        raise HTTPException(status_code=503, detail=_state["error"] or "model is loading")
    data = file.file.read(MAX_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="empty file")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="file too large")
    suffix = os.path.splitext(file.filename or "")[1] or ".webm"
    path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(data)
            path = tmp.name
        with _lock:
            segments, info = _model.transcribe(
                path,
                language=(language or DEFAULT_LANGUAGE) or None,
                beam_size=BEAM_SIZE,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            text = "".join(segment.text for segment in segments).strip()
        return {
            "text": text,
            "language": getattr(info, "language", "") or "",
            "duration": float(getattr(info, "duration", 0) or 0),
        }
    finally:
        if path and os.path.exists(path):
            try:
                os.unlink(path)
            except OSError:
                pass
