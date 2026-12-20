import { Redirect, router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { reverseGeocode } from '../features/geocoding/nominatim';
import DriveMap from '../features/map/DriveMap';
import { startNavigation } from '../features/navigation/engine';
import { formatDistance, formatDuration, formatEta } from '../features/navigation/format';
import Icon, { maneuverIcon, type IconName } from '../ui/Icon';
import { getRoutingProvider, isDemoRoute, RoutingError } from '../features/routing';
import { loadSignalsForRoute, useSignalStore } from '../features/signals/service';
import type { LngLat } from '../lib/geo';
import { useLocationStore } from '../stores/locationStore';
import { useNavStore } from '../stores/navStore';
import { useSettings } from '../stores/settingsStore';
import { goHome } from '../lib/goHome';
import { useQuery } from '../lib/useQuery';
import Button from '../ui/Button';
import { useColors, type Palette, font } from '../ui/theme';

const noop = () => {};

/** Vista previa: ruta entera en el mapa, resumen y "Iniciar". */
export default function PreviewScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { width, height } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const landscape = mounted && width > height;

  const destination = useNavStore((s) => s.destination);
  const units = useSettings((s) => s.units);
  const hasFix = useLocationStore((s) => s.fix !== null);
  // El origen se fija una vez (la primera posición conocida): la ruta no se
  // recalcula con cada lectura del GPS mientras se mira la vista previa.
  const [origin, setOrigin] = useState<LngLat | null>(null);
  useEffect(() => {
    if (origin || !hasFix) return;
    const f = useLocationStore.getState().fix;
    if (f) setOrigin([f.lon, f.lat]);
  }, [hasFix, origin]);

  const provider = getRoutingProvider();
  const routeQ = useQuery({
    key: ['route', provider.id, origin, destination?.coord],
    enabled: !!origin && !!destination,
    staleTime: 60_000,
    retry: 1,
    queryFn: (signal) =>
      provider.route({ origin: origin as LngLat, destination: (destination as { coord: LngLat }).coord }, signal),
  });
  const originLabel = useQuery({
    key: ['reverse', origin],
    enabled: !!origin,
    staleTime: Infinity,
    retry: 0,
    queryFn: () => reverseGeocode(origin as LngLat),
  });

  const route = routeQ.data ?? null;
  // Semáforos de la ruta (Overpass, caché 7 días): se ven ya en la vista previa.
  useEffect(() => {
    if (route) void loadSignalsForRoute(route);
  }, [route]);
  const signalStatus = useSignalStore((s) => s.status);
  const routeSignals = useSignalStore((s) => s.signals);
  const signalCoords = useMemo(() => routeSignals.map((s) => s.coord), [routeSignals]);

  if (!destination) return <Redirect href="/" />;
  let signalText = `${routeSignals.length} ${routeSignals.length === 1 ? 'semáforo' : 'semáforos'} en la ruta`;
  if (signalStatus === 'loading') signalText = 'Buscando semáforos…';
  else if (signalStatus === 'error') signalText = 'Semáforos no disponibles ahora';

  let status: string | null = null;
  if (!origin) status = 'Esperando tu posición GPS…';
  else if (routeQ.isPending) status = 'Calculando la ruta…';
  else if (routeQ.isError) {
    status = routeQ.error instanceof RoutingError ? routeQ.error.userMessage : 'No se ha podido calcular la ruta.';
  }

  const start = () => {
    if (!route) return;
    startNavigation(route);
    router.replace('/navegar');
  };

  return (
    <SafeAreaView style={[styles.root, landscape && styles.rootLandscape]} edges={['bottom', 'left', 'right']}>
      <View style={styles.mapArea}>
        <DriveMap
          follow={false}
          onUserPan={noop}
          route={route?.geometry ?? null}
          destination={destination.coord}
          signals={signalCoords}
          fitRoute
        />
      </View>
      <View style={[styles.panel, landscape ? styles.panelSide : styles.panelBottom]}>
        <Text style={styles.title} numberOfLines={1}>
          {destination.name}
        </Text>
        {destination.detail ? (
          <Text style={styles.dim} numberOfLines={1}>
            {destination.detail}
          </Text>
        ) : null}
        {origin && (
          <Text style={styles.dim} numberOfLines={1}>
            Desde: {originLabel.data ?? 'tu posición'}
          </Text>
        )}

        {route ? (
          <>
            <View style={styles.summary}>
              <Text style={styles.big}>{formatDuration(route.duration)}</Text>
              <Text style={styles.mid}>{formatDistance(route.distance, units)}</Text>
              <Text style={styles.mid}>Llegada {formatEta(route.duration)}</Text>
            </View>
            <Text style={styles.signals}>{signalText}</Text>
            {isDemoRoute(route) && (
              <Text style={styles.warn}>
                {route.provider === 'grabada'
                  ? 'Ruta grabada de prueba (calles reales de OSM): el servidor de rutas no responde.'
                  : 'Ruta de demostración en línea recta: el servidor de rutas no responde. Pulsa Reintentar en un momento.'}
              </Text>
            )}
            <ScrollView style={styles.steps} contentContainerStyle={{ gap: 6 }}>
              {route.steps.slice(0, 12).map((s, i) => (
                <View key={i} style={styles.step}>
                  <View style={styles.stepIcon}><Icon name={maneuverIcon(s.type)} size={22} color={colors.text} /></View>
                  <Text style={styles.stepText} numberOfLines={2}>
                    {s.instruction}
                  </Text>
                  {s.distance > 0 && <Text style={styles.stepDist}>{formatDistance(s.distance, units)}</Text>}
                </View>
              ))}
            </ScrollView>
          </>
        ) : (
          <Text style={[styles.dim, styles.status]}>{status}</Text>
        )}

        <View style={styles.buttons}>
          <Button label="Cancelar" onPress={goHome} />
          {routeQ.isError && <Button label="Reintentar" onPress={() => routeQ.refetch()} />}
          <Button label="Iniciar" variant="primary" disabled={!route} onPress={start} style={styles.grow} />
        </View>
        <Text style={styles.attribution}>
          {route?.provider === 'openrouteservice'
            ? 'Ruta: openrouteservice · '
            : route?.provider === 'valhalla'
              ? 'Ruta: Valhalla (FOSSGIS) · '
              : ''}
          Datos © colaboradores de{' '}
          <Text style={styles.link} onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}>
            OpenStreetMap
          </Text>
          {' '}(ODbL) ·{' '}
          <Text style={styles.link} onPress={() => void Linking.openURL('https://www.openstreetmap.org/fixthemap')}>
            corrige el mapa
          </Text>
        </Text>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.panel },
  rootLandscape: { flexDirection: 'row' },
  mapArea: { flex: 1, overflow: 'hidden' },
  panel: { backgroundColor: colors.panel, borderColor: colors.panelBorder, padding: 14, gap: 4 },
  panelBottom: { borderTopWidth: 1, maxHeight: '55%' },
  panelSide: { borderLeftWidth: 1, width: 340 },
  title: { color: colors.text, fontSize: 21, fontFamily: font.extrabold },
  dim: { color: colors.textDim, fontSize: 14 },
  status: { marginVertical: 12, fontSize: 16 },
  summary: { flexDirection: 'row', alignItems: 'baseline', gap: 14, marginTop: 8, flexWrap: 'wrap' },
  big: { color: colors.ok, fontSize: 28, fontFamily: font.extrabold },
  mid: { color: colors.text, fontSize: 17, fontFamily: font.bold },
  signals: { color: colors.text, fontSize: 15, fontFamily: font.bold, marginTop: 2 },
  warn: { color: colors.warn, fontSize: 13, marginTop: 4 },
  steps: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', marginVertical: 8 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.button, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 15, flex: 1 },
  stepDist: { color: colors.textDim, fontSize: 13 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 6 },
  grow: { flexGrow: 1 },
  attribution: { color: colors.textDim, fontSize: 11, marginTop: 4 },
  link: { textDecorationLine: 'underline' },
});
