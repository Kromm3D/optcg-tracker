// wishlists.ts — multi-wishlist management.
// Stored as optcg.wishlists.v2 in AsyncStorage.
// Each wishlist has a name, creation date, and a flat map of
// card+variant entries (code+suffix → WishlistCard).

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Wishlist, WishlistCard } from '../types';
import { notifyLocalChange } from './syncBus';

const STORAGE_KEY = 'optcg.wishlists.v3';
const LEGACY_KEY = 'optcg.wishlists.v2';
// Ancient PRE-multi-wishlist format (see B-06): a single wishlist stored as
// `Record<code, { code, addedAt }>` under this singular key. Orphaned since the
// multi-wishlist rewrite. Migrated once into a default wishlist below.
const ANCIENT_SINGLE_KEY = 'optcg.wishlist.v1';

type WishlistMap = Record<string, Wishlist>;

/** Shape of the ancient single-wishlist entries (B-06). */
type AncientItem = { code: string; addedAt?: number };

let cache: WishlistMap | null = null;
const listeners = new Set<() => void>();

/**
 * Convert the ancient `optcg.wishlist.v1` single-wishlist blob into one default
 * multi-wishlist. Each old item (1 copy, base variant) becomes a WishlistCard.
 * Returns null if there's nothing to migrate.
 */
function migrateAncientSingle(raw: string): WishlistMap | null {
  let old: Record<string, AncientItem>;
  try {
    old = JSON.parse(raw) as Record<string, AncientItem>;
  } catch {
    return null;
  }
  const entries = Object.values(old).filter((it) => it && it.code);
  if (entries.length === 0) return null;
  const cards: Wishlist['cards'] = {};
  for (const it of entries) {
    // Old format had no variant → base ('') and a single needed copy.
    cards[`${it.code}`] = { code: it.code, suffix: '', needed: 1, addedAt: it.addedAt ?? 0 };
  }
  const wl: Wishlist = {
    id: `wl_${Date.now()}`,
    name: 'Wishlist',
    cards,
    createdAt: Date.now(),
    updatedAt: 0, // legacy marker for last-write-wins sync
  };
  return { [wl.id]: wl };
}

// Migration chain: v3 (current) → v2 (multi, +updatedAt) → v1 (ancient single).
async function loadRaw(): Promise<WishlistMap> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (raw) return JSON.parse(raw) as WishlistMap;
  const legacy = await AsyncStorage.getItem(LEGACY_KEY);
  if (legacy) {
    const map = JSON.parse(legacy) as WishlistMap;
    for (const k of Object.keys(map)) if (map[k].updatedAt == null) map[k].updatedAt = 0;
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    return map;
  }
  // B-06: rescue an even older single-wishlist blob if present.
  const ancient = await AsyncStorage.getItem(ANCIENT_SINGLE_KEY);
  if (ancient) {
    const migrated = migrateAncientSingle(ancient);
    if (migrated) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
  }
  return {};
}

async function read(): Promise<WishlistMap> {
  if (cache) return cache;
  try {
    cache = await loadRaw();
  } catch (e) {
    console.warn('[wishlists] read error:', e);
    cache = {};
  }
  return cache;
}

/** Marca de tiempo del último cambio de una wishlist (mutador interno). */
function touch(wl: Wishlist): Wishlist {
  return { ...wl, updatedAt: Date.now() };
}

async function write(map: WishlistMap, emit = true): Promise<void> {
  cache = map;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn('[wishlists] write error:', e);
  }
  listeners.forEach((l) => l());
  if (emit) notifyLocalChange('wishlists');
}

/** Reemplaza todas las wishlists (usado por la sync). No re-emite al bus. */
export async function replaceAllFromSync(wishlists: Wishlist[]): Promise<void> {
  const map: WishlistMap = {};
  for (const wl of wishlists) map[wl.id] = wl;
  await write(map, false);
}

/** Key used for entries inside a wishlist's `cards` map. */
export function wishCardKey(code: string, suffix: string): string {
  return `${code}${suffix}`;
}

// ─── Wishlist CRUD ─────────────────────────────────────────────────────────

export async function listWishlists(): Promise<Wishlist[]> {
  const map = await read();
  return Object.values(map).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getWishlist(id: string): Promise<Wishlist | null> {
  const map = await read();
  return map[id] ?? null;
}

export async function createWishlist(name: string): Promise<Wishlist> {
  const map = { ...(await read()) };
  const now = Date.now();
  const wl: Wishlist = {
    id: `wl_${now}`,
    name: name.trim() || 'Wishlist',
    cards: {},
    createdAt: now,
    updatedAt: now,
  };
  map[wl.id] = wl;
  await write(map);
  return wl;
}

export async function renameWishlist(id: string, name: string): Promise<void> {
  const map = { ...(await read()) };
  if (!map[id]) return;
  map[id] = touch({ ...map[id], name: name.trim() });
  await write(map);
}

export async function deleteWishlist(id: string): Promise<void> {
  const map = { ...(await read()) };
  delete map[id];
  await write(map);
}

/** Remove all cards from a wishlist (keep the wishlist itself). */
export async function wipeWishlist(id: string): Promise<void> {
  const map = { ...(await read()) };
  if (!map[id]) return;
  map[id] = touch({ ...map[id], cards: {} });
  await write(map);
}

// ─── Card operations ───────────────────────────────────────────────────────

/** Add or update a card+variant entry. Default suffix "" = base/non-parallel. */
export async function addCard(
  wishlistId: string,
  code: string,
  suffix: string,
  needed: number,
): Promise<void> {
  const map = { ...(await read()) };
  if (!map[wishlistId]) return;
  const key = wishCardKey(code, suffix);
  const existing = map[wishlistId].cards[key];
  map[wishlistId] = touch({
    ...map[wishlistId],
    cards: {
      ...map[wishlistId].cards,
      [key]: {
        code,
        suffix,
        needed: Math.max(1, needed),
        addedAt: existing?.addedAt ?? Date.now(),
      },
    },
  });
  await write(map);
}

export async function removeCard(wishlistId: string, code: string, suffix: string): Promise<void> {
  const map = { ...(await read()) };
  if (!map[wishlistId]) return;
  const cards = { ...map[wishlistId].cards };
  delete cards[wishCardKey(code, suffix)];
  map[wishlistId] = touch({ ...map[wishlistId], cards });
  await write(map);
}

/** Change the needed count by delta; removes the entry if it drops to ≤ 0. */
export async function adjustNeeded(
  wishlistId: string,
  code: string,
  suffix: string,
  delta: number,
): Promise<void> {
  const map = { ...(await read()) };
  if (!map[wishlistId]) return;
  const key = wishCardKey(code, suffix);
  const current = map[wishlistId].cards[key]?.needed ?? 0;
  const next = current + delta;
  if (next <= 0) {
    const cards = { ...map[wishlistId].cards };
    delete cards[key];
    map[wishlistId] = touch({ ...map[wishlistId], cards });
  } else {
    map[wishlistId] = touch({
      ...map[wishlistId],
      cards: {
        ...map[wishlistId].cards,
        [key]: { ...(map[wishlistId].cards[key] ?? { code, suffix, addedAt: Date.now() }), needed: next },
      },
    });
  }
  await write(map);
}

/** Set needed to an explicit value; removes the entry if ≤ 0. */
export async function setNeeded(
  wishlistId: string,
  code: string,
  suffix: string,
  needed: number,
): Promise<void> {
  if (needed <= 0) {
    await removeCard(wishlistId, code, suffix);
    return;
  }
  await addCard(wishlistId, code, suffix, needed);
}

// ─── Query helpers ─────────────────────────────────────────────────────────

/** Is this base card code present in any wishlist (any variant)? Sync from cache. */
export function isInAnyWishlistSync(code: string): boolean {
  if (!cache) return false;
  for (const wl of Object.values(cache)) {
    for (const key of Object.keys(wl.cards)) {
      if (key === code || key.startsWith(`${code}_`)) return true;
    }
  }
  return false;
}

export async function isInAnyWishlist(code: string): Promise<boolean> {
  await read(); // ensure cache is populated
  return isInAnyWishlistSync(code);
}

/** Return all WishlistCard entries (across all wishlists) for a given card code. */
export function getEntriesForCard(code: string): Array<{ wishlistId: string; entry: WishlistCard }> {
  if (!cache) return [];
  const result: Array<{ wishlistId: string; entry: WishlistCard }> = [];
  for (const wl of Object.values(cache)) {
    for (const [key, entry] of Object.entries(wl.cards)) {
      if (entry.code === code) result.push({ wishlistId: wl.id, entry });
    }
  }
  return result;
}

/** getCachedWishlists — synchronous read from cache for renders. */
export function getCachedWishlists(): Wishlist[] {
  if (!cache) return [];
  return Object.values(cache).sort((a, b) => a.createdAt - b.createdAt);
}

// ─── Pub/sub ───────────────────────────────────────────────────────────────

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Initial hydration
read();
