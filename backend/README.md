# SemApp backend (Fases 4-6)

API en Node.js + Fastify: el estado de los semáforos por WebSocket, la sincronización del reloj y un agregador de proveedores. En producción usa PostgreSQL/PostGIS y Redis con `docker-compose`.

> En esta fase solo existe el **simulador** (`MockSignalProvider`). Funciona únicamente con `APP_MODE=development` o `demo`, y en producción no arranca. Sus datos llegan con `source: 'mock'` y la app los marca como «simulado».

## Arrancar

Con Docker (API, PostGIS y Redis):

```bash
cd backend
cp .env.example .env
docker compose up -d --build
curl http://localhost:8796/health
docker compose --profile rutas up -d     # opcional: añade el proxy de OpenRouteService (ors-proxy/)
```

Sin Docker (para desarrollar): el catálogo y el estado viven en memoria. Es una sola instancia y se pierde al reiniciar. `/health` lo indica con `"storage": {"catalog": "memory", "cache": "memory"}`.

```bash
cd backend
npm install
APP_MODE=demo npm start     # :8796
npm test                    # vitest: backend + reglas de packages/shared
npm run typecheck
```

La app se conecta con `EXPO_PUBLIC_SIGNALS_WS_URL=ws://localhost:8796/ws`. Si la variable está vacía no hay backend, y todos los semáforos salen en gris «sin datos».

## Qué hay

| Carpeta | Qué hace |
|---|---|
| `src/ws/` | `/ws`: saludo, ping/pong para el reloj y suscripción a la ventana de 2-3 km. Envía un mensaje en cuanto cambia una fase, y al menos uno por segundo |
| `src/aggregator/` | Elige la fuente por prioridad y se queda con la primera que pase las reglas de exactitud. Si ninguna pasa, el estado es `unknown` |
| `src/providers/` | La interfaz común `SignalProvider`: `mock/`, `crowd/` (Fase 5), `dgt30/`, `municipal/` y `official/` (Fase 6) |
| `src/store/` | Catálogo de semáforos y aproximaciones (memoria o PostGIS) y estado vivo con caducidad (memoria o Redis) |
| `db/migrations/` | Tablas `signals`, `approaches` y `approach_provider_refs` (PostGIS) |
| `../packages/shared` | Tipos, mensajes, reglas de exactitud, reloj y aproximaciones. Los comparten la app y el backend |

## Protocolo (v1)

Cliente → servidor: `hello`, `ping {id, t0}`, `subscribe {position, signals:[{id, lat, lon, approachHeading}]}`, `unsubscribe`.
Servidor → cliente: `welcome {serverTime, mode, providers}`, `pong {id, t0, t1, t2}`, `signals {serverTime, signals:[SignalApproachState], rejected?}`, `error`.

- **Reloj.** Desfase = ((t1 − t0) + (t2 − t3)) / 2. Se queda la muestra con menor ida y vuelta de las últimas 8. Hay una ráfaga de 5 pings al conectar y luego uno cada 30 s. Todas las horas del protocolo son del servidor.
- **Ventana.** El servidor descarta los semáforos a más de 3 km de la posición, y como mucho acepta 40.
- **Aproximación.** Un rumbo de llegada a ±45° de una aproximación conocida es esa aproximación. Si no, se crea una nueva. Llegar por el este y por el oeste son aproximaciones distintas.

## Reglas de exactitud (`packages/shared/src/accuracy.ts`, con tests)

- Dato oficial (o simulado) con más de 3 s sin confirmar → `unknown`.
- Estimación (o simulado) con confianza < 0,6 → `unknown`.
- Tiempos incoherentes, o `maxEndTime` ya pasado sin dato nuevo → `unknown`. El color siguiente no se adivina.
- `unknown` nunca lleva color ni tiempos. Si min ≠ max, la app muestra «≈» y el valor probable.

## Fase 5: datos colaborativos (`src/crowd/`, `CrowdEstimateProvider`)

- `POST /crowd/traces`: subida anónima de un trozo de trayecto (esquema estricto en `crowd/validate.ts`: un campo de más → 400). Límite por IP (`CROWD_UPLOAD_LIMIT`, la IP no se guarda ni se registra). CORS para los orígenes de `ALLOWED_ORIGINS`.
- El servidor junta los trozos por `tripId` (aleatorio por trayecto, no se guarda), y al cerrar (`final` o 20 min sin trozos) recorta otra vez 300 m por cada extremo, guarda la traza y detecta paradas/arranques junto a cada semáforo (`crowd/detect.ts`).
- `crowd/estimator.ts`: ciclo, reparto y desfase por aproximación y franja (día de la semana × hora local, `CROWD_TZ`; respaldo laborable/sábado/domingo). Confianza = muestras recientes × dispersión × aciertos del reparto. Con < 5 arranques, sin paradas o confianza < 0,6 → sin lectura (`unknown`). Cerca de un cambio de color tampoco se da lectura.
- Prioridades del agregador: oficial (100, Fase 6) > colaborativo (50) > simulador (0).
- Validación: la app informa al cruzar si paró o pasó y qué mostraba el panel. `GET /crowd/accuracy` da la precisión por cruce y por fuente; con ≥ 8 cruces y < 70 % de aciertos, esa fuente en ese cruce pasa a `unknown`.
- Retención: trazas, eventos y cruces se borran a los 30 días (purga cada minuto). En PostGIS, tablas de `db/migrations/002_crowd.sql` (en una base ya creada hay que ejecutarla a mano: initdb solo corre la primera vez).

## Fase 6: fuentes oficiales (`src/providers/dgt30`, `municipal`, `official`)

- DGT 3.0 se activa con variables `DGT30_*` (ver `.env.example`). Los ayuntamientos se activan con un JSON por ciudad en `config/cities/` (ver su README).
- Sin credenciales no se activan y no rompen nada. `GET /health` → `official` dice qué fuente está activa o conectada y por qué no.
- Supuestos sobre el formato de la DGT y credenciales necesarias: `../docs/FUENTES-OFICIALES.md`.

## Qué no está probado

Sin Docker en el PC de desarrollo, `PostgisCatalog`, `PostgisCrowdStore`, `RedisStateCache`, el `Dockerfile` y `docker-compose.yml` **no se han ejecutado contra servicios reales**. Los tests usan las implementaciones en memoria, que aplican las mismas reglas.
