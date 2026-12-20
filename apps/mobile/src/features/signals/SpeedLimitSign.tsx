import { memo, useMemo } from 'react';
import {StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { useSpeedStore } from '../../stores/speedStore';
import { useColors, type Palette, font } from '../../ui/theme';
import { useSignalStore } from './service';

/** Señal de límite de la vía (de OpenStreetMap). Parpadea en ámbar si se supera. */
function SpeedLimitSign() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const limit = useSignalStore((s) => s.speedLimit);
  // Margen de 3 km/h para no avisar por el error del GPS.
  const over = useSpeedStore((s) => limit !== null && s.kmh !== null && s.kmh > limit + 3);
  if (limit === null) return null;
  return (
    <View
      style={[styles.sign, over && styles.over]}
      accessibilityRole="text"
      accessibilityLabel={`Límite ${limit} kilómetros por hora${over ? ', lo estás superando' : ''}`}
    >
      <Text style={styles.text}>{limit}</Text>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  sign: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 6,
    borderColor: colors.danger,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  over: { backgroundColor: colors.warn },
  text: { color: '#000000', fontSize: 20, fontFamily: font.extrabold },
});

export default memo(SpeedLimitSign);
