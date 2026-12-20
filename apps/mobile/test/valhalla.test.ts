import { readFileSync } from 'fs';
import { join } from 'path';
import { Throttle } from '../src/features/geocoding/nominatim';
import { NavTracker, phraseFor } from '../src/features/navigation/tracker';
import {
  decodePolyline6,
  DemoRoutingProvider,
  FallbackRoutingProvider,
  isDemoRoute,
  parseValhalla,
  RoutingError,
  ValhallaRoutingProvider,
  valhallaRequest,
  type Route,
  type RoutingProvider,
} from '../src/features/routing';
import { haversine, type LngLat } from '../src/lib/geo';

/** Respuesta real de valhalla1.openstreetmap.de (Málaga centro, guardada el 2026-12-20). */
const body = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'valhalla-malaga.json'), 'utf8'));

const ORIGIN: LngLat = [-4.4214, 36.7213];
const DEST: LngLat = [-4.428, 36.7177];

describe('decodePolyline6', () => {
  test('decodifica el ejemplo de la documentación de Valhalla/Google con precisión 6', () => {
    // "_p~iF~ps|U_ulLnnqC_mqNvxq`@" con precisión 5 = (38.5,-120.2),(40.7,-120.95),(43.252,-126.453)
    // Con precisión 6 los mismos números salen divididos entre 10.
    const pts = decodePolyline6('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(pts[0][0]).toBeCloseTo(-12.02, 5);
    expect(pts[0][1]).toBeCloseTo(3.85, 5);
    expect(pts[2][0]).toBeCloseTo(-12.6453, 5);
    expect(pts[2][1]).toBeCloseTo(4.3252, 5);
  });
});

describe('parseValhalla (respuesta real guardada)', () => {
  const r = parseValhalla(body);

  test('la geometría sigue calles (muchos puntos) y une origen y destino', () => {
    expect(r.geometry.length).toBeGreaterThan(50);
    // Valhalla engancha el origen a la calle con coches más cercana (aquí, a ~100 m).
    expect(haversine(r.geometry[0], ORIGIN)).toBeLessThan(150);
    expect(haversine(r.geometry[r.geometry.length - 1], DEST)).toBeLessThan(60);
    // La ruta es bastante más larga que la línea recta: va por las calles.
    expect(r.distance).toBeGreaterThan(haversine(ORIGIN, DEST) * 1.3);
  });

  test('resumen en metros y segundos, proveedor valhalla', () => {
    expect(r.distance).toBeCloseTo(1736, 0);
    expect(r.duration).toBeCloseTo(442.455, 2);
    expect(r.provider).toBe('valhalla');
    expect(isDemoRoute(r)).toBe(false);
  });

  test('maniobras traducidas, en español y sin punto final', () => {
    expect(r.steps.map((s) => s.type)).toEqual(['depart', 'right', 'right', 'left', 'left', 'slight-left', 'arrive']);
    expect(r.steps[0].instruction).toBe('Conduzca hacia el oeste por Calle Especería');
    expect(r.steps[0].name).toBe('Calle Especería');
    expect(r.steps[1].name).toBe('');
    expect(r.steps[3].distance).toBeCloseTo(661, 0);
    expect(r.steps.map((s) => s.startIndex)).toEqual([0, 14, 17, 21, 53, 61, 79]);
    for (const s of r.steps) expect(s.startIndex).toBeLessThan(r.geometry.length);
  });

  test('el giro a giro funciona con la ruta de Valhalla', () => {
    expect(phraseFor(r.steps[3], 'near', 150)).toBe('En 150 metros, gire a la izquierda hacia Puente de la Aurora');
    const t = new NavTracker(r, 'metric');
    const p = t.update({ coord: r.geometry[2], accuracy: 5, speed: 8, t: 0 });
    expect(p.offRoute).toBe(false);
    expect(p.nextStep).toBe(1);
  });

  test('rotonda: guarda el número de salida', () => {
    const shape = body.trip.legs[0].shape;
    const rr = parseValhalla({
      trip: {
        legs: [{ shape, maneuvers: [{ type: 1 }, { type: 26, roundabout_exit_count: 2, instruction: 'Entre en la rotonda y tome la 2.ª salida.' }, { type: 4 }] }],
      },
    });
    expect(rr.steps[1]).toMatchObject({ type: 'roundabout', exit: 2, instruction: 'Entre en la rotonda y tome la 2.ª salida' });
  });

  test('respuesta sin ruta = error con mensaje en español', () => {
    expect(() => parseValhalla({ error_code: 442, error: 'No path could be found for input' })).toThrow(RoutingError);
  });
});

describe('valhallaRequest', () => {
  test('coche, español, km; con rumbo al recalcular', () => {
    const q = valhallaRequest({ origin: ORIGIN, destination: DEST, heading: -90 });
    expect(q).toMatchObject({ costing: 'auto', language: 'es-ES', units: 'kilometers' });
    expect((q.locations as Record<string, number>[])[0]).toEqual({ lon: ORIGIN[0], lat: ORIGIN[1], heading: 270, heading_tolerance: 60 });
    expect((q.locations as Record<string, number>[])[1]).toEqual({ lon: DEST[0], lat: DEST[1] });
    const sinRumbo = valhallaRequest({ origin: ORIGIN, destination: DEST, heading: null });
    expect((sinRumbo.locations as Record<string, number>[])[0]).toEqual({ lon: ORIGIN[0], lat: ORIGIN[1] });
  });
});

describe('ValhallaRoutingProvider', () => {
  const immediate = () => new Throttle(1100, () => 0, async () => undefined);

  test('hace POST a /route y devuelve la ruta (sin llamar a la API real)', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new ValhallaRoutingProvider('https://valhalla.ejemplo/', fake, immediate());
    const r = await p.route({ origin: ORIGIN, destination: DEST });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://valhalla.ejemplo/route');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body)).language).toBe('es-ES');
    expect(r.provider).toBe('valhalla');
  });

  test('respeta 1 petición por segundo (espera entre peticiones seguidas)', async () => {
    let now = 0;
    const waits: number[] = [];
    const throttle = new Throttle(1100, () => now, async (ms) => {
      waits.push(ms);
      now += ms;
    });
    const fake = (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const p = new ValhallaRoutingProvider('https://v', fake, throttle);
    await Promise.all([p.route({ origin: ORIGIN, destination: DEST }), p.route({ origin: ORIGIN, destination: DEST })]);
    expect(waits).toEqual([1100]);
  });

  test('HTTP 400 = "no hay ruta"; 429 = demasiadas peticiones', async () => {
    const fake400 = (async () => new Response('{"error_code":442}', { status: 400 })) as unknown as typeof fetch;
    await expect(new ValhallaRoutingProvider('https://v', fake400, immediate()).route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
      status: 400,
      userMessage: 'No se ha encontrado ruta hasta ese destino.',
    });
    const fake429 = (async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    await expect(new ValhallaRoutingProvider('https://v', fake429, immediate()).route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
      status: 429,
    });
  });
});

describe('FallbackRoutingProvider', () => {
  const ok = (id: string): RoutingProvider => ({
    id,
    demo: false,
    route: async () => ({ geometry: [ORIGIN, DEST], distance: 1, duration: 1, steps: [], provider: id }) as Route,
  });
  const failing = (id: string, status?: number): RoutingProvider => ({
    id,
    demo: false,
    route: async () => {
      throw new RoutingError('x', 'El servidor de rutas no responde.', status);
    },
  });

  test('usa el primero que responde (el proxy de ORS es el preferido)', async () => {
    const p = new FallbackRoutingProvider([ok('openrouteservice'), ok('valhalla'), new DemoRoutingProvider()]);
    expect((await p.route({ origin: ORIGIN, destination: DEST })).provider).toBe('openrouteservice');
    expect(p.demo).toBe(false);
  });

  test('si el proxy cae, pasa a Valhalla', async () => {
    const p = new FallbackRoutingProvider([failing('openrouteservice', 502), ok('valhalla'), new DemoRoutingProvider()]);
    expect((await p.route({ origin: ORIGIN, destination: DEST })).provider).toBe('valhalla');
  });

  test('la línea recta solo sale si ningún proveedor real responde', async () => {
    const p = new FallbackRoutingProvider([failing('valhalla'), new DemoRoutingProvider()]);
    const r = await p.route({ origin: ORIGIN, destination: DEST });
    expect(r.provider).toBe('demo');
    expect(isDemoRoute(r)).toBe(true);
  });

  test('"no hay ruta" (400) no cae a la línea recta', async () => {
    const p = new FallbackRoutingProvider([failing('valhalla', 400), new DemoRoutingProvider()]);
    await expect(p.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({ status: 400 });
  });

  test('una cancelación no prueba más proveedores', async () => {
    const abort = new AbortController();
    abort.abort();
    const aborting: RoutingProvider = {
      id: 'a',
      demo: false,
      route: async () => {
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      },
    };
    const spy = jest.fn(ok('b').route);
    const p = new FallbackRoutingProvider([aborting, { id: 'b', demo: false, route: spy }]);
    await expect(p.route({ origin: ORIGIN, destination: DEST }, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(spy).not.toHaveBeenCalled();
  });
});
