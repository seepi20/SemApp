import { describe, expect, it } from 'vitest';
import { ClockSync, computeSample, matchApproach, headingDiff, approachIdOf, distanceMeters } from '../src';

describe('sincronización de reloj', () => {
  it('calcula el desfase con red simétrica', () => {
    // El servidor va 5 s por delante; 100 ms de ida y 100 de vuelta.
    const t0 = 1000;
    const t1 = t0 + 100 + 5000;
    const t2 = t1 + 2;
    const t3 = t2 - 5000 + 100;
    const s = computeSample(t0, t1, t2, t3);
    expect(s.offset).toBe(5000);
    expect(s.rtt).toBe(200);
  });

  it('el reloj del móvil atrasado: now() da la hora del servidor', () => {
    const c = new ClockSync();
    expect(c.synced).toBe(false);
    expect(c.now(1000)).toBe(1000);
    c.add(1000, 1000 - 3000 + 50, 1000 - 3000 + 51, 1101); // servidor 3 s por detrás
    expect(c.offset).toBeCloseTo(-3000, 0);
    expect(c.now(10_000)).toBeCloseTo(7000, 0);
  });

  it('se queda con la muestra de menor ida y vuelta', () => {
    const c = new ClockSync();
    c.add(0, 1000 + 400, 1000 + 400, 1000); // rtt 1000 → offset 900, peor muestra
    c.add(2000, 2000 + 1000 + 20, 2000 + 1000 + 20, 2040); // rtt 40, offset 1000
    expect(c.rtt).toBe(40);
    expect(c.offset).toBe(1000);
  });

  it('descarta muestras absurdas y guarda solo las últimas N', () => {
    const c = new ClockSync(3, 5000);
    expect(c.add(0, 0, 0, 9000)).toBe(false); // rtt > 5 s
    expect(c.add(10, 5, 5, 5)).toBe(false); // t3 < t0
    expect(c.add(Number.NaN, 0, 0, 1)).toBe(false);
    for (let i = 0; i < 5; i++) c.add(i * 100, i * 100 + 500 + 10, i * 100 + 500 + 10, i * 100 + 20);
    expect(c.synced).toBe(true);
    expect(c.offset).toBe(500);
    c.reset();
    expect(c.synced).toBe(false);
  });
});

describe('aproximaciones', () => {
  it('diferencia de rumbos dando la vuelta a 360', () => {
    expect(headingDiff(350, 10)).toBe(20);
    expect(headingDiff(90, 270)).toBe(180);
  });

  it('asocia el rumbo a la aproximación por la que llega el usuario', () => {
    const known = [0, 90, 180];
    expect(matchApproach(known, 100)).toBe(1);
    expect(matchApproach(known, 355)).toBe(0);
    expect(matchApproach(known, 182)).toBe(2);
    // por el oeste (270) es otra aproximación: no se mezcla con la del este (90)
    expect(matchApproach(known, 270)).toBe(-1);
    expect(matchApproach([], 0)).toBe(-1);
  });

  it('id estable', () => {
    expect(approachIdOf('123', 359.7)).toBe('123@0');
    expect(approachIdOf('123', -90)).toBe('123@270');
  });

  it('distancia en metros', () => {
    expect(distanceMeters({ lat: 36.72, lon: -4.42 }, { lat: 36.73, lon: -4.42 })).toBeCloseTo(1112, -1);
  });
});

describe('sincronización de reloj: casos de red real (Fase 8)', () => {
  it('red asimétrica: el error del desfase nunca pasa de la mitad de la ida y vuelta', () => {
    // Servidor 2 s por delante; 30 ms de ida y 170 de vuelta (subida rápida, bajada lenta).
    const t0 = 0;
    const t1 = 30 + 2000;
    const t2 = t1 + 5;
    const t3 = t2 - 2000 + 170;
    const s = computeSample(t0, t1, t2, t3);
    expect(s.rtt).toBe(200);
    expect(Math.abs(s.offset - 2000)).toBeLessThanOrEqual(s.rtt / 2);
  });

  it('lo que tarda el servidor en responder no cuenta como red', () => {
    const s = computeSample(0, 50, 550, 600); // 500 ms dentro del servidor
    expect(s.rtt).toBe(100);
    expect(s.offset).toBe(0);
  });

  it('con red móvil irregular (20-270 ms cada sentido), 8 pings dejan el error por debajo de 0,1 s', () => {
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const TRUE_OFFSET = -1234; // el móvil va adelantado
    const c = new ClockSync(8);
    let local = 10_000;
    for (let i = 0; i < 8; i++) {
      const up = 20 + rand() * 250;
      const down = 20 + rand() * 250;
      const t0 = local;
      const t1 = t0 + up + TRUE_OFFSET;
      const t2 = t1 + 1;
      const t3 = t2 - TRUE_OFFSET + down;
      c.add(t0, t1, t2, t3);
      local += 1000;
    }
    expect(Math.abs(c.offset - TRUE_OFFSET)).toBeLessThanOrEqual((c.rtt ?? 0) / 2);
    expect(Math.abs(c.offset - TRUE_OFFSET)).toBeLessThan(100); // la cuenta atrás va en segundos
  });

  it('un cambio de hora del móvil se corrige en cuanto entran 8 muestras nuevas', () => {
    const c = new ClockSync(8);
    for (let i = 0; i < 8; i++) c.add(i * 1000, i * 1000 + 10, i * 1000 + 10, i * 1000 + 20); // offset 0
    expect(c.offset).toBe(0);
    // El usuario adelanta el reloj del móvil 1 h: ahora el servidor va 1 h "por detrás".
    const H = 3_600_000;
    for (let i = 8; i < 16; i++) c.add(i * 1000 + H, i * 1000 + 10, i * 1000 + 10, i * 1000 + H + 30);
    expect(c.offset).toBeCloseTo(-H - 5, 0);
  });
});
