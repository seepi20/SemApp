import { useState, useMemo } from 'react';
import {Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { TOUCH, useColors, type Palette, font } from '../../ui/theme';

/** Aviso de seguridad que se muestra en cada arranque. */
export default function Disclaimer({ onAccept }: { onAccept: () => Promise<void> | void }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.backdrop}>
      <ScrollView contentContainerStyle={styles.card}>
        <Text style={styles.title}>Antes de conducir</Text>
        <Text style={styles.p}>
          SemApp es orientativa. Mandan siempre el semáforo real, las señales y las indicaciones
          de los agentes.
        </Text>
        <Text style={styles.p}>
          Lleva el móvil en un soporte y no lo toques mientras conduces, como exige la normativa
          de la DGT. Introduce el destino con el coche parado.
        </Text>
        <Text style={styles.p}>
          SemApp necesita tu ubicación y el acelerómetro para el mapa y el velocímetro. Tu recorrido
          solo sale del móvil, de forma anónima, si activas «Compartir datos anónimos» en Ajustes.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            try {
              await onAccept();
            } finally {
              setBusy(false);
            }
          }}
          style={({ pressed }) => [styles.button, (pressed || busy) && styles.pressed]}
        >
          <Text style={styles.buttonText}>{busy ? 'Pidiendo permisos…' : 'Entendido'}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    zIndex: 10,
  },
  card: {
    margin: 20,
    padding: 24,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    maxWidth: 560,
    alignSelf: 'center',
  },
  title: { color: colors.text, fontSize: 28, fontFamily: font.semibold, letterSpacing: -0.5, marginBottom: 14 },
  p: { color: colors.textDim, fontSize: 17, lineHeight: 25, marginBottom: 12 },
  button: {
    marginTop: 10,
    minHeight: TOUCH,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.onAccent, fontSize: 18, fontFamily: font.bold },
});
