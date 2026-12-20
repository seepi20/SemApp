import { useMemo } from 'react';
import {Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './/Text';
import Icon, { type IconName } from './Icon';
import { radius, shadow, TOUCH, useColors, type Palette, font } from './theme';

const shadowSoft = { ...shadow, shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 } as const;

interface Props {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  variant?: 'primary' | 'normal' | 'danger';
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}

/**
 * Botón grande (≥ 56 px). Primario: hueso lleno. Normal: contorno fino.
 * Peligro: contorno y texto rojos. El estado pulsado oscurece, no pone opacidad.
 */
export default function Button({ label, onPress, accessibilityLabel, variant = 'normal', disabled, icon, style }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.primary,
        variant === 'danger' && styles.danger,
        pressed && (variant === 'primary' ? styles.primaryPressed : styles.pressed),
        disabled && styles.disabled,
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={22} color={variant === 'primary' ? colors.onAccent : colors.text} /> : null}
      <Text style={[styles.text, variant === 'primary' && styles.textPrimary, variant === 'danger' && styles.textDanger]}>
        {label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  button: {
    minHeight: TOUCH,
    minWidth: TOUCH,
    paddingHorizontal: 18,
    borderRadius: radius.m,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    ...shadowSoft,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  primaryPressed: { opacity: 0.85 },
  danger: { backgroundColor: colors.surface, borderColor: colors.danger },
  pressed: { backgroundColor: colors.pressed },
  disabled: { opacity: 0.4 },
  text: { color: colors.text, fontSize: 17, fontFamily: font.bold },
  textPrimary: { color: colors.onAccent },
  textDanger: { color: colors.danger },
});
