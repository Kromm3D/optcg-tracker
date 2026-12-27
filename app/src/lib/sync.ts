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

import { Platform } from 'react-native';
import { supabase } from './supabase';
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
    if (userId) {
      void reconcileAll();
      void pushPremiumBadge(isPremium());
    } else setStatus('idle');
  });

  // Cambios locales → push con debounce (solo si hay sesión). Si hay un
  // reconcile en curso, la cola lo pone detrás: no se descarta.
  onLocalChange((domain) => {
    if (!userId) return;
    if (pushTimers[domain]) clearTimeout(pushTimers[domain]);
    pushTimers[domain] = setTimeout(() => {
      pushTimers[domain] = undefined;
      void pushDomain(domain);
    }, PUSH_DEBOUNCE_MS);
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
function enqueue(label: string, job: () => Promise<void>): Promise<void> {
  queue = queue.then(async () => {
    if (!supabase || !userId) return;
    // Sync es de suscripción 'cloud' (siempre concedida con PREMIUM_ENABLED
    // apagado). La sesión, amigos y perfil público no pasan por aquí.
    await loadEntitlements();
    if (!hasEntitlement('cloud')) {
      setStatus('offline');
      return;
    }
    setStatus('syncing');
    try {
      await job();
      lastSyncedAt = Date.now();
      setStatus('idle');
    } catch (e) {
      console.warn(`[sync] ${label} error:`, e);
      setStatus('error');
    }
  });
  return queue;
}

function reconcileAll(): Promise<void> {
  reconciling = true;
  return enqueue('reconcile', async () => {
    // Sin esperar al disco, un reconcile al arrancar tomaría lo local por vacío.
    await Promise.all([listCollection(), loadSettings()]);
    await reconcileCollection();
    await reconcileSettings();
    await syncWishlists();
    await syncDecks();
  }).finally(() => {
    reconciling = false;
  });
}

function pushDomain(domain: SyncDomain): Promise<void> {
  return enqueue(`push ${domain}`, async () => {
    if (domain === 'collection') await pushCollection();
    else if (domain === 'settings') await pushSettings();
    else if (domain === 'wishlists') await syncWishlists();
    else if (domain === 'decks') await syncDecks();
  });
}

// ─── Collection (LWW bidireccional por item) ────────────────────────────────

async function reconcileCollection(): Promise<void> {
  const sb = supabase!;
  const { data, error } = await sb
    .from('collection_items')
    .select(
      'code, suffix, count, updated_at, condition, language, graded_company, graded_grade, acquired_unit_price, acquired_at',
    )
    .eq('user_id', userId);
  if (error) throw error;

  // Incluye lápidas (count 0) a propósito: son la única forma de que el
  // reconcile distinga "esto nunca ha estado aquí" de "esto lo borré yo".
  // Sin ellas, la rama `!localItem` de abajo resucitaba cualquier borrado
  // (B-17).
  const local = getCollectionCache();
  const merged: Record<string, CollectionItem> = {};
  const upserts: CollectionItem[] = [];

  for (const it of Object.values(local)) merged[it.key] = it;

  for (const row of data ?? []) {
    const key = `${row.code}${row.suffix}`;
    const serverMs = toMs(row.updated_at);
    const localItem = merged[key];
    if (!localItem) {
      merged[key] = { key, code: row.code, suffix: row.suffix, count: row.count, updatedAt: serverMs, ...metaFromRow(row) };
    } else if (serverMs > (localItem.updatedAt ?? 0)) {
      // El servidor gana entero: si su fila es más nueva, sus metadatos también
      // lo son. Fusionar campo a campo resucitaría datos que el usuario borró
      // en el otro dispositivo.
      merged[key] = { key, code: row.code, suffix: row.suffix, count: row.count, updatedAt: serverMs, ...metaFromRow(row) };
    }
  }

  // Las lápidas SÍ se suben (count 0): así el borrado llega al resto de
  // dispositivos en vez de quedarse en este. Se limpian solas por TTL en
  // lib/collection.ts.
  // Lo que el servidor no tiene o tiene desactualizado → upsert.
  const serverByKey = new Map((data ?? []).map((r) => [`${r.code}${r.suffix}`, r]));
  for (const item of Object.values(merged)) {
    const srv = serverByKey.get(item.key);
    if (!srv || toMs(srv.updated_at) < (item.updatedAt ?? 0) || srv.count !== item.count) {
      upserts.push(item);
    }
  }

  replaceCollection(Object.values(merged));
  if (upserts.length) await upsertCollectionRows(upserts);
}

async function pushCollection(): Promise<void> {
  const sb = supabase!;
  const local = Object.values(getCollectionCache());
  if (local.length) await upsertCollectionRows(local);

  // Borrar del servidor lo que ya no está en local (mirror).
  const { data } = await sb.from('collection_items').select('code, suffix').eq('user_id', userId);
  const localKeys = new Set(local.map((i) => i.key));
  const stale = (data ?? []).filter((r) => !localKeys.has(`${r.code}${r.suffix}`));
  for (const r of stale) {
    await sb.from('collection_items').delete().match({ user_id: userId, code: r.code, suffix: r.suffix });
  }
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
  if (row.acquired_unit_price != null) out.acquiredUnitPrice = Number(row.acquired_unit_price);
  if (row.acquired_at) out.acquiredAt = toMs(row.acquired_at as string);
  return out;
}

async function upsertCollectionRows(items: CollectionItem[]): Promise<void> {
  const sb = supabase!;
  const rows = items.map((i) => ({
    user_id: userId,
    code: i.code,
    suffix: i.suffix,
    count: i.count,
    updated_at: toIso(i.updatedAt),
    condition: i.condition ?? null,
    language: i.language ?? null,
    graded_company: i.graded?.company ?? null,
    graded_grade: i.graded?.grade ?? null,
    acquired_unit_price: i.acquiredUnitPrice ?? null,
    acquired_at: i.acquiredAt ? toIso(i.acquiredAt) : null,
  }));
  const { error } = await sb.from('collection_items').upsert(rows, { onConflict: 'user_id,code,suffix' });
  if (error) throw error;
}

// ─── Settings (LWW, una sola fila jsonb) ────────────────────────────────────

async function reconcileSettings(): Promise<void> {
  const sb = supabase!;
  const { data, error } = await sb
    .from('user_settings')
    .select('data, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;

  const local = getCachedSettings();
  const serverMs = toMs(data?.updated_at);
  const localMs = local?.updatedAt ?? 0;

  if (data && serverMs >= localMs) {
    await applySettings(data.data as Settings);
  } else if (local) {
    await pushSettings();
  }
}

async function pushSettings(): Promise<void> {
  const sb = supabase!;
  const local = getCachedSettings();
  if (!local) return;
  const { error } = await sb
    .from('user_settings')
    .upsert({ user_id: userId, data: local, updated_at: toIso(local.updatedAt) }, { onConflict: 'user_id' });
  if (error) throw error;
}

// ─── Mazos y wishlists (LWW por documento; cards reemplazadas en bloque) ─────

/** Máximo de filas por respuesta (`max_rows` en supabase/config.toml). */
const PAGE = 1000;
/** Ids por filtro `in(...)`, para no pasarse de largo en la URL. */
const ID_CHUNK = 100;

type Row = Record<string, any>;

/** Lee todas las páginas. Una respuesta cortada haría pasar por borrado (o por
 *  vacío) algo que sigue en el servidor. */
async function fetchAll(
  page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Row[]> {
  const out: Row[] = [];
  for (;;) {
    const { data, error } = await page(out.length, out.length + PAGE - 1);
    if (error) throw error;
    if (!data?.length) return out;
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

interface DocTable<T extends SyncDoc> {
  /** Tabla de documentos y sus columnas. */
  table: string;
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

/** Sube un documento. `updated_at` se escribe lo último: si se corta a medias,
 *  la fila sigue pareciendo antigua y se reintenta, y ningún otro dispositivo
 *  adopta un mazo sin cartas creyendo que es la versión nueva. */
async function pushDoc<T extends SyncDoc>(cfg: DocTable<T>, doc: T, isNew: boolean, uid: string): Promise<void> {
  const sb = supabase!;
  if (isNew) {
    const { error } = await sb
      .from(cfg.table)
      .insert({ ...cfg.toRow(doc), user_id: uid, updated_at: toIso(INCOMPLETE_MS) });
    if (error) throw error;
  }
  const { error: delErr } = await sb.from(cfg.cardTable).delete().eq(cfg.fk, doc.id);
  if (delErr) throw delErr;
  const cards = cfg.toCardRows(doc);
  if (cards.length) {
    const { error } = await sb.from(cfg.cardTable).insert(cards);
    if (error) throw error;
  }
  const { error } = await sb
    .from(cfg.table)
    .update({ ...cfg.toRow(doc), updated_at: toIso(doc.updatedAt) })
    .eq('id', doc.id);
  if (error) throw error;
}

async function syncDocs<T extends SyncDoc>(cfg: DocTable<T>): Promise<void> {
  const sb = supabase!;
  const uid = userId!;
  const server = await fetchDocs(cfg, uid);

  // Con la sesión caída, la RLS devuelve listas vacías sin dar error, y eso se
  // leería como "todo borrado en otro dispositivo".
  const { data } = await sb.auth.getSession();
  if (data.session?.user.id !== uid || userId !== uid) throw new Error('session changed during sync');

  const local = await cfg.store.loadForSync();
  const { next, push, remove } = mergeDocs(local, server, uid);
  await cfg.store.replaceAllFromSync(next);

  if (remove.length) {
    const { error } = await sb.from(cfg.table).delete().in('id', remove);
    if (error) throw error;
  }
  const onServer = new Set(server.map((d) => d.id));
  const done = new Map<string, number>();
  try {
    for (const doc of push) {
      await pushDoc(cfg, doc, !onServer.has(doc.id), uid);
      done.set(doc.id, doc.updatedAt ?? 0);
    }
  } finally {
    if (done.size) await cfg.store.markSynced(done, uid);
  }
}

const syncWishlists = () =>
  syncDocs<Wishlist>({
    table: 'wishlists',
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
  });

const syncDecks = () =>
  syncDocs<Deck>({
    table: 'decks',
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
  });
