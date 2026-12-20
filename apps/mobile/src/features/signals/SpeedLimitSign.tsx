import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSpeedStore } from '../../stores/speedStore';
import { colors } from '../../ui/theme';
import { useSignalStore } from './service';

/** Señal de límite de la vía (de OpenStreetMap). Parpadea en ámbar si se supera. */
function SpeedLimitSign() {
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

const styles = StyleSheet.create({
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
  text: { color: '#000000', fontSize: 20, fontWeight: '900' },
});

export default memo(SpeedLimitSign);
