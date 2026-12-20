# SemApp

Navegación GPS cuyo centro son los semáforos: los próximos de tu ruta, su color y cuántos segundos faltan para que cambien. Primero funciona como app web instalable (PWA). Después pasará a iOS y Android con el mismo código (Expo + React Native).

> La información es orientativa. Mandan siempre el semáforo real, las señales y los agentes.

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Proyecto Expo, mapa MapLibre, ubicación y velocímetro con filtro de Kalman | Hecha (web) |
| 2 | Búsqueda (Photon), ruta (OpenRouteService vía proxy), giro a giro con voz, recálculo | Hecha (web); falta publicar el proxy |
| 3 | Semáforos de OSM en la ruta (Overpass), panel sin solapes, marcadores agrupados, límite de la vía | Hecha (web); color y cuenta atrás llegan en F4-F5 |
| 4-7 | Backend, estimación colaborativa, DGT 3.0, 3D, noche, GLOSA, cobertura | Hechas |
| 8 | Batería y rendimiento, tests, EAS y Docker | Hecha (EAS y Docker sin ejecutar) |

Arquitectura y decisiones: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Probar en el móvil (PWA)

1. Sube esta carpeta a un repositorio de GitHub (rama `main`).
2. En el repositorio: **Settings → Pages → Source: GitHub Actions**.
3. Cada `push` a `main` pasa los tests y publica la web en `https://<usuario>.github.io/<repo>/`.
4. Abre esa dirección en el móvil y elige **Añadir a pantalla de inicio**: en Chrome (Android) desde el menú ⋮, en Safari (iPhone) desde Compartir.

Con la PWA abierta, acepta el permiso de ubicación y, en iPhone, el del movimiento (acelerómetro).

## Desarrollo

Requisitos: Node 22 o superior.

```bash
cd apps/mobile
npm install
npm test            # Kalman, velocímetro, geo, rutas y giro a giro
npm run typecheck
npm run build:web   # genera dist/ (la web estática)
npm run web         # servidor de desarrollo web
```

Trazas reales para los tests: en la app, **Ajustes → Grabar traza**, conduce, para la grabación y descarga el archivo. Guárdalo en `apps/mobile/test/fixtures/traces/` y los tests lo usarán.

## Limitaciones de la versión web

- El navegador no da el GPS con la app en segundo plano: la pantalla tiene que estar encendida (la app la mantiene encendida mientras está abierta).
- Algunos navegadores no dan la velocidad del GPS. En ese caso el velocímetro muestra `--` en vez de inventarla.

## Rutas (Fase 2)

La clave de OpenRouteService no va en la app: la guarda un proxy mínimo (`backend/ors-proxy`, pasos en su README). Sin proxy configurado la app usa **rutas de demostración** (líneas rectas, avisadas en pantalla).

Para probar sin coche: abre la web con `?sim=1` (posición simulada al principio del Paseo del Parque, Málaga), busca **Puente de Tetuán**, pulsa **Iniciar** y luego **Simular**: sale una ruta grabada por la Alameda Principal con sus semáforos reales de OSM y el límite de la vía. **Desvío** saca el coche de la ruta para probar el recálculo.
