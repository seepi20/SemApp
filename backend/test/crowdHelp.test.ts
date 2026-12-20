import { describe, expect, it } from 'vitest';
import { ISSUE_MIN_REPORTS, ISSUE_WINDOW_MS, type Bbox, type SignalMark, type TracePoint, type TraceUpload } from '@semapp/shared';
import { buildCoverage } from '../src/coverage';
import { CrowdService, TAP_REACTION_MS } from '../src/crowd/service';
import { MemoryCrowdStore } from '../src/crowd/store';
import { parseTraceUpload } from '../src/crowd/validate';
import { MemoryCatalog } from '../src/store/catalog';
import { madrid, rng, SIGNAL, synthTrip, TZ } from './helpers/synthCrowd';

const NOW = madrid(2026, 12, 16, 8, 40);
const BOX: Bbox = [SIGNAL.lon - 0.01, SIGNAL.lat - 0.01, SIGNAL.lon + 0.01, SIGNAL.lat + 0.01];
let seq = 0;
const tripId = () => `help_${String(++seq).padStart(12, '0')}`;

function upload(points: TracePoint[], marks?: SignalMark[]): TraceUpload {
  return {
    v: 1,
    tripId: tripId(),
    seq: 0,
    final: true,
    sentAt: points[points.length - 1].t + 1000,
    points,
    signals: [SIGNAL],
    crossings: [],
    ...(marks ? { marks } : {}),
  };
}

function setup() {
  const store = new MemoryCrowdStore();
  const catalog = new MemoryCatalog();
  const crowd = new CrowdService({ store, catalog, now: () => NOW, tz: TZ });
  return { store, catalog, crowd };
}

const mark = (kind: SignalMark['kind'], t: number): SignalMark => ({ signalId: SIGNAL.id, lat: SIGNAL.lat, lon: SIGNAL.lon, approachHeading: 90, t, kind });

/** Coche que llega en rojo y espera hasta `greenAt` (verde real). */
function redThenGreen(start: number, greenAt: number, seed: number): TracePoint[] {
  return synthTrip({ start, plan: (t) => (t < greenAt ? 'red' : 'green'), r: rng(seed) });
}

describe('aportes manuales en semáforos sin datos', () => {
  it('el esquema acepta marks opcionales y rechaza campos de más', () => {
    const pts = redThenGreen(NOW - 300_000, NOW - 210_000, 1);
    expect(parseTraceUpload(upload(pts)).ok).toBe(true);
    expect(parseTraceUpload(upload(pts, [mark('green', NOW - 209_000)])).ok).toBe(true);
    const bad = { ...upload(pts, [mark('green', NOW - 209_000)]) } as unknown as { marks: object[] };
    bad.marks = [{ ...bad.marks[0], userId: 'x' }];
    expect(parseTraceUpload(bad).ok).toBe(false);
    const wrongKind = upload(pts, [{ ...mark('green', NOW), kind: 'blue' as never }]);
    expect(parseTraceUpload(wrongKind).ok).toBe(false);
  });

  it('"se ha puesto verde" sustituye al arranque deducido de ese mismo verde', async () => {
    const { store, catalog, crowd } = setup();
    const start = NOW - 300_000;
    const greenAt = start + 90_000;
    const pts = redThenGreen(start, greenAt, 2);
    // Sin aporte: el servidor deduce el verde del arranque (con su error).
    const ref = setup();
    await ref.crowd.ingest(upload(pts), NOW);
    const [ap0] = await ref.catalog.resolveApproaches([{ id: SIGNAL.id, lat: SIGNAL.lat, lon: SIGNAL.lon, approachHeading: 90 }]);
    const auto = (await ref.store.eventsFor(ap0.approachId, 0)).filter((e) => e.kind === 'green_onset');
    expect(auto).toHaveLength(1);

    // Con aporte: el pulsado (menos la reacción) queda como el único verde.
    // Recibido justo al enviarse: sin desfase de reloj, los tiempos quedan igual.
    const u = upload(pts, [mark('green', greenAt + TAP_REACTION_MS)]);
    await crowd.ingest(u, u.sentAt);
    const [ap] = await catalog.resolveApproaches([{ id: SIGNAL.id, lat: SIGNAL.lat, lon: SIGNAL.lon, approachHeading: 90 }]);
    const onsets = (await store.eventsFor(ap.approachId, 0)).filter((e) => e.kind === 'green_onset');
    expect(onsets).toEqual([{ approachId: ap.approachId, kind: 'green_onset', t: greenAt }]);
    // La parada en rojo deducida de la traza se mantiene.
    expect((await store.eventsFor(ap.approachId, 0)).some((e) => e.kind === 'red_seen')).toBe(true);
  });

  it('descarta aportes lejos de la traza o en la parte recortada', async () => {
    const { store, crowd } = setup();
    const start = NOW - 300_000;
    const greenAt = start + 90_000;
    const pts = redThenGreen(start, greenAt, 3);
    const far: SignalMark = { ...mark('off', greenAt), lat: SIGNAL.lat + 0.01 }; // ~1 km
    const early: SignalMark = { ...mark('off', start - 60_000) }; // antes de la traza
    await crowd.ingest(upload(pts, [far, early]), NOW);
    expect(store.counts.issues).toBe(0);
  });

  it('apagado / no hay semáforo: uno por trayecto; con 2 reportes sale en la cobertura', async () => {
    const { store, catalog, crowd } = setup();
    for (let i = 0; i < ISSUE_MIN_REPORTS; i++) {
      const start = NOW - 600_000 + i * 200_000;
      const pts = synthTrip({ start, plan: () => 'green', r: rng(10 + i) });
      const mid = pts[Math.floor(pts.length / 2)].t;
      // Dos pulsaciones en el mismo trayecto cuentan como una.
      await crowd.ingest(upload(pts, [mark('off', mid), mark('off', mid + 2000)]), NOW);
      expect(store.counts.issues).toBe(i + 1);
      const r = await buildCoverage(BOX, { catalog, official: [], crowd, now: () => NOW });
      expect(r.crossings[0].issue).toBe(i + 1 >= ISSUE_MIN_REPORTS ? 'off' : undefined);
    }
    // Fuera de la ventana ya no cuentan.
    expect(await crowd.issue(SIGNAL.id, NOW + ISSUE_WINDOW_MS + 1, ISSUE_MIN_REPORTS, ISSUE_WINDOW_MS)).toBeNull();
  });

  it('cobertura: progreso de la recogida en los semáforos sin datos', async () => {
    const { catalog, crowd } = setup();
    const empty = await buildCoverage(BOX, { catalog, official: [], crowd, now: () => NOW });
    expect(empty.crossings).toHaveLength(0);

    const start = NOW - 300_000;
    await crowd.ingest(upload(redThenGreen(start, start + 90_000, 4)), NOW);
    const r = await buildCoverage(BOX, { catalog, official: [], crowd, now: () => NOW });
    expect(r.crossings).toHaveLength(1);
    const c = r.crossings[0];
    expect(c.type).toBe('none');
    // 1 arranque de 5 (×0,8) + 1 parada de 2 (×0,2) = 0,26.
    expect(c.progress).toBeCloseTo(0.26, 2);
  });

  it('el progreso nunca llega a 1 sin modelo', async () => {
    const { store, crowd } = setup();
    const ap = 'n123@90';
    await store.addEvents(Array.from({ length: 20 }, (_, i) => ({ approachId: ap, kind: i % 2 ? 'green_onset' : 'red_seen', t: NOW - i * 1000 }) as const));
    expect(await crowd.progress(ap, NOW)).toBe(0.95);
    expect(await crowd.progress('nada', NOW)).toBeNull();
  });

  it('la purga borra también los avisos', async () => {
    const store = new MemoryCrowdStore();
    await store.addIssues([{ signalId: 'a', kind: 'missing', t: 1 }, { signalId: 'a', kind: 'off', t: NOW }]);
    expect(await store.purge(1000)).toMatchObject({ issues: 1 });
    expect(await store.issuesFor('a', 0)).toHaveLength(1);
  });
});
