# Frontend-Image in zwei Stufen. Bauen aus dem HAUPTORDNER des Repos:
#   docker build -f frontend/Dockerfile -t 3dino-frontend .

# Stufe 1: mit Node die Oberfläche bauen (TypeScript prüfen, Vite erzeugt dist/)
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# --include-workspace-root: TypeScript und Co. stehen in den devDependencies im Hauptordner
RUN npm ci --workspace @3dino/frontend --include-workspace-root
COPY tsconfig.base.json ./
COPY shared shared
COPY frontend frontend
RUN npm run build --workspace @3dino/frontend

# Stufe 2: nur die fertigen Dateien mit nginx ausliefern (kein Node, kein Quellcode im Image)
FROM nginx:1.27-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
