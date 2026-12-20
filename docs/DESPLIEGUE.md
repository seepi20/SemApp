# Despliegue de SemApp

Tres piezas, de la más fácil a la más difícil. Ninguna de las dos últimas se ha ejecutado todavía (no hay Docker en el PC de desarrollo).

## 1. Web (PWA) en GitHub Pages

1. Crea el repositorio y sube `main` (ver "Repositorio" abajo).
2. En el repositorio: **Settings → Pages → Source: GitHub Actions**.
3. El workflow `.github/workflows/web.yml` pasa los tests y publica en `https://<usuario>.github.io/<repo>/` con `EXPO_BASE_URL=/<repo>`.
4. Mientras no haya backend público, la web funciona con semáforos OSM y rutas de demostración (sin color ni cuenta atrás reales).
5. Cuando el backend exista, define estas **variables** del repositorio (Settings → Secrets and variables → Actions → Variables) y añádelas al paso de build del workflow:
   - `EXPO_PUBLIC_SIGNALS_WS_URL` = `wss://<tu-dominio>/ws`
   - `EXPO_PUBLIC_CROWD_API_URL` = `https://<tu-dominio>`
   - `EXPO_PUBLIC_ROUTING_PROXY_URL` = URL del proxy de rutas (opcional)

## 2. Backend (Docker)

Necesita un servidor con Docker y un dominio con HTTPS (Pages exige `wss://`, no `ws://`).

```bash
git clone <repo> && cd <repo>/backend
cp .env.example .env     # APP_MODE=production, ALLOWED_ORIGINS=https://<usuario>.github.io
docker compose up -d --build
curl http://localhost:8796/health
```

- En `production` el simulador de semáforos (mock) no funciona y `ALLOWED_ORIGINS` es obligatorio.
- Pon delante un proxy inverso con HTTPS que reenvíe también WebSocket (Caddy: `reverse_proxy localhost:8796`).
- Sin fuentes oficiales (DGT 3.0 / ayuntamientos) solo habrá estimación colaborativa: ver `FUENTES-OFICIALES.md`.
- El `.pfx` de la DGT se monta como volumen y se indica con `DGT30_CERT_PATH`. Nunca va al repositorio ni a la imagen.
- Primer arranque: comprueba `/health` (debe decir `postgis` y `redis`, no `memory`), `/coverage?bbox=...` y la tabla de trazas tras subir una.

Alternativa con Coolify (ya hay un servidor Coolify conectado a Claude): crear aplicación desde el repo con `backend/Dockerfile`, contexto en la raíz, puerto 8796, más PostGIS y Redis como servicios.

## 3. Proxy de rutas (OpenRouteService)

1. Crea una clave gratuita en openrouteservice.org (la crea el usuario).
2. `docker compose --profile rutas up -d` con `ORS_API_KEY` y `ALLOWED_ORIGINS` en `backend/.env`.
3. Pon su URL en `EXPO_PUBLIC_ROUTING_PROXY_URL`.

## 4. Apps iOS y Android (EAS)

```bash
cd apps/mobile
npx eas login
# cambia api.example.invalid en eas.json por tu dominio
npm run eas:preview      # APK interno para probar en Android
```

iPhone necesita cuenta de Apple Developer (99 $/año). Comprueba en un móvil real: GPS en segundo plano, voz y mapa nativo.

## Repositorio

```bash
cd G:\SemApp
gh repo create SemApp --private --source . --remote origin --push
```

Mejor privado mientras no haya licencia elegida. Pages en repos privados requiere plan de pago: si usas cuenta gratuita, hazlo público (no hay secretos en el código).

## Lista de comprobación antes de abrirlo al público

- [ ] `ALLOWED_ORIGINS` con el origen real de la web.
- [ ] HTTPS en el backend y WebSocket reenviado.
- [ ] `APP_MODE=production` (sin mock).
- [ ] Opt-in de datos anónimos probado de extremo a extremo y política de privacidad enlazada.
- [ ] Aviso legal revisado (la información es orientativa).
