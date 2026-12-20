# SemApp: arquitectura

Carpeta: `G:\SemApp`. En el esquema de abajo pone `G:\SemaforoNav` (nombre provisional) y `app/`; las rutas viven en `apps/mobile/src/app/`.

## 1. Estructura de carpetas (monorepo con npm workspaces)

```
G:\SemaforoNav\
├─ apps/mobile/                 App Expo (TypeScript estricto, development build)
│  ├─ app/                      Pantallas (Expo Router: cada pantalla se carga aparte)
│  │  ├─ _layout.tsx            Proveedores (Query, tema), aviso legal al iniciar
│  │  ├─ index.tsx              Inicio / búsqueda               (F1 mapa, F2 búsqueda)
│  │  ├─ preview.tsx            Vista previa de la ruta         (F2)
│  │  ├─ navigate.tsx           Navegación                      (F2-F3)
│  │  └─ settings/              Ajustes + cobertura             (F1 calibración, F7)
│  ├─ src/
│  │  ├─ features/
│  │  │  ├─ map/                MapLibre, estilos día/noche, cámara 2D/3D
│  │  │  ├─ location/           GPS, frecuencia adaptativa, permisos
│  │  │  ├─ speed/              Filtro de Kalman, velocímetro, calibración
│  │  │  ├─ routing/            Interfaz RoutingProvider + GraphHopper / ORS
│  │  │  ├─ geocoding/          Photon (búsqueda) / Nominatim (inversa)
│  │  │  ├─ navigation/         Giro a giro, voz, recálculo
│  │  │  ├─ signals/            Overpass, caché, aproximación, panel, agrupado
│  │  │  ├─ sync/               Reloj del servidor + cliente WebSocket
│  │  │  └─ safety/             Modo conducción, aviso legal
│  │  ├─ lib/geo/               Distancia, rumbo, distancia a lo largo de la ruta
│  │  ├─ stores/                Zustand (un store por dominio, con selectores)
│  │  └─ config/env.ts          Lectura y validación de variables EXPO_PUBLIC_*
│  └─ test/fixtures/traces/     Trazas GPS grabadas para los tests
├─ packages/shared/             Tipos compartidos app ↔ backend (SignalState, mensajes WS)
├─ backend/                     (Fase 4) Fastify + PostGIS + Redis
│  ├─ src/providers/            dgt30/ municipal/ crowd/ mock/  (todos con la misma interfaz)
│  ├─ src/aggregator/           Elige la fuente más fiable por semáforo y aproximación
│  ├─ src/crowd/                Detección de paradas/arranques, estimador de ciclos
│  ├─ src/ws/                   Suscripción por ventana de ruta, sincronización de reloj
│  ├─ config/cities/*.json      Un archivo por ayuntamiento con convenio
│  └─ docker-compose.yml        api + postgis + redis
└─ docs/
```

## 2. Dependencias

**Móvil**
| Paquete | Para qué |
|---|---|
| expo, expo-dev-client, expo-router | Base, development build, navegación con carga diferida |
| @maplibre/maplibre-react-native | Mapa vectorial (sin Google) |
| expo-location | GPS con BestForNavigation, velocidad Doppler |
| expo-sensors | Acelerómetro (DeviceMotion) para el Kalman |
| expo-speech | Voz en español (F2) |
| expo-keep-awake | Pantalla encendida solo al navegar |
| zustand, @tanstack/react-query | Estado y datos remotos |
| react-native-reanimated | Cuenta atrás y velocímetro sin re-renderizar el mapa |
| react-native-mmkv, expo-sqlite | Ajustes rápidos y caché de semáforos/rutas |
| jest-expo, @testing-library/react-native | Tests |

**Backend (F4):** fastify, @fastify/websocket, postgres (cliente), ioredis, mqtt, zod, pino; tests con vitest.

## 3. Decisiones técnicas

1. **Mapa:** OpenFreeMap. No necesita clave y su estilo trae alturas de edificios para el 3D (F7). MapTiler queda como alternativa en `.env`.
2. **Velocímetro (Kalman):** estado [velocidad, aceleración].
   - Medida principal: velocidad Doppler del GPS. Su ruido sale de `speedAccuracy` o, si no existe, de la precisión horizontal.
   - Segunda medida: aceleración longitudinal del acelerómetro. El móvil puede ir en cualquier postura dentro del soporte, así que el eje "hacia delante" se aprende solo, comparando la aceleración del sensor con los cambios de velocidad del GPS. Hasta que ese eje es fiable, el filtro usa solo el GPS y no se inventa nada.
   - Se descartan lecturas con precisión mayor de 20 m o velocidad negativa. Sin lecturas válidas, el filtro solo predice durante 2 s y luego marca "señal débil".
   - Por debajo de 0,5 m/s se muestra 0, para que el número no baile parado.
3. **Límite de la vía (maxspeed):** pasa a F3, junto con el cliente de Overpass, para no hacer dos clientes.
4. **Rendimiento:** el velocímetro, la cuenta atrás y el mapa son componentes aislados. Los valores que cambian cada segundo van en valores compartidos de Reanimated o en selectores finos de Zustand.
5. **Privacidad:** nada sale del móvil en F1-F4. Las trazas (F5) solo se envían con opt-in. Fase 5 hecha: el trayecto se junta solo en memoria del móvil y se sube al terminarlo, sin los primeros ni los últimos 300 m (el servidor vuelve a recortar), con un id aleatorio por trayecto y nunca con el simulador. El servidor borra todo a los 30 días. Código: `apps/mobile/src/features/crowd/`, `backend/src/crowd/`.
6. **Claves:** en `apps/mobile/.env` (`EXPO_PUBLIC_*`) y en `backend/.env`. Ninguna en el repositorio; `.env.example` documenta cuáles hay.

## 4. Cómo se prueba (decidido: PWA primero)

1. **Ahora, PWA:** el mismo código Expo se exporta como web estática. GitHub Actions la publica en GitHub Pages y se añade a la pantalla de inicio del móvil. El mapa web usa MapLibre GL JS (`DriveMap.web.tsx`) y el nativo usa MapLibre Native (`DriveMap.tsx`). Expo elige el archivo según la plataforma.
2. **Después, iOS y Android:** development build con `expo-dev-client`. En el PC hay Android SDK y JDK 21, así que Android se compila aquí. iPhone necesita EAS y una cuenta de Apple Developer (99 $/año).

Límites de la PWA:
- Sin GPS en segundo plano.
- iPhone pide permiso del acelerómetro con un toque (se pide al pulsar "Entendido").
- Si el navegador no da la velocidad del GPS, se muestra `--`.

## 5. Notas de Expo 58 aprendidas en la Fase 1

- Las rutas van en `src/app/`.
- `+html.tsx` tiene que pintar `headNodes` y `bodyNodes` de `useServerDocumentContext()`; si no, la web sale sin JavaScript.
- El worker de maplibre-gl v6 no lo empaqueta Metro. Se copia a `public/vendor` antes de cada build y se indica con `setWorkerUrl`.
- `StyleSheet.absoluteFillObject` ya no existe: usar `absoluteFill`.
- La web se pre-renderiza al compilar: lo que dependa del tamaño de pantalla se calcula después de montar.
- En react-native-web, `flex: 0` deja la altura a 0. Usar `flexGrow: 0, flexBasis: 'auto'`.
- En Git Bash (Windows), `EXPO_BASE_URL=/SemApp` se convierte en una ruta de Windows y el build sale roto. Compilar con `MSYS_NO_PATHCONV=1 MSYS2_ENV_CONV_EXCL='*'` o desde PowerShell. En GitHub Actions (Linux) no pasa.
- Photon no admite `lang=es`: usar `lang=default` (nombres locales).
- Overpass (semáforos y maxspeed) está a menudo saturado: la app prueba 3 servidores con espera creciente y guarda 7 días por ruta. Corta a los navegadores headless; las pruebas automáticas usan un servidor local con una respuesta real guardada (`EXPO_PUBLIC_OVERPASS_URLS`).
- Semáforos en la ruta: nodos `highway=traffic_signals` a ≤ 8 m de la ruta (los de la calzada contraria quedan fuera) y agrupados si están a ≤ 30 m (mismo cruce). `traffic_signals:direction` aún no se usa.

## 6. Fase 6: fuentes oficiales (hecha el 2026-12-19)

`DGT30Provider` (MQTT para las fases + REST con certificado y token para la topología) y `MunicipalProvider` (un JSON por ciudad en `backend/config/cities/`: REST, MQTT o WebSocket; J2735 o campos propios). Los dos tienen prioridad 100. Sin credenciales o con un JSON roto, la fuente queda fuera y `/health.official` dice por qué. Lo oficial se muestra con número sólido y pasa a `unknown` a los 3 s sin datos. Detalles, supuestos sobre el formato de la DGT y qué credenciales hacen falta: `docs/FUENTES-OFICIALES.md`.

## 7. Fase 7: vista 3D, noche, GLOSA, avisos y cobertura (hecha el 2026-12-19)

- **Ajustes** (`stores/settingsStore.ts`, localStorage `semapp.settings.v1`): unidades, avisos de voz de semáforos (apagados por defecto), vista 2D/3D por defecto, norte o rumbo arriba, GLOSA (encendida) y modo noche (automático, día o noche).
- **Mapa** (`features/map/mapLook.ts`): botón 2D/3D (`ViewToggle`). 3D = 60° con edificios `fill-extrusion` de la capa `building` de OpenFreeMap desde zoom 15. Se ocultan POI y números de portal. En la web, el cambio día/noche hace `setStyle(..., { diff: false })` y las capas propias se vuelven a poner en `style.load`. Todo con `subscribe`: la cuenta atrás no re-renderiza el mapa.
- **Noche** (`features/map/sun.ts` + `night.ts`): salida y puesta del sol (NOAA) en la posición, revisado cada minuto.
- **GLOSA** (`packages/shared/src/glosa.ts` + `GlosaBadge`): solo con fuente `official`, nunca por encima del límite de la vía y nada si no se llega en verde. Tampoco en ámbar ni sin límite conocido.
- **Avisos de voz** (`features/signals/signalVoice.ts` + `signalAlerts.ts`): una vez por semáforo, nunca con `unknown`, lo estimado se dice "estimado". Esperan si el giro a giro suena o va a sonar en 5 s (`navQuietFor`, `voiceFree`).
- **Cobertura**: `GET /coverage?bbox=oeste,sur,este,norte` (máx. 0,5°) devuelve cada cruce como `official`, `estimate` o `none`. El simulador nunca cuenta. Pantalla `/cobertura` desde Ajustes. Sin backend, avisa y muestra como "sin datos" los semáforos que ya conoce.

## 8. Fase 8: rendimiento, batería, tests, EAS y Docker (hecha el 2026-12-20)

- **Batería** (`apps/mobile/src/features/battery/gpsPolicy.ts`): GPS adaptativo. Navegando siempre va activo (1 Hz y acelerómetro a 20 Hz), aunque el coche esté parado en un semáforo. Sin ruta y parado más de 1 min pasa a reposo, y al moverse vuelve a activo al instante. El viaje en curso se guarda para reanudarlo (`navigation/savedTrip.ts`, caduca).
- **Rendimiento** (`lib/perf.ts`): medidas solo con `?perf=1` (renders por componente y marcas de tiempo en `__semappPerf`). La cuenta atrás y el mapa se actualizan con `subscribe`, sin re-renderizar.
- **Tests**: app (Kalman, velocidad, geo/distancia por la ruta, navegación, señales, crowd, fase 7 y 8), backend (agregador, estimador de ciclos con trazas sintéticas y su robustez ante la semilla, WS, oficiales) y `packages/shared` (reloj, GLOSA, precisión). Se lanzan con `npm test` en `apps/mobile` y `backend`.
- **EAS** (`apps/mobile/eas.json`): perfiles `development` (dev client, APK), `preview` (APK interno) y `production` (AAB con versión automática). Las URLs del backend son marcadores `api.example.invalid`: hay que cambiarlas por la URL real antes de compilar. Scripts: `npm run eas:dev | eas:preview | eas:prod`. Necesita `npx eas login` y, para iPhone, cuenta de Apple Developer (99 $/año).
- **Docker** (`backend/Dockerfile`, `docker-compose.yml`, `/.dockerignore`): contexto en la raíz del repo; el `.dockerignore` deja fuera `node_modules`, `.env` y certificados (`.pfx`, `.p12`, `.pem`). El `.pfx` de DGT 3.0 se monta como volumen. **No se ha ejecutado**: no hay Docker en el PC de desarrollo.

## Ayuda en semáforos sin datos (2026-12-20)

- **Automático**: con «Compartir datos anónimos» activado, parar y arrancar (o pasar sin frenar) en un semáforo sin datos ya sirve; el servidor deduce los eventos de la traza (`detect.ts`). La app cuenta esos pasos (`CrossingWatcher` → `onUnknownObserved`) y da las gracias al llegar; total en Ajustes (solo en el móvil).
- **Tarjeta con el coche parado** (`features/crowd/HelpCard.tsx`, `stopDetector.ts`: ≥ 2 s a < 1 m/s y ≤ 50 m antes; se quita a > 2 m/s): si compartir está apagado, invita a activarlo («Ahora no» = una semana); si está activado, permite marcar «Apagado o intermitente» o «Aquí no hay semáforo», y en **modo acompañante** (Ajustes, apagado por defecto) «Se ha puesto verde».
- **Subida**: campo opcional `marks` en `TraceUpload` (solo si hay alguno; mismo recorte de 300 m). El servidor (`CrowdService.applyMarks`) convierte el verde pulsado en `green_onset` (−600 ms de reacción) y sustituye el arranque deducido de ese mismo verde (±20 s); apagado/inexistente van a `crowd_issues` (migración 003, purga a 30 días).
- **Cobertura**: los «sin datos» llevan `progress` (0-0,95: arranques/5 ×0,8 + paradas en rojo/2 ×0,2) e `issue` si ≥ 2 reportes iguales en 7 días.
- Simulador: botón «Parar en semáforo» / «Arrancar» para probarlo; con `?sim=1` la tarjeta sale con «Simulación: no se envía nada».
- Mapa web: controles de zoom y brújula (arrastrar = girar, tocar = norte arriba); cualquier gesto (mover, girar, inclinar, acercar) quita el seguimiento hasta «Recentrar».

## Rutas por calles sin proxy (2026-12-20)

- Orden de proveedores (`src/features/routing/index.ts`): proxy de ORS si está `EXPO_PUBLIC_ROUTING_PROXY_URL` → Valhalla de FOSSGIS (`valhalla1.openstreetmap.de`, sin clave, CORS abierto, instrucciones `es-ES`) → rutas de demostración. Un "no hay ruta" (400/404) no cae a la línea recta; solo un servidor que no responde.
- Normas de FOSSGIS: máximo 1 petición/s (cola global de 1,1 s en `valhalla.ts`), atribución de OSM con enlace a `fixthemap` (vista previa), nada de webs de mucho tráfico. La URL se cambia con `EXPO_PUBLIC_VALHALLA_URL` (`off` lo apaga). Si SemApp crece, montar Valhalla/OSRM propio o el proxy de ORS.
- FOSSGIS pide además un email de contacto del responsable visible en la web: pendiente de que el usuario decida cuál.
- Valhalla engancha el origen a la calle con coches más cercana: en zonas peatonales la ruta puede empezar a ~100 m.
- La respuesta de ejemplo para los tests está en `apps/mobile/test/fixtures/valhalla-malaga.json`.
