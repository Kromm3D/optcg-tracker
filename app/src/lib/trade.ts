// Trade binder. The tradeable quantity for a card is normally derived:
//   max(0, ownedCopies - playsetSize)
// i.e. anything beyond your playset overflows here automatically. Users can
// override that per card (mark fewer/more copies as available for trade).
// Only the overrides are persisted; the derived amount is computed at read.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as account from './accountData';
import { mirrorDisk } from './tabSync';
import { getOwnedFor } from './ownedAggregate';
import { getSettings } from './settings';

const STORAGE_KEY = account.DATA_KEYS.trade;

/** Per-card manual override of tradeable copies (code → qty). */
type OverrideMap = Record<string, number>;

let cache: OverrideMap | null = null;
const listeners = new Set<() => void>();

// Web: otra pestaña puede haber escrito (lib/tabSync.ts).
const mirror = mirrorDisk<OverrideMap>(STORAGE_KEY, () => cache, (next) => (cache = next));
function refresh(): void {
  if (account.diskIsMine()) mirror.pull(false);
}
mirror.listen(() => {
  refresh();
  listeners.forEach((l) => l());
});

async function read(): Promise<OverrideMap> {
  await account.followOtherTabs();
  refresh();
  if (cache) return cache;
  try {
    await account.ready();
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    mirror.saw(raw);
    cache = raw ? (JSON.parse(raw) as OverrideMap) : {};
  } catch (e) {
    console.warn('[trade] error leyendo storage:', e);
    cache = {};
  }
  return cache;
}

async function write(map: OverrideMap): Promise<void> {
  cache = map;
  try {
    await account.whenWritable();
    if (!account.changedElsewhere()) {
      const raw = JSON.stringify(cache);
      await AsyncStorage.setItem(STORAGE_KEY, raw);
      mirror.saw(raw);
    }
  } catch (e) {
    console.warn('[trade] error escribiendo storage:', e);
  }
  listeners.forEach((l) => l());
}

/** Default tradeable amount from the playset overflow rule. */
export function defaultTradeQty(code: string): number {
  return Math.max(0, getOwnedFor(code) - getSettings().playsetSize);
}

/** Tradeable copies of a card: manual override if set, else playset overflow. */
export function getTradeQty(code: string): number {
  const override = cache?.[code];
  return override !== undefined ? override : defaultTradeQty(code);
}

/** Set a manual override; pass null to clear it and fall back to the default. */
export async function setTradeOverride(code: string, qty: number | null): Promise<void> {
  const map = { ...(await read()) };
  if (qty === null) delete map[code];
  else map[code] = Math.max(0, Math.floor(qty));
  await write(map);
}

export function getOverrides(): OverrideMap {
  return cache ?? {};
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Para el cambio de cuenta (lib/accountSwap.ts). */
export const load = read;
export function exchangeCache(next: OverrideMap): OverrideMap {
  const previous = cache ?? {};
  cache = next;
  listeners.forEach((l) => l());
  return previous;
}
account.onAccountChanged((disk) => void exchangeCache(JSON.parse(disk(STORAGE_KEY) ?? '{}')));

// Hidratacion inicial
read();
