# Proxy de rutas (OpenRouteService)

La PWA es pública: una clave dentro de la app la ve cualquiera. Este proxy guarda la clave de OpenRouteService y solo deja hacer una cosa: pedir una ruta en coche entre dos puntos, con instrucciones en español.

Límites incluidos:
- Solo acepta peticiones web desde los orígenes de `ALLOWED_ORIGINS` (tu GitHub Pages).
- 20 rutas por minuto y por IP, y 1.500 al día en total (el plan gratis de ORS da 2.000).
- Máximo 400 km en línea recta entre origen y destino.
- Solo reenvía `coordinates`: nadie puede usar tu clave para otros servicios de ORS.

Sin dependencias. El mismo código sirve en Cloudflare Workers o en Node 22 (Docker/Coolify).

## 1. Crear la clave de ORS

1. Regístrate en https://openrouteservice.org/dev/#/signup
2. En el Dashboard, crea un token (plan Standard, gratis).
3. Guárdalo: lo vas a pegar como secreto en el paso 2, nunca en el repositorio.

## 2a. Publicarlo en Cloudflare Workers (gratis, recomendado)

1. Cuenta gratis en https://dash.cloudflare.com → **Workers & Pages → Create → Worker**.
2. Pega el contenido de `handler.mjs` y `worker.mjs` (o súbelos con `npx wrangler deploy worker.mjs`).
3. En **Settings → Variables and Secrets**:
   - `ORS_API_KEY` (tipo **Secret**): tu clave de ORS.
   - `ALLOWED_ORIGINS`: `https://<usuario>.github.io` (sin la ruta del repositorio). Para probar en el PC añade `,http://localhost:8794`.
4. Copia la dirección del Worker (`https://semapp-ors.<tu-subdominio>.workers.dev`).

## 2b. O en Coolify / Docker

1. Nuevo recurso desde este repositorio con el `Dockerfile` de `backend/ors-proxy`.
2. Variables: `ORS_API_KEY` (secreta), `ALLOWED_ORIGINS`, y deja `TRUST_PROXY=1`.
3. Puerto 8787 y un dominio con HTTPS.

## 3. Conectar la app

En GitHub: **Settings → Secrets and variables → Actions → Variables → New variable**

- Nombre: `ROUTING_PROXY_URL`
- Valor: la dirección del paso 2 (sin `/route` al final)

El siguiente `push` publica la PWA usando el proxy. Sin esa variable la app usa rutas de demostración (líneas rectas, avisadas en pantalla).

Para el PC: en `apps/mobile/.env` pon `EXPO_PUBLIC_ROUTING_PROXY_URL=...`.

## Probar en local

```bash
cd backend/ors-proxy
npm test
ORS_API_KEY=xxx ALLOWED_ORIGINS=http://localhost:8794 node server.mjs
curl -X POST localhost:8787/route -H "Content-Type: application/json" \
  -d '{"coordinates":[[-3.7038,40.4168],[-3.6921,40.4138]]}'
```

Esta es la primera pieza del backend de la Fase 4; allí se moverá a Fastify con el resto.
