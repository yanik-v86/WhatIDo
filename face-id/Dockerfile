# syntax=docker/dockerfile:1
FROM python:3.10-slim-bookworm

WORKDIR /app

ENV PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FACE_ID_MODEL=buffalo_l \
    FACE_ID_MODELS_DIR=/models \
    FACE_ID_DET_SIZE=640,640 \
    FACE_ID_MIN_SIZE=40 \
    FACE_ID_THRESHOLD=0.6

RUN apt-get update && apt-get install -y --no-install-recommends \
      libgl1 libglib2.0-0 build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./

RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

RUN apt-get purge -y build-essential && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

RUN pip uninstall -y opencv-python || true && \
    pip install --no-cache-dir --force-reinstall --no-deps opencv-python-headless==4.9.0.80

RUN mkdir -p /models

COPY app.py ./

VOLUME /models

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080"]
