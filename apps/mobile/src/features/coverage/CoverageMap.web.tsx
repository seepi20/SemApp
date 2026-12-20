import { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Bbox } from '@semapp/shared';
import { HIDDEN_SOURCE_LAYERS, styleUrl } from '../map/mapLook';
import { useNight } from '../map/night';
import { loadMaplibre } from '../map/loadMaplibre';
import { COVERAGE_SOURCE, coverageGeoJson, coverageLayout, coveragePaint } from './coverageLayer';
import type { CoverageMapProps } from './types';

/** Mapa del mapa de cobertura (web, MapLibre GL JS). */
function CoverageMapWeb({ center, crossings, onBbox }: CoverageMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const readyRef = useRef(false);
  const dataRef = useRef(crossings);
  dataRef.current = crossings;
  const onBboxRef = useRef(onBbox);
  onBboxRef.current = onBbox;

  useEffect(() => {
    let cancelled = false;
    let ro: ResizeObserver | null = null;
    let unsub: (() => void) | null = null;
    (async () => {
      const maplibre = await loadMaplibre();
      const el = containerRef.current;
      if (cancelled || !el) return;
      const map = new maplibre.Map({
        container: el,
        style: styleUrl(useNight.getState().night),
        center,
        zoom: 14,
        attributionControl: { compact: true },
        pitchWithRotate: false,
        dragRotate: false,
      });
      mapRef.current = map;
      ro = new ResizeObserver(() => map.resize());
      ro.observe(el);
      const emit = () => {
        const b = map.getBounds();
        onBboxRef.current([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as Bbox);
      };
      map.on('moveend', emit);
      map.on('style.load', () => {
        for (const layer of map.getStyle().layers ?? []) {
          const sl = (layer as { 'source-layer'?: string })['source-layer'];
          if (sl && (HIDDEN_SOURCE_LAYERS as readonly string[]).includes(sl)) map.setLayoutProperty(layer.id, 'visibility', 'none');
        }
        if (!map.getSource(COVERAGE_SOURCE)) {
          map.addSource(COVERAGE_SOURCE, { type: 'geojson', data: coverageGeoJson(dataRef.current) });
          map.addLayer({
            id: 'semapp-coverage',
            type: 'circle',
            source: COVERAGE_SOURCE,
            layout: { ...coverageLayout } as never,
            paint: { ...coveragePaint } as never,
          });
        }
        readyRef.current = true;
        emit();
      });
      unsub = useNight.subscribe((s, p) => {
        if (s.night === p.night) return;
        readyRef.current = false;
        map.setStyle(styleUrl(s.night), { diff: false });
      });
    })();
    return () => {
      cancelled = true;
      unsub?.();
      ro?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // El centro solo se usa al crear el mapa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource(COVERAGE_SOURCE) as GeoJSONSource | undefined)?.setData(coverageGeoJson(crossings));
  }, [crossings]);

  return (
    <View style={styles.map}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, minHeight: 200, position: 'relative' },
});

export default memo(CoverageMapWeb);
