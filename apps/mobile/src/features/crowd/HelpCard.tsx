import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import Icon from '../../ui/Icon';
import { radius, TOUCH, useColors, type Palette, font } from '../../ui/theme';
import { useCrowdConsent } from './consent';
import { crowdMark } from './crowdTrip';
import { useCrowdHelp } from './helpStore';

/**
 * Tarjeta "ayuda a SemApp" (solo con el coche PARADO ante un semáforo sin
 * datos; se quita sola al arrancar). Textos cortos y botones grandes.
 * - Invitación: activar "Compartir datos anónimos" con un toque, o "Ahora no" (una semana).
 * - Recogiendo: basta con arrancar con normalidad. Se puede marcar "apagado" o
 *   "no hay semáforo"; en modo acompañante, también "se ha puesto verde".
 */
function HelpCard() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const card = useCrowdHelp((s) => s.card);
  const copilot = useCrowdHelp((s) => s.copilot);
  const marked = useCrowdHelp((s) => (s.card ? s.marked[s.card.signalId] : undefined));
  if (!card) return null;

  if (card.mode === 'invite') {
    return (
      <View style={styles.wrap} accessibilityLiveRegion="polite">
        <Text style={styles.title}>Este semáforo no tiene datos</Text>
        <Text style={styles.body}>Compartiendo datos anónimos, cada vez que pares aquí y arranques ayudas a calcularlo.</Text>
        <View style={styles.row}>
          <Chip label="Compartir" primary onPress={() => useCrowdConsent.getState().setEnabled(true)} styles={styles} />
          <Chip label="Ahora no" onPress={() => useCrowdHelp.getState().snoozeInvite()} styles={styles} />
        </View>
      </View>
    );
  }

  const done = (k: 'green' | 'off' | 'missing') => !!marked?.includes(k);
  return (
    <View style={styles.wrap} accessibilityLiveRegion="polite">
      <View style={styles.titleRow}>
        <View style={styles.pulse} />
        <Text style={styles.title}>Recogiendo datos de este semáforo</Text>
      </View>
      <Text style={styles.body}>
        {copilot ? 'Pulsa justo cuando se ponga verde.' : 'Arranca con normalidad cuando se ponga verde: con eso basta.'}
        {card.demo ? ' Simulación: no se envía nada.' : ''}
      </Text>
      {copilot && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Se ha puesto verde"
          accessibilityState={{ disabled: done('green') }}
          disabled={done('green')}
          onPress={() => crowdMark('green')}
          style={({ pressed }) => [styles.green, pressed && styles.greenPressed, done('green') && styles.doneBtn]}
        >
          {done('green') && <Icon name="check" size={22} color="#ffffff" />}
          <Text style={styles.greenText}>{done('green') ? 'Verde anotado' : 'Se ha puesto verde'}</Text>
        </Pressable>
      )}
      <View style={styles.row}>
        <Chip label={done('off') ? 'Anotado' : 'Apagado o intermitente'} done={done('off')} onPress={() => crowdMark('off')} styles={styles} />
        <Chip label={done('missing') ? 'Anotado' : 'Aquí no hay semáforo'} done={done('missing')} onPress={() => crowdMark('missing')} styles={styles} />
      </View>
    </View>
  );
}

function Chip(p: { label: string; onPress: () => void; primary?: boolean; done?: boolean; styles: ReturnType<typeof makeStyles> }) {
  const { styles } = p;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.label}
      accessibilityState={{ disabled: !!p.done }}
      disabled={p.done}
      onPress={p.onPress}
      style={({ pressed }) => [styles.chip, p.primary && styles.chipPrimary, pressed && styles.chipPressed, p.done && styles.doneBtn]}
    >
      <Text style={[styles.chipText, p.primary && styles.chipTextPrimary]} numberOfLines={2}>
        {p.label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    wrap: {
      backgroundColor: colors.panel,
      borderColor: colors.panelBorder,
      borderBottomWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pulse: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
    title: { color: colors.text, fontSize: 16, fontFamily: font.extrabold },
    body: { color: colors.textDim, fontSize: 14 },
    row: { flexDirection: 'row', gap: 8 },
    chip: {
      flex: 1,
      minHeight: TOUCH,
      borderRadius: radius.m,
      borderWidth: 1,
      borderColor: colors.panelBorder,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
    },
    chipPrimary: { backgroundColor: colors.accent, borderColor: colors.accent },
    chipPressed: { opacity: 0.85 },
    chipText: { color: colors.text, fontSize: 15, fontFamily: font.bold, textAlign: 'center' },
    chipTextPrimary: { color: colors.onAccent },
    green: {
      minHeight: 64,
      borderRadius: radius.m,
      backgroundColor: '#13804a',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    greenPressed: { backgroundColor: '#0e6339' },
    greenText: { color: '#ffffff', fontSize: 20, fontFamily: font.extrabold },
    doneBtn: { opacity: 0.6 },
  });

export default memo(HelpCard);
