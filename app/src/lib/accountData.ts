// De qué cuenta son los datos guardados en el dispositivo, y cómo se cambian
// por los de otra sin mezclarlos ni perderlos (lib/accountSwap.ts hace el
// cambio). No importa ningún store: todos dependen de este módulo.
//
// Las claves "vivas" (`DATA_KEYS`) son siempre las del dueño anotado. Los datos de las demás cuentas esperan en un apartado por cuenta.
// El cambio de A a B:
//   1. guarda lo de A en su apartado;
//   2. anota en un diario que el destino es B  <- punto de no retorno;
//   3. copia el apartado de B a las claves vivas, anota dueño B y borra el diario.
// Si la app muere antes del 2, las claves vivas siguen siendo de A. Si muere
// después, `ready()` repite el 3 antes de que ningún store lea nada.
//
// Si se cambia la forma o la clave de un store, hay que migrar también los
// apartados.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export const DATA_KEYS = {
  collection: 'optcg.collection.v4',
  decks: 'optcg.decks.v3',
  wishlists: 'optcg.wishlists.v4',
  valueHistory: 'optcg.valueHistory.v1',
  trade: 'optcg.trade.v1',
  priceAlerts: 'optcg.priceAlerts.v1',
} as const;
export const SETTINGS_KEY = 'optcg.settings.v1';
const OWNER_KEY = 'optcg.syncOwner.v1';
const JOURNAL_KEY = 'optcg.accountSwap.v1';
const stashKey = (user: string) => `optcg.stash.v1.${user}`;

export type Domain = keyof typeof DATA_KEYS;
export type AccountData = Record<Domain, Record<string, any>>;
/** `gen` sube en cada cambio: así otra pestaña sabe que su memoria no vale. */
export interface Owner {
  user: string;
  gen: number;
}

const DOMAINS = Object.keys(DATA_KEYS) as Domain[];
const web = Platform.OS === 'web' && typeof window !== 'undefined';

/** Dueño y generación de lo que hay en las cachés en memoria. `null` = aún no
 *  se ha leído nada. */
let loaded: Owner | null = null;
const NOBODY: Owner = { user: '', gen: 0 };
let gate: Promise<void> | null = null;

const parse = <T>(raw: string | null): T | null => (raw ? (JSON.parse(raw) as T) : null);
const load = async <T>(key: string): Promise<T | null> => parse<T>(await AsyncStorage.getItem(key));
const save = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value));

export const readOwner = () => load<Owner>(OWNER_KEY);
export const loadedOwner = (): string | null => loaded?.user ?? null;
/** La memoria ya es de este dueño. */
export const markLoaded = (owner: Owner): void => void (loaded = owner);

export async function saveOwner(owner: Owner): Promise<void> {
  markLoaded(owner);
  await save(OWNER_KEY, owner);
}

export async function readData(keyOf: (d: Domain) => string): Promise<AccountData> {
  const out = {} as AccountData;
  for (const d of DOMAINS) out[d] = (await load<Record<string, any>>(keyOf(d))) ?? {};
  return out;
}

export async function readStash(user: string): Promise<AccountData> {
  const stash = await load<Partial<AccountData>>(stashKey(user));
  const empty = Object.fromEntries(DOMAINS.map((d) => [d, {}])) as AccountData;
  return { ...empty, ...stash };
}

export const writeStash = (user: string, data: AccountData) => save(stashKey(user), data);
export const writeJournal = (to: Owner) => save(JOURNAL_KEY, to);

/** Paso 3 del cambio. Repetible. */
export async function commit(to: Owner, data: AccountData): Promise<void> {
  for (const d of DOMAINS) await save(DATA_KEYS[d], data[d]);
  // Los ajustes son del dispositivo y se quedan, pero sin fecha: si la cuenta
  // nueva ya tiene los suyos, ganan ellos y no se le suben los de la anterior.
  const settings = await load<object>(SETTINGS_KEY);
  if (settings) await save(SETTINGS_KEY, { ...settings, updatedAt: 0 });
  markLoaded(to);
  await save(OWNER_KEY, to);
  await AsyncStorage.removeItem(JOURNAL_KEY);
}

/** En web, una sola pestaña a la vez toca las claves vivas y el dueño. */
export function withLock<T>(job: () => Promise<T>): Promise<T> {
  const locks = web && typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  return locks ? locks.request('optcg-account', job) : job();
}

let started: Promise<void> | null = null;

/** Termina un cambio a medias. Los stores lo esperan antes de leer. */
export function ready(): Promise<void> {
  return (started ??= withLock(recover).catch((e) => {
    started = null;
    throw e;
  }));
}

async function recover(): Promise<void> {
  const journal = await load<Owner>(JOURNAL_KEY);
  if (journal) await commit(journal, await readStash(journal.user));
  else markLoaded((await readOwner()) ?? NOBODY);
}

/** Los stores esperan aquí antes de escribir en disco. */
export const whenWritable = (): Promise<void> => gate ?? Promise.resolve();

export function holdWrites(): () => void {
  let open!: () => void;
  gate = new Promise<void>((resolve) => (open = resolve));
  return () => {
    gate = null;
    open();
  };
}

// ─── Web: otra pestaña puede cambiar de cuenta ──────────────────────────────

const reloaders: Array<(disk: (key: string) => string | null) => void> = [];

/** Cada store registra cómo releerse del disco de golpe. */
export function onAccountChanged(reload: (disk: (key: string) => string | null) => void): void {
  reloaders.push(reload);
}

/** El diario pendiente es de un cambio de esta pestaña, que lo reintentará. */
let ownPending = false;
export const setOwnPending = (value: boolean): void => void (ownPending = value);

/** ¿Son de la misma cuenta lo que hay en disco y en memoria? */
export const diskIsMine = (): boolean => !gate && !ownPending && !changedElsewhere();

/** ¿Ha cambiado de cuenta otra pestaña desde que se leyó la memoria? Un diario
 *  pendiente también cuenta: las claves vivas pueden estar a medias. */
export function changedElsewhere(): boolean {
  if (!web || !loaded) return false;
  if (!ownPending && window.localStorage.getItem(JOURNAL_KEY)) return true;
  return (parse<Owner>(window.localStorage.getItem(OWNER_KEY))?.gen ?? 0) > loaded.gen;
}

/** Relee los stores si hace falta. Llamar con el lock cogido. */
export async function reloadIfChanged(): Promise<void> {
  if (!changedElsewhere()) return;
  await recover(); // por si la otra pestaña murió a medias
  for (const reload of reloaders) reload((key) => window.localStorage.getItem(key));
}

export const followOtherTabs = (): Promise<void> | void =>
  changedElsewhere() ? withLock(reloadIfChanged) : undefined;

if (web) {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === OWNER_KEY) void followOtherTabs();
  });
}
