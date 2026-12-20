import { distanceMeters, type TracePoint, type TraceUpload } from '@semapp/shared';
import { crowdUrl } from '../src/config/env';
import { addRevokeListener, useCrowdConsent } from '../src/features/crowd/consent';
import { CrossingWatcher, type Prediction } from '../src/features/crowd/crossingWatcher';
import { TripCollector } from '../src/features/crowd/tripCollector';
import { CrowdUploader, MAX_ATTEMPTS, type UploaderDeps } from '../src/features/crowd/uploader';

const T0 = 1_800_000_000_000;
const LAT = 36.7182;
const M_PER_DEG_LON = 111_195 * Math.cos((LAT * Math.PI) / 180);

/** Trayecto recto hacia el este: un punto por segundo a 12 m/s. */
function trip(meters: number): TracePoint[] {
  const pts: TracePoint[] = [];
  for (let s = 0, i = 0; s <= meters; s += 12, i++) {
    pts.push({ t: T0 + i * 1000, lat: LAT, lon: -4.43 + s / M_PER_DEG_LON, speed: 12, heading: 90, accuracy: 5 });
  }
  return pts;
}

describe('consentimiento (opt-in)', () => {
  it('desactivado por defecto; al retirarlo se avisa para borrar lo pendiente', () => {
    expect(useCrowdConsent.getState().enabled).toBe(false);
    const revoked = jest.fn();
    const off = addRevokeListener(revoked);
    useCrowdConsent.getState().setEnabled(true);
    expect(useCrowdConsent.getState().enabled).toBe(true);
    expect(useCrowdConsent.getState().since).not.toBeNull();
    useCrowdConsent.getState().setEnabled(false);
    expect(useCrowdConsent.getState().enabled).toBe(false);
    expect(revoked).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('TripCollector: nada del origen ni del destino sale del móvil', () => {
  it('recorta 300 m por cada extremo y parte en trozos con el mismo id', () => {
    const c = new TripCollector(() => 'a'.repeat(32));
    const pts = trip(3000);
    for (const p of pts) c.add(p);
    const chunks = c.finish();
    expect(chunks).toHaveLength(1);
    const up = chunks[0];
    expect(up).toMatchObject({ v: 1, tripId: 'a'.repeat(32), seq: 0, final: true });
    expect(distanceMeters(up.points[0], pts[0])).toBeGreaterThanOrEqual(300);
    expect(distanceMeters(up.points[up.points.length - 1], pts[pts.length - 1])).toBeGreaterThanOrEqual(300);
    expect(c.size).toBe(0); // tras cerrar no queda nada en memoria
  });

  it('un trayecto corto (< 600 m) no envía nada', () => {
    const c = new TripCollector();
    for (const p of trip(500)) c.add(p);
    expect(c.finish()).toEqual([]);
  });

  it('cada trayecto lleva un id nuevo', () => {
    const c = new TripCollector();
    for (const p of trip(1500)) c.add(p);
    const a = c.finish()[0].tripId;
    for (const p of trip(1500)) c.add(p);
    const b = c.finish()[0].tripId;
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it('un punto por segundo, sin puntos imprecisos, y quita cruces y semáforos de las zonas recortadas', () => {
    const c = new TripCollector();
    const pts = trip(2000);
    for (const p of pts) {
      c.add(p);
      c.add({ ...p, t: p.t + 200 }); // repetido: se ignora
      c.add({ ...p, t: p.t + 500, accuracy: 80 }); // impreciso: se ignora
    }
    const near0 = pts[3];
    const mid = pts[80];
    c.addSignals([
      { id: 'origen', lat: near0.lat, lon: near0.lon },
      { id: 'medio', lat: mid.lat, lon: mid.lon },
    ]);
    const cr = { approachHeading: 90, predicted: 'red' as const, source: 'estimate' as const, observed: 'stopped' as const };
    c.addCrossing({ signalId: 'origen', lat: near0.lat, lon: near0.lon, t: near0.t, ...cr });
    c.addCrossing({ signalId: 'medio', lat: mid.lat, lon: mid.lon, t: mid.t, ...cr });
    const [up] = c.finish();
    expect(up.points.every((p, i) => i === 0 || p.t - up.points[i - 1].t >= 900)).toBe(true);
    expect(up.signals.map((s) => s.id)).toEqual(['medio']);
    expect(up.crossings.map((x) => x.signalId)).toEqual(['medio']);
  });
});

describe('CrossingWatcher: ¿acertó el panel?', () => {
  const sig = [{ id: '1', along: 500, lat: LAT, lon: -4.42 }];
  const red: Prediction = { state: 'red', source: 'estimate' };
  const green: Prediction = { state: 'green', source: 'estimate' };

  it('paró antes de la línea: informa lo que se predijo al parar', () => {
    const w = new CrossingWatcher();
    let t = T0;
    const step = (along: number, speed: number, p: Prediction) => w.update(sig, along, speed, 90, (t += 1000), () => p);
    expect(step(430, 12, green)).toEqual([]);
    expect(step(470, 8, green)).toEqual([]);
    expect(step(495, 0.2, red)).toEqual([]); // para: el panel decía rojo
    expect(step(496, 0.1, green)).toEqual([]);
    const out = step(510, 6, green);
    expect(out).toEqual([expect.objectContaining({ signalId: '1', observed: 'stopped', predicted: 'red', source: 'estimate', approachHeading: 90 })]);
    expect(step(520, 10, green)).toEqual([]); // solo una vez
  });

  it('pasó sin parar: informa la predicción al cruzar', () => {
    const w = new CrossingWatcher();
    w.update(sig, 460, 12, 90, T0, () => green);
    const out = w.update(sig, 505, 12, 90, T0 + 4000, () => green);
    expect(out).toEqual([expect.objectContaining({ observed: 'passed', predicted: 'green' })]);
  });

  it('"sin datos" o ir despacio sin parar: no se informa', () => {
    const w = new CrossingWatcher();
    w.update(sig, 460, 12, 90, T0, () => ({ state: 'unknown', source: 'none' }));
    expect(w.update(sig, 505, 12, 90, T0 + 4000, () => ({ state: 'unknown', source: 'none' }))).toEqual([]);
    const w2 = new CrossingWatcher();
    w2.update(sig, 470, 2, 90, T0, () => green);
    expect(w2.update(sig, 505, 2, 90, T0 + 9000, () => green)).toEqual([]);
  });
});

describe('CrowdUploader: subida en segundo plano', () => {
  function harness(allowed = () => true) {
    const calls: { url: string; body: TraceUpload }[] = [];
    let responses: (number | 'offline')[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const deps: Partial<UploaderDeps> & { allowed: () => boolean } = {
      allowed,
      now: () => T0 + 5000,
      fetch: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        const r = responses.shift() ?? 200;
        if (r === 'offline') throw new Error('sin red');
        return { status: r };
      },
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length;
      },
      clearTimeout: () => undefined,
    };
    const up = new CrowdUploader(() => 'https://api.test', deps);
    return { up, calls, timers, setResponses: (r: (number | 'offline')[]) => (responses = r) };
  }
  const chunk = (seq: number): TraceUpload => ({ v: 1, tripId: 'x'.repeat(16), seq, final: seq === 1, sentAt: 0, points: [], signals: [], crossings: [] });
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('envía los trozos en orden con sentAt', async () => {
    const h = harness();
    h.up.enqueue([chunk(0), chunk(1)]);
    await flush();
    expect(h.calls.map((c) => c.body.seq)).toEqual([0, 1]);
    expect(h.calls[0].url).toBe('https://api.test/crowd/traces');
    expect(h.calls[0].body.sentAt).toBe(T0 + 5000);
  });

  it('sin red reintenta con espera creciente; un 400 se descarta', async () => {
    const h = harness();
    h.setResponses(['offline', 503, 200]);
    h.up.enqueue([chunk(0)]);
    await flush();
    expect(h.timers.map((t) => t.ms)).toEqual([2000]);
    h.timers[0].fn();
    await flush();
    expect(h.timers.map((t) => t.ms)).toEqual([2000, 4000]);
    h.timers[1].fn();
    await flush();
    expect(h.calls).toHaveLength(3);
    expect(h.up.pending).toBe(0);

    const h2 = harness();
    h2.setResponses([400]);
    h2.up.enqueue([chunk(0)]);
    await flush();
    expect(h2.up.pending).toBe(0);
    expect(h2.timers).toHaveLength(0);
    expect(MAX_ATTEMPTS).toBeGreaterThan(1);
  });

  it('sin consentimiento no envía nada (ni lo que ya estaba en cola)', async () => {
    let ok = true;
    const h = harness(() => ok);
    h.setResponses(['offline']);
    h.up.enqueue([chunk(0)]);
    await flush();
    ok = false;
    h.timers[0].fn();
    await flush();
    expect(h.calls).toHaveLength(1);
    expect(h.up.pending).toBe(0);
    h.up.enqueue([chunk(1)]);
    await flush();
    expect(h.calls).toHaveLength(1);
  });
});

describe('URL de subida', () => {
  it('se deduce del WebSocket si no se da', () => {
    expect(crowdUrl('', 'wss://api.ejemplo.es/ws')).toBe('https://api.ejemplo.es');
    expect(crowdUrl('', 'ws://localhost:8796/ws')).toBe('http://localhost:8796');
    expect(crowdUrl('https://otra.es/', 'wss://api.ejemplo.es/ws')).toBe('https://otra.es');
    expect(crowdUrl('', '')).toBe('');
  });
});
