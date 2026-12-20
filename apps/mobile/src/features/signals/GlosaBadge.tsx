import { memo, useMemo } from 'react';
import {StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { glosa } from '@semapp/shared';
import { speedIn, speedUnit } from '../../lib/units';
import { useSettings } from '../../stores/settingsStore';
import { useColors, type Palette, font } from '../../ui/theme';
import { useLiveSignals } from '../sync/liveSignals';
import { useSignalStore } from './service';
import { useServerSecond } from './SignalLight';

/**
 * GLOSA (Fase 7): velocidad recomendada para llegar al próximo semáforo en
 * verde. Solo con datos oficiales y siempre dentro del límite de la vía (la
 * lógica está en @semapp/shared/glosa). Sin recomendación, no ocupa sitio.
 * Se re-renderiza solo él, una vez por segundo: ni el panel ni el mapa.
 */
function GlosaBadge() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const enabled = useSettings((s) => s.glosa);
  const units = useSettings((s) => s.units);
  const next = useSignalStore((s) => s.upcoming[0]);
  const limit = useSignalStore((s) => s.speedLimit);
  const state = useLiveSignals((s) => (next ? s.states[String(next.id)] : undefined));
  const usable = useLiveSignals((s) => s.clockSynced && s.connection === 'open');
  // Solo hace tic si puede haber recomendación (dato oficial a la vista).
  const active = enabled && usable && !!next && state?.source === 'official';
  const now = useServerSecond(active);
  if (!active || !next) return null;

  const r = glosa({ state, serverNow: now, distanceM: next.distance, speedLimitKmh: limit });
  if (!r.ok) return null;
  const lo = Math.ceil(speedIn(r.advice.minKmh, units) - 1e-9);
  // En millas se redondea hacia abajo: nunca por encima del límite.
  const hi = units === 'imperial' ? Math.floor(speedIn(r.advice.maxKmh, units)) : r.advice.maxKmh;
  // En verde, si al pasar a millas el mínimo supera al máximo, no se recomienda nada.
  if (r.advice.phase === 'green' && lo > hi) return null;
  const text = lo >= hi ? `${hi}` : `${lo}–${hi}`;
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityLabel={`Para llegar en verde, ${lo >= hi ? hi : `entre ${lo} y ${hi}`} ${units === 'imperial' ? 'millas' : 'kilómetros'} por hora`}
    >
      <Text style={styles.label}>LLEGA EN VERDE</Text>
      <Text style={styles.value}>
        {text} <Text style={styles.unit}>{speedUnit(units)}</Text>
      </Text>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  wrap: {
    borderWidth: 3,
    borderColor: '#18a957',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: colors.button,
    alignItems: 'center',
  },
  label: { color: colors.text, fontSize: 11, fontFamily: font.extrabold, letterSpacing: 0.5 },
  value: { color: colors.text, fontSize: 26, fontFamily: font.extrabold, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 14, fontFamily: font.bold, color: colors.textDim },
});

export default memo(GlosaBadge);
