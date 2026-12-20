import { GPS_PROFILES, GpsModePolicy, MOVING_KMH, REST_AFTER_MS } from '../src/features/battery/gpsPolicy';
import { clearTrip, loadTrip, saveTrip, TRIP_KEY, TRIP_MAX_AGE_MS } from '../src/features/navigation/savedTrip';
import type { Route } from '../src/features/routing/types';
import { SpeedKalman } from '../src/features/speed/kalman';
import { SpeedEngine, STALE_MS } from '../src/features/speed/speedEngine';
import { storage } from '../src/lib/storage';

describe('GPS adaptativo según la velocidad', () => {
  it('navegando siempre activo, aunque esté parado mucho rato (semáforo en rojo)', () => {
    const p = new GpsModePolicy();
    for (let t = 0; t <= 5 * REST_AFTER_MS; t += 1000) expect(p.update(t, 0, true)).toBe('activo');
  });

  it('sin ruta: parado más de 1 min pasa a reposo y al arrancar vuelve a activo al instante', () => {
    const p = new GpsModePolicy();
    expect(p.update(0, 0, false)).toBe('activo');
    expect(p.update(REST_AFTER_MS - 1, 3, false)).toBe('activo');
    expect(p.update(REST_AFTER_MS, 0, false)).toBe('reposo');
    expect(p.update(REST_AFTER_MS + 500, MOVING_KMH + 1, false)).toBe('activo');
  });

  it('un arranque corto reinicia la cuenta del reposo', () => {
    const p = new GpsModePolicy();
    p.update(0, 0, false);
    p.update(40_000, 20, false); // se movió
    p.update(41_000, 0, false); // y vuelve a parar
    expect(p.update(41_000 + REST_AFTER_MS - 1, 0, false)).toBe('activo');
    expect(p.update(41_000 + REST_AFTER_MS, 0, false)).toBe('reposo');
  });

  it('sin lectura de velocidad cuenta como parado; empezar una ruta lo despierta', () => {
    const p = new GpsModePolicy();
    p.update(0, null, false);
    expect(p.update(REST_AFTER_MS, null, false)).toBe('reposo');
    expect(p.update(REST_AFTER_MS + 1, null, true)).toBe('activo');
  });

  it('el perfil activo es el que necesita el filtro (1 Hz y acelerómetro a 20 Hz); el reposo gasta menos', () => {
    expect(GPS_PROFILES.activo.timeIntervalMs).toBe(1000);
    expect(GPS_PROFILES.activo.motionIntervalMs).toBe(50);
    expect(GPS_PROFILES.activo.accuracy).toBe('navigation');
    expect(GPS_PROFILES.reposo.timeIntervalMs).toBeGreaterThan(GPS_PROFILES.activo.timeIntervalMs);
    expect(GPS_PROFILES.reposo.motionIntervalMs).toBeGreaterThan(GPS_PROFILES.activo.motionIntervalMs);
    expect(GPS_PROFILES.reposo.publishMs).toBeGreaterThan(GPS_PROFILES.activo.publishMs);
  });
});

describe('velocímetro con el GPS en reposo', () => {
  const feed = (e: SpeedEngine, t: number) => e.onGps({ t, speed: 0, accuracy: 8 });

  it('por defecto, 2,5 s sin lectura = señal débil', () => {
    const e = new SpeedEngine();
    feed(e, 0);
    feed(e, 1000);
    expect(e.read(3500).weakSignal).toBe(true);
  });

  it('con lecturas cada 3 s no marca señal débil entre lecturas, pero sí si faltan varias', () => {
    const e = new SpeedEngine();
    e.setExpectedGap(3000);
    feed(e, 0);
    feed(e, 3000);
    const r = e.read(6000);
    expect(r.weakSignal).toBe(false);
    expect(r.speed).toBe(0);
    expect(e.read(3000 + 4600).weakSignal).toBe(true);
    expect(e.read(3000 + STALE_MS - 500).speed).toBe(0);
    expect(e.read(3000 + STALE_MS + 1).speed).toBeNull(); // caduca igual que antes (máx(10 s, 3 × 3 s))
  });

  it('volver al hueco de 1 s restablece los límites por defecto', () => {
    const e = new SpeedEngine();
    e.setExpectedGap(3000);
    e.setExpectedGap(1000);
    feed(e, 0);
    expect(e.read(2500).weakSignal).toBe(true);
  });
});

describe('Kalman: respuesta a un cambio brusco', () => {
  it('arrancada fuerte (3 m/s² hasta 54 km/h): sigue de cerca y apenas se pasa al dejar de acelerar', () => {
    const kf = new SpeedKalman();
    kf.updateSpeed(0, 1);
    for (let i = 0; i < 5; i++) {
      kf.predict(1);
      kf.updateSpeed(0, 1);
    }
    const truth = (s: number) => Math.min(15, 3 * s);
    let maxLag = 0;
    let max = 0;
    for (let s = 1; s <= 15; s++) {
      kf.predict(1);
      kf.updateSpeed(truth(s), 1);
      if (s <= 5) maxLag = Math.max(maxLag, truth(s) - kf.speed);
      else max = Math.max(max, kf.speed);
    }
    expect(maxLag).toBeLessThan(2); // < 7 km/h por detrás acelerando
    expect(max).toBeLessThan(16); // < 3,6 km/h de más al estabilizar
    expect(Math.abs(kf.speed - 15)).toBeLessThan(0.3);
  });

  it('sin lecturas la incertidumbre crece (el velocímetro no se fía de la predicción)', () => {
    const kf = new SpeedKalman();
    kf.updateSpeed(10, 1);
    const v0 = kf.speedVariance;
    kf.predict(2);
    expect(kf.speedVariance).toBeGreaterThan(v0);
  });
});

describe('viaje guardado para reanudar sin conexión', () => {
  const route: Route = {
    geometry: [
      [-4.4128, 36.7213],
      [-4.42, 36.72],
    ],
    distance: 1200,
    duration: 120,
    steps: [],
    provider: 'grabada',
  };
  const dest = { id: 'x', name: 'Puente de Tetuán', detail: 'Málaga', coord: [-4.42, 36.72] as [number, number] };

  afterEach(() => clearTrip());

  it('se guarda y se recupera igual', () => {
    saveTrip(dest, route, 1000);
    const t = loadTrip(2000);
    expect(t?.destination.name).toBe('Puente de Tetuán');
    expect(t?.route.geometry).toEqual(route.geometry);
  });

  it('más de 12 h: no se ofrece y se borra', () => {
    saveTrip(dest, route, 0);
    expect(loadTrip(TRIP_MAX_AGE_MS + 1)).toBeNull();
    expect(storage.get(TRIP_KEY)).toBeNull();
  });

  it('JSON roto o con forma rara: se descarta sin romper', () => {
    storage.set(TRIP_KEY, '{no es json');
    expect(loadTrip()).toBeNull();
    storage.set(TRIP_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), destination: dest, route: { geometry: [[1, 2]], steps: [] } }));
    expect(loadTrip()).toBeNull();
    expect(storage.get(TRIP_KEY)).toBeNull();
  });
});
