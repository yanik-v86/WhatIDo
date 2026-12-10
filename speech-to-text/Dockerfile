FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libgomp1 \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

ARG STT_PREFETCH=small
RUN if [ "$STT_PREFETCH" != "none" ]; then \
      python -c "from faster_whisper import WhisperModel; WhisperModel('${STT_PREFETCH}', device='cpu', compute_type='int8', download_root='/models')"; \
    fi

COPY app.py ./

EXPOSE 8080

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
