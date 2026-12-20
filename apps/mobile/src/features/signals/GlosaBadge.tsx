import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { glosa } from '@semapp/shared';
import { speedIn, speedUnit } from '../../lib/units';
import { useSettings } from '../../stores/settingsStore';
import { colors } from '../../ui/theme';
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

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 3,
    borderColor: '#30a46c',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: colors.button,
    alignItems: 'center',
  },
  label: { color: colors.text, fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  value: { color: colors.text, fontSize: 26, fontWeight: '900', fontVariant: ['tabular-nums'] },
  unit: { fontSize: 14, fontWeight: '700', color: colors.textDim },
});

export default memo(GlosaBadge);
