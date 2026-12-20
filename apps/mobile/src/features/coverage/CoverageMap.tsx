import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { styleUrl } from '../map/mapLook';
import { useNight } from '../map/night';
import { COVERAGE_SOURCE, coverageGeoJson, coverageLayout, coveragePaint } from './coverageLayer';
import type { CoverageMapProps } from './types';

/** Mapa de cobertura nativo (MapLibre Native, para la migración a iOS/Android). */
function CoverageMapNative({ center, crossings, onBbox }: CoverageMapProps) {
  const night = useNight((s) => s.night);
  const data = useMemo(() => coverageGeoJson(crossings), [crossings]);
  return (
    <Map
      style={styles.map}
      mapStyle={styleUrl(night)}
      compass={false}
      logo={false}
      attributionPosition={{ bottom: 8, left: 8 }}
      onRegionDidChange={(e) => onBbox(e.nativeEvent.bounds)}
    >
      <Camera initialViewState={{ center, zoom: 14 }} />
      <GeoJSONSource id={COVERAGE_SOURCE} data={data}>
        <Layer id="semapp-coverage" type="circle" layout={{ ...coverageLayout } as never} paint={{ ...coveragePaint } as never} />
      </GeoJSONSource>
    </Map>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1 },
});

export default memo(CoverageMapNative);
