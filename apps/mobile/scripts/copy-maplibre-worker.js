/**
 * Copia el worker de MapLibre GL a public/vendor. Metro no sabe empaquetar
 * el worker de maplibre-gl v6, así que se sirve como archivo estático y se
 * indica su URL con setWorkerUrl (ver DriveMap.web.tsx).
 * Se ejecuta antes de cada build web, así siempre coincide con la versión instalada.
 */
const fs = require('node:fs');
const path = require('node:path');

const src = require.resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
const destDir = path.join(__dirname, '..', 'public', 'vendor');
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, path.join(destDir, 'maplibre-gl-worker.mjs'));
// Fase 8: el CSS también se carga aparte, solo con el mapa (loadMaplibre.ts).
fs.copyFileSync(require.resolve('maplibre-gl/dist/maplibre-gl.css'), path.join(destDir, 'maplibre-gl.css'));
console.log('maplibre-gl-worker.mjs y maplibre-gl.css copiados a public/vendor');
