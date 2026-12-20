import { FIRST_FIX_TIMEOUT_MS, geoErrorText, requestWebLocation, watchWebLocation } from '../src/features/location/webGeo';

const pos = (o: Partial<GeolocationCoordinates> = {}) =>
  ({
    coords: { latitude: 36.72, longitude: -4.42, accuracy: 8, speed: null, heading: null, altitude: null, altitudeAccuracy: null, ...o },
    timestamp: 0,
  }) as unknown as GeolocationPosition;

function fakeGeo(behave: (ok: PositionCallback, err: PositionErrorCallback) => void) {
  const cleared: number[] = [];
  return {
    cleared,
    g: {
      getCurrentPosition: (ok: PositionCallback, err?: PositionErrorCallback | null) => behave(ok, err!),
      watchPosition: (ok: PositionCallback, err?: PositionErrorCallback | null) => {
        behave(ok, err!);
        return 7;
      },
      clearWatch: (id: number) => cleared.push(id),
    },
  };
}
const err = (code: number) => ({ code, message: 'x' }) as GeolocationPositionError;

describe('ubicación web (sin expo-location)', () => {
  it('permiso concedido: devuelve la primera posición (sin velocidad ni rumbo inventados)', async () => {
    const { g } = fakeGeo((ok) => ok(pos({ speed: -1, heading: NaN })));
    expect(await requestWebLocation(g)).toEqual({
      result: 'granted',
      position: { lat: 36.72, lon: -4.42, accuracy: 8, speed: null, heading: null },
      error: null,
    });
  });

  it('rechazado → denied; sin señal o timeout → concedido pero sin posición', async () => {
    expect(await requestWebLocation(fakeGeo((_, e) => e(err(1))).g)).toEqual({ result: 'denied' });
    expect(await requestWebLocation(fakeGeo((_, e) => e(err(2))).g)).toEqual({ result: 'granted', position: null, error: 'unavailable' });
    expect(await requestWebLocation(fakeGeo((_, e) => e(err(3))).g)).toEqual({ result: 'granted', position: null, error: 'timeout' });
  });

  it('sin geolocalización en el navegador → unsupported', async () => {
    expect(await requestWebLocation(null)).toEqual({ result: 'unsupported' });
    const thrower = { ...fakeGeo(() => {}).g, getCurrentPosition: () => { throw new Error('inseguro'); } };
    expect(await requestWebLocation(thrower)).toEqual({ result: 'unsupported' });
  });

  it('si el navegador no contesta nunca, no se queda colgado', async () => {
    jest.useFakeTimers();
    try {
      const p = requestWebLocation(fakeGeo(() => {}).g);
      jest.advanceTimersByTime(FIRST_FIX_TIMEOUT_MS + 2000);
      expect(await p).toEqual({ result: 'granted', position: null, error: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('watch: avisa de posiciones y de errores, y se puede parar', () => {
    const got: string[] = [];
    const a = fakeGeo((ok) => ok(pos({ speed: 12, heading: 90 })));
    const stop = watchWebLocation((p) => got.push(`${p.speed}/${p.heading}`), (k) => got.push(k), true, a.g);
    stop();
    expect(a.cleared).toEqual([7]);
    watchWebLocation(() => {}, (k) => got.push(k), true, fakeGeo((_, e) => e(err(1))).g);
    watchWebLocation(() => {}, (k) => got.push(k), true, null);
    expect(got).toEqual(['12/90', 'denied', 'unsupported']);
    expect(geoErrorText('denied')).toBe('Sin permiso de ubicación');
  });
});
