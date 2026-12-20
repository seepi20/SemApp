import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useState, useMemo } from 'react';
import {StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHeldTrue, useKeepAwakeWhen } from '../features/battery/keepAwake';
import DriveMap from '../features/map/DriveMap';
import { retryLocation } from '../features/location/driveSensors';
import { startNavigation } from '../features/navigation/engine';
import { loadTrip, type SavedTrip } from '../features/navigation/savedTrip';
import ViewToggle from '../features/map/ViewToggle';
import Speedometer from '../features/speed/Speedometer';
import { useAppStore } from '../stores/appStore';
import { useLocationStore } from '../stores/locationStore';
import { selectIsNavigating, useNavStore } from '../stores/navStore';
import { selectIsMoving, useSpeedStore } from '../stores/speedStore';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { label, radius, shadow, useColors, type Palette } from '../ui/theme';

const KEEP_AWAKE_TAG = 'semapp-drive';
/** Parado más de esto (aparcado) sin navegar: la pantalla puede apagarse. */
const AWAKE_HOLD_MS = 3 * 60_000;

/**
 * Pantalla principal. El panel está separado del mapa (nada se solapa):
 * abajo en vertical y a la derecha en horizontal.
 */
export default function DriveScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { width, height } = useWindowDimensions();
  // La web se pre-renderiza al compilar (sin pantalla): la orientación real
  // solo se aplica tras montar, si no se quedaría la del render estático.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const landscape = mounted && width > height;
  const [follow, setFollow] = useState(true);
  const accepted = useAppStore((s) => s.disclaimerAccepted);
  const permission = useLocationStore((s) => s.permission);
  const hasFix = useLocationStore((s) => s.fix !== null);
  const simulated = useLocationStore((s) => s.simulated);
  const geoError = useLocationStore((s) => s.error);
  const [retrying, setRetrying] = useState(false);
  const accuracy = useSpeedStore((s) => s.gpsAccuracy);
  const moving = useSpeedStore(selectIsMoving);
  const navigating = useNavStore(selectIsNavigating);
  // Fase 8: con otra pantalla encima (buscar, ajustes, navegar) el mapa de
  // aquí se desmonta. Antes seguía vivo debajo, siguiendo el GPS y pintando
  // a ~34 fps: el doble de GPU y batería durante toda la navegación.
  const focused = useIsFocused();

  // Batería: aquí (sin ruta) la pantalla solo se mantiene encendida mientras
  // se conduce, con margen para los semáforos en rojo. Navegando la mantiene
  // encendida la pantalla de navegación.
  const driving = useHeldTrue(moving, AWAKE_HOLD_MS);
  useKeepAwakeWhen(accepted && focused && driving, KEEP_AWAKE_TAG);

  const onUserPan = useCallback(() => setFollow(false), []);

  // Fase 8: viaje a medias (la app se cerró o se recargó, quizá sin red).
  // Se lee tras montar: la web se pre-renderiza sin almacenamiento.
  const [trip, setTrip] = useState<SavedTrip | null>(null);
  useEffect(() => {
    if (focused && !navigating) setTrip(loadTrip());
  }, [focused, navigating]);
  const resumeTrip = () => {
    if (!trip) return;
    useNavStore.getState().setDestination(trip.destination);
    // Dentro del toque: requisito de iPhone para la voz.
    startNavigation(trip.route);
    router.push('/navegar');
  };

  let status: string;
  if (permission === 'denied') status = 'Sin permiso de ubicación';
  else if (permission === 'unavailable') status = 'Sin ubicación en este dispositivo';
  else if (!hasFix) status = geoError ?? 'Buscando GPS…';
  else status = accuracy !== null ? `GPS ±${Math.round(accuracy)} m` : 'GPS';

  return (
    <SafeAreaView style={[styles.root, landscape && styles.rootLandscape]} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.mapArea}>
        {focused && <DriveMap follow={follow} onUserPan={onUserPan} />}
        <View style={styles.floating} pointerEvents="box-none">
          <IconButton
            icon="settings"
            accessibilityLabel={moving ? 'Ajustes, solo con el coche parado' : 'Ajustes'}
            disabled={moving}
            onPress={() => router.push('/ajustes')}
          />
          <ViewToggle round />
          {!follow && (
            <IconButton icon="locate" accessibilityLabel="Recentrar en mi posición" onPress={() => setFollow(true)} />
          )}
        </View>
      </View>

      <View style={[styles.panel, landscape ? styles.panelSide : styles.panelBottom]}>
        <View style={[styles.readout, landscape && styles.readoutSide]}>
          <Speedometer compact={!landscape && width < 380} />
          <Text style={[styles.status, !hasFix && permission === 'granted' && styles.statusSearching]} numberOfLines={2}>
            {status}
          </Text>
        </View>
        {accepted && !simulated && !hasFix && (permission === 'denied' || permission === 'unavailable' || geoError) && (
            <View style={styles.geoHelp}>
              {permission === 'denied' && (
                <Text style={styles.geoHelpText}>
                  Permite la ubicación para este sitio en el navegador (el candado junto a la dirección, o Ajustes del
                  móvil → Safari/Chrome → Ubicación) y pulsa Reintentar.
                </Text>
              )}
              <Button
                label={retrying ? 'Pidiendo ubicación…' : 'Reintentar ubicación'}
                disabled={retrying}
                onPress={() => {
                  setRetrying(true);
                  retryLocation().finally(() => setRetrying(false));
                }}
              />
            </View>
          )}
        <View style={[styles.buttons, landscape && styles.buttonsSide]}>
          {navigating ? (
            <Button
              variant="primary"
              label="Volver a la ruta"
              accessibilityLabel="Volver a la navegación"
              onPress={() => router.push('/navegar')}
              style={styles.main}
            />
          ) : (
            <>
              {trip && (
                <Button
                  variant="primary"
                  label="Reanudar ruta"
                  accessibilityLabel={`Reanudar la ruta a ${trip.destination.name}`}
                  onPress={resumeTrip}
                  style={styles.main}
                />
              )}
              <Button
                variant={trip ? 'normal' : 'primary'}
                icon="search"
                label={moving ? 'Buscar (parado)' : '¿A dónde vas?'}
                accessibilityLabel={moving ? 'Buscar destino, solo con el coche parado' : 'Buscar destino'}
                disabled={moving}
                onPress={() => router.push('/buscar')}
                style={styles.main}
              />
            </>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.panel },
  rootLandscape: { flexDirection: 'row' },
  mapArea: { flex: 1, overflow: 'hidden' },
  panel: {
    backgroundColor: colors.surface,
    borderColor: colors.panelBorder,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    gap: 12,
  },
  panelBottom: { borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, ...shadow },
  panelSide: { borderLeftWidth: 1, width: 280, justifyContent: 'space-between' },
  readoutSide: { flexDirection: 'column', alignItems: 'flex-start' },
  readout: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  geoHelp: { gap: 8, paddingTop: 6 },
  geoHelpText: { color: colors.text, fontSize: 14 },
  status: { color: colors.textDim, ...label, fontSize: 11, textAlign: 'right', flexShrink: 1, paddingBottom: 10 },
  statusSearching: { color: colors.warn },
  // Un botón principal ancho y debajo los dos secundarios a la par.
  buttons: { gap: 8 },
  buttonsSide: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  main: { alignSelf: 'stretch', minHeight: 60, borderRadius: radius.m },
  floating: { position: 'absolute', top: 12, right: 12, gap: 10, alignItems: 'center' },
});
