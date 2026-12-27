// Fusión de documentos (mazos y wishlists) entre este dispositivo y el servidor.
// Función pura, sin red ni almacenamiento: lib/sync.ts hace el resto.
//
// Un documento que está en un solo lado puede ser nuevo o estar borrado en el
// otro. Para distinguirlo (B-19):
//   * borrado AQUÍ  → hay una lápida local (`deleted`).
//   * borrado ALLÍ  → el documento lleva `synced` (ya estuvo en el servidor) y
//     no ha cambiado desde entonces. Si cambió después, gana la edición.
// Que algo falte en local sin lápida nunca borra nada en el servidor.

/** Última versión de un documento que se sabe que estuvo en el servidor. */
export interface SyncMark {
  /** Cuenta en la que se guardó. */
  user: string;
  /** `updatedAt` (ms) de esa versión. */
  at: number;
}

export interface SyncDoc {
  id: string;
  updatedAt?: number;
  deleted?: boolean;
  synced?: SyncMark;
}

/** `updated_at` (ms) de una fila a medio subir: otro dispositivo debe ignorarla. */
export const INCOMPLETE_MS = -1;

export interface MergeResult<T> {
  /** Estado local resultante, lápidas incluidas. */
  next: T[];
  /** Documentos que hay que subir. */
  push: T[];
  /** Ids que hay que borrar del servidor. */
  remove: string[];
}

export function mergeDocs<T extends SyncDoc>(local: T[], server: T[], userId: string): MergeResult<T> {
  const serverById = new Map(server.map((d) => [d.id, d]));
  const localIds = new Set(local.map((d) => d.id));
  const out: MergeResult<T> = { next: [], push: [], remove: [] };
  const adopt = (d: T) => out.next.push({ ...d, synced: { user: userId, at: d.updatedAt ?? 0 } });

  for (const doc of local) {
    const mine = doc.updatedAt ?? 0;
    const srv = serverById.get(doc.id);

    // De otra cuenta usada en este dispositivo: se conserva, pero no se sube.
    if (!srv && doc.synced && doc.synced.user !== userId) {
      out.next.push(doc);
      continue;
    }
    if (srv && (srv.updatedAt ?? 0) > mine) {
      adopt(srv);
      continue;
    }
    if (doc.deleted) {
      out.next.push(doc);
      if (srv) out.remove.push(doc.id);
      continue;
    }
    if (!srv) {
      if (doc.synced?.at === mine) continue; // borrado en otro dispositivo
      out.next.push(doc);
      out.push.push(doc);
      continue;
    }
    // Otro dispositivo la está subiendo: no le echamos encima una copia sin cambios.
    if (srv.updatedAt === INCOMPLETE_MS && doc.synced?.at === mine) {
      out.next.push(doc);
      continue;
    }
    if ((srv.updatedAt ?? 0) === mine) {
      adopt(doc);
      continue;
    }
    out.next.push(doc);
    out.push.push(doc);
  }

  for (const srv of server) {
    if (!localIds.has(srv.id) && (srv.updatedAt ?? 0) > INCOMPLETE_MS) adopt(srv);
  }
  return out;
}
