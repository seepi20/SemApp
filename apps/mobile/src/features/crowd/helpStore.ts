import { create } from 'zustand';
import type { SignalMarkKind } from '@semapp/shared';
import { storage } from '../../lib/storage';

const KEY = 'semapp.crowd.help.v1';
/** "Ahora no" en la invitación: no se vuelve a ofrecer en una semana. */
export const INVITE_SNOOZE_MS = 7 * 86_400_000;

/**
 * Tarjeta que se enseña con el coche PARADO ante un semáforo sin datos:
 * - 'invite': compartir está apagado → se ofrece activarlo (una vez por semana como mucho);
 * - 'helping': compartir está activado → se dice que se están recogiendo datos y
 *   se puede marcar "apagado" o "no hay semáforo" (y "se ha puesto verde" en modo acompañante).
 */
export interface HelpCard {
  signalId: string;
  mode: 'invite' | 'helping';
  /** Con el simulador: se enseña igual, pero no se envía nada. */
  demo: boolean;
}

interface Saved {
  /** Semáforos sin datos a los que el usuario ha aportado (total, solo en este móvil). */
  totalHelped: number;
  /** "Voy de acompañante": enseña el botón "Se ha puesto verde". Apagado por defecto. */
  copilot: boolean;
  inviteSnoozedUntil: number;
}

interface HelpState extends Saved {
  card: HelpCard | null;
  /** Lo ya marcado en este trayecto, por semáforo. */
  marked: Record<string, SignalMarkKind[]>;
  /** Semáforos sin datos aportados en este trayecto. */
  tripHelped: string[];
  /** Resumen del último trayecto terminado (para enseñarlo al llegar). */
  lastTripHelped: number | null;
  setCard: (c: HelpCard | null) => void;
  setCopilot: (on: boolean) => void;
  snoozeInvite: (now?: number) => void;
}

const DEFAULTS: Saved = { totalHelped: 0, copilot: false, inviteSnoozedUntil: 0 };

function load(): Saved {
  try {
    const v = JSON.parse(storage.get(KEY) ?? 'null') as Partial<Saved> | null;
    if (!v) return DEFAULTS;
    return {
      totalHelped: Number.isInteger(v.totalHelped) && v.totalHelped! >= 0 ? v.totalHelped! : 0,
      copilot: v.copilot === true,
      inviteSnoozedUntil: typeof v.inviteSnoozedUntil === 'number' ? v.inviteSnoozedUntil : 0,
    };
  } catch {
    return DEFAULTS;
  }
}

function save(s: Saved): void {
  storage.set(KEY, JSON.stringify({ totalHelped: s.totalHelped, copilot: s.copilot, inviteSnoozedUntil: s.inviteSnoozedUntil }));
}

export const useCrowdHelp = create<HelpState>((set, get) => ({
  ...DEFAULTS,
  card: null,
  marked: {},
  tripHelped: [],
  lastTripHelped: null,
  setCard: (c) => {
    const cur = get().card;
    if (cur === c || (cur && c && cur.signalId === c.signalId && cur.mode === c.mode && cur.demo === c.demo)) return;
    set({ card: c });
  },
  setCopilot: (on) => {
    set({ copilot: on });
    save(get());
  },
  snoozeInvite: (now = Date.now()) => {
    set({ inviteSnoozedUntil: now + INVITE_SNOOZE_MS, card: null });
    save(get());
  },
}));
useCrowdHelp.setState(load());

/** Anota un aporte de este trayecto (semáforo sin datos observado o marcado). */
export function noteHelped(signalId: string): void {
  const s = useCrowdHelp.getState();
  if (s.tripHelped.includes(signalId)) return;
  useCrowdHelp.setState({ tripHelped: [...s.tripHelped, signalId] });
}

export function noteMarked(signalId: string, kind: SignalMarkKind): void {
  const s = useCrowdHelp.getState();
  const prev = s.marked[signalId] ?? [];
  useCrowdHelp.setState({ marked: { ...s.marked, [signalId]: [...prev, kind] } });
}

/**
 * Fin del trayecto: guarda el resumen y suma al total (solo si era de verdad:
 * con el simulador se enseña el resumen pero no cuenta).
 */
export function closeHelpTrip(real: boolean): void {
  const s = useCrowdHelp.getState();
  const n = s.tripHelped.length;
  const totalHelped = real ? s.totalHelped + n : s.totalHelped;
  useCrowdHelp.setState({ card: null, marked: {}, tripHelped: [], lastTripHelped: n, totalHelped });
  if (real && n) save(useCrowdHelp.getState());
}

/** Nuevo trayecto: se olvida el resumen del anterior. */
export function resetHelpSummary(): void {
  useCrowdHelp.setState({ lastTripHelped: null, card: null, marked: {}, tripHelped: [] });
}
