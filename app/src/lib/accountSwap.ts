// Antes de sincronizar la cuenta B, deja en el dispositivo los datos de B y
// aparta los de la anterior. Nada se borra. El protocolo en disco está en
// lib/accountData.ts.

import * as account from './accountData';
import type { AccountData, Owner } from './accountData';
import * as collection from './collection';
import * as decks from './decks';
import * as settings from './settings';
import * as wishlists from './wishlists';

/** Cambio anotado en el diario que no llegó a terminar de escribirse. */
let unfinished: Owner | null = null;

export async function ensureOwner(user: string): Promise<void> {
  await account.ready();
  // Fuera del lock: leer un store puede necesitarlo.
  await Promise.all([collection.listCollection(), decks.loadForSync(), wishlists.loadForSync(), settings.loadSettings()]);
  await account.withLock(() => swapTo(user));
}

/** Cambia las tres cachés de golpe (sin `await`) y devuelve lo que había. */
function exchange(next: AccountData): AccountData {
  return {
    collection: collection.exchangeCache(next.collection),
    decks: decks.exchangeCache(next.decks),
    wishlists: wishlists.exchangeCache(next.wishlists),
  };
}

/** Lo más nuevo de cada entrada: otra pestaña pudo escribir algo que esta
 *  memoria no tiene. */
function newest(disk: AccountData, memory: AccountData): AccountData {
  const out = {} as AccountData;
  for (const d of Object.keys(memory) as account.Domain[]) {
    out[d] = { ...disk[d] };
    for (const [key, item] of Object.entries(memory[d])) {
      if (!out[d][key] || (item.updatedAt ?? 0) >= (out[d][key].updatedAt ?? 0)) out[d][key] = item;
    }
  }
  return out;
}

/** Instalaciones sin dueño anotado: lo dicen las marcas `synced`. Si no hay
 *  ninguna, los datos son de quien sincroniza ahora (unión del primer login). */
async function inferOwner(user: string): Promise<string> {
  const docs = [...(await decks.loadForSync()), ...(await wishlists.loadForSync())];
  const marks = docs.flatMap((d) => (d.synced ? [d.synced] : []));
  if (!marks.length || marks.some((m) => m.user === user)) return user;
  return marks.reduce((a, b) => (b.at > a.at ? b : a)).user;
}

/** Lo que hay ahora en memoria. */
function current(): AccountData {
  const data = exchange({ collection: {}, decks: {}, wishlists: {} });
  exchange(data);
  return data;
}

/** Reintenta el final de un cambio cuya escritura falló, sin perder lo editado
 *  desde entonces. */
async function finish(to: Owner): Promise<void> {
  const release = account.holdWrites();
  try {
    const data = current();
    await account.writeStash(to.user, data);
    await account.commit(to, data);
  } finally {
    release();
  }
}

async function swapTo(user: string): Promise<void> {
  await account.reloadIfChanged();
  if (unfinished) {
    await finish(unfinished);
    unfinished = null;
    account.setOwnPending(false);
  }
  let owner = await account.readOwner();
  if (!owner) {
    owner = { user: await inferOwner(user), gen: 0 };
    await account.saveOwner(owner);
  }
  if (owner.user === user) return account.markLoaded(owner);

  const to: Owner = { user, gen: owner.gen + 1 };
  const release = account.holdWrites();
  try {
    await collection.flush();
    const disk = await account.readData((d) => account.DATA_KEYS[d]);
    const theirs = await account.readStash(user);
    const mine = newest(disk, exchange(theirs));
    try {
      await account.writeStash(owner.user, mine);
      await account.writeJournal(to);
    } catch (e) {
      exchange(mine); // no ha cambiado nada en disco que cuente
      throw e;
    }
    settings.forgetSyncStamp();
    try {
      await account.commit(to, current());
    } catch (e) {
      unfinished = to;
      account.setOwnPending(true);
      throw e;
    }
  } finally {
    release();
  }
}
