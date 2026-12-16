import { compressToUTF16, decompressFromUTF16 } from 'lz-string';
import { STATE_VERSION, createInitialState, defaultPricing } from './engine';
import type { GameState } from './types';

// Состояние сжимается lz-string: журнал из тысяч операций занимает в 5–8 раз меньше места.
export const STORAGE_KEY = 'kiosk-to-chain:save';

export function loadGame(): GameState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const json = decompressFromUTF16(raw);
    if (!json) return null;
    const s = JSON.parse(json) as GameState;
    if (s.version !== STATE_VERSION) return null;
    s.dayState.autoOrders ??= 0;
    s.pricing ??= defaultPricing(); // сохранения до появления автоцен
    for (const byP of Object.values(s.dayState.demand ?? {})) for (const d of Object.values(byP)) d.refused ??= 0;
    // Незавершённый день после перезапуска продолжается с того же покупателя
    return s;
  } catch {
    return null;
  }
}

export interface SaveResult {
  ok: boolean;
  bytes: number;
  error?: string;
}

/** Записать уже сжатые данные. */
export function writeSave(data: string): SaveResult {
  try {
    localStorage.setItem(STORAGE_KEY, data);
    return { ok: true, bytes: data.length * 2 };
  } catch (e) {
    return { ok: false, bytes: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Синхронное сохранение (используется при закрытии вкладки и в тестах). */
export function saveGame(s: GameState): SaveResult {
  try {
    const data = compressToUTF16(JSON.stringify(s));
    localStorage.setItem(STORAGE_KEY, data);
    return { ok: true, bytes: data.length * 2 };
  } catch (e) {
    return { ok: false, bytes: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

export function newGame(): GameState {
  return createInitialState(Math.floor(Math.random() * 2 ** 31));
}

export function clearSave() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
