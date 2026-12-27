// Copia en disco del índice remoto que el usuario aceptó (índice + hashes), para
// que sobreviva a reinicios. Un solo fichero en Paths.document, escrito a
// `.part` y renombrado (como imageStore.ts): nunca queda índice nuevo con
// hashes viejos ni un JSON a medias. No va en AsyncStorage porque en Android una
// fila no admite más de ~2 MB.
//
// En web no hay fichero: remoteIndex.ts vuelve a descargarlo.

import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

const FILE_NAME = 'remote-index.json';
const SUPPORTED = Platform.OS !== 'web';

const target = () => new File(Paths.document, FILE_NAME);

/** El contenido guardado, o null si no hay o no se puede leer (y entonces se borra). */
export async function readStoredIndex(): Promise<unknown> {
  if (!SUPPORTED) return null;
  try {
    const file = target();
    if (!file.exists) return null;
    return JSON.parse(await file.text());
  } catch (e) {
    console.warn('[indexStore] read failed', e);
    deleteStoredIndex();
    return null;
  }
}

/** Nunca lanza: si falla, el siguiente arranque lo vuelve a descargar. */
export function writeStoredIndex(data: unknown): void {
  if (!SUPPORTED) return;
  try {
    const part = new File(Paths.document, `${FILE_NAME}.part`);
    if (part.exists) part.delete();
    part.create();
    part.write(JSON.stringify(data));
    part.moveSync(target(), { overwrite: true });
  } catch (e) {
    console.warn('[indexStore] write failed', e);
  }
}

export function deleteStoredIndex(): void {
  if (!SUPPORTED) return;
  try {
    const file = target();
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('[indexStore] delete failed', e);
  }
}
