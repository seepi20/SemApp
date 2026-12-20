import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useLocationStore } from '../../stores/locationStore';
import { speedIn, speedUnit, speedUnitSpoken } from '../../lib/units';
import { useSettings } from '../../stores/settingsStore';
import { useSpeedStore } from '../../stores/speedStore';
import { colors, label } from '../../ui/theme';
import { countRender } from '../../lib/perf';

/**
 * Velocímetro. Solo él se re-renderiza con cada lectura (selectores finos);
 * el mapa no se entera.
 */
function Speedometer({ compact = false }: { compact?: boolean }) {
  countRender('Speedometer');
  const { kmh, weakSignal, accelCalibrated } = useSpeedStore(
    useShallow((s) => ({
      kmh: s.kmh,
      weakSignal: s.weakSignal,
      accelCalibrated: s.accelCalibrated,
    })),
  );
  const motion = useLocationStore((s) => s.motion);
  const units = useSettings((s) => s.units);
  const v = kmh === null ? null : Math.round(speedIn(kmh, units));

  const accelLabel =
    motion !== 'on'
      ? 'Acelerómetro no disponible'
      : accelCalibrated
        ? 'Acelerómetro activo'
        : 'Aprendiendo acelerómetro';

  return (
    <View style={styles.wrap} accessibilityRole="text" accessibilityLabel={
      v === null ? 'Velocidad sin datos' : `${v} ${speedUnitSpoken(units)}`
    }>
      <View style={styles.row}>
        <Text style={[styles.number, compact && styles.numberCompact]}>
          {v === null ? '--' : v}
        </Text>
        <Text style={styles.unit}>{speedUnit(units)}</Text>
      </View>
      {weakSignal ? (
        <View style={styles.weak}>
          <Text style={styles.weakText}>Señal GPS débil</Text>
        </View>
      ) : (
        <Text style={styles.accel}>{accelLabel}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'baseline' },
  number: {
    color: colors.text,
    fontSize: 96,
    lineHeight: 100,
    fontWeight: '500',
    letterSpacing: -3,
    fontVariant: ['tabular-nums'],
    minWidth: 150,
  },
  numberCompact: { fontSize: 76, lineHeight: 80, minWidth: 115 },
  unit: { ...label, color: colors.textDim, marginLeft: 8 },
  weak: {
    alignSelf: 'flex-start',
    backgroundColor: colors.warn,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 4,
  },
  weakText: { color: colors.onAccent, fontWeight: '700', fontSize: 13 },
  accel: { color: colors.textDim, fontSize: 12, marginTop: 2 },
});

export default memo(Speedometer);
