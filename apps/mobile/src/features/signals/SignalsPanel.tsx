import { memo, useMemo } from 'react';
import {StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { useShallow } from 'zustand/react/shallow';
import { useSettings } from '../../stores/settingsStore';
import { useColors, type Palette, font } from '../../ui/theme';
import { formatDistance } from '../navigation/format';
import { useSignalStore } from './service';
import { useLiveSignals } from '../sync/liveSignals';
import SignalLight from './SignalLight';
import { countRender } from '../../lib/perf';

/**
 * Próximos semáforos de la ruta. Va en su propia franja de la pantalla (no
 * encima del mapa): nada se solapa. Cada uno muestra color + forma y la cuenta
 * atrás (Fase 4, por WebSocket); sin dato fiable, gris "sin datos".
 * La cuenta atrás vive dentro de SignalLight: no re-renderiza ni este panel ni el mapa.
 */
function SignalsPanel({ vertical = false }: { vertical?: boolean }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  countRender('SignalsPanel');
  const { status, upcoming, total } = useSignalStore(
    useShallow((s) => ({ status: s.status, upcoming: s.upcoming, total: s.signals.length })),
  );

  const units = useSettings((s) => s.units);
  // Fase 8: sin conexión con el servidor se sigue navegando; los semáforos
  // salen de la caché y todos en "sin datos".
  const offline = useLiveSignals((s) => s.connection === 'closed');
  let message: string | null = null;
  if (status === 'loading') message = 'Buscando semáforos de la ruta…';
  else if (status === 'error') message = 'Semáforos no disponibles ahora (OpenStreetMap no responde).';
  else if (status === 'ok' && upcoming.length === 0) message = total ? 'No quedan semáforos en la ruta.' : 'Sin semáforos en esta ruta.';

  return (
    <View
      style={[styles.wrap, vertical && styles.wrapVertical]}
      accessibilityRole="summary"
      accessibilityLabel={
        message ??
        `Próximo semáforo a ${formatDistance(Math.max(0, upcoming[0]?.distance ?? 0), units)}.`
      }
    >
      {message ? (
        <Text style={styles.message} numberOfLines={2}>
          {message}
        </Text>
      ) : (
        upcoming.map((u, i) => (
          <View
            key={u.id}
            style={[
              styles.item,
              vertical && styles.itemVertical,
              i === 0 && u.approach !== 'ahead' && styles.itemNear,
            ]}
          >
            <SignalLight id={String(u.id)} big={i === 0} />
            <Text style={[styles.dist, i === 0 && styles.distFirst]}>
              {u.approach === 'at' ? 'Ahora' : formatDistance(Math.max(0, u.distance), units)}
            </Text>
          </View>
        ))
      )}
      {offline && !message && (
        <Text style={styles.offline} numberOfLines={2} accessibilityLiveRegion="polite">
          Sin conexión: semáforos sin datos
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 64,
    // En móviles estrechos no caben 3 semáforos + "Sin conexión": se recorta el
    // panel en vez de ensanchar la página (que se desplazaba en horizontal).
    overflow: 'hidden',
    backgroundColor: colors.panel,
    borderBottomWidth: 1,
    borderColor: colors.panelBorder,
  },
  wrapVertical: { flexDirection: 'column', alignItems: 'stretch', borderBottomWidth: 0, paddingHorizontal: 0 },
  message: { color: colors.textDim, fontSize: 14, flex: 1 },
  offline: { color: colors.textDim, fontSize: 12, flexShrink: 1 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    backgroundColor: colors.surface,
  },
  itemVertical: { alignSelf: 'stretch' },
  itemNear: { borderColor: colors.text },
  dist: { color: colors.textDim, fontSize: 13, fontFamily: font.semibold, fontVariant: ['tabular-nums'] },
  distFirst: { color: colors.text, fontSize: 15 },
});

export default memo(SignalsPanel);
