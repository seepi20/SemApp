import { useMemo } from 'react';
import {Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './/Text';
import Icon, { type IconName } from './Icon';
import { shadow, useColors, type Palette, font } from './theme';

interface Props {
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  /** Texto pequeño bajo el icono (p. ej. 2D / 3D). */
  caption?: string;
  disabled?: boolean;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Botón redondo flotante sobre el mapa (56 px). */
export default function IconButton({ icon, accessibilityLabel, onPress, caption, disabled, active, style }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.btn, active && styles.active, pressed && styles.pressed, disabled && styles.disabled, style]}
    >
      <View style={styles.inner}>
        <Icon name={icon} size={caption ? 22 : 26} color={active ? colors.onAccent : colors.text} />
        {caption ? <Text style={[styles.caption, active && { color: colors.onAccent }]}>{caption}</Text> : null}
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  btn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow,
    shadowOpacity: 0.18,
  },
  active: { backgroundColor: colors.accent },
  pressed: { backgroundColor: colors.pressed },
  disabled: { opacity: 0.45 },
  inner: { alignItems: 'center', justifyContent: 'center', gap: 1 },
  caption: { color: colors.text, fontSize: 10, fontFamily: font.extrabold, letterSpacing: 0.3 },
});
