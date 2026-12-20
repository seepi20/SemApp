import { memo, useMemo } from 'react';
import {StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { useShallow } from 'zustand/react/shallow';
import { useLocationStore } from '../../stores/locationStore';
import { speedIn, speedUnit, speedUnitSpoken } from '../../lib/units';
import { useSettings } from '../../stores/settingsStore';
import { useSpeedStore } from '../../stores/speedStore';
import { label, useColors, type Palette, font } from '../../ui/theme';
import { countRender } from '../../lib/perf';

/**
 * Velocímetro. Solo él se re-renderiza con cada lectura (selectores finos);
 * el mapa no se entera.
 */
function Speedometer({ compact = false }: { compact?: boolean }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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

const makeStyles = (colors: Palette) => StyleSheet.create({
  wrap: { justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'baseline' },
  number: {
    color: colors.text,
    fontSize: 88,
    lineHeight: 94,
    fontFamily: font.extrabold,
    letterSpacing: -2,
    fontVariant: ['tabular-nums'],
    minWidth: 150,
  },
  numberCompact: { fontSize: 72, lineHeight: 78, minWidth: 115 },
  unit: { ...label, color: colors.textDim, marginLeft: 8 },
  weak: {
    alignSelf: 'flex-start',
    backgroundColor: colors.warn,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 4,
  },
  weakText: { color: colors.text, fontFamily: font.bold, fontSize: 13 },
  accel: { color: colors.textDim, fontSize: 12, marginTop: 2 },
});

export default memo(Speedometer);
