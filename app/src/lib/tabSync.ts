// Web: dos pestañas de la misma cuenta comparten `localStorage` pero cada una
// tiene su memoria, y escribir un store entero desde una memoria atrasada
// borraba lo hecho en la otra. Cada store trae lo del disco antes de leer y de
// escribir, y lo une registro a registro por `updatedAt` (lápidas incluidas).
// Los stores sin fecha por registro (ajustes, historial de valor, trade,
// alertas) adoptan el disco entero antes de escribir (`pull(false)`).
// En nativo no hace nada.

import { Platform } from 'react-native';

const web = Platform.OS === 'web' && typeof window !== 'undefined';

type Entries = Record<string, any>;

/** Une dos mapas quedándose con lo más nuevo de cada entrada. En empate gana la
 *  memoria, salvo que la otra copia sepa de una subida posterior (`synced`). */
export function mergeNewest<M extends Entries>(disk: M, memory: M): M {
  const out: Entries = { ...disk };
  for (const [key, mine] of Object.entries(memory)) {
    const theirs = out[key];
    const diff = (mine.updatedAt ?? 0) - (theirs?.updatedAt ?? 0);
    if (!theirs || diff > 0 || (diff === 0 && (theirs.synced?.at ?? -1) <= (mine.synced?.at ?? -1))) {
      out[key] = mine;
    }
  }
  return out as M;
}

export function mirrorDisk<M extends Entries>(key: string, get: () => M | null, set: (next: M) => void) {
  /** Lo último del disco que ya está en memoria. */
  let seen: string | null = null;
  return {
    saw(raw: string | null): void {
      seen = raw;
    },
    /** Trae lo escrito por otra pestaña. `keep`: en memoria hay cambios aún sin
     *  escribir. Sin ellos el disco manda, también en lo que ya no está. Solo
     *  llamar si disco y memoria son de la misma cuenta. */
    pull(keep: boolean): void {
      const memory = get();
      if (!web || !memory) return;
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === seen) return;
      seen = raw;
      const disk = JSON.parse(raw) as M;
      set(keep ? mergeNewest(disk, memory) : disk);
    },
    /** Avisa cuando otra pestaña escribe. */
    listen(onChange: () => void): void {
      if (web) window.addEventListener('storage', (e: StorageEvent) => e.key === key && onChange());
    },
  };
}
