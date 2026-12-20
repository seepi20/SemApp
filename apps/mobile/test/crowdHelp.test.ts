import type { TracePoint } from '@semapp/shared';
import { parseCoverage } from '../src/features/coverage/api';
import { useCrowdConsent } from '../src/features/crowd/consent';
import { CrossingWatcher } from '../src/features/crowd/crossingWatcher';
import { crowdEndTrip, crowdMark, crowdOnFix } from '../src/features/crowd/crowdTrip';
import { closeHelpTrip, INVITE_SNOOZE_MS, useCrowdHelp } from '../src/features/crowd/helpStore';
import { STOP_CARD_MS, StopDetector } from '../src/features/crowd/stopDetector';
import { TripCollector } from '../src/features/crowd/tripCollector';
import { useSignalStore } from '../src/features/signals/service';
import { useLocationStore } from '../src/stores/locationStore';

const T0 = 1_800_000_000_000;
const LAT = 36.7182;
const M_PER_DEG_LON = 111_195 * Math.cos((LAT * Math.PI) / 180);
const lonAt = (s: number) => -4.43 + s / M_PER_DEG_LON;
const unknown = () => ({ state: 'unknown' as const, source: 'none' as const });

function trip(meters: number): TracePoint[] {
  const pts: TracePoint[] = [];
  for (let s = 0, i = 0; s <= meters; s += 12, i++) {
    pts.push({ t: T0 + i * 1000, lat: LAT, lon: lonAt(s), speed: 12, heading: 90, accuracy: 5 });
  }
  return pts;
}

describe('StopDetector: ¿parado ante un semáforo?', () => {
  const sig = [{ id: 'a', along: 500, lat: LAT, lon: lonAt(500) }];

  it('solo tras 2 s parado a ≤ 50 m, y se quita al arrancar', () => {
    const d = new StopDetector();
    expect(d.update(sig, 480, 0.3, T0)).toBeNull();
    expect(d.update(sig, 480, 0.2, T0 + STOP_CARD_MS - 1)).toBeNull(); // un frenazo no basta
    expect(d.update(sig, 480, 0.1, T0 + STOP_CARD_MS)).toBe('a');
    expect(d.update(sig, 482, 1.5, T0 + 5000)).toBe('a'); // avanzar en la cola no la quita
    expect(d.update(sig, 490, 4, T0 + 7000)).toBeNull(); // arranca
  });

  it('lejos del semáforo, sin velocidad del GPS o ya cruzado: nada', () => {
    const d = new StopDetector();
    d.update(sig, 400, 0, T0);
    expect(d.update(sig, 400, 0, T0 + 5000)).toBeNull(); // a 100 m (atasco, no el semáforo)
    d.update(sig, 480, null, T0);
    expect(d.update(sig, 480, null, T0 + 5000)).toBeNull();
    d.update(sig, 510, 0, T0);
    expect(d.update(sig, 510, 0, T0 + 5000)).toBeNull();
  });
});

describe('CrossingWatcher: aportes en semáforos sin datos', () => {
  const sig = [{ id: '1', along: 500, lat: LAT, lon: -4.42 }];

  it('parar y arrancar (o pasar sin frenar) en uno "sin datos" es un aporte, pero no una validación', () => {
    const seen: string[] = [];
    const w = new CrossingWatcher();
    let t = T0;
    const step = (along: number, speed: number) => w.update(sig, along, speed, 90, (t += 1000), unknown, (id, o) => seen.push(`${id}:${o}`));
    step(450, 10);
    step(495, 0.2);
    step(496, 0.1);
    expect(step(510, 6)).toEqual([]);
    expect(seen).toEqual(['1:stopped']);

    const w2 = new CrossingWatcher();
    w2.update(sig, 460, 12, 90, T0, unknown, (id, o) => seen.push(`${id}:${o}`));
    w2.update(sig, 505, 12, 90, T0 + 4000, unknown, (id, o) => seen.push(`${id}:${o}`));
    expect(seen).toEqual(['1:stopped', '1:passed']);
  });

  it('ir despacio sin parar no cuenta', () => {
    const seen: string[] = [];
    const w = new CrossingWatcher();
    w.update(sig, 470, 2, 90, T0, unknown, (id) => seen.push(id));
    w.update(sig, 505, 2, 90, T0 + 9000, unknown, (id) => seen.push(id));
    expect(seen).toEqual([]);
  });
});

describe('TripCollector: aportes manuales', () => {
  it('van en la subida solo si hay alguno, y nunca los de las zonas recortadas', () => {
    const c = new TripCollector(() => 'b'.repeat(32));
    const pts = trip(3000);
    for (const p of pts) c.add(p);
    const mid = pts[Math.floor(pts.length / 2)];
    c.addMark({ signalId: 's', lat: mid.lat, lon: mid.lon, approachHeading: 90, t: mid.t, kind: 'off' });
    c.addMark({ signalId: 'o', lat: pts[2].lat, lon: pts[2].lon, approachHeading: 90, t: pts[2].t, kind: 'missing' }); // junto al origen
    const [up] = c.finish();
    expect(up.marks).toEqual([expect.objectContaining({ signalId: 's', kind: 'off' })]);

    for (const p of trip(3000)) c.add(p);
    expect('marks' in c.finish()[0]).toBe(false);
  });
});

describe('tarjeta "ayuda" y aportes durante el trayecto', () => {
  const along0 = 0;
  const fixAt = (s: number, speed: number, t: number) => ({ lat: LAT, lon: lonAt(s), accuracy: 5, speed, course: 90, t });

  beforeEach(() => {
    crowdEndTrip();
    useCrowdHelp.setState({ card: null, marked: {}, tripHelped: [], lastTripHelped: null, totalHelped: 0, copilot: false, inviteSnoozedUntil: 0 });
    useSignalStore.setState({ signals: [{ id: 7, nodeIds: [7], along: 500, coord: [lonAt(500), LAT] }] });
    // Simulador: la tarjeta se ve, pero nunca se envía nada.
    useLocationStore.setState({ simulated: true });
  });
  afterAll(() => {
    useLocationStore.setState({ simulated: false });
    useCrowdConsent.getState().setEnabled(false);
  });

  function stopAtSignal(): void {
    let t = T0;
    crowdOnFix(fixAt(300, 12, t), along0 + 300);
    crowdOnFix(fixAt(470, 6, (t += 1000)), along0 + 470);
    crowdOnFix(fixAt(485, 0.1, (t += 1000)), along0 + 485);
    crowdOnFix(fixAt(485, 0, (t += STOP_CARD_MS)), along0 + 485);
  }

  it('sin compartir: invitación; "Ahora no" la calla una semana', () => {
    useCrowdConsent.getState().setEnabled(false);
    stopAtSignal();
    expect(useCrowdHelp.getState().card).toMatchObject({ signalId: '7', mode: 'invite' });
    useCrowdHelp.getState().snoozeInvite(T0);
    expect(useCrowdHelp.getState().inviteSnoozedUntil).toBe(T0 + INVITE_SNOOZE_MS);
    crowdEndTrip();
    stopAtSignal();
    expect(useCrowdHelp.getState().card).toBeNull();
  });

  it('compartiendo: marca apagado una vez, el verde solo en modo acompañante, y agradece al llegar', () => {
    useCrowdConsent.getState().setEnabled(true);
    stopAtSignal();
    expect(useCrowdHelp.getState().card).toMatchObject({ signalId: '7', mode: 'helping', demo: true });
    expect(crowdMark('off')).toBe(true);
    expect(crowdMark('off')).toBe(false); // una vez por semáforo
    expect(crowdMark('green')).toBe(false); // sin modo acompañante
    useCrowdHelp.getState().setCopilot(true);
    expect(crowdMark('green')).toBe(true);
    expect(useCrowdHelp.getState().marked['7']).toEqual(['off', 'green']);
    // Arranca: la tarjeta se quita.
    crowdOnFix(fixAt(495, 5, T0 + 9000), along0 + 495);
    expect(useCrowdHelp.getState().card).toBeNull();
    expect(crowdMark('off')).toBe(false);
    crowdEndTrip();
    // Simulación: se enseña el resumen pero no suma al total.
    expect(useCrowdHelp.getState().lastTripHelped).toBe(1);
    expect(useCrowdHelp.getState().totalHelped).toBe(0);
  });

  it('closeHelpTrip suma al total solo si el trayecto era real', () => {
    useCrowdHelp.setState({ tripHelped: ['1', '2'], totalHelped: 3 });
    closeHelpTrip(true);
    expect(useCrowdHelp.getState()).toMatchObject({ totalHelped: 5, lastTripHelped: 2, tripHelped: [] });
  });
});

describe('cobertura: progreso y avisos', () => {
  it('acepta progreso (0-1) y avisos solo en "sin datos"; descarta valores raros', () => {
    const r = parseCoverage(
      {
        crossings: [
          { id: 'a', lat: 1, lon: 2, type: 'none', progress: 0.4, issue: 'off' },
          { id: 'b', lat: 1, lon: 2, type: 'none', progress: 7, issue: 'x' },
          { id: 'c', lat: 1, lon: 2, type: 'estimate', progress: 0.5 },
        ],
      },
      [0, 0, 3, 3],
    );
    expect(r.crossings).toEqual([
      { id: 'a', lat: 1, lon: 2, type: 'none', progress: 0.4, issue: 'off' },
      { id: 'b', lat: 1, lon: 2, type: 'none' },
      { id: 'c', lat: 1, lon: 2, type: 'estimate' },
    ]);
  });
});
