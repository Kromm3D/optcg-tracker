// Configuración del entrenador de mulligan, por mazo: qué cartas son clave,
// cómo de bueno es cada emparejamiento y con qué ajustes se entrenó por última
// vez. Persistido en AsyncStorage bajo 'optcg.mulligan.v1'.
//
// Vive **fuera de `Deck`** a propósito: la forma de Deck la sincroniza
// lib/sync con Supabase, y meterle campos nuevos obligaría a migrar tabla,
// tipos y LWW por algo que sólo es material de entrenamiento local. Si algún
// día se quiere sincronizar, se añade un dominio propio al syncBus.
//
// Por lo mismo, aquí NO se llama a notifyLocalChange(): estos datos no viajan
// a la nube todavía, y emitir al bus haría que la sync intentara subir un
// dominio que el servidor no conoce.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Matchup, MulliganSet, TurnOrder } from './mulligan';
import { MAX_SETS } from './mulligan';

const STORAGE_KEY = 'optcg.mulligan.v1';

/** Tope de cartas marcables como clave.
 *
 *  No es un límite técnico: es el framework. La nota del Vault dice que las
 *  reps contra un matchup revelan **2–4** cartas que deciden la partida. Si
 *  puedes marcar veinte, todas las manos tienen "una key card" y el factor deja
 *  de medir nada. */
export const MAX_KEY_CARDS = 4;

export interface DeckMulliganConfig {
  /** Códigos base marcados como clave para este mazo. Máx. MAX_KEY_CARDS. */
  keyCards: string[];
  /** Valoración del emparejamiento por código de líder rival. La marca el
   *  usuario: no tenemos winrates y la nota dice que el matchup se conoce por
   *  repeticiones. */
  matchups: Record<string, Matchup>;
  /** Key cards específicas por líder rival (v2 del spec: contra control se
   *  mulliganea por las herramientas de late game aunque se pierda curva).
   *  Lista vacía o ausente = se usan las `keyCards` del mazo. Opcional para no
   *  tener que migrar la clave: las configs viejas simplemente no lo traen. */
  matchupKeyCards?: Record<string, string[]>;
  /** Mulligan sets (pares que sólo valen juntos). Opcional, mismo motivo. */
  sets?: MulliganSet[];
  /** Último líder rival elegido, para reabrir la pantalla donde la dejaste. */
  lastOpponentLeader?: string;
  /** Último orden de turno elegido. */
  lastTurnOrder?: TurnOrder;
  updatedAt: number;
}

/** Matchup por defecto cuando el usuario no ha valorado ese líder todavía.
 *  'even' es el neutro honesto: no presumimos ni ventaja ni desventaja. */
export const DEFAULT_MATCHUP: Matchup = 'even';

export const DEFAULT_TURN_ORDER: TurnOrder = 'random';

type ConfigMap = Record<string, DeckMulliganConfig>;

function emptyConfig(): DeckMulliganConfig {
  return { keyCards: [], matchups: {}, updatedAt: 0 };
}

let cache: ConfigMap | null = null;
const listeners = new Set<() => void>();

async function read(): Promise<ConfigMap> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    cache = raw ? (JSON.parse(raw) as ConfigMap) : {};
  } catch (e) {
    console.warn('[mulligan] error leyendo storage:', e);
    cache = {};
  }
  return cache;
}

async function write(next: ConfigMap): Promise<void> {
  cache = next;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (e) {
    console.warn('[mulligan] error escribiendo storage:', e);
  }
  listeners.forEach((l) => l());
}

/** Lee, transforma y guarda la config de un mazo en una sola operación. */
async function update(
  deckId: string,
  fn: (current: DeckMulliganConfig) => DeckMulliganConfig,
): Promise<void> {
  const map = await read();
  const next = fn(map[deckId] ?? emptyConfig());
  await write({ ...map, [deckId]: { ...next, updatedAt: Date.now() } });
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Espera a que la config esté leída de disco. La pantalla debe llamar a esto
 *  antes de pintar: `getDeckConfig()` devuelve vacío mientras no haya cache, y
 *  enseñar "no tienes key cards" a quien sí las tiene sería mentira. */
export function loadMulliganConfig(): Promise<ConfigMap> {
  return read();
}

/** Config de un mazo. Si aún no hay cache devuelve la vacía y lanza la lectura
 *  en background; el caller se entera por `subscribe()`. */
export function getDeckConfig(deckId: string): DeckMulliganConfig {
  if (!cache) {
    read();
    return emptyConfig();
  }
  return cache[deckId] ?? emptyConfig();
}

// ---------------------------------------------------------------------------
// Key cards
// ---------------------------------------------------------------------------

export function isKeyCard(deckId: string, code: string): boolean {
  return getDeckConfig(deckId).keyCards.includes(code);
}

/** Marca/desmarca una carta como clave.
 *
 *  Devuelve `false` si se rechazó por llegar al tope: la UI necesita saberlo
 *  para explicar por qué no pasó nada, en vez de tragarse el toque en silencio. */
export async function toggleKeyCard(deckId: string, code: string): Promise<boolean> {
  const map = await read();
  const current = map[deckId] ?? emptyConfig();
  const has = current.keyCards.includes(code);
  if (!has && current.keyCards.length >= MAX_KEY_CARDS) return false;
  const keyCards = has
    ? current.keyCards.filter((c) => c !== code)
    : [...current.keyCards, code];
  await update(deckId, (c) => ({ ...c, keyCards }));
  return true;
}

/** Key cards que aplican contra ese rival: las específicas del matchup si el
 *  usuario marcó alguna, si no las del mazo. `specific` dice cuál de las dos. */
export function getKeyCardsFor(
  deckId: string,
  opponentLeader: string | null,
): { codes: string[]; specific: boolean } {
  const cfg = getDeckConfig(deckId);
  const own = opponentLeader ? cfg.matchupKeyCards?.[opponentLeader] : undefined;
  if (own && own.length > 0) return { codes: own, specific: true };
  return { codes: cfg.keyCards, specific: false };
}

export function isMatchupKeyCard(deckId: string, opponentLeader: string, code: string): boolean {
  return (getDeckConfig(deckId).matchupKeyCards?.[opponentLeader] ?? []).includes(code);
}

/** Igual que `toggleKeyCard` pero sobre la lista de un matchup concreto. */
export async function toggleMatchupKeyCard(
  deckId: string,
  opponentLeader: string,
  code: string,
): Promise<boolean> {
  const map = await read();
  const current = map[deckId] ?? emptyConfig();
  const list = current.matchupKeyCards?.[opponentLeader] ?? [];
  const has = list.includes(code);
  if (!has && list.length >= MAX_KEY_CARDS) return false;
  const next = has ? list.filter((c) => c !== code) : [...list, code];
  await update(deckId, (c) => ({
    ...c,
    matchupKeyCards: { ...(c.matchupKeyCards ?? {}), [opponentLeader]: next },
  }));
  return true;
}

/** Vuelve a las key cards del mazo para ese rival. */
export async function clearMatchupKeyCards(deckId: string, opponentLeader: string): Promise<void> {
  await update(deckId, (c) => {
    const rest = { ...(c.matchupKeyCards ?? {}) };
    delete rest[opponentLeader];
    return { ...c, matchupKeyCards: rest };
  });
}

// ---------------------------------------------------------------------------
// Mulligan sets
// ---------------------------------------------------------------------------

export function getSets(deckId: string): MulliganSet[] {
  return getDeckConfig(deckId).sets ?? [];
}

function sameSet(x: MulliganSet, y: MulliganSet): boolean {
  return (x[0] === y[0] && x[1] === y[1]) || (x[0] === y[1] && x[1] === y[0]);
}

/** Añade un par. `false` si ya existe, es la misma carta dos veces o se llegó
 *  al tope — la UI lo explica. */
export async function addSet(deckId: string, set: MulliganSet): Promise<boolean> {
  if (set[0] === set[1]) return false;
  const map = await read();
  const current = (map[deckId] ?? emptyConfig()).sets ?? [];
  if (current.length >= MAX_SETS || current.some((s) => sameSet(s, set))) return false;
  await update(deckId, (c) => ({ ...c, sets: [...(c.sets ?? []), set] }));
  return true;
}

export async function removeSet(deckId: string, set: MulliganSet): Promise<void> {
  await update(deckId, (c) => ({ ...c, sets: (c.sets ?? []).filter((s) => !sameSet(s, set)) }));
}

/** Fija la lista entera de golpe (recortada al tope). */
export async function setKeyCards(deckId: string, codes: string[]): Promise<void> {
  const unique = Array.from(new Set(codes)).slice(0, MAX_KEY_CARDS);
  await update(deckId, (c) => ({ ...c, keyCards: unique }));
}

// ---------------------------------------------------------------------------
// Matchups
// ---------------------------------------------------------------------------

/** Valoración guardada para ese líder rival, o el neutro si no hay ninguna. */
export function getMatchup(deckId: string, opponentLeader: string | null): Matchup {
  if (!opponentLeader) return DEFAULT_MATCHUP;
  return getDeckConfig(deckId).matchups[opponentLeader] ?? DEFAULT_MATCHUP;
}

export async function setMatchup(
  deckId: string,
  opponentLeader: string,
  matchup: Matchup,
): Promise<void> {
  await update(deckId, (c) => ({
    ...c,
    matchups: { ...c.matchups, [opponentLeader]: matchup },
  }));
}

/** Olvida la valoración de un líder (vuelve a 'even'). */
export async function clearMatchup(deckId: string, opponentLeader: string): Promise<void> {
  await update(deckId, (c) => {
    const matchups = { ...c.matchups };
    delete matchups[opponentLeader];
    return { ...c, matchups };
  });
}

// ---------------------------------------------------------------------------
// Última configuración usada
// ---------------------------------------------------------------------------

/** Guarda con qué ajustes se entrenó, para reabrir la pantalla igual. */
export async function setLastSetup(
  deckId: string,
  setup: { opponentLeader?: string | null; turnOrder?: TurnOrder },
): Promise<void> {
  await update(deckId, (c) => ({
    ...c,
    lastOpponentLeader:
      setup.opponentLeader === undefined
        ? c.lastOpponentLeader
        : (setup.opponentLeader ?? undefined),
    lastTurnOrder: setup.turnOrder ?? c.lastTurnOrder,
  }));
}

// ---------------------------------------------------------------------------
// Mantenimiento
// ---------------------------------------------------------------------------

/** Borra la config de mazos que ya no existen.
 *
 *  Se llama con los ids de mazo vivos (p. ej. al abrir la lista de mazos). Sin
 *  esto, borrar un mazo deja su config huérfana para siempre: es poca cosa en
 *  bytes, pero un id reciclado heredaría key cards ajenas. */
export async function pruneConfigs(validDeckIds: string[]): Promise<void> {
  const map = await read();
  const valid = new Set(validDeckIds);
  const stale = Object.keys(map).filter((id) => !valid.has(id));
  if (stale.length === 0) return;
  const next = { ...map };
  stale.forEach((id) => delete next[id]);
  await write(next);
}

/** Borra la config de un mazo concreto. */
export async function removeDeckConfig(deckId: string): Promise<void> {
  const map = await read();
  if (!(deckId in map)) return;
  const next = { ...map };
  delete next[deckId];
  await write(next);
}
