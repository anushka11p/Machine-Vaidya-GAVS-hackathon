FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    MV_ENV=production MV_DISABLE_MOBILE=1 MV_DATABASE=/data/workshop.sqlite3 \
    LOCAL_ASR_PATH=/models/whisper-base LOCAL_TTS_PATH=/usr/bin/espeak-ng \
    HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_XET=1 USE_TF=0 PORT=8000
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu 'torch>=2.6,<3' \
    && pip install --no-cache-dir -r requirements.txt
COPY scripts/setup_local_speech.py scripts/setup_local_speech.py
RUN python scripts/setup_local_speech.py
COPY backend backend
COPY public public
COPY scripts/prepare_submission.py scripts/prepare_submission.py
COPY server.py ./
RUN useradd --create-home --uid 10001 machinevaidya && mkdir -p /data \
    && chown -R machinevaidya:machinevaidya /data /app/data
USER machinevaidya
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:'+__import__('os').environ.get('PORT','8000')+'/api/health',timeout=4)"
CMD ["python", "server.py"]

