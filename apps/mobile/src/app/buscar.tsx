import { useMemo } from 'react';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {FlatList, Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { searchPlaces, type Place } from '../features/geocoding/photon';
import type { LngLat } from '../lib/geo';
import { useQuery } from '../lib/useQuery';
import { useLocationStore } from '../stores/locationStore';
import { useNavStore } from '../stores/navStore';
import { selectIsMoving, useSpeedStore } from '../stores/speedStore';
import Button from '../ui/Button';
import { TOUCH, useColors, type Palette, font } from '../ui/theme';

/** Espera tras la última tecla antes de buscar (Photon pide no saturar). */
const DEBOUNCE_MS = 350;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * Búsqueda de destino (Photon). Solo con el coche parado: en marcha se
 * esconde el teclado y se bloquea la pantalla.
 */
export default function SearchScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const moving = useSpeedStore(selectIsMoving);
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), DEBOUNCE_MS);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  // Posición redondeada a ~1 km para la clave de caché: no se rehace la
  // búsqueda por cada lectura del GPS.
  const near = useLocationStore((s) =>
    s.fix ? `${s.fix.lon.toFixed(2)},${s.fix.lat.toFixed(2)}` : null,
  );

  useEffect(() => {
    if (moving) Keyboard.dismiss();
  }, [moving]);

  const results = useQuery({
    key: ['photon', query, near],
    enabled: !moving && query.length >= 3,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: (signal) => {
      const fix = useLocationStore.getState().fix;
      const at: LngLat | null = fix ? [fix.lon, fix.lat] : null;
      return searchPlaces(query, at, signal);
    },
  });

  const choose = (p: Place) => {
    Keyboard.dismiss();
    useNavStore.getState().setDestination(p);
    useNavStore.getState().setRoute(null);
    router.replace('/preview');
  };

  if (moving) {
    return (
      <SafeAreaView style={styles.root} edges={['bottom', 'left', 'right']}>
        <View style={styles.blocked}>
          <Text style={styles.blockedTitle}>Coche en marcha</Text>
          <Text style={styles.blockedText}>
            La búsqueda solo se puede usar con el coche parado. Detente en un lugar seguro.
          </Text>
          <Button label="Volver al mapa" onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    );
  }

  let hint: string | null = null;
  if (query.length < 3) hint = 'Escribe al menos 3 letras: calle, lugar o ciudad.';
  else if (results.isError) hint = 'No se ha podido buscar. Revisa la conexión.';
  else if (results.isFetching && !results.data) hint = 'Buscando…';
  else if (results.data && results.data.length === 0) hint = 'Sin resultados.';

  return (
    <SafeAreaView style={styles.root} edges={['bottom', 'left', 'right']}>
      <View style={styles.searchRow}>
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          placeholder="¿A dónde vas?"
          placeholderTextColor={colors.textDim}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Destino"
          style={styles.input}
        />
        {text.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Borrar"
            onPress={() => {
              setText('');
              inputRef.current?.focus();
            }}
            style={styles.clear}
          >
            <Text style={styles.clearText}>×</Text>
          </Pressable>
        )}
      </View>
      {hint && <Text style={styles.hint}>{hint}</Text>}
      <FlatList
        data={query.length >= 3 ? (results.data ?? []) : []}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => choose(item)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <Text style={styles.itemName} numberOfLines={1}>
              {item.name}
            </Text>
            {item.detail ? (
              <Text style={styles.itemDetail} numberOfLines={1}>
                {item.detail}
              </Text>
            ) : null}
          </Pressable>
        )}
      />
      <Text style={styles.attribution}>Búsqueda: Photon · © OpenStreetMap</Text>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.panel },
  searchRow: { flexDirection: 'row', alignItems: 'center', margin: 12, gap: 8 },
  input: {
    fontFamily: font.regular,
    flex: 1,
    minHeight: TOUCH,
    borderRadius: 14,
    backgroundColor: colors.button,
    color: colors.text,
    fontSize: 19,
    paddingHorizontal: 16,
  },
  clear: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  clearText: { color: colors.textDim, fontSize: 30, fontFamily: font.bold },
  hint: { color: colors.textDim, fontSize: 15, marginHorizontal: 16, marginBottom: 8 },
  item: {
    minHeight: TOUCH + 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: colors.panelBorder,
    justifyContent: 'center',
  },
  pressed: { backgroundColor: colors.button },
  itemName: { color: colors.text, fontSize: 18, fontFamily: font.bold },
  itemDetail: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  attribution: { color: colors.textDim, fontSize: 11, textAlign: 'center', padding: 6 },
  blocked: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  blockedTitle: { color: colors.warn, fontSize: 24, fontFamily: font.extrabold },
  blockedText: { color: colors.text, fontSize: 18, textAlign: 'center' },
});
