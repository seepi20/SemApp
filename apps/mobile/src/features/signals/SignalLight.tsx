import { memo, useEffect, useState, useMemo } from 'react';
import {StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { describeDisplay, signalDisplay, type SignalDisplay } from '@semapp/shared';
import { useColors, type Palette, font } from '../../ui/theme';
import { serverNow, useLiveSignals } from '../sync/liveSignals';
import { countRender } from '../../lib/perf';

/**
 * Color + forma, para que se entienda sin distinguir colores:
 * rojo = cuadrado (para), ámbar = rombo (atención), verde = flecha (sigue),
 * sin datos = "?" en gris.
 */
export const LIGHT_STYLE = {
  red: { bg: '#e5383b', symbol: '■', label: 'rojo' },
  amber: { bg: '#f5a000', symbol: '◆', label: 'ámbar' },
  green: { bg: '#18a957', symbol: '▲', label: 'verde' },
  unknown: { bg: '#9aa5b1', symbol: '?', label: 'sin datos' },
} as const;

/**
 * Re-render local una vez por segundo, alineado al cambio de segundo de la
 * hora del servidor. Vive dentro de cada semáforo del panel: la cuenta atrás
 * no toca al mapa ni a la pantalla.
 */
export function useServerSecond(active: boolean): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    let h: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const ms = 1000 - (serverNow() % 1000) + 5;
      h = setTimeout(() => {
        setTick((t) => t + 1);
        schedule();
      }, ms);
    };
    schedule();
    return () => clearTimeout(h);
  }, [active]);
  return serverNow();
}

/** Estado mostrable de un semáforo ahora mismo. Sin conexión o sin reloj, siempre 'unknown'. */
export function useSignalDisplay(id: string): SignalDisplay {
  const s = useLiveSignals((st) => st.states[id]);
  const synced = useLiveSignals((st) => st.clockSynced);
  const open = useLiveSignals((st) => st.connection === 'open');
  const usable = !!s && synced && open;
  const now = useServerSecond(usable);
  return usable ? signalDisplay(s, now) : { kind: 'unknown' };
}

/** Pictograma dibujado: cuadrado = para, rombo = atención, triángulo = sigue, anillo = sin datos. */
function Lamp({ kind, color, size }: { kind: keyof typeof LIGHT_STYLE; color: string; size: number }) {
  if (kind === 'red') return <View style={{ width: size, height: size, borderRadius: size * 0.14, backgroundColor: color }} />;
  if (kind === 'amber') {
    const s = size * 0.74;
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: s, height: s, borderRadius: s * 0.12, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (kind === 'green') {
    return (
      <View
        style={{
          width: 0,
          height: 0,
          marginHorizontal: size * 0.04,
          borderLeftWidth: size * 0.54,
          borderRightWidth: size * 0.54,
          borderBottomWidth: size * 0.95,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderBottomColor: color,
        }}
      />
    );
  }
  return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 3, borderColor: color }} />;
}

function SignalLight({ id, big }: { id: string; big: boolean }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  countRender('SignalLight');
  const d = useSignalDisplay(id);
  const kind = d.kind === 'known' ? d.color : 'unknown';
  const look = LIGHT_STYLE[kind];
  const size = big ? 34 : 24;
  return (
    <View style={styles.row} accessible accessibilityLabel={`Semáforo ${describeDisplay(d)}`}>
      <View style={[styles.lamp, { width: size + 6, height: size + 6 }]}>
        <Lamp kind={kind} color={look.bg} size={size} />
      </View>
      {d.kind === 'known' ? (
        <View>
          <Text style={[styles.count, big && styles.countBig]}>{d.text}</Text>
          {d.source !== 'official' && (
            <Text style={styles.src}>{d.source === 'mock' ? 'simulado' : 'estimado'}</Text>
          )}
        </View>
      ) : (
        <Text style={styles.noData}>sin datos</Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lamp: { alignItems: 'center', justifyContent: 'center' },
  count: { color: colors.text, fontSize: 22, fontFamily: font.bold, fontVariant: ['tabular-nums'], minWidth: 34 },
  countBig: { fontSize: 36, letterSpacing: -1, fontFamily: font.extrabold },
  src: { color: colors.textDim, fontSize: 10, marginTop: -2 },
  noData: { color: colors.textDim, fontSize: 13, fontFamily: font.semibold },
});

export default memo(SignalLight);
