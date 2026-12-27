// Capa de sincronización local-first con Supabase.
//
// Contrato:
//   * La app funciona 100% offline sin cuenta. Esta capa solo actúa cuando hay
//     sesión iniciada (lib/auth) y el backend está configurado (config.ts).
//   * Al iniciar sesión se hace un RECONCILE (pull + merge LWW + escribir en
//     ambos lados) para fusionar lo local con lo del servidor.
//   * Tras cualquier cambio local (vía syncBus) se agenda una sync de ese
//     dominio con debounce.
//   * Todo pasa por una cola (`enqueue`): dos syncs a la vez decidirían con una
//     foto vieja del servidor y podrían borrar lo que la otra acaba de subir.
//
// Resolución de conflictos = last-write-wins por `updatedAt` (ms). Mazos y
// wishlists usan la misma sync en los dos casos (lib/syncMerge.ts explica cómo
// se distinguen los nuevos de los borrados). La sincronización en tiempo real
// entre dispositivos (realtime) queda fuera de v1.
//
// Los datos locales tienen dueño (lib/accountData.ts): antes de sincronizar otra
// cuenta se apartan y se ponen los suyos (lib/accountSwap.ts).
//
// Cada documento se sube con una RPC que lo sustituye de una vez (migración
// 0009). Sin ella se sube en varios pasos, y dos dispositivos a la vez pueden
// dejar cartas distintas con el mismo `updated_at`. Leerlo son dos peticiones:
// si cambia en medio, el `updated_at` leído queda viejo y la siguiente lo trae.

import { Platform } from 'react-native';
import { supabase } from './supabase';
import { loadedOwner } from './accountData';
import { ensureOwner } from './accountSwap';
import { getUser, onAuthChange } from './auth';
import { hasEntitlement, isPremium, loadEntitlements, subscribe as subEntitlements } from './entitlements';
import { pushPremiumBadge } from './friends';
import { onLocalChange, type SyncDomain } from './syncBus';
import type { CollectionItem, Wishlist } from '../types';
import {
  getCacheWithTombstones as getCollectionCache,
  listCollection,
  replaceAllFromSync as replaceCollection,
} from './collection';
import * as deckStore from './decks';
import type { Deck } from './decks';
import * as wishlistStore from './wishlists';
import { fetchAll, type Row } from './fetchAll';
import { INCOMPLETE_MS, mergeDocs, type SyncDoc } from './syncMerge';
import {
  applyFromSync as applySettings,
  getCachedSettings,
  loadSettings,
  type Settings,
} from './settings';

export type SyncStatus = 'idle' | 'syncing' | 'error' | 'offline';

let userId: string | null = null;
let status: SyncStatus = 'idle';
let lastSyncedAt: number | null = null;
let reconciling = false;
const pushTimers: Partial<Record<SyncDomain, ReturnType<typeof setTimeout>>> = {};
const listeners = new Set<() => void>();
/** RPC que el servidor no tiene (falta la 0009), según esta sesión. */
const missingRpc = new Set<string>();

const PUSH_DEBOUNCE_MS = 1500;
/** Mínimo entre re-sync al volver a la pestaña (web). */
const RESYNC_MIN_MS = 30_000;

function setStatus(s: SyncStatus): void {
  status = s;
  listeners.forEach((l) => l());
}

/** Estado actual de la sincronización (para la UI). */
export function getSyncStatus(): SyncStatus {
  return status;
}

/** Timestamp (ms) del último sync completado, o null. */
export function getLastSyncedAt(): number | null {
  return lastSyncedAt;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const toMs = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : 0);
const toIso = (ms: number | undefined): string => new Date(ms ?? 0).toISOString();

// ─── Arranque: reaccionar a login/logout ────────────────────────────────────
if (supabase) {
  onAuthChange(() => {
    const u = getUser();
    const nextId = u?.id ?? null;
    if (nextId === userId) return;
    userId = nextId;
    missingRpc.clear();
    if (userId) {
      void reconcileAll();
      void pushPremiumBadge(isPremium());
    } else setStatus('idle');
  });

  // Cambios locales → push con debounce (solo si hay sesión). Si hay un
  // reconcile en curso, la cola lo pone detrás: no se descarta.
  onLocalChange((domain) => {
    if (userId) schedulePush(domain);
  });

  // Si cambia el entitlement con sesión iniciada (compra), se sincroniza sin
  // esperar a un re-login.
  subEntitlements(() => {
    if (!userId) return;
    if (hasEntitlement('cloud')) void reconcileAll();
    void pushPremiumBadge(isPremium());
  });

  // Web: una pestaña abierta no se enteraba de lo hecho en otro dispositivo
  // hasta recargar. Al volver a verla se reconcilia (no si hay un push
  // pendiente ni si acaba de sincronizar).
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !userId || reconciling) return;
      if (Object.values(pushTimers).some(Boolean)) return;
      if (lastSyncedAt && Date.now() - lastSyncedAt < RESYNC_MIN_MS) return;
      void reconcileAll();
    });
  }
}

/** Fuerza un reconcile completo (botón "Sincronizar ahora"). */
export async function syncNow(): Promise<void> {
  if (!userId) return;
  await reconcileAll();
}

let queue: Promise<void> = Promise.resolve();

/** Ejecuta las syncs de una en una y mantiene el estado para la UI. */
function enqueue(label: string, job: (uid: string) => Promise<void>): Promise<void> {
  queue = queue.then(async () => {
    const uid = userId;
    if (!supabase || !uid) return;
    // Antes que nada, también sin suscripción: lo que se edite con esta sesión
    // tiene que quedar en los datos de esta cuenta.
    try {
      await ensureOwner(uid);
    } catch (e) {
      console.warn(`[sync] ${label} account error:`, e);
      setStatus('error');
      return;
    }
    // Sync es de suscripción 'cloud' (siempre concedida con PREMIUM_ENABLED
    // apagado). La sesión, amigos y perfil público no pasan por aquí.
    await loadEntitlements();
    if (!hasEntitlement('cloud')) {
      setStatus('offline');
      return;
    }
    // Si la cuenta ha cambiado entre medias, detrás viene su reconcile.
    if (userId !== uid) return;
    setStatus('syncing');
    try {
      await job(uid);
      lastSyncedAt = Date.now();
      setStatus('idle');
    } catch (e) {
      console.warn(`[sync] ${label} error:`, e);
      setStatus('error');
    }
  });
  return queue;
}

/** Ejecuta todas las tareas aunque alguna falle, y al final relanza el último
 *  error para que el estado quede en 'error'. */
async function runEach<T>(items: T[], run: (item: T) => Promise<unknown>): Promise<void> {
  let failed: { error: unknown } | null = null;
  for (const item of items) {
    try {
      await run(item);
    } catch (error) {
      console.warn('[sync] error:', error);
      failed = { error };
    }
  }
  if (failed) throw failed.error;
}

function reconcileAll(): Promise<void> {
  reconciling = true;
  return enqueue('reconcile', async (uid) => {
    // Sin esperar al disco, un reconcile al arrancar tomaría lo local por vacío.
    await loadSettings();
    await runEach(
      [reconcileCollection, reconcileSettings, syncWishlists, syncDecks],
      // Si cambia la cuenta a medias, el resto es del reconcile que viene detrás.
      (job) => (userId === uid ? job(uid) : Promise.resolve()),
    );
  }).finally(() => {
    reconciling = false;
  });
}

function schedulePush(domain: SyncDomain): void {
  if (pushTimers[domain]) clearTimeout(pushTimers[domain]);
  pushTimers[domain] = setTimeout(() => {
    pushTimers[domain] = undefined;
    void pushDomain(domain);
  }, PUSH_DEBOUNCE_MS);
}

function pushDomain(domain: SyncDomain): Promise<void> {
  return enqueue(`push ${domain}`, async (uid) => {
    if (domain === 'collection') await reconcileCollection(uid);
    else if (domain === 'settings') await pushSettings(uid);
    else if (domain === 'wishlists') await syncWishlists(uid);
    else if (domain === 'decks') await syncDecks(uid);
  });
}

// ─── Collection (LWW bidireccional por item) ────────────────────────────────
//
// Arranque y cambios locales pasan por el mismo reconcile (B-21): un push ciego
// pisaba filas más nuevas y borraba del servidor lo añadido en otro
// dispositivo. Aquí nunca se borran filas: un borrado es una lápida (count 0).
//
// Lo pagado va aparte, en `collection_costs`, que solo lee su dueño (B-20,
// migración 0007). Sin esa tabla los costes se quedan en el dispositivo.

/** Filas por upsert. */
const UPSERT_CHUNK = 500;

async function reconcileCollection(uid: string): Promise<void> {
  const sb = supabase!;
  await listCollection();
  const rows = await fetchAll((from, to) =>
    sb
      .from('collection_items')
      .select(
        'code, suffix, count, updated_at, condition, language, graded_company, graded_grade',
      )
      .eq('user_id', uid)
      .order('code')
      .order('suffix')
      .range(from, to),
  );
  const costs = await fetchCosts(uid);
  await assertSession(uid);

  // Desde aquí hasta `replaceCollection` no puede haber ningún `await`: un
  // cambio local en medio se perdería.
  // Incluye lápidas (count 0) a propósito: son la única forma de que el
  // reconcile distinga "esto nunca ha estado aquí" de "esto lo borré yo".
  // Sin ellas se resucitaba cualquier borrado (B-17).
  const local = getCollectionCache();
  const merged: Record<string, CollectionItem> = { ...local };
  const onServer = new Set<string>();
  const upserts: CollectionItem[] = [];
  const serverMsByKey = new Map<string, number>();
  let changed = false;

  for (const row of rows) {
    const key = `${row.code}${row.suffix}`;
    onServer.add(key);
    const serverMs = toMs(row.updated_at);
    serverMsByKey.set(key, serverMs);
    const mine = local[key];
    const mineMs = mine?.updatedAt ?? 0;
    if (mine && mineMs > serverMs) {
      upserts.push(mine);
      continue;
    }
    // El servidor gana entero, también en un empate (así dos dispositivos no se
    // pisan por turnos). Fusionar campo a campo resucitaría datos que el usuario
    // borró en el otro dispositivo.
    const theirs: CollectionItem = {
      key,
      code: row.code,
      suffix: row.suffix,
      count: row.count,
      updatedAt: serverMs,
      ...metaFromRow(row),
      // Los costes se resuelven después, contra su propia tabla.
      ...(mine && row.count > 0 ? costOf(mine) : undefined),
    };
    if (!mine || !sameItem(mine, theirs)) {
      merged[key] = theirs;
      changed = true;
    }
  }
  for (const item of Object.values(local)) if (!onServer.has(item.key)) upserts.push(item);

  const costUpserts: Row[] = [];
  if (costs) {
    for (const item of Object.values(merged)) {
      const row = costs.get(item.key);
      const mine = local[item.key];
      const mineMs = mine?.updatedAt ?? 0;
      const serverMs = serverMsByKey.get(item.key) ?? -1;
      const cost = resolveCost(item, mine, row, mineMs > serverMs, serverMs > mineMs);
      if (cost.acquiredUnitPrice !== item.acquiredUnitPrice || cost.acquiredAt !== item.acquiredAt) {
        merged[item.key] = { ...withoutCost(item), ...cost };
        changed = true;
      }
      // Sin fila y sin coste no hay nada que decir.
      const stored = row ? costFromRow(row) : {};
      const differs = cost.acquiredUnitPrice !== stored.acquiredUnitPrice || cost.acquiredAt !== stored.acquiredAt;
      if (differs || (row && isMigrated(row))) {
        costUpserts.push({
          user_id: uid,
          code: item.code,
          suffix: item.suffix,
          acquired_unit_price: cost.acquiredUnitPrice ?? null,
          acquired_at: cost.acquiredAt ? toIso(cost.acquiredAt) : null,
          // Nunca 'epoch', que significa "copiado por la migración".
          updated_at: toIso(Math.max(item.updatedAt ?? 0, 1)),
        });
      }
    }
  }

  if (changed) replaceCollection(Object.values(merged));
  // Costes antes que items: si se corta a medias, el item sigue pendiente y se
  // reintenta todo.
  await upsertChunked('collection_costs', costUpserts);
  await upsertCollectionRows(uid, upserts);
}

type Cost = Pick<CollectionItem, 'acquiredUnitPrice' | 'acquiredAt'>;

/** Costes del servidor por variante, o null si falta la migración 0007. */
async function fetchCosts(uid: string): Promise<Map<string, Row> | null> {
  const sb = supabase!;
  try {
    const rows = await fetchAll((from, to) =>
      sb
        .from('collection_costs')
        .select('code, suffix, acquired_unit_price, acquired_at, updated_at')
        .eq('user_id', uid)
        .order('code')
        .order('suffix')
        .range(from, to),
    );
    return new Map(rows.map((r) => [`${r.code}${r.suffix}`, r]));
  } catch (e) {
    // PostgREST / Postgres: la tabla no existe. Otro error sí aborta la sync.
    const code = (e as { code?: string }).code;
    if (code === 'PGRST205' || code === '42P01') return null;
    throw e;
  }
}

/** Fila copiada por la migración 0007, que ningún dispositivo ha confirmado. */
const isMigrated = (row: Row): boolean => toMs(row.updated_at) === 0;

function costOf(item: CollectionItem): Cost {
  const out: Cost = {};
  if (item.acquiredUnitPrice != null) out.acquiredUnitPrice = item.acquiredUnitPrice;
  if (item.acquiredAt) out.acquiredAt = item.acquiredAt;
  return out;
}

function costFromRow(row: Row): Cost {
  const out: Cost = {};
  if (row.acquired_unit_price != null) out.acquiredUnitPrice = Number(row.acquired_unit_price);
  if (row.acquired_at) out.acquiredAt = toMs(row.acquired_at);
  return out;
}

function withoutCost(item: CollectionItem): CollectionItem {
  const { acquiredUnitPrice, acquiredAt, ...rest } = item;
  return rest;
}

/** Coste que corresponde al item ya fusionado. Que falte la fila o que venga de
 *  la migración no borra nunca un coste que este dispositivo tenga. */
function resolveCost(
  item: CollectionItem,
  mine: CollectionItem | undefined,
  row: Row | undefined,
  localNewer: boolean,
  serverNewer: boolean,
): Cost {
  if (item.count <= 0) return {};
  const local = mine && mine.count > 0 ? costOf(mine) : {};
  const hasLocal = local.acquiredUnitPrice != null || local.acquiredAt != null;
  if (!row) return local;
  if (!mine) return costFromRow(row);
  if (isMigrated(row)) return hasLocal ? local : costFromRow(row);
  if (toMs(row.updated_at) >= (mine.updatedAt ?? 0) || serverNewer) return costFromRow(row);
  // La fila es anterior a lo que hay aquí.
  return localNewer || hasLocal ? local : costFromRow(row);
}

function sameItem(a: CollectionItem, b: CollectionItem): boolean {
  return (
    a.count === b.count &&
    (a.updatedAt ?? 0) === (b.updatedAt ?? 0) &&
    a.condition === b.condition &&
    a.language === b.language &&
    a.graded?.company === b.graded?.company &&
    a.graded?.grade === b.graded?.grade &&
    a.acquiredUnitPrice === b.acquiredUnitPrice &&
    a.acquiredAt === b.acquiredAt
  );
}

/** Fila del servidor → metadatos físicos del CollectionItem. Sólo se copian
 *  los campos presentes: así una fila anterior a la migración 0002 no llena el
 *  item local de `null`s que luego se serializarían a disco. */
function metaFromRow(row: Record<string, unknown>): Partial<CollectionItem> {
  const out: Partial<CollectionItem> = {};
  if (row.condition) out.condition = row.condition as CollectionItem['condition'];
  if (row.language) out.language = row.language as CollectionItem['language'];
  if (row.graded_company && row.graded_grade != null) {
    out.graded = { company: String(row.graded_company), grade: Number(row.graded_grade) };
  }
  return out;
}

async function upsertCollectionRows(uid: string, items: CollectionItem[]): Promise<void> {
  const rows = items.map((i) => ({
    user_id: uid,
    code: i.code,
    suffix: i.suffix,
    count: i.count,
    updated_at: toIso(i.updatedAt),
    condition: i.condition ?? null,
    language: i.language ?? null,
    graded_company: i.graded?.company ?? null,
    graded_grade: i.graded?.grade ?? null,
  }));
  await upsertChunked('collection_items', rows);
}

async function upsertChunked(table: string, rows: Row[]): Promise<void> {
  const sb = supabase!;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { error } = await sb
      .from(table)
      .upsert(rows.slice(i, i + UPSERT_CHUNK), { onConflict: 'user_id,code,suffix' });
    if (error) throw error;
  }
}

// ─── Settings (LWW, una sola fila jsonb) ────────────────────────────────────

async function reconcileSettings(uid: string): Promise<void> {
  const sb = supabase!;
  const { data, error } = await sb
    .from('user_settings')
    .select('data, updated_at')
    .eq('user_id', uid)
    .maybeSingle();
  if (error) throw error;

  assertOwner(uid);
  const local = getCachedSettings();
  const serverMs = toMs(data?.updated_at);
  const localMs = local?.updatedAt ?? 0;

  if (data && serverMs >= localMs) {
    await applySettings(data.data as Settings);
  } else if (local) {
    await pushSettings(uid);
  }
}

async function pushSettings(uid: string): Promise<void> {
  const sb = supabase!;
  assertOwner(uid);
  const local = getCachedSettings();
  if (!local) return;
  const { error } = await sb
    .from('user_settings')
    .upsert({ user_id: uid, data: local, updated_at: toIso(local.updatedAt) }, { onConflict: 'user_id' });
  if (error) throw error;
}

// ─── Mazos y wishlists (LWW por documento; cards reemplazadas en bloque) ─────

/** Ids por filtro `in(...)`, para no pasarse de largo en la URL. */
const ID_CHUNK = 100;

interface DocTable<T extends SyncDoc> {
  /** Tabla de documentos y sus columnas. */
  table: 'decks' | 'wishlists';
  /** Función que guarda un documento de una vez (0009). */
  rpc: string;
  columns: string;
  /** Tabla de cartas, su clave foránea y sus columnas. */
  cardTable: string;
  fk: string;
  cardColumns: string;
  cardOrder: string[];
  fromRow: (row: Row, cards: Row[]) => T;
  /** Fila sin `updated_at`, que se escribe al final. */
  toRow: (doc: T) => Row;
  toCardRows: (doc: T) => Row[];
  store: {
    loadForSync: () => Promise<T[]>;
    replaceAllFromSync: (docs: T[]) => Promise<void>;
    markSynced: (ids: Map<string, number>, user: string) => Promise<void>;
  };
}

async function fetchDocs<T extends SyncDoc>(cfg: DocTable<T>, uid: string): Promise<T[]> {
  const sb = supabase!;
  const rows = await fetchAll((from, to) =>
    sb.from(cfg.table).select(cfg.columns).eq('user_id', uid).order('id').range(from, to),
  );
  // Se piden solo las cartas de documentos propios: la RLS también deja leer las
  // de amigos, que contarían para el límite de filas.
  const cardsByDoc = new Map<string, Row[]>();
  for (let i = 0; i < rows.length; i += ID_CHUNK) {
    const ids = rows.slice(i, i + ID_CHUNK).map((r) => r.id);
    const cards = await fetchAll((from, to) => {
      let q = sb.from(cfg.cardTable).select(cfg.cardColumns).in(cfg.fk, ids);
      for (const col of cfg.cardOrder) q = q.order(col);
      return q.range(from, to);
    });
    for (const c of cards) {
      const list = cardsByDoc.get(c[cfg.fk]);
      if (list) list.push(c);
      else cardsByDoc.set(c[cfg.fk], [c]);
    }
  }
  return rows.map((r) => cfg.fromRow(r, cardsByDoc.get(r.id) ?? []));
}

/** 'stale': el servidor tiene una versión igual o más nueva. 'foreign': el id
 *  es de otra cuenta. En los dos casos no se ha subido nada. */
type Saved = 'saved' | 'stale' | 'foreign';

async function saveDoc<T extends SyncDoc>(cfg: DocTable<T>, doc: T, isNew: boolean, uid: string): Promise<Saved> {
  if (!missingRpc.has(cfg.rpc)) {
    const { data, error } = await supabase!.rpc(cfg.rpc, {
      doc: { ...cfg.toRow(doc), user_id: uid, updated_at: toIso(doc.updatedAt) },
      cards: cfg.toCardRows(doc),
    });
    if (!error) return data as Saved;
    // PostgREST / Postgres: la función no existe.
    if (error.code !== 'PGRST202' && error.code !== '42883') throw error;
    missingRpc.add(cfg.rpc);
  }
  return (await pushDoc(cfg, doc, isNew, uid)) ? 'saved' : 'foreign';
}

/** Sube un documento en varios pasos (sin la 0009). La fila queda marcada como incompleta mientras se
 *  cambian las cartas y `updated_at` se escribe lo último: si se corta a
 *  medias, se reintenta y ningún otro dispositivo adopta un mazo sin cartas.
 *  Devuelve false si el id ya es de otra cuenta y no se ha subido. */
async function pushDoc<T extends SyncDoc>(cfg: DocTable<T>, doc: T, isNew: boolean, uid: string): Promise<boolean> {
  const sb = supabase!;
  if (isNew) {
    const { error } = await sb
      .from(cfg.table)
      .insert({ ...cfg.toRow(doc), user_id: uid, updated_at: toIso(INCOMPLETE_MS) });
    // Clave duplicada en una fila que no vemos: es de otra cuenta usada aquí.
    if ((error as { code?: string } | null)?.code === '23505') return false;
    if (error) throw error;
  } else {
    const { error } = await sb.from(cfg.table).update({ updated_at: toIso(INCOMPLETE_MS) }).eq('id', doc.id);
    if (error) throw error;
  }
  const { error: delErr } = await sb.from(cfg.cardTable).delete().eq(cfg.fk, doc.id);
  if (delErr) throw delErr;
  const cards = cfg.toCardRows(doc);
  if (cards.length) {
    const { error } = await sb.from(cfg.cardTable).insert(cards);
    if (error) throw error;
  }
  const { data, error } = await sb
    .from(cfg.table)
    .update({ ...cfg.toRow(doc), updated_at: toIso(doc.updatedAt) })
    .eq('id', doc.id)
    .select('id');
  if (error) throw error;
  // Sin fila (la borró otro dispositivo) no se puede dar por subido.
  if (!data?.length) throw new Error('document vanished during push');
  return true;
}

/** Se llama tras leer: con la sesión caída, la RLS devuelve listas vacías sin
 *  dar error, y eso se leería como que el servidor no tiene nada. */
async function assertSession(uid: string): Promise<void> {
  const { data } = await supabase!.auth.getSession();
  if (data.session?.user.id !== uid || userId !== uid) throw new Error('session changed during sync');
  assertOwner(uid);
}

/** Lo que hay en memoria es de esta cuenta (en web, otra pestaña puede haberlo
 *  cambiado). */
function assertOwner(uid: string): void {
  if (loadedOwner() !== uid) throw new Error('local data belongs to another account');
}

async function syncDocs<T extends SyncDoc>(cfg: DocTable<T>, uid: string): Promise<void> {
  const sb = supabase!;
  const server = await fetchDocs(cfg, uid);

  await assertSession(uid);

  const local = await cfg.store.loadForSync();
  assertOwner(uid);
  const { next, push, remove } = mergeDocs(local, server, uid);
  await cfg.store.replaceAllFromSync(next);

  const onServer = new Set(server.map((d) => d.id));
  const done = new Map<string, number>();
  let stale = false;
  // Un documento que falla no frena a los demás.
  try {
    await runEach(
      [
        ...remove.map((id) => async () => {
          // Solo si nadie lo ha editado después de borrarlo aquí.
          const at = local.find((d) => d.id === id)?.updatedAt;
          const { error } = await sb.from(cfg.table).delete().eq('id', id).lte('updated_at', toIso(at));
          if (error) throw error;
        }),
        ...push.map((doc) => async () => {
          const saved = await saveDoc(cfg, doc, !onServer.has(doc.id), uid);
          if (saved === 'saved') done.set(doc.id, doc.updatedAt ?? 0);
          else if (saved === 'stale') stale = true;
        }),
      ],
      (job) => job(),
    );
  } finally {
    if (done.size) await cfg.store.markSynced(done, uid);
    // Otro dispositivo ha subido algo entre la lectura y la subida: se trae.
    if (stale) schedulePush(cfg.table);
  }
}

const syncWishlists = (uid: string) =>
  syncDocs<Wishlist>({
    table: 'wishlists',
    rpc: 'save_wishlist',
    columns: 'id, name, created_at, updated_at',
    cardTable: 'wishlist_cards',
    fk: 'wishlist_id',
    cardColumns: 'wishlist_id, code, suffix, needed, added_at',
    cardOrder: ['wishlist_id', 'code', 'suffix'],
    fromRow: (r, cards) => ({
      id: r.id,
      name: r.name,
      cards: Object.fromEntries(
        cards.map((c) => [
          `${c.code}${c.suffix}`,
          { code: c.code, suffix: c.suffix, needed: c.needed, addedAt: toMs(c.added_at) },
        ]),
      ),
      createdAt: toMs(r.created_at),
      updatedAt: toMs(r.updated_at),
    }),
    toRow: (wl) => ({ id: wl.id, name: wl.name, created_at: toIso(wl.createdAt) }),
    toCardRows: (wl) =>
      Object.values(wl.cards).map((c) => ({
        wishlist_id: wl.id,
        code: c.code,
        suffix: c.suffix,
        needed: c.needed,
        added_at: toIso(c.addedAt),
      })),
    store: wishlistStore,
  }, uid);

const syncDecks = (uid: string) =>
  syncDocs<Deck>({
    table: 'decks',
    rpc: 'save_deck',
    columns: 'id, name, leader_id, created_at, updated_at',
    cardTable: 'deck_cards',
    fk: 'deck_id',
    cardColumns: 'deck_id, code, qty',
    cardOrder: ['deck_id', 'code'],
    fromRow: (r, cards) => ({
      id: r.id,
      name: r.name,
      leaderId: r.leader_id ?? undefined,
      cards: cards.map((c) => ({ code: c.code, qty: c.qty })),
      createdAt: toMs(r.created_at),
      updatedAt: toMs(r.updated_at),
    }),
    toRow: (d) => ({ id: d.id, name: d.name, leader_id: d.leaderId ?? null, created_at: toIso(d.createdAt) }),
    toCardRows: (d) => d.cards.map((c) => ({ deck_id: d.id, code: c.code, qty: c.qty })),
    store: deckStore,
  }, uid);
