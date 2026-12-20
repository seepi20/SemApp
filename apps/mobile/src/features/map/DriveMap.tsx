import { Camera, GeoJSONSource, Layer, Map, UserLocation, type CameraRef } from '@maplibre/maplibre-react-native';
import { memo, useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { env } from '../../config/env';
import { bboxOf } from '../../lib/geo';
import { useSettings } from '../../stores/settingsStore';
import { useSpeedStore } from '../../stores/speedStore';
import { zoomForSpeed, type DriveMapProps } from './camera';
import { BUILDINGS_LAYER, BUILDINGS_MIN_ZOOM, buildingsPaint, pitchFor, styleUrl, VECTOR_SOURCE } from './mapLook';
import { useNight } from './night';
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

/**
 * Mapa nativo (iOS/Android) con MapLibre Native. Se usará en la migración a
 * development build; en la PWA se carga DriveMap.web.tsx.
 * El zoom solo cambia por tramos de 10 km/h para no re-renderizar a cada
 * lectura del velocímetro.
 * Fase 7: estilo de noche, 2D/3D (60°, edificios desde zoom 15) y norte o
 * rumbo arriba. (Ocultar POI del estilo base solo se hace en la web.)
 */
function DriveMapNative({ follow, onUserPan, route, destination, signals, fitRoute }: DriveMapProps) {
  const speedBand = useSpeedStore((s) => Math.round((s.kmh ?? 0) / 10) * 10);
  const cameraRef = useRef<CameraRef>(null);
  const data = useMemo(() => routeGeoJson(route, destination), [route, destination]);
  const signalData = useMemo(() => signalsGeoJson(signals), [signals]);
  const tracking = follow && !fitRoute;
  const night = useNight((s) => s.night);
  const view = useSettings((s) => s.view);
  const orientation = useSettings((s) => s.orientation);
  const northUp = view === '2d' && orientation === 'north';

  useEffect(() => {
    if (!fitRoute || !route || route.length < 2) return;
    cameraRef.current?.fitBounds(bboxOf(route), {
      padding: { top: 56, right: 56, bottom: 56, left: 56 },
      duration: 600,
    });
  }, [fitRoute, route]);

  return (
    <Map
      style={styles.map}
      mapStyle={styleUrl(night)}
      compass={false}
      logo={false}
      attributionPosition={{ bottom: 8, left: 8 }}
      onRegionWillChange={(e) => {
        if (e.nativeEvent.userInteraction) onUserPan();
      }}
    >
      <Camera
        ref={cameraRef}
        trackUserLocation={tracking ? (northUp ? 'default' : 'course') : undefined}
        zoom={tracking ? zoomForSpeed(speedBand) : undefined}
        pitch={pitchFor(view, fitRoute)}
        bearing={tracking && northUp ? 0 : undefined}
        initialViewState={{ center: env.initialCenter, zoom: 15 }}
      />
      <Layer
        id={BUILDINGS_LAYER}
        type="fill-extrusion"
        source={VECTOR_SOURCE}
        source-layer="building"
        minzoom={BUILDINGS_MIN_ZOOM}
        layout={{ visibility: view === '3d' ? 'visible' : 'none' }}
        paint={buildingsPaint(night) as never}
      />
      <GeoJSONSource id={ROUTE_SOURCE} data={data}>
        <Layer
          id="semapp-route-casing"
          type="line"
          filter={['==', ['geometry-type'], 'LineString']}
          layout={{ ...routeLayout }}
          paint={{ ...routePaint.casing }}
        />
        <Layer
          id="semapp-route-line"
          type="line"
          filter={['==', ['geometry-type'], 'LineString']}
          layout={{ ...routeLayout }}
          paint={{ ...routePaint.line }}
        />
        <Layer
          id="semapp-route-dest"
          type="circle"
          filter={['==', ['geometry-type'], 'Point']}
          paint={{ ...routePaint.dest }}
        />
      </GeoJSONSource>
      <GeoJSONSource id={SIGNAL_SOURCE} data={signalData} {...signalCluster}>
        <Layer
          id="semapp-signal-cluster"
          type="circle"
          filter={['has', 'point_count']}
          paint={{ ...signalPaint.cluster } as never}
        />
        <Layer
          id="semapp-signal-count"
          type="symbol"
          filter={['has', 'point_count']}
          layout={{ ...signalCountLayout } as never}
          paint={{ ...signalPaint.clusterCount }}
        />
        <Layer id="semapp-signal" type="circle" filter={['!', ['has', 'point_count']]} paint={{ ...signalPaint.single }} />
      </GeoJSONSource>
      <UserLocation />
    </Map>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1 },
});

export default memo(DriveMapNative);
