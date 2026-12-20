import { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GeoJSONSource, Map as MlMap, Marker } from 'maplibre-gl';
import { env } from '../../config/env';
import { bboxOf } from '../../lib/geo';
import { useLocationStore } from '../../stores/locationStore';
import { useSettings } from '../../stores/settingsStore';
import { useSpeedStore } from '../../stores/speedStore';
import { COURSE_MIN_SPEED, zoomForSpeed, type DriveMapProps } from './camera';
import {
  bearingFor,
  BUILDINGS_LAYER,
  BUILDINGS_MIN_ZOOM,
  buildingsPaint,
  HIDDEN_SOURCE_LAYERS,
  pitchFor,
  styleUrl,
  VECTOR_SOURCE,
} from './mapLook';
import { useNight } from './night';
import { loadMaplibre } from './loadMaplibre';
import { countRender, perfExposeMap, perfMark } from '../../lib/perf';
import {
  ROUTE_SOURCE,
  routeGeoJson,
  routeLayout,
  routePaint,
  SIGNAL_SOURCE,
  signalCluster,
  signalCountLayout,
  signalPaint,
  signalsGeoJson,
} from './routeLayer';

const FIT_PADDING = 56;

/** Controles del mapa más grandes (44 px) para poder pulsarlos en el coche. */
function ensureControlStyle(): void {
  if (document.getElementById('semapp-map-ctrl')) return;
  const st = document.createElement('style');
  st.id = 'semapp-map-ctrl';
  st.textContent =
    '.maplibregl-ctrl-top-left .maplibregl-ctrl-group button{width:44px;height:44px}' +
    '.maplibregl-ctrl-top-left .maplibregl-ctrl-group{border-radius:10px}';
  document.head.appendChild(st);
}

/**
 * Mapa web con MapLibre GL JS. No se suscribe a React para la posición: lee
 * los stores con `subscribe` y mueve la cámara de forma imperativa, así el
 * velocímetro y la cuenta atrás no re-renderizan el mapa.
 * Fase 7: estilo de noche, vista 2D/3D (60°, edificios desde zoom 15) y
 * norte/rumbo arriba, también leídos con `subscribe`.
 */
function DriveMapWeb({ follow, onUserPan, route, destination, signals, fitRoute }: DriveMapProps) {
  countRender('DriveMap');
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const loadedRef = useRef(false);
  const followRef = useRef(follow);
  const onUserPanRef = useRef(onUserPan);
  const routeRef = useRef({ route, destination, fitRoute });
  const signalsRef = useRef(signals);
  signalsRef.current = signals;
  followRef.current = follow && !fitRoute;
  onUserPanRef.current = onUserPan;
  routeRef.current = { route, destination, fitRoute };

  /** Pinta la ruta actual (y encuadra si toca). Solo con el estilo cargado. */
  const drawRoute = (animate: boolean) => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const r = routeRef.current;
    const src = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
    src?.setData(routeGeoJson(r.route, r.destination));
    if (r.fitRoute && r.route && r.route.length >= 2) {
      const [w, s, e, n] = bboxOf(r.route);
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: FIT_PADDING, bearing: 0, pitch: 0, duration: animate ? 600 : 0, maxZoom: 17 },
      );
    }
  };
  const drawRouteRef = useRef(drawRoute);
  drawRouteRef.current = drawRoute;

  useEffect(() => {
    let cancelled = false;
    const unsubs: (() => void)[] = [];
    let ro: ResizeObserver | null = null;

    (async () => {
      // Import diferido (JS, CSS y worker): solo en el navegador y fuera del
      // render estático del servidor.
      const maplibre = await loadMaplibre();
      const el = containerRef.current;
      if (cancelled || !el) return;

      // Fase 8: el mapa nace ya en la cámara final (posición, 2D/3D, rumbo y
      // zoom). Antes nacía en el centro inicial a 0° y saltaba al cargar, y
      // pedía teselas de dos sitios: tardaba ~3 s en asentarse en 3D.
      const startFix = useLocationStore.getState().fix;
      const startView = useSettings.getState();
      const startFollow = followRef.current && !routeRef.current.fitRoute && startFix;
      const map = new maplibre.Map({
        container: el,
        style: styleUrl(useNight.getState().night),
        center: startFollow ? [startFix.lon, startFix.lat] : env.initialCenter,
        zoom: startFollow ? zoomForSpeed(useSpeedStore.getState().kmh) : 15,
        pitch: startFollow ? pitchFor(startView.view) : 0,
        bearing: startFollow
          ? bearingFor(startView.view, startView.orientation, (startFix.speed ?? 0) >= COURSE_MIN_SPEED ? startFix.course : null, 0)
          : 0,
        // Sin fundido de rótulos al cargar: se asienta antes.
        fadeDuration: 0,
        attributionControl: { compact: true },
        pitchWithRotate: false,
        maxPitch: 70,
        locale: {
          'NavigationControl.ZoomIn': 'Acercar',
          'NavigationControl.ZoomOut': 'Alejar',
          'NavigationControl.ResetBearing': 'Arrastra para girar el mapa; toca para poner el norte arriba',
        },
      });
      mapRef.current = map;
      perfExposeMap(map);
      map.once('idle', () => perfMark('map-idle'));
      // El contenedor cambia de tamaño al girar el móvil o al abrir paneles.
      ro = new ResizeObserver(() => map.resize());
      ro.observe(el);

      // Zoom (+/−) y brújula: arrastrar la brújula gira el mapa (y lo inclina),
      // un toque lo vuelve a poner con el norte arriba. Así se puede girar con
      // un dedo o con el ratón, no solo con dos dedos o el clic derecho.
      map.addControl(new maplibre.NavigationControl({ showCompass: true, showZoom: true, visualizePitch: true }), 'top-left');
      ensureControlStyle();

      // Cualquier gesto del usuario (mover, girar, inclinar o acercar) desactiva el
      // seguimiento: si no, el mapa volvería al coche en el siguiente punto del GPS.
      // Los movimientos de la cámara hechos por la app no llevan originalEvent.
      map.on('dragstart', () => onUserPanRef.current());
      const byUser = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) onUserPanRef.current();
      };
      map.on('rotatestart', byUser);
      map.on('pitchstart', byUser);
      map.on('zoomstart', byUser);

      const arrow = document.createElement('div');
      arrow.setAttribute('aria-label', 'Tu posición');
      arrow.innerHTML =
        '<svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#1565ff" stroke="#fff" stroke-width="3"/><path d="M17 7 L24 24 L17 20 L10 24 Z" fill="#fff"/></svg>';
      const marker = new maplibre.Marker({ element: arrow, rotationAlignment: 'map' });
      markerRef.current = marker;

      /** En 3D el coche va más abajo en la pantalla, para ver más por delante. */
      const offsetFor = (view: string): [number, number] => (view === '3d' ? [0, el.clientHeight * 0.22] : [0, 0]);
      const apply = (duration = 900) => {
        const fix = useLocationStore.getState().fix;
        if (!fix) return;
        marker.setLngLat([fix.lon, fix.lat]);
        if (!marker.getElement().isConnected) marker.addTo(map);
        const moving = (fix.speed ?? 0) >= COURSE_MIN_SPEED && fix.course !== null;
        if (moving) marker.setRotation(fix.course as number);
        if (followRef.current) {
          const { view, orientation } = useSettings.getState();
          map.easeTo({
            center: [fix.lon, fix.lat],
            bearing: bearingFor(view, orientation, moving ? (fix.course as number) : null, map.getBearing()),
            pitch: pitchFor(view),
            offset: offsetFor(view),
            zoom: zoomForSpeed(useSpeedStore.getState().kmh),
            duration,
            easing: (t: number) => t,
          });
        }
      };
      unsubs.push(
        useLocationStore.subscribe((s, prev) => {
          if (s.fix !== prev.fix) apply();
        }),
      );

      // Día/noche: se cambia el estilo entero y se vuelven a poner las capas propias.
      unsubs.push(
        useNight.subscribe((s, prev) => {
          if (s.night === prev.night) return;
          loadedRef.current = false;
          map.setStyle(styleUrl(s.night), { diff: false });
        }),
      );
      // Botón 2D/3D y norte/rumbo arriba.
      unsubs.push(
        useSettings.subscribe((s, prev) => {
          if (s.view === prev.view && s.orientation === prev.orientation) return;
          if (map.getLayer(BUILDINGS_LAYER)) map.setLayoutProperty(BUILDINGS_LAYER, 'visibility', s.view === '3d' ? 'visible' : 'none');
          if (followRef.current && useLocationStore.getState().fix) apply(600);
          else
            map.easeTo({
              pitch: pitchFor(s.view, routeRef.current.fitRoute),
              bearing: bearingFor(s.view, s.orientation, null, map.getBearing()),
              duration: 600,
            });
        }),
      );

      // Se ejecuta al cargar y tras cada cambio de estilo (día ↔ noche).
      map.on('style.load', () => {
        const { view } = useSettings.getState();
        // Mapa minimalista: fuera comercios, portales y rótulos que no ayudan a conducir.
        for (const layer of map.getStyle().layers ?? []) {
          const sl = (layer as { 'source-layer'?: string })['source-layer'];
          if (sl && (HIDDEN_SOURCE_LAYERS as readonly string[]).includes(sl)) map.setLayoutProperty(layer.id, 'visibility', 'none');
        }
        // Edificios extruidos (solo se ven en 3D y desde zoom 15).
        if (map.getSource(VECTOR_SOURCE) && !map.getLayer(BUILDINGS_LAYER)) {
          map.addLayer({
            id: BUILDINGS_LAYER,
            type: 'fill-extrusion',
            source: VECTOR_SOURCE,
            'source-layer': 'building',
            minzoom: BUILDINGS_MIN_ZOOM,
            layout: { visibility: view === '3d' ? 'visible' : 'none' },
            paint: buildingsPaint(useNight.getState().night) as never,
          });
        }
        if (map.getSource(ROUTE_SOURCE)) return;
        // Capas de la ruta: borde oscuro + línea azul + destino.
        map.addSource(ROUTE_SOURCE, { type: 'geojson', data: routeGeoJson(null, null) });
        map.addLayer({
          id: 'semapp-route-casing',
          type: 'line',
          source: ROUTE_SOURCE,
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { ...routeLayout },
          paint: { ...routePaint.casing },
        });
        map.addLayer({
          id: 'semapp-route-line',
          type: 'line',
          source: ROUTE_SOURCE,
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { ...routeLayout },
          paint: { ...routePaint.line },
        });
        map.addLayer({
          id: 'semapp-route-dest',
          type: 'circle',
          source: ROUTE_SOURCE,
          filter: ['==', ['geometry-type'], 'Point'],
          paint: { ...routePaint.dest },
        });
        // Semáforos agrupados, por encima de la ruta.
        map.addSource(SIGNAL_SOURCE, { type: 'geojson', data: signalsGeoJson(signalsRef.current), ...signalCluster });
        map.addLayer({
          id: 'semapp-signal-cluster',
          type: 'circle',
          source: SIGNAL_SOURCE,
          filter: ['has', 'point_count'],
          paint: { ...signalPaint.cluster } as never,
        });
        map.addLayer({
          id: 'semapp-signal-count',
          type: 'symbol',
          source: SIGNAL_SOURCE,
          filter: ['has', 'point_count'],
          layout: { ...signalCountLayout } as never,
          paint: { ...signalPaint.clusterCount },
        });
        map.addLayer({
          id: 'semapp-signal',
          type: 'circle',
          source: SIGNAL_SOURCE,
          filter: ['!', ['has', 'point_count']],
          paint: { ...signalPaint.single },
        });
        loadedRef.current = true;
        perfMark('map-style');
        drawRouteRef.current(false);
        apply(0);
      });
    })();

    return () => {
      cancelled = true;
      for (const u of unsubs) u();
      ro?.disconnect();
      markerRef.current?.remove();
      mapRef.current?.remove();
      mapRef.current = null;
      loadedRef.current = false;
    };
  }, []);

  // Ruta nueva (vista previa o recálculo): repintar.
  useEffect(() => {
    drawRouteRef.current(true);
  }, [route, destination, fitRoute]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    (map.getSource(SIGNAL_SOURCE) as GeoJSONSource | undefined)?.setData(signalsGeoJson(signals));
  }, [signals]);

  // Al volver a "seguir", recentrar ya sin esperar al siguiente fix.
  useEffect(() => {
    const map = mapRef.current;
    const fix = useLocationStore.getState().fix;
    if (follow && !fitRoute && map && fix) {
      const { view } = useSettings.getState();
      map.easeTo({
        center: [fix.lon, fix.lat],
        zoom: zoomForSpeed(useSpeedStore.getState().kmh),
        pitch: pitchFor(view),
        duration: 600,
      });
    }
  }, [follow, fitRoute]);

  return (
    <View style={styles.map}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, minHeight: 200, position: 'relative' },
});

export default memo(DriveMapWeb);
