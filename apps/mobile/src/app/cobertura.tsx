import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { COVERAGE_MAX_SPAN_DEG, countCoverage, inBbox, type Bbox, type CoverageCrossing, type CoverageType } from '@semapp/shared';
import { env } from '../config/env';
import { fetchCoverage } from '../features/coverage/api';
import CoverageMap from '../features/coverage/CoverageMap';
import { COVERAGE_STYLE } from '../features/coverage/coverageLayer';
import { useSignalStore } from '../features/signals/service';
import { useLocationStore } from '../stores/locationStore';
import { selectIsMoving, useSpeedStore } from '../stores/speedStore';
import { useColors, type Palette, font } from '../ui/theme';

type Status = 'idle' | 'loading' | 'ok' | 'offline' | 'zoom';

/**
 * Mapa de cobertura (Fase 7): cruces con datos oficiales, estimados o sin
 * datos, según el backend (GET /coverage). Sin servidor no se rompe: se
 * enseñan como "sin datos" los semáforos de la ruta que ya conoce la app.
 * La leyenda va aparte del mapa (nada se solapa) y con el coche en marcha la
 * pantalla se bloquea, como Ajustes.
 */
export default function CoverageScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { width, height } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const landscape = mounted && width > height;
  const moving = useSpeedStore(selectIsMoving);
  const [center] = useState<[number, number]>(() => {
    const fix = useLocationStore.getState().fix;
    return fix ? [fix.lon, fix.lat] : env.initialCenter;
  });
  const [crossings, setCrossings] = useState<CoverageCrossing[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [truncated, setTruncated] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback((bbox: Bbox) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    // Espera a que el mapa deje de moverse para no lanzar una petición por gesto.
    timerRef.current = setTimeout(async () => {
      abortRef.current?.abort();
      if (bbox[2] - bbox[0] > COVERAGE_MAX_SPAN_DEG || bbox[3] - bbox[1] > COVERAGE_MAX_SPAN_DEG) {
        setStatus('zoom');
        setCrossings([]);
        return;
      }
      const ctl = new AbortController();
      abortRef.current = ctl;
      setStatus('loading');
      try {
        const r = await fetchCoverage(bbox, ctl.signal);
        if (ctl.signal.aborted) return;
        setCrossings(r.crossings);
        setTruncated(r.truncated);
        setStatus('ok');
      } catch {
        if (ctl.signal.aborted) return;
        // Sin backend: solo lo que la app ya sabe, y siempre como "sin datos".
        const local = useSignalStore
          .getState()
          .signals.filter((s) => inBbox(bbox, s.coord[1], s.coord[0]))
          .map((s): CoverageCrossing => ({ id: String(s.id), lat: s.coord[1], lon: s.coord[0], type: 'none' }));
        setCrossings(local);
        setTruncated(false);
        setStatus('offline');
      }
    }, 350);
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  if (moving) {
    return (
      <View style={styles.blocked}>
        <Text style={styles.blockedText}>Detén el coche para ver el mapa de cobertura.</Text>
      </View>
    );
  }

  const counts = countCoverage(crossings);
  // Sin datos, pero ya con pasos anónimos recogidos (aún no bastan para estimar).
  const collecting = crossings.filter((c) => c.type === 'none' && (c.progress ?? 0) > 0);
  const avgProgress = collecting.length ? collecting.reduce((a, c) => a + (c.progress ?? 0), 0) / collecting.length : 0;
  const issues = crossings.filter((c) => c.issue).length;
  let note: string;
  if (status === 'zoom') note = 'Acerca el mapa para ver la cobertura.';
  else if (status === 'loading') note = 'Cargando cobertura…';
  else if (status === 'offline')
    note = env.crowdApiUrl
      ? 'Sin conexión con el servidor de SemApp: no hay datos de cobertura.'
      : 'Esta versión no tiene servidor configurado: no hay datos de cobertura.';
  else if (status === 'ok' && crossings.length === 0) note = 'Aún no hay cruces conocidos en esta zona.';
  else note = truncated ? 'Hay más cruces de los que se muestran: acerca el mapa.' : 'Mueve el mapa para ver otras zonas.';

  return (
    <SafeAreaView style={[styles.root, landscape && styles.rootLandscape]} edges={['bottom', 'left', 'right']}>
      <View style={styles.mapArea}>
        <CoverageMap center={center} crossings={crossings} onBbox={load} />
      </View>
      <View style={[styles.panel, landscape ? styles.panelSide : styles.panelBottom]} accessibilityRole="summary">
        <View style={[styles.legend, landscape && styles.legendSide]}>
          {(['official', 'estimate', 'none'] as CoverageType[]).map((t) => (
            <View key={t} style={styles.item} accessible accessibilityLabel={`${COVERAGE_STYLE[t].label}: ${counts[t]}`}>
              <View style={[styles.dot, { backgroundColor: COVERAGE_STYLE[t].color }]} />
              <Text style={styles.itemText}>{COVERAGE_STYLE[t].label}</Text>
              <Text style={styles.count}>{counts[t]}</Text>
            </View>
          ))}
        </View>
        <Text style={[styles.note, status === 'offline' && styles.warn]} accessibilityLiveRegion="polite">
          {note}
        </Text>
        {collecting.length > 0 && (
          <Text style={styles.note}>
            {collecting.length} sin datos ya en camino: {Math.round(avgProgress * 100)} % recogido de media.
          </Text>
        )}
        {issues > 0 && (
          <Text style={styles.small}>
            {issues} marcados por varias personas como apagados o inexistentes.
          </Text>
        )}
        <Text style={styles.small}>
          Oficial: DGT 3.0 o ayuntamiento, con número exacto. Estimado: calculado con datos anónimos, con «≈».
          Sin datos: la app lo muestra en gris y nunca inventa un color. Para ayudar, activa «Compartir
          datos anónimos» y pasa por los grises: parar y arrancar en ellos ya sirve.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.panel },
  rootLandscape: { flexDirection: 'row' },
  mapArea: { flex: 1, overflow: 'hidden' },
  panel: { backgroundColor: colors.panel, borderColor: colors.panelBorder, padding: 14, gap: 8 },
  panelBottom: { borderTopWidth: 1 },
  panelSide: { borderLeftWidth: 1, width: 280 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  legendSide: { flexDirection: 'column' },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.button,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#ffffff' },
  itemText: { color: colors.text, fontSize: 16, fontFamily: font.extrabold },
  count: { color: colors.text, fontSize: 18, fontFamily: font.extrabold, fontVariant: ['tabular-nums'], minWidth: 24, textAlign: 'right' },
  note: { color: colors.text, fontSize: 15, fontFamily: font.bold },
  warn: { color: colors.warn },
  small: { color: colors.textDim, fontSize: 13 },
  blocked: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.panel },
  blockedText: { color: colors.text, fontSize: 22, fontFamily: font.extrabold, textAlign: 'center' },
});
