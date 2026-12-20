import {
  angleDiff,
  bearing,
  bboxOf,
  destination,
  distanceAlongRoute,
  haversine,
  isValidLngLat,
  makeRouteLine,
  pointAtDistance,
  projectOnRoute,
  sliceRoute,
  type LngLat,
} from '../src/lib/geo';

const SOL: LngLat = [-3.7038, 40.4168];

describe('geo básico', () => {
  test('haversine: 1° de latitud ≈ 111,2 km', () => {
    expect(haversine([0, 0], [0, 1])).toBeCloseTo(111_195, -1);
  });

  test('haversine: mismo punto = 0', () => {
    expect(haversine(SOL, SOL)).toBe(0);
  });

  test('bearing: norte, este, sur, oeste', () => {
    expect(bearing([0, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(bearing([0, 0], [1, 0])).toBeCloseTo(90, 5);
    expect(bearing([0, 1], [0, 0])).toBeCloseTo(180, 5);
    expect(bearing([1, 0], [0, 0])).toBeCloseTo(270, 5);
  });

  test('destination es la inversa de haversine + bearing', () => {
    const p = destination(SOL, 37, 850);
    expect(haversine(SOL, p)).toBeCloseTo(850, 3);
    expect(bearing(SOL, p)).toBeCloseTo(37, 3);
  });

  test('angleDiff con signo y vuelta por 0/360', () => {
    expect(angleDiff(350, 10)).toBe(20);
    expect(angleDiff(10, 350)).toBe(-20);
    expect(angleDiff(0, 180)).toBe(180);
    expect(angleDiff(90, 0)).toBe(-90);
  });

  test('bboxOf e isValidLngLat', () => {
    expect(bboxOf([[1, 2], [-3, 5], [0, -1]])).toEqual([-3, -1, 1, 5]);
    expect(isValidLngLat([-3.7, 40.4])).toBe(true);
    expect(isValidLngLat([200, 0])).toBe(false);
    expect(isValidLngLat([Number.NaN, 0])).toBe(false);
    expect(isValidLngLat('x')).toBe(false);
  });
});

/** Ruta en "L": 400 m hacia el este y luego 300 m hacia el norte. */
function lRoute() {
  const corner = destination(SOL, 90, 400);
  const end = destination(corner, 0, 300);
  return { line: makeRouteLine([SOL, corner, end]), corner, end };
}

describe('distancia a lo largo de la ruta', () => {
  test('longitud = suma de tramos', () => {
    const { line } = lRoute();
    expect(line.length).toBeCloseTo(700, 0);
    expect(line.cum[1]).toBeCloseTo(400, 0);
  });

  test('una ruta necesita 2 puntos', () => {
    expect(() => makeRouteLine([SOL])).toThrow();
  });

  test('proyección de un punto desplazado a un lado', () => {
    const { line } = lRoute();
    // 150 m al este del inicio y 20 m al sur de la calle.
    const p = destination(destination(SOL, 90, 150), 180, 20);
    const pr = projectOnRoute(line, p);
    expect(pr.segment).toBe(0);
    expect(pr.along).toBeCloseTo(150, 0);
    expect(pr.offset).toBeCloseTo(20, 0);
  });

  test('proyección en el segundo tramo', () => {
    const { line, corner } = lRoute();
    const p = destination(destination(corner, 0, 100), 90, 10);
    const pr = projectOnRoute(line, p);
    expect(pr.segment).toBe(1);
    expect(pr.along).toBeCloseTo(500, 0);
    expect(pr.offset).toBeCloseTo(10, 0);
  });

  test('antes del inicio se recorta a 0 y después del final a la longitud', () => {
    const { line, end } = lRoute();
    expect(projectOnRoute(line, destination(SOL, 270, 50)).along).toBe(0);
    expect(projectOnRoute(line, destination(end, 0, 80)).along).toBeCloseTo(line.length, 3);
  });

  test('distancia por la ruta es mayor que en línea recta en una L', () => {
    const { line, end } = lRoute();
    const along = distanceAlongRoute(line, SOL, end);
    expect(along).toBeCloseTo(700, 0);
    expect(haversine(SOL, end)).toBeCloseTo(500, 0);
  });

  test('distancia negativa si el destino ha quedado atrás', () => {
    const { line, corner } = lRoute();
    expect(distanceAlongRoute(line, corner, SOL)).toBeCloseTo(-400, 0);
  });

  test('pointAtDistance y vuelta', () => {
    const { line } = lRoute();
    for (const d of [0, 123, 400, 555, 700]) {
      const { point } = pointAtDistance(line, d);
      expect(projectOnRoute(line, point).along).toBeCloseTo(d, 1);
    }
    expect(pointAtDistance(line, -10).point).toEqual(line.points[0]);
  });

  test('sliceRoute: lo que queda por recorrer', () => {
    const { line, end } = lRoute();
    const rest = sliceRoute(line, 200);
    expect(rest.length).toBe(3); // punto de corte, esquina, final
    expect(rest[rest.length - 1]).toEqual(end);
    expect(makeRouteLine(rest).length).toBeCloseTo(500, 0);
  });

  test('con hint no salta a un tramo lejano que pasa cerca (ida y vuelta)', () => {
    // Ida 500 m al este y vuelta por la misma calle, 8 m más al norte.
    const east = destination(SOL, 90, 500);
    const back = destination(east, 0, 8);
    const home = destination(SOL, 0, 8);
    const line = makeRouteLine([SOL, east, back, home]);
    const p = destination(destination(SOL, 90, 250), 0, 5); // más cerca de la vuelta
    expect(projectOnRoute(line, p).segment).toBe(2); // sin hint: la vuelta
    const pr = projectOnRoute(line, p, { hint: 0, aheadMeters: 400 });
    expect(pr.segment).toBe(0); // con hint: sigue en la ida
    expect(pr.along).toBeCloseTo(250, 0);
  });
});
