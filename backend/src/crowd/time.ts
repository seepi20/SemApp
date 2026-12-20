/**
 * Franjas horarias para el estimador colaborativo. Los planes de los semáforos
 * cambian por hora del día y por día de la semana, así que cada aproximación
 * tiene un modelo por franja: (día de la semana × hora local).
 */

export interface Slot {
  /** 0 = domingo … 6 = sábado (hora local de la ciudad). */
  dow: number;
  hour: number;
  /** Clave exacta: "d3h08" (miércoles 08:00-09:00). */
  key: string;
  /** Clave de respaldo por tipo de día: "lab-h08", "sab-h08", "dom-h08". */
  dayTypeKey: string;
  /** Inicio de esa hora local en ms epoch: referencia del desfase. */
  start: number;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, f);
  }
  return f;
}

export function dayType(dow: number): 'lab' | 'sab' | 'dom' {
  return dow === 0 ? 'dom' : dow === 6 ? 'sab' : 'lab';
}

export function slotOf(t: number, tz: string): Slot {
  const parts = fmt(tz).formatToParts(new Date(t));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const dow = WEEKDAY[get('weekday')] ?? 0;
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const second = Number(get('second'));
  const hh = String(hour).padStart(2, '0');
  const ms = ((t % 1000) + 1000) % 1000;
  return {
    dow,
    hour,
    key: `d${dow}h${hh}`,
    dayTypeKey: `${dayType(dow)}-h${hh}`,
    start: t - (minute * 60 + second) * 1000 - ms,
  };
}
