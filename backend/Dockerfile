# Se construye desde la raíz del repo (necesita packages/shared):
#   docker build -f backend/Dockerfile .
FROM node:22-alpine
WORKDIR /srv
COPY packages/shared ./packages/shared
COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm ci --omit=dev
COPY backend/tsconfig.json ./backend/
COPY backend/src ./backend/src
# Fase 6: JSON de ayuntamientos (sin secretos). El certificado .pfx de DGT 3.0 se monta
# como volumen y se indica con DGT30_CERT_PATH; nunca se copia a la imagen.
COPY backend/config ./backend/config
WORKDIR /srv/backend
ENV NODE_ENV=production PORT=8796 HOST=0.0.0.0
EXPOSE 8796
USER node
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8796/health || exit 1
# tsx ejecuta el TypeScript tal cual (incluido @semapp/shared por la ruta de tsconfig).
CMD ["node_modules/.bin/tsx", "src/server.ts"]
