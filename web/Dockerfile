# 3Dino Web als Container. Bauen aus dem Hauptordner des Repos (der Container braucht auch mmcore.py
# und die three.js-Dateien aus app/static/vendor):
#   docker compose -f web/docker-compose.yml up -d --build
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    THREEDINO_HOST=0.0.0.0 THREEDINO_PORT=8792 THREEDINO_DATA_DIR=/data
WORKDIR /srv/3dino

COPY web/requirements.txt web/requirements.txt
RUN pip install --no-cache-dir -r web/requirements.txt

COPY mmcore.py deflate64.py ./
COPY app/static/vendor app/static/vendor
COPY app/static/logo.svg app/static/logo.svg
COPY web/threedino_web web/threedino_web
COPY web/static web/static
COPY web/shop-configs web/shop-configs

RUN useradd --create-home --uid 1000 dino && mkdir -p /data && chown dino /data
USER dino
VOLUME /data
EXPOSE 8792
WORKDIR /srv/3dino/web
CMD ["python", "-m", "threedino_web", "serve"]
