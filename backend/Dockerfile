# Backend-Image. Bauen aus dem HAUPTORDNER des Repos (wegen npm-Workspaces und shared/):
#   docker build -f backend/Dockerfile -t 3dino-backend .
FROM node:24-alpine
WORKDIR /app
# 7-Zip: zum Auspacken von RAR- und 7z-Archiven (Upload und Bibliotheks-Import)
RUN apk add --no-cache 7zip

# Erst nur die package.json-Dateien: Solange sich die Abhängigkeiten nicht ändern, nimmt Docker die
# installierten Pakete aus dem Cache und baut nur den Code-Teil neu.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace @3dino/backend --omit=dev && npm cache clean --force

COPY shared shared
COPY backend backend

WORKDIR /app/backend
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 FILES_DIR=/files LIBRARY_DIR=/library
RUN mkdir -p /files && chown node:node /files
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
# Beim Start: erst Datenbank-Migrationen, dann der Server (TypeScript läuft direkt in Node 24)
CMD ["sh", "-c", "node src/db/migrate.ts && exec node src/server.ts"]
