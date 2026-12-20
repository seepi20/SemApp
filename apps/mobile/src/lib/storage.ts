/**
 * Almacenamiento clave-valor muy pequeño (ajustes).
 * Web: localStorage. Nativo: de momento en memoria; en la migración a
 * iOS/Android se cambia por MMKV sin tocar a quien lo usa.
 */
const memory = new Map<string, string>();

function hasLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export const storage = {
  get(key: string): string | null {
    if (hasLocalStorage()) return window.localStorage.getItem(key);
    return memory.get(key) ?? null;
  },
  set(key: string, value: string): void {
    if (hasLocalStorage()) window.localStorage.setItem(key, value);
    else memory.set(key, value);
  },
  remove(key: string): void {
    if (hasLocalStorage()) window.localStorage.removeItem(key);
    else memory.delete(key);
  },
};
