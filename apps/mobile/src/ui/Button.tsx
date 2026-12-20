import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, TOUCH } from './theme';

interface Props {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  variant?: 'primary' | 'normal' | 'danger';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Botón grande (≥ 56 px). Primario: hueso lleno. Normal: contorno fino.
 * Peligro: contorno y texto rojos. El estado pulsado oscurece, no pone opacidad.
 */
export default function Button({ label, onPress, accessibilityLabel, variant = 'normal', disabled, style }: Props) {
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
      <Text style={[styles.text, variant === 'primary' && styles.textPrimary, variant === 'danger' && styles.textDanger]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: TOUCH,
    minWidth: TOUCH,
    paddingHorizontal: 18,
    borderRadius: radius.m,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  primaryPressed: { backgroundColor: '#d4d1c8', borderColor: '#d4d1c8' },
  danger: { backgroundColor: 'transparent', borderColor: colors.danger },
  pressed: { backgroundColor: '#25282d' },
  disabled: { opacity: 0.4 },
  text: { color: colors.text, fontSize: 16, fontWeight: '600', letterSpacing: 0.1 },
  textPrimary: { color: colors.onAccent, fontWeight: '700' },
  textDanger: { color: colors.danger },
});
