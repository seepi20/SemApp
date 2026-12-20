import {
  Overpass_400Regular,
  Overpass_600SemiBold,
  Overpass_700Bold,
  Overpass_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/overpass';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { requestSensorPermissions, startDriveSensors } from '../features/location/driveSensors';
import { startNightWatcher, useNight } from '../features/map/night';
import { simPark, simRequestedByUrl } from '../features/navigation/simulator';
import Disclaimer from '../features/safety/Disclaimer';
import { useAppStore } from '../stores/appStore';
import { useColors } from '../ui/theme';

function registerServiceWorker() {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator) || location.hostname === 'localhost') return;
  // Ruta relativa: funciona igual en la raíz o en /<repo>/ de GitHub Pages.
  navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}

export default function RootLayout() {
  const colors = useColors();
  const night = useNight((s) => s.night);
  // Overpass: mientras carga se ve la fuente del sistema (no se bloquea la app).
  useFonts({ Overpass_400Regular, Overpass_600SemiBold, Overpass_700Bold, Overpass_800ExtraBold });
  const accepted = useAppStore((s) => s.disclaimerAccepted);
  const accept = useAppStore((s) => s.acceptDisclaimer);

  useEffect(registerServiceWorker, []);
  // Fase 7: modo noche automático (sol en la posición) o fijo según Ajustes.
  useEffect(() => startNightWatcher(), []);
  // Pruebas: con ?sim=1 la posición es simulada (aparcada en el centro inicial).
  useEffect(() => {
    if (simRequestedByUrl()) simPark();
  }, []);

  return (
    <>
      <View style={{ flex: 1, backgroundColor: colors.panel }}>
        <StatusBar style={night ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.panel },
            headerTintColor: colors.text,
            contentStyle: { backgroundColor: colors.panel },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false, title: 'SemApp' }} />
          <Stack.Screen name="ajustes" options={{ title: 'Ajustes' }} />
          <Stack.Screen name="cobertura" options={{ title: 'Cobertura' }} />
          <Stack.Screen name="buscar" options={{ title: 'Buscar destino' }} />
          <Stack.Screen name="preview" options={{ title: 'Vista previa' }} />
          <Stack.Screen name="navegar" options={{ headerShown: false, title: 'Navegación' }} />
        </Stack>
        {!accepted && (
          <Disclaimer
            onAccept={async () => {
              // Dentro del toque: requisito de iPhone para el acelerómetro. Las
              // peticiones salen ya; el aviso se cierra sin esperar al GPS (con poca
              // señal la primera posición puede tardar y parecía colgado).
              const asked = requestSensorPermissions();
              accept();
              await asked;
              await startDriveSensors();
            }}
          />
        )}
      </View>
    </>
  );
}
