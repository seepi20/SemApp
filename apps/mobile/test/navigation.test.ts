import { createReverseGeocoder, formatReverse, Throttle } from '../src/features/geocoding/nominatim';
import { parsePhoton } from '../src/features/geocoding/photon';
import { NavTracker, phraseFor, speakDistance } from '../src/features/navigation/tracker';
import { buildDemoRoute, parseOrsGeoJson, OrsRoutingProvider, RoutingError, type Route } from '../src/features/routing';
import { destination, makeRouteLine, pointAtDistance, type LngLat } from '../src/lib/geo';

const SOL: LngLat = [-3.7038, 40.4168];

/** Ruta en L: 600 m al este, gira a la izquierda, 400 m al norte. */
function lRoute() {
  const corner = destination(SOL, 90, 600);
  const end = destination(corner, 0, 400);
  return buildDemoRoute(SOL, end);
}

describe('ruta de demostración', () => {
  test('escalera con giros y llegada', () => {
    const r = buildDemoRoute(SOL, destination(destination(SOL, 90, 600), 0, 400));
    expect(r.provider).toBe('demo');
    expect(r.steps[0].type).toBe('depart');
    expect(r.steps[0].instruction).toBe('Dirígete al este');
    expect(r.steps[1].type).toBe('left');
    expect(r.steps[2].type).toBe('right');
    expect(r.steps[r.steps.length - 1].type).toBe('arrive');
    expect(r.distance).toBeCloseTo(1000, -1);
  });

  test('destino justo al norte: sin tramos vacíos', () => {
    const r = buildDemoRoute(SOL, destination(SOL, 0, 500));
    expect(r.geometry.length).toBe(2);
    expect(r.steps.map((s) => s.type)).toEqual(['depart', 'arrive']);
  });
});

describe('OpenRouteService', () => {
  const body = {
    type: 'FeatureCollection',
    features: [
      {
        geometry: { type: 'LineString', coordinates: [[-3.70, 40.41], [-3.69, 40.41], [-3.69, 40.42]] },
        properties: {
          summary: { distance: 1960.5, duration: 240.2 },
          segments: [
            {
              steps: [
                { distance: 850, duration: 100, type: 11, instruction: 'Diríjase al este por Calle de Alcalá', name: 'Calle de Alcalá', way_points: [0, 1] },
                { distance: 1110.5, duration: 140.2, type: 0, instruction: 'Gire a la izquierda por Paseo del Prado', name: 'Paseo del Prado', way_points: [1, 2] },
                { distance: 0, duration: 0, type: 10, instruction: 'Llegada a destino', name: '-', way_points: [2, 2] },
              ],
            },
          ],
        },
      },
    ],
  };

  test('parsea geometría, resumen y pasos', () => {
    const r = parseOrsGeoJson(body);
    expect(r.geometry).toHaveLength(3);
    expect(r.distance).toBe(1960.5);
    expect(r.duration).toBe(240.2);
    expect(r.steps.map((s) => s.type)).toEqual(['depart', 'left', 'arrive']);
    expect(r.steps[1].startIndex).toBe(1);
    expect(r.steps[2].name).toBe('');
  });

  test('respuesta sin ruta = error con mensaje en español', () => {
    expect(() => parseOrsGeoJson({ features: [] })).toThrow(RoutingError);
  });

  test('el proveedor llama al proxy solo con las coordenadas', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new OrsRoutingProvider('https://proxy.example/', fake);
    const r = await p.route({ origin: [-3.70, 40.41], destination: [-3.69, 40.42] });
    expect(r.steps).toHaveLength(3);
    expect(calls[0].url).toBe('https://proxy.example/route');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ coordinates: [[-3.70, 40.41], [-3.69, 40.42]] });
  });

  test('429 del proxy → aviso de demasiadas peticiones', async () => {
    const fake = (async () => new Response('{}', { status: 429 })) as unknown as typeof fetch;
    const p = new OrsRoutingProvider('https://proxy.example', fake);
    await expect(p.route({ origin: SOL, destination: SOL })).rejects.toMatchObject({ status: 429 });
  });
});

describe('frases de voz', () => {
  test('distancias habladas', () => {
    expect(speakDistance(183)).toBe('200 metros');
    expect(speakDistance(42)).toBe('40 metros');
    expect(speakDistance(1000)).toBe('1 kilómetro');
    expect(speakDistance(1530)).toBe('1,5 kilómetros');
  });

  test('aviso previo y aviso en el momento', () => {
    const step = { type: 'left' as const, instruction: 'Gire a la izquierda por Calle Mayor', name: '', distance: 0, duration: 0, startIndex: 0 };
    expect(phraseFor(step, 'near', 160)).toBe('En 150 metros, gire a la izquierda por Calle Mayor');
    expect(phraseFor(step, 'now', 30)).toBe('Gire a la izquierda por Calle Mayor');
  });
});

describe('seguimiento giro a giro', () => {
  /** Recorre la ruta a velocidad constante (1 lectura/s), opcionalmente desplazado. */
  function drive(route: Route, speed: number, offsetFn?: (d: number) => number) {
    const tracker = new NavTracker(route);
    const line = makeRouteLine(route.geometry);
    const out = [];
    for (let t = 0, d = 0; d <= line.length + speed; t += 1000, d += speed) {
      let p = pointAtDistance(line, d).point;
      const off = offsetFn?.(d) ?? 0;
      if (off) p = destination(p, 180, off);
      out.push(tracker.update({ coord: p, accuracy: 5, speed, t }));
    }
    return out;
  }

  test('avisa del giro antes y en el momento, una sola vez cada uno, y llega', () => {
    // 1200 m al este y 400 al norte: el giro queda en el metro 600.
    const long = buildDemoRoute(SOL, destination(destination(SOL, 90, 1200), 0, 400));
    const snaps = drive(long, 12); // ~43 km/h
    const phrases = snaps.map((s) => s.announce).filter(Boolean);
    expect(phrases[0]).toBe('En 400 metros, gira a la izquierda');
    expect(phrases[1]).toBe('En 150 metros, gira a la izquierda');
    expect(phrases).toContain('Gira a la izquierda');
    expect(phrases.filter((p) => p === 'Gira a la izquierda')).toHaveLength(1);
    expect(phrases[phrases.length - 1]).toBe('Has llegado a tu destino');
    expect(snaps.some((s) => s.offRoute)).toBe(false);
    expect(snaps[snaps.length - 1].arrived).toBe(true);
  });

  test('distancia a la maniobra por la ruta y tiempo restante', () => {
    const route = lRoute();
    const tracker = new NavTracker(route);
    const s = tracker.update({ coord: destination(SOL, 90, 100), accuracy: 5, speed: 10, t: 0 });
    expect(s.nextStep).toBe(1);
    expect(s.distanceToManeuver).toBeCloseTo(200, 0); // giro en el metro 300 (mitad del tramo este)
    expect(s.remaining).toBeCloseTo(900, -1);
    expect(s.remainingTime).toBeCloseTo(route.duration * 0.9, -1);
  });

  test('salirse de la ruta: recalcular solo si es sostenido', () => {
    // A partir del metro 200 se separa 120 m de la ruta.
    const snaps = drive(lRoute(), 12, (d) => (d > 200 ? 120 : 0));
    const firstOff = snaps.findIndex((s) => s.offRoute);
    expect(firstOff).toBeGreaterThan(0);
    // Primera lectura fuera en el metro ~204 (índice 17): 3 lecturas y ≥ 4 s después.
    expect(firstOff).toBeGreaterThanOrEqual(17 + 4);
  });

  test('un salto puntual del GPS no dispara el recálculo', () => {
    const snaps = drive(lRoute(), 12, (d) => (d > 200 && d < 230 ? 150 : 0));
    expect(snaps.some((s) => s.offRoute)).toBe(false);
  });
});

describe('Photon', () => {
  test('lista sin duplicados y con contexto', () => {
    const places = parsePhoton({
      features: [
        { geometry: { coordinates: [-3.6921, 40.4138] }, properties: { osm_type: 'W', osm_id: 1, name: 'Museo del Prado', street: 'Paseo del Prado', city: 'Madrid', state: 'Comunidad de Madrid' } },
        { geometry: { coordinates: [-3.6921, 40.4138] }, properties: { osm_type: 'W', osm_id: 1, name: 'Museo del Prado', city: 'Madrid' } },
        { geometry: { coordinates: [-3.70, 40.42] }, properties: { osm_type: 'N', osm_id: 2, street: 'Calle de Alcalá', housenumber: '42', city: 'Madrid' } },
        { geometry: { coordinates: [999, 0] }, properties: { name: 'Malo' } },
      ],
    });
    expect(places).toHaveLength(2);
    expect(places[0]).toMatchObject({ name: 'Museo del Prado', detail: 'Paseo del Prado, Madrid, Comunidad de Madrid', coord: [-3.6921, 40.4138] });
    expect(places[1].name).toBe('Calle de Alcalá 42');
  });
});

describe('Nominatim (política de uso)', () => {
  test('formato corto', () => {
    expect(formatReverse({ address: { road: 'Calle de Alcalá', house_number: '42', city: 'Madrid' } })).toBe('Calle de Alcalá 42, Madrid');
    expect(formatReverse({ display_name: 'Algo, Otro, Madrid, España' })).toBe('Algo, Otro');
  });

  test('máximo 1 petición por segundo, en serie', async () => {
    let now = 0;
    const starts: number[] = [];
    const throttle = new Throttle(1100, () => now, async (ms) => {
      now += ms;
    });
    await Promise.all([1, 2, 3].map(() => throttle.run(async () => starts.push(now))));
    expect(starts).toEqual([0, 1100, 2200]);
  });

  test('caché: la misma posición no se pide dos veces', async () => {
    let calls = 0;
    const fake = (async () => {
      calls++;
      return new Response(JSON.stringify({ address: { road: 'Calle Mayor', city: 'Madrid' } }), { status: 200 });
    }) as unknown as typeof fetch;
    const rev = createReverseGeocoder(fake, new Throttle(0));
    const p: LngLat = [-3.71, 40.415];
    const [a, b] = await Promise.all([rev(p), rev(p)]);
    expect(a).toBe('Calle Mayor, Madrid');
    expect(b).toBe(a);
    expect(await rev([-3.710001, 40.415001])).toBe(a); // misma celda de ~11 m
    expect(calls).toBe(1);
  });
});

describe('ruta grabada de Málaga', () => {
  test('origen y destino cerca de la Alameda → ruta real por OSM', () => {
    const { recordedRoute } = jest.requireActual('../src/features/routing/demo') as typeof import('../src/features/routing/demo');
    const r = recordedRoute([-4.4129, 36.7206], [-4.4262, 36.7167]);
    expect(r).not.toBeNull();
    expect(r!.geometry.length).toBeGreaterThan(50);
    expect(r!.distance).toBeGreaterThan(1200);
    expect(r!.steps[0].instruction).toBe('Sigue por Alameda Principal');
    expect(recordedRoute([-3.7, 40.4], [-4.4262, 36.7167])).toBeNull();
  });
});
