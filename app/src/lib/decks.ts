// Deck management: create / edit / delete named OPTCG decks.
// Each deck stores a list of { code, qty } slots (max 50 cards per OPTCG rules).
// Persisted as JSON in AsyncStorage under 'optcg.decks.v3'.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { notifyLocalChange } from './syncBus';
import * as account from './accountData';
import { mirrorDisk } from './tabSync';
import type { SyncMark } from './syncMerge';

const STORAGE_KEY = account.DATA_KEYS.decks;
/** v2 = igual shape que v3, pero sin lápidas (borrar era borrar de verdad). */
const LEGACY_KEY_V2 = 'optcg.decks.v2';
const LEGACY_KEY = 'optcg.decks.v1';

/** Cuánto se conserva la lápida de un deck borrado. Ver TOMBSTONE_TTL_MS en
 *  lib/collection.ts — mismo razonamiento (B-17 y B-19). */
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export interface DeckCard {
  /** Base card code (e.g. "OP01-001"). */
  code: string;
  /** Copies required in this deck (typically 1–4). */
  qty: number;
}

export interface Deck {
  id: string;
  name: string;
  /** Leader code (first card, 1 copy). */
  leaderId?: string;
  cards: DeckCard[];
  createdAt: number;
  /** Timestamp (ms) of the last change. Used by cloud sync. */
  updatedAt?: number;
  /** true = lápida (borrado localmente, pendiente de propagar). Ver B-19. */
  deleted?: boolean;
  /** Última versión que se sabe que está en el servidor. Ver lib/syncMerge.ts. */
  synced?: SyncMark;
  /** Archivado: fuera de la lista activa y del tope de premium, nunca se borra.
   *  Solo local (no hay columna en el servidor). */
  archived?: boolean;
}

type DeckMap = Record<string, Deck>;

/** ¿Es una lápida (deck borrado) en vez de un deck real? */
function isTombstone(d: Deck): boolean {
  return d.deleted === true;
}

function liveOnly(map: DeckMap): DeckMap {
  const out: DeckMap = {};
  for (const k of Object.keys(map)) if (!isTombstone(map[k])) out[k] = map[k];
  return out;
}

/** Descarta las lápidas ya caducadas (ver TOMBSTONE_TTL_MS). */
function pruneTombstones(map: DeckMap): DeckMap {
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  const out: DeckMap = {};
  for (const k of Object.keys(map)) {
    const d = map[k];
    if (isTombstone(d) && (d.updatedAt ?? 0) < cutoff) continue;
    out[k] = d;
  }
  return out;
}

/** Caché completa **incluyendo lápidas**: persistida y consumida por la sync. */
let cache: DeckMap | null = null;
let pendingRead: Promise<DeckMap> | null = null;
/** Vista sin lápidas, recalculada en cada escritura. */
let live: DeckMap = {};
const listeners = new Set<() => void>();
const mirror = mirrorDisk<DeckMap>(STORAGE_KEY, () => cache, exchangeCache);

/** Trae lo de otras pestañas, si el disco es de la misma cuenta. */
function refresh(): void {
  if (account.diskIsMine()) mirror.pull(false);
}
mirror.listen(refresh);

// Migración v1 → v2: añade `updatedAt` (sellado a 0 = legacy) para la sync.
// Migración v2 → v3: añade lápidas — un registro v2 no tiene ninguna, se lee
// tal cual. Se bumpea la clave para que una app v2 no interprete una lápida
// como un deck de verdad.
async function loadRaw(): Promise<DeckMap> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  mirror.saw(raw);
  if (raw) return pruneTombstones(JSON.parse(raw) as DeckMap);
  const legacy = (await AsyncStorage.getItem(LEGACY_KEY_V2)) ?? (await AsyncStorage.getItem(LEGACY_KEY));
  if (legacy) {
    const map = JSON.parse(legacy) as DeckMap;
    for (const k of Object.keys(map)) if (map[k].updatedAt == null) map[k].updatedAt = 0;
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    return map;
  }
  return {};
}

async function read(): Promise<DeckMap> {
  await account.followOtherTabs();
  refresh();
  if (cache) return cache;
  // Una sola lectura en vuelo: si dos arrancan a la vez, la segunda pisaría con
  // datos viejos lo que se hubiera escrito entre medias.
  pendingRead ??= account
    .ready()
    .then(loadRaw)
    .catch((e) => {
      console.warn('[decks] read error:', e);
      return {} as DeckMap;
    })
    .then((map) => {
      pendingRead = null;
      cache = map;
      live = liveOnly(map);
      return map;
    });
  return pendingRead;
}

async function write(map: DeckMap, emit = true): Promise<void> {
  cache = map;
  live = liveOnly(map);
  try {
    await account.whenWritable();
    // `cache` y no `map`: tras un cambio de cuenta, `map` sería de la anterior.
    if (!account.changedElsewhere()) {
      if (account.diskIsMine()) mirror.pull(true);
      const raw = JSON.stringify(cache);
      await AsyncStorage.setItem(STORAGE_KEY, raw);
      mirror.saw(raw);
    }
  } catch (e) {
    console.warn('[decks] write error:', e);
  }
  listeners.forEach((l) => l());
  if (emit) notifyLocalChange('decks');
}

/** Snapshot síncrono de los decks vivos (para la UI). [] si la caché no está lista. */
export function getCachedDecks(): Deck[] {
  return cache ? Object.values(live) : [];
}

/** Pone los datos de otra cuenta en memoria y devuelve los que había. No
 *  escribe en disco: de eso se encarga lib/accountSwap.ts. */
export function exchangeCache(next: DeckMap): DeckMap {
  const previous = cache ?? {};
  cache = next;
  live = liveOnly(next);
  listeners.forEach((l) => l());
  return previous;
}

account.onAccountChanged((disk) => {
  mirror.saw(disk(STORAGE_KEY));
  exchangeCache(JSON.parse(disk(STORAGE_KEY) ?? '{}'));
});

/**
 * Todo, **incluyendo lápidas**, esperando a la lectura del disco. Sólo para
 * lib/sync.ts: sin la espera, un reconcile al arrancar veía "vacío", pisaba lo
 * local con el servidor y resucitaba lo borrado (B-19).
 */
export async function loadForSync(): Promise<Deck[]> {
  return Object.values(await read());
}

/** La sync anota qué versiones están ya en el servidor. No toca ediciones
 *  hechas mientras se subían ni re-emite al bus. */
export async function markSynced(ids: Map<string, number>, user: string): Promise<void> {
  const map = { ...(await read()) };
  for (const [id, at] of ids) if (map[id]) map[id] = { ...map[id], synced: { user, at } };
  await write(map, false);
}

/** Reemplaza todos los decks (usado por la sync, incluye lápidas). No re-emite al bus. */
export async function replaceAllFromSync(decks: Deck[]): Promise<void> {
  const map: DeckMap = {};
  // Una versión llegada del servidor no trae `archived`: se conserva el local.
  for (const d of decks) {
    const archived = d.archived ?? cache?.[d.id]?.archived;
    map[d.id] = archived === undefined || isTombstone(d) ? d : { ...d, archived };
  }
  await write(map, false);
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function listDecks(): Promise<Deck[]> {
  await read();
  return Object.values(live).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getDeck(id: string): Promise<Deck | null> {
  const map = await read();
  const d = map[id];
  return d && !isTombstone(d) ? d : null;
}

export async function createDeck(name: string): Promise<Deck> {
  const map = { ...(await read()) };
  const now = Date.now();
  const deck: Deck = {
    id: `deck_${now}_${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || 'New Deck',
    cards: [],
    createdAt: now,
    updatedAt: now,
  };
  map[deck.id] = deck;
  await write(map);
  return deck;
}

export async function renameDeck(id: string, name: string): Promise<void> {
  const map = { ...(await read()) };
  if (!map[id] || isTombstone(map[id])) return;
  map[id] = { ...map[id], name: name.trim(), updatedAt: Date.now() };
  await write(map);
}

/** Borra un deck localmente. Deja una lápida (B-19) en vez de borrar de
 *  verdad, para que la sync no lo resucite al ver la fila del servidor. */
export async function deleteDeck(id: string): Promise<void> {
  const map = { ...(await read()) };
  if (!map[id]) return;
  map[id] = { id, name: '', cards: [], createdAt: map[id].createdAt, updatedAt: Date.now(), deleted: true, synced: map[id].synced };
  await write(map);
}

/** Archiva o restaura un mazo. No toca `updatedAt`: es un cambio solo local y
 *  no debe ganar a un borrado o una edición hechos en otro dispositivo. */
export async function archiveDeck(id: string, archived: boolean): Promise<void> {
  const map = { ...(await read()) };
  if (!map[id] || isTombstone(map[id])) return;
  map[id] = { ...map[id], archived };
  await write(map);
}

export async function setDeckCard(
  deckId: string,
  code: string,
  qty: number
): Promise<void> {
  const map = { ...(await read()) };
  if (!map[deckId] || isTombstone(map[deckId])) return;
  const cards = map[deckId].cards.filter((c) => c.code !== code);
  if (qty > 0) cards.push({ code, qty });
  map[deckId] = { ...map[deckId], cards, updatedAt: Date.now() };
  await write(map);
}

/** Total cards (sum of all qtys) in a deck. */
export function deckTotal(deck: Deck): number {
  return deck.cards.reduce((acc, c) => acc + c.qty, 0);
}
