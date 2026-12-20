import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import DriveMap from '../features/map/DriveMap';
import ViewToggle from '../features/map/ViewToggle';
import { stopNavigation } from '../features/navigation/engine';
import { formatDistance, formatDuration, formatEta } from '../features/navigation/format';
import Icon, { maneuverIcon, type IconName } from '../ui/Icon';
import {
  isSimDriving,
  isSimHolding,
  simDetour,
  simRequestedByUrl,
  simResume,
  simStopAtNextSignal,
  startSimDrive,
  stopSimDrive,
} from '../features/navigation/simulator';
import { useSignalStore } from '../features/signals/service';
import GlosaBadge from '../features/signals/GlosaBadge';
import SignalsPanel from '../features/signals/SignalsPanel';
import HelpCard from '../features/crowd/HelpCard';
import { useCrowdHelp } from '../features/crowd/helpStore';
import SpeedLimitSign from '../features/signals/SpeedLimitSign';
import Speedometer from '../features/speed/Speedometer';
import { useLocationStore } from '../stores/locationStore';
import { useNavStore } from '../stores/navStore';
import { useSettings } from '../stores/settingsStore';
import Button from '../ui/Button';
import { useColors, type Palette, font } from '../ui/theme';
import { countRender } from '../lib/perf';
import { goHome } from '../lib/goHome';

const KEEP_AWAKE_TAG = 'semapp-nav';

/** Navegación giro a giro: maniobra arriba, mapa siguiendo, resumen abajo. */
export default function NavigateScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  countRender('NavigateScreen');
  const { width, height } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const landscape = mounted && width > height;
  const [follow, setFollow] = useState(true);
  const onUserPan = useCallback(() => setFollow(false), []);

  const route = useNavStore((s) => s.route);
  const destination = useNavStore((s) => s.destination);
  const status = useNavStore((s) => s.status);
  const progress = useNavStore((s) => s.progress);
  const rerouteError = useNavStore((s) => s.rerouteError);
  const muted = useNavStore((s) => s.muted);
  const toggleMuted = useNavStore((s) => s.toggleMuted);
  const units = useSettings((s) => s.units);
  const simulated = useLocationStore((s) => s.simulated);
  const [simDriving, setSimDriving] = useState(isSimDriving());
  const [simHold, setSimHold] = useState(isSimHolding());
  const routeSignals = useSignalStore((s) => s.signals);
  const helped = useCrowdHelp((s) => s.lastTripHelped);
  const signalCoords = useMemo(() => routeSignals.map((s) => s.coord), [routeSignals]);

  useEffect(() => {
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, []);

  // Al llegar, la simulación se para sola.
  useEffect(() => {
    if (status === 'arrived') setSimDriving(false);
  }, [status]);

  if (!route || !destination || status === 'idle') return <Redirect href="/" />;

  const finish = () => {
    stopSimDrive();
    stopNavigation();
    useNavStore.getState().reset();
    goHome();
  };

  const step = progress ? route.steps[progress.nextStep] : route.steps[1] ?? route.steps[0];
  const arrived = status === 'arrived';
  const canSimulate = route.provider === 'demo' || route.provider === 'grabada' || simulated || simRequestedByUrl();

  let banner: { icon: IconName; dist: string; text: string; tone: 'normal' | 'warn' | 'ok' };
  if (arrived) {
    // Agradecimiento si en este trayecto aportó datos de semáforos que no tenían.
    const thanks = helped ? ` · Gracias: has aportado datos de ${helped} ${helped === 1 ? 'semáforo' : 'semáforos'} sin datos` : '';
    banner = { icon: 'flag', dist: '', text: `Has llegado: ${destination.name}${thanks}`, tone: 'ok' };
  }
  else if (status === 'rerouting') banner = { icon: 'refresh', dist: '', text: 'Recalculando la ruta…', tone: 'warn' };
  else
    banner = {
      icon: step ? maneuverIcon(step.type) : 'arrow-straight',
      dist: progress ? formatDistance(progress.distanceToManeuver, units) : '',
      text: step?.instruction || 'Sigue la ruta',
      tone: progress?.offRoute ? 'warn' : 'normal',
    };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
      <View
        style={[styles.banner, banner.tone === 'warn' && styles.bannerWarn, banner.tone === 'ok' && styles.bannerOk]}
        accessibilityLiveRegion="polite"
      >
        <View style={styles.bannerIcon}>
          <Icon name={banner.icon} size={36} color="#ffffff" strokeWidth={2.6} />
        </View>
        <View style={styles.bannerTextBox}>
          {banner.dist ? <Text style={styles.bannerDist}>{banner.dist}</Text> : null}
          <Text style={styles.bannerText} numberOfLines={arrived ? 4 : 2}>
            {banner.text}
          </Text>
        </View>
      </View>
      {rerouteError && <Text style={styles.error}>{rerouteError}</Text>}
      {!landscape && <SignalsPanel />}
      {!landscape && !arrived && <HelpCard />}

      <View style={[styles.body, landscape && styles.bodyLandscape]}>
        <View style={styles.mapArea}>
          <DriveMap
            follow={follow}
            onUserPan={onUserPan}
            route={route.geometry}
            destination={destination.coord}
            signals={signalCoords}
          />
        </View>

        <View style={[styles.panel, landscape ? styles.panelSide : styles.panelBottom]}>
          {landscape && <SignalsPanel vertical />}
          {landscape && !arrived && <HelpCard />}
          <View style={styles.speedRow}>
            <Speedometer compact={!landscape && width < 380} />
            <SpeedLimitSign />
            <GlosaBadge />
          </View>
          <View style={[styles.right, !landscape && styles.rightBottom]}>
            {progress && !arrived && (
              <Text style={styles.summary}>
                {formatDuration(progress.remainingTime)} · {formatDistance(progress.remaining, units)} · {formatEta(progress.remainingTime)}
              </Text>
            )}
            <View style={styles.buttons}>
              {!follow && <Button label="Recentrar" variant="primary" onPress={() => setFollow(true)} />}
              <ViewToggle />
              <Button
                label={muted ? 'Voz: no' : 'Voz: sí'}
                accessibilityLabel={muted ? 'Activar la voz' : 'Silenciar la voz'}
                onPress={toggleMuted}
              />
              <Button label="Terminar" variant="danger" onPress={finish} />
            </View>
            {canSimulate && !arrived && (
              <View style={styles.buttons}>
                <Button
                  label={simDriving ? 'Parar sim.' : 'Simular'}
                  accessibilityLabel={simDriving ? 'Parar la conducción simulada' : 'Simular la conducción por la ruta'}
                  onPress={() => {
                    if (simDriving) stopSimDrive();
                    else startSimDrive();
                    setSimDriving(!simDriving);
                    setSimHold(false);
                  }}
                />
                {simDriving && <Button label="Desvío" accessibilityLabel="Simular salida de la ruta" onPress={simDetour} />}
                {simDriving && (
                  <Button
                    label={simHold ? 'Arrancar' : 'Parar en semáforo'}
                    accessibilityLabel={simHold ? 'Arrancar tras el semáforo' : 'Simular una parada en el próximo semáforo'}
                    onPress={() => {
                      if (simHold) simResume();
                      else simStopAtNextSignal();
                      setSimHold(!simHold);
                    }}
                  />
                )}
              </View>
            )}
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.panel },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#1d2b3a',
  },
  bannerWarn: { backgroundColor: '#9a6400' },
  bannerOk: { backgroundColor: '#127a48' },
  bannerIcon: { width: 60, height: 60, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  bannerTextBox: { flex: 1 },
  bannerDist: { color: '#ffffff', fontSize: 32, fontFamily: font.extrabold, letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  bannerText: { color: '#d3dde8', fontSize: 17, fontFamily: font.regular },
  error: { color: colors.warn, backgroundColor: colors.panel, fontSize: 14, paddingHorizontal: 16, paddingVertical: 6 },
  body: { flex: 1 },
  bodyLandscape: { flexDirection: 'row' },
  mapArea: { flex: 1, overflow: 'hidden' },
  panel: { backgroundColor: colors.panel, borderColor: colors.panelBorder, padding: 12, gap: 10 },
  // En vertical: velocidad arriba y botones en su propia fila, para no comerse el mapa.
  panelBottom: { borderTopWidth: 1, gap: 8, paddingVertical: 8 },
  panelSide: { borderLeftWidth: 1, width: 280, justifyContent: 'space-between' },
  speedRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  // flex: 0 en web deja la altura a 0: tamaño por contenido.
  rightBottom: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', alignItems: 'stretch' },
  right: { flex: 1, alignItems: 'flex-end', gap: 8 },
  summary: { color: colors.text, fontSize: 16, fontFamily: font.bold, textAlign: 'right' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
});
