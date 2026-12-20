import { router } from 'expo-router';
import { useState, useMemo } from 'react';
import {Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../ui/Text';
import { env } from '../config/env';
import { useCrowdConsent } from '../features/crowd/consent';
import { useCrowdHelp } from '../features/crowd/helpStore';
import { exportTrace, useTraceRecorder } from '../features/speed/traceRecorder';
import { useNavStore } from '../stores/navStore';
import { useSettings } from '../stores/settingsStore';
import { CAL_MAX, CAL_MIN, selectIsMoving, useSpeedStore } from '../stores/speedStore';
import { TOUCH, useColors, type Palette, font } from '../ui/theme';

const parse = (s: string): number => Number(s.replace(',', '.'));

export default function SettingsScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const moving = useSpeedStore(selectIsMoving);
  const calibration = useSpeedStore((s) => s.calibration);
  const setCalibration = useSpeedStore((s) => s.setCalibration);
  const recording = useTraceRecorder((s) => s.recording);
  const gpsCount = useTraceRecorder((s) => s.gpsCount);
  const [car, setCar] = useState('');
  const [app, setApp] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const shareOn = useCrowdConsent((s) => s.enabled);
  const setShare = useCrowdConsent((s) => s.setEnabled);
  const totalHelped = useCrowdHelp((s) => s.totalHelped);
  const copilot = useCrowdHelp((s) => s.copilot);
  const settings = useSettings();
  const muted = useNavStore((s) => s.muted);
  const toggleMuted = useNavStore((s) => s.toggleMuted);

  if (moving) {
    // Modo conducción: sin teclado ni menús con el coche en marcha.
    return (
      <View style={styles.blocked}>
        <Text style={styles.blockedText}>Detén el coche para cambiar los ajustes.</Text>
      </View>
    );
  }

  const carV = parse(car);
  const appV = parse(app);
  const valid = carV > 0 && appV > 0;
  const factor = valid ? carV / appV : null;
  const outOfRange = factor !== null && (factor < CAL_MIN || factor > CAL_MAX);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.h}>Mapa</Text>
      <Text style={styles.label}>Vista al abrir</Text>
      <Choice
        value={settings.defaultView}
        options={[
          ['2d', '2D cenital'],
          ['3d', '3D'],
        ]}
        onChange={(defaultView) => settings.set({ defaultView })}
      />
      <Text style={styles.small}>En la pantalla del mapa, el botón 2D/3D cambia la vista en cualquier momento.</Text>
      <Text style={styles.label}>Orientación en 2D</Text>
      <Choice
        value={settings.orientation}
        options={[
          ['heading', 'Rumbo arriba'],
          ['north', 'Norte arriba'],
        ]}
        onChange={(orientation) => settings.set({ orientation })}
      />
      <Text style={styles.label}>Modo noche</Text>
      <Choice
        value={settings.theme}
        options={[
          ['auto', 'Automático'],
          ['day', 'Siempre día'],
          ['night', 'Siempre noche'],
        ]}
        onChange={(theme) => settings.set({ theme })}
      />
      <Text style={styles.small}>Automático: mapa oscuro entre la puesta y la salida del sol donde estés.</Text>

      <Text style={[styles.h, styles.section]}>Unidades</Text>
      <Choice
        value={settings.units}
        options={[
          ['metric', 'km y km/h'],
          ['imperial', 'millas y mph'],
        ]}
        onChange={(units) => settings.set({ units })}
      />
      <Text style={styles.small}>Las señales de límite siguen en km/h, como en la carretera.</Text>

      <Text style={[styles.h, styles.section]}>Voz</Text>
      <Text style={styles.label}>Indicaciones giro a giro</Text>
      <Toggle label="Indicaciones giro a giro por voz" value={!muted} onChange={toggleMuted} />
      <Text style={styles.label}>Avisos de semáforos</Text>
      <Toggle label="Avisos de voz de semáforos" value={settings.signalVoice} onChange={(signalVoice) => settings.set({ signalVoice })} />
      <Text style={styles.small}>
        Por ejemplo: «Semáforo en rojo a 200 metros, cambia en 12 segundos». Solo con datos fiables (nunca
        sin datos), lo estimado se dice como estimado, una vez por semáforo y sin cortar las indicaciones.
      </Text>

      <Text style={[styles.h, styles.section]}>Llegar en verde (GLOSA)</Text>
      <Toggle label="Velocidad recomendada para llegar en verde" value={settings.glosa} onChange={(glosa) => settings.set({ glosa })} />
      <Text style={styles.small}>
        Solo con datos oficiales del semáforo, nunca con estimados, y siempre dentro del límite de la vía. Si
        no se llega en verde sin pasarse, no recomienda nada.
      </Text>

      <Text style={[styles.h, styles.section]}>Cobertura</Text>
      <Text style={styles.p}>Qué cruces tienen datos oficiales, estimados o ninguno.</Text>
      <View style={styles.buttons}>
        <Btn label="Ver mapa de cobertura" primary onPress={() => router.push('/cobertura')} />
      </View>

      <Text style={[styles.h, styles.section]}>Velocímetro</Text>
      <Text style={styles.p}>
        Calibración opcional. Con un acompañante y a velocidad constante, anotad lo que marca el
        coche y lo que marca SemApp. Introdúcelo aquí con el coche parado.
      </Text>
      <Text style={styles.p}>Factor actual: {calibration.toFixed(3)}</Text>

      <View style={styles.row}>
        <View style={styles.field}>
          <Text style={styles.label}>Coche (km/h)</Text>
          <TextInput
            value={car}
            onChangeText={setCar}
            inputMode="decimal"
            style={styles.input}
            placeholder="90"
            placeholderTextColor={colors.textDim}
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>SemApp (km/h)</Text>
          <TextInput
            value={app}
            onChangeText={setApp}
            inputMode="decimal"
            style={styles.input}
            placeholder="86"
            placeholderTextColor={colors.textDim}
          />
        </View>
      </View>
      {outOfRange && (
        <Text style={styles.warn}>
          Diferencia demasiado grande ({factor?.toFixed(2)}). Se limitará a {CAL_MIN}–{CAL_MAX}.
          Revisa los números.
        </Text>
      )}
      <View style={styles.buttons}>
        <Btn
          label="Aplicar"
          primary
          disabled={!valid}
          onPress={() => {
            if (factor === null) return;
            setCalibration(factor);
            setMsg('Calibración guardada.');
            setCar('');
            setApp('');
          }}
        />
        <Btn
          label="Quitar calibración"
          onPress={() => {
            setCalibration(1);
            setMsg('Calibración quitada.');
          }}
        />
      </View>

      <Text style={[styles.h, styles.section]}>Compartir datos anónimos</Text>
      <Text style={styles.p}>
        Ayuda a estimar los semáforos que no tienen datos oficiales. Si lo activas, al terminar cada
        trayecto se envían de forma anónima tu recorrido (sin los primeros ni los últimos 300 m) y si
        paraste o pasaste en cada semáforo (y lo que marques: apagado, no hay semáforo). Sin cuenta, con un identificador nuevo en cada trayecto, y
        el servidor borra los datos en bruto a los 30 días. Puedes desactivarlo cuando quieras: lo que
        aún no se haya enviado se borra.
      </Text>
      <Toggle
        label="Compartir datos anónimos"
        value={shareOn}
        onChange={(on) => {
          setShare(on);
          setMsg(on ? 'Gracias: se compartirán datos anónimos al terminar cada trayecto.' : 'Desactivado. No se enviará nada.');
        }}
      />
      {!env.crowdApiUrl && <Text style={styles.warn}>Esta versión no tiene servidor configurado: no se envía nada.</Text>}
      {shareOn && <Text style={styles.small}>Con el simulador (?sim=1) nunca se envía nada.</Text>}
      {totalHelped > 0 && (
        <Text style={styles.p}>
          Has aportado datos de {totalHelped} {totalHelped === 1 ? 'semáforo' : 'semáforos'} que no tenían. Gracias.
        </Text>
      )}

      <Text style={[styles.h, styles.section]}>Ayudar con semáforos sin datos</Text>
      <Text style={styles.p}>
        Con «Compartir» activado no tienes que hacer nada: cuando paras en un semáforo sin datos y luego
        arrancas, ese paso sirve para calcularlo. Parado ante uno, la app te deja marcar si está apagado o
        si en ese punto no hay semáforo.
      </Text>
      <Text style={styles.p}>
        Modo acompañante: añade un botón grande «Se ha puesto verde» para que quien va de copiloto lo pulse
        en el momento exacto. Solo sale con el coche parado. Si conduces solo, no lo actives.
      </Text>
      <Toggle label="Modo acompañante" value={copilot} onChange={(on) => useCrowdHelp.getState().setCopilot(on)} />

      <Text style={[styles.h, styles.section]}>Trazas para pruebas</Text>
      <Text style={styles.p}>
        Graba velocidad, precisión y acelerómetro (sin coordenadas) para probar el filtro con
        datos reales. El archivo se queda en tu móvil hasta que tú lo compartas.
      </Text>
      <View style={styles.buttons}>
        {recording ? (
          <Btn label={`Parar (${gpsCount} puntos)`} primary onPress={() => useTraceRecorder.getState().stop()} />
        ) : (
          <Btn label="Grabar traza" primary onPress={() => useTraceRecorder.getState().start()} />
        )}
        <Btn
          label="Descargar traza"
          disabled={recording}
          onPress={() => setMsg(exportTrace() ? 'Traza descargada.' : 'No hay traza que descargar.')}
        />
      </View>
      {msg && <Text style={styles.ok}>{msg}</Text>}
    </ScrollView>
  );
}

function Toggle(props: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: props.value }}
      accessibilityLabel={props.label}
      onPress={() => props.onChange(!props.value)}
      style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
    >
      <Text style={styles.label}>{props.value ? 'Activado' : 'Desactivado'}</Text>
      <View style={[styles.track, props.value && styles.trackOn]}>
        <View style={[styles.knob, props.value && styles.knobOn]} />
      </View>
    </Pressable>
  );
}

function Choice<T extends string>(props: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.buttons} accessibilityRole="radiogroup">
      {props.options.map(([v, label]) => {
        const on = v === props.value;
        return (
          <Pressable
            key={v}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            accessibilityLabel={label}
            onPress={() => props.onChange(v)}
            style={({ pressed }) => [styles.button, on && styles.primary, styles.choice, pressed && styles.pressed]}
          >
            <Text style={[styles.buttonText, on && styles.textOnAccent]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Btn(props: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        props.primary && styles.primary,
        (pressed || props.disabled) && styles.pressed,
      ]}
    >
      <Text style={[styles.buttonText, props.primary && styles.textOnAccent]}>{props.label}</Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  choice: { borderWidth: 2, borderColor: 'transparent' },
  choiceOn: { borderColor: colors.text },
  page: { padding: 20, gap: 10, maxWidth: 640, width: '100%', alignSelf: 'center' },
  h: { color: colors.text, fontSize: 22, fontFamily: font.semibold, letterSpacing: -0.3 },
  section: { marginTop: 24 },
  p: { color: colors.textDim, fontSize: 16, lineHeight: 23 },
  row: { flexDirection: 'row', gap: 12 },
  field: { flex: 1, gap: 6 },
  label: { color: colors.text, fontSize: 15, fontFamily: font.bold },
  input: {
    fontFamily: font.regular,
    minHeight: TOUCH,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    backgroundColor: colors.button,
    color: colors.text,
    fontSize: 22,
    paddingHorizontal: 14,
  },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  button: {
    minHeight: TOUCH,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  pressed: { opacity: 0.6 },
  buttonText: { color: colors.text, fontSize: 16, fontFamily: font.semibold },
  warn: { color: colors.warn, fontSize: 15 },
  small: { color: colors.textDim, fontSize: 14 },
  toggleRow: {
    minHeight: TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    marginTop: 6,
  },
  track: { width: 56, height: 32, borderRadius: 16, backgroundColor: '#b9c4d0', padding: 3 },
  trackOn: { backgroundColor: colors.ok },
  knob: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#ffffff' },
  knobOn: { transform: [{ translateX: 24 }] },
  textOnAccent: { color: colors.onAccent, fontFamily: font.bold },
  ok: { color: colors.ok, fontSize: 16, marginTop: 8 },
  blocked: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  blockedText: { color: colors.text, fontSize: 24, fontFamily: font.extrabold, textAlign: 'center' },
});
