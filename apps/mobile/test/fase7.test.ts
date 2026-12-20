import type { SignalDisplay } from '@semapp/shared';
import { isNightAt, resolveNight, sunTimes } from '../src/features/map/sun';
import { alertDistance, navQuietFor, signalPhrase, SignalVoiceAlerts } from '../src/features/signals/signalVoice';
import { formatDistance, speakDistance, speedIn } from '../src/lib/units';
import { DEFAULT_SETTINGS, parseSettings } from '../src/stores/settingsStore';

const MADRID = { lat: 40.4168, lon: -3.7038 };
const utc = (s: string) => Date.parse(s);
const MIN = 60_000;

describe('día y noche (sol)', () => {
  it('salida y puesta en Madrid en los solsticios (±6 min)', () => {
    const jun = sunTimes(utc('2026-06-21T12:00:00Z'), MADRID.lat, MADRID.lon);
    expect(Math.abs((jun.sunrise as number) - utc('2026-06-21T04:44:00Z'))).toBeLessThan(6 * MIN);
    expect(Math.abs((jun.sunset as number) - utc('2026-06-21T19:48:00Z'))).toBeLessThan(6 * MIN);
    const dec = sunTimes(utc('2026-12-21T12:00:00Z'), MADRID.lat, MADRID.lon);
    expect(Math.abs((dec.sunrise as number) - utc('2026-12-21T07:33:00Z'))).toBeLessThan(6 * MIN);
    expect(Math.abs((dec.sunset as number) - utc('2026-12-21T16:51:00Z'))).toBeLessThan(6 * MIN);
  });

  it('es de noche antes de la salida y después de la puesta', () => {
    expect(isNightAt(utc('2026-12-21T12:00:00Z'), MADRID.lat, MADRID.lon)).toBe(false);
    expect(isNightAt(utc('2026-12-21T07:00:00Z'), MADRID.lat, MADRID.lon)).toBe(true);
    expect(isNightAt(utc('2026-12-21T18:30:00Z'), MADRID.lat, MADRID.lon)).toBe(true);
    expect(isNightAt(utc('2026-12-21T23:59:00Z'), MADRID.lat, MADRID.lon)).toBe(true);
    expect(isNightAt(utc('2026-06-21T20:30:00Z'), MADRID.lat, MADRID.lon)).toBe(true);
    expect(isNightAt(utc('2026-06-21T19:00:00Z'), MADRID.lat, MADRID.lon)).toBe(false);
  });

  it('noche y día polares', () => {
    expect(sunTimes(utc('2026-12-21T11:00:00Z'), 69.65, 18.96).polar).toBe('night');
    expect(isNightAt(utc('2026-12-21T11:00:00Z'), 69.65, 18.96)).toBe(true);
    expect(isNightAt(utc('2026-06-21T23:00:00Z'), 69.65, 18.96)).toBe(false);
  });

  it('el ajuste fijo manda sobre el sol', () => {
    const noon = utc('2026-12-21T12:00:00Z');
    expect(resolveNight('night', noon, MADRID)).toBe(true);
    expect(resolveNight('day', utc('2026-12-21T23:00:00Z'), MADRID)).toBe(false);
    expect(resolveNight('auto', noon, MADRID)).toBe(false);
  });
});

const red = (p: Partial<Extract<SignalDisplay, { kind: 'known' }>> = {}): SignalDisplay => ({
  kind: 'known',
  color: 'red',
  seconds: 12,
  approximate: false,
  source: 'official',
  text: '12',
  ...p,
});

describe('avisos de voz de semáforos', () => {
  it('texto del aviso oficial, estimado y simulado', () => {
    expect(signalPhrase(red(), 200)).toBe('Semáforo en rojo a 200 metros, cambia en 12 segundos');
    expect(signalPhrase(red({ source: 'estimate', approximate: true }), 183)).toBe(
      'Semáforo en rojo a 200 metros, cambia en unos 12 segundos, estimado',
    );
    expect(signalPhrase(red({ source: 'mock', color: 'green', seconds: 1 }), 150)).toBe(
      'Semáforo en verde a 150 metros, cambia en 1 segundo, simulado',
    );
    expect(signalPhrase(red({ color: 'amber', seconds: 0 }), 120)).toBe('Semáforo en ámbar a 100 metros');
  });

  it('nunca avisa con dato unknown', () => {
    expect(signalPhrase({ kind: 'unknown' }, 200)).toBeNull();
    const v = new SignalVoiceAlerts();
    const r = v.step({ upcoming: [{ id: 'a', distance: 150 }], speed: 10, display: () => ({ kind: 'unknown' }), canSpeak: true });
    expect(r).toBeNull();
  });

  it('avisa una sola vez por semáforo y espera a que llegue el dato', () => {
    const v = new SignalVoiceAlerts();
    let d: SignalDisplay = { kind: 'unknown' };
    const step = (distance: number, canSpeak = true) =>
      v.step({ upcoming: [{ id: 'a', distance }, { id: 'b', distance: distance + 400 }], speed: 12, display: () => d, canSpeak });
    expect(step(500)).toBeNull(); // aún lejos (umbral 168 m a 12 m/s)
    expect(step(160)).toBeNull(); // sin dato
    d = red();
    expect(step(150)?.text).toBe('Semáforo en rojo a 150 metros, cambia en 12 segundos');
    expect(step(130)).toBeNull(); // ya dicho
    expect(step(100)).toBeNull();
  });

  it('no pisa el giro a giro: espera mientras no se pueda hablar', () => {
    const v = new SignalVoiceAlerts();
    const args = { upcoming: [{ id: 'a', distance: 130 }], speed: 10, display: () => red() };
    expect(v.step({ ...args, canSpeak: false })).toBeNull();
    expect(v.step({ ...args, canSpeak: true })?.id).toBe('a');
  });

  it('demasiado cerca ya no se avisa (ni después)', () => {
    const v = new SignalVoiceAlerts();
    expect(v.step({ upcoming: [{ id: 'a', distance: 30 }], speed: 10, display: () => red(), canSpeak: true })).toBeNull();
    expect(v.step({ upcoming: [{ id: 'a', distance: 30 }], speed: 0, display: () => red(), canSpeak: true })).toBeNull();
  });

  it('distancia de aviso según la velocidad', () => {
    expect(alertDistance(0)).toBe(120);
    expect(alertDistance(14)).toBe(196);
    expect(alertDistance(40)).toBe(300);
  });

  it('silencio del giro a giro: falso si un umbral de maniobra cae en los próximos segundos', () => {
    // A 10 m/s, umbrales: lejos 400, cerca 150, ya 35. En 5 s se recorren 50 m.
    expect(navQuietFor(1000, 10)).toBe(true);
    expect(navQuietFor(430, 10)).toBe(false); // cruza 400
    expect(navQuietFor(300, 10)).toBe(true);
    expect(navQuietFor(180, 10)).toBe(false); // cruza 150
    expect(navQuietFor(null, 10)).toBe(true);
  });
});

describe('unidades y ajustes', () => {
  it('distancias y velocidades en métrico e imperial', () => {
    expect(formatDistance(350)).toBe('350 m');
    expect(formatDistance(1234)).toBe('1,2 km');
    expect(formatDistance(100, 'imperial')).toBe('350 ft');
    expect(formatDistance(1609.344 * 2.34, 'imperial')).toBe('2,3 mi');
    expect(speakDistance(183)).toBe('200 metros');
    expect(speakDistance(805, 'imperial')).toBe('0,5 millas');
    expect(Math.round(speedIn(100, 'imperial'))).toBe(62);
  });

  it('ajustes guardados raros vuelven a los de fábrica', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{nope')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"units":"furlongs","glosa":false,"defaultView":"3d"}')).toEqual({
      ...DEFAULT_SETTINGS,
      glosa: false,
      defaultView: '3d',
    });
    expect(DEFAULT_SETTINGS.signalVoice).toBe(false);
  });
});

describe('cobertura (cliente)', () => {
  it('descarta lo que no encaja y recuenta', () => {
    const { parseCoverage } = jest.requireActual('../src/features/coverage/api') as typeof import('../src/features/coverage/api');
    const r = parseCoverage(
      {
        crossings: [
          { id: 'a', lat: 36.7, lon: -4.4, type: 'official' },
          { id: 'b', lat: 36.7, lon: -4.4, type: 'mock' },
          { id: 'c', lat: 'x', lon: -4.4, type: 'none' },
          { id: 'd', lat: 36.71, lon: -4.41, type: 'none' },
        ],
      },
      [-4.5, 36.6, -4.3, 36.8],
    );
    expect(r.crossings.map((c) => c.id)).toEqual(['a', 'd']);
    expect(r.counts).toEqual({ official: 1, estimate: 0, none: 1 });
    expect(parseCoverage(null, [-4.5, 36.6, -4.3, 36.8]).crossings).toEqual([]);
  });
});
