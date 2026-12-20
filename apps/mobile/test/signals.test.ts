import {
  buildQuery,
  fetchRouteOsmData,
  hashString,
  parseMaxspeed,
  parseOverpass,
  type SignalNode,
  type SpeedWay,
} from '../src/features/signals/overpass';
import { signalsOnRoute, speedLimitAt, upcomingSignals } from '../src/features/signals/onRoute';
import { destination, makeRouteLine, simplifyLine, type LngLat } from '../src/lib/geo';

const START: LngLat = [-4.4214, 36.7213]; // Málaga

/** Avenida recta de 1 km hacia el oeste. */
function avenue() {
  const end = destination(START, 270, 1000);
  const pts: LngLat[] = [];
  for (let d = 0; d <= 1000; d += 50) pts.push(destination(START, 270, d));
  return { line: makeRouteLine(pts), end, pts };
}
const at = (d: number, side = 0): LngLat => {
  const p = destination(START, 270, d);
  return side ? destination(p, 0, side) : p;
};

describe('semáforos sobre la ruta', () => {
  test('se quedan los de la vía y se descartan los de la calzada contraria', () => {
    const { line } = avenue();
    const nodes: SignalNode[] = [
      { id: 1, coord: at(200, 2) },
      { id: 2, coord: at(500, 18) }, // calzada de enfrente
      { id: 3, coord: at(800, -1) },
      { id: 4, coord: at(400, 60) }, // calle paralela
    ];
    const s = signalsOnRoute(line, nodes);
    expect(s.map((x) => x.id)).toEqual([1, 3]);
    expect(s[0].along).toBeCloseTo(200, 0);
  });

  test('los nodos de un mismo cruce se agrupan en un semáforo', () => {
    const { line } = avenue();
    const s = signalsOnRoute(line, [
      { id: 10, coord: at(300) },
      { id: 11, coord: at(318) },
      { id: 12, coord: at(600) },
    ]);
    expect(s).toHaveLength(2);
    expect(s[0].nodeIds).toEqual([10, 11]);
    expect(s[0].along).toBeCloseTo(300, 0);
  });

  test('próximos semáforos y estado de aproximación', () => {
    const { line } = avenue();
    const s = signalsOnRoute(line, [100, 300, 400, 700, 900].map((d, i) => ({ id: i, coord: at(d) })));
    const up = upcomingSignals(s, 290);
    expect(up.map((u) => u.id)).toEqual([1, 2, 3]);
    expect(up[0]).toMatchObject({ approach: 'at' });
    expect(up[0].distance).toBeCloseTo(10, 0);
    expect(up[1]).toMatchObject({ approach: 'approaching' });
    expect(up[2]).toMatchObject({ approach: 'ahead' });
    // pasado por más de 15 m: desaparece
    expect(upcomingSignals(s, 320)[0].id).toBe(2);
  });
});

describe('límite de velocidad', () => {
  test('maxspeed de OSM', () => {
    expect(parseMaxspeed('50')).toBe(50);
    expect(parseMaxspeed('ES:urban')).toBe(50);
    expect(parseMaxspeed('ES:zone30')).toBe(30);
    expect(parseMaxspeed('30 mph')).toBe(48);
    expect(parseMaxspeed('signals')).toBeNull();
    expect(parseMaxspeed(undefined)).toBeNull();
  });

  const avenida: SpeedWay = {
    id: 1,
    geometry: [START, at(1000)], // dibujada hacia el oeste
    oneway: false,
    forward: 50,
    backward: 40,
  };
  const cruce: SpeedWay = {
    id: 2,
    geometry: [destination(at(500), 180, 200), destination(at(500), 0, 200)],
    oneway: false,
    forward: 30,
    backward: 30,
  };

  test('según el sentido de marcha', () => {
    expect(speedLimitAt([avenida], at(300, 3), 270)).toBe(50);
    expect(speedLimitAt([avenida], at(300, 3), 90)).toBe(40);
    expect(speedLimitAt([avenida], at(300, 40), 270)).toBeNull();
  });

  test('en un cruce manda la vía que lleva nuestro rumbo', () => {
    expect(speedLimitAt([avenida, cruce], at(502), 270)).toBe(50);
    expect(speedLimitAt([avenida, cruce], at(502), 0)).toBe(30);
  });

  test('sentido único: en contra no aplica', () => {
    expect(speedLimitAt([{ ...avenida, oneway: true, backward: 50 }], at(300), 90)).toBeNull();
  });
});

describe('Overpass', () => {
  const body = {
    elements: [
      { type: 'node', id: 1, lat: 36.72, lon: -4.42, tags: { highway: 'traffic_signals', 'traffic_signals:direction': 'forward' } },
      { type: 'node', id: 1, lat: 36.72, lon: -4.42, tags: { highway: 'traffic_signals' } },
      { type: 'node', id: 2, lat: 36.72, lon: -4.43, tags: { highway: 'crossing' } },
      { type: 'way', id: 5, tags: { highway: 'primary', maxspeed: '50', oneway: 'yes' }, geometry: [{ lat: 36.72, lon: -4.42 }, { lat: 36.72, lon: -4.43 }] },
      { type: 'way', id: 6, tags: { highway: 'primary', maxspeed: 'none?' }, geometry: [{ lat: 36.72, lon: -4.42 }, { lat: 36.73, lon: -4.42 }] },
    ],
  };

  test('parseo: semáforos sin duplicados y vías con límite', () => {
    const d = parseOverpass(body);
    expect(d.signals).toEqual([{ id: 1, coord: [-4.42, 36.72], direction: 'forward' }]);
    expect(d.ways).toHaveLength(1);
    expect(d.ways[0]).toMatchObject({ id: 5, oneway: true, forward: 50, backward: 50 });
  });

  test('consulta con la ruta simplificada', () => {
    const { pts } = avenue();
    const q = buildQuery(pts);
    expect(q).toContain('node[highway=traffic_signals](around:25,');
    // 21 puntos en línea recta → 2 tras simplificar
    expect(simplifyLine(pts, 10)).toHaveLength(2);
    expect(q.match(/36\.\d{6},-4\.\d{6}/g)?.length).toBe(2 * 4);
  });

  test('servidor saturado: prueba el siguiente con espera creciente y guarda en caché', async () => {
    const urls: string[] = [];
    const waits: number[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return url === 'b' ? new Response(JSON.stringify(body), { status: 200 }) : new Response('busy', { status: 502 });
    }) as unknown as typeof fetch;
    const route: LngLat[] = [START, at(321)];
    const d = await fetchRouteOsmData(route, { fetchImpl, endpoints: ['a', 'b'], sleep: async (ms) => void waits.push(ms) });
    expect(d.signals).toHaveLength(1);
    expect(urls).toEqual(['a', 'b']);
    expect(waits).toEqual([1000]);
    // segunda vez: de la caché, sin red
    const again = await fetchRouteOsmData(route, { fetchImpl, endpoints: ['a', 'b'] });
    expect(again).toEqual(d);
    expect(urls).toHaveLength(2);
  });

  test('todos caídos: error tras 2 vueltas', async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return new Response('busy', { status: 504 });
    }) as unknown as typeof fetch;
    await expect(
      fetchRouteOsmData([START, at(777)], { fetchImpl, endpoints: ['a', 'b'], sleep: async () => {} }),
    ).rejects.toThrow('504');
    expect(n).toBe(4);
  });

  test('hash estable', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });
});
