// Almacén persistente de imágenes de cartas en el dispositivo.
//
// Las imágenes NO viajan dentro del APK (el arte es de Bandai; empaquetarlo
// sería una reclamación fácil). La app las descarga del CDN una vez y las
// guarda en Paths.document/cards/<SET>/<fichero>.webp — almacenamiento
// privado de la app, persistente entre arranques, que Android no purga como
// sí hace con el caché de expo-image. Se borra al desinstalar.
//
// Mismo patrón que settings.ts: estado en memoria + listeners. El estado es
// un Set con las rutas relativas presentes en disco, construido con UN
// recorrido de directorios al arrancar (initImageStore) y mantenido al vuelo
// por downloadImage/clearImageStore — así resolveImageUris() es síncrono.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

const ROOT_NAME = 'cards';
const SUPPORTED = Platform.OS !== 'web';

let ready = false;
let initPromise: Promise<void> | null = null;
let present = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 'images/OP01/OP01-001.webp' → 'OP01/OP01-001.webp' (sin prefijo images/). */
export function toRelPath(imageLocal: string): string {
  return imageLocal.replace(/^\/?images\//, '');
}

function rootDir(): Directory {
  return new Directory(Paths.document, ROOT_NAME);
}

function fileFor(rel: string): File {
  const [set, name] = rel.split('/');
  return new File(new Directory(rootDir(), set), name);
}

/** true si `rel` tiene forma '<SET>/<fichero>' (ambas partes no vacías). */
function isValidRel(rel: string): boolean {
  const parts = rel.split('/');
  return parts.length === 2 && !!parts[0] && !!parts[1];
}

/**
 * Recorre cards/<SET>/ una sola vez y llena `present`. Idempotente y
 * re-entrante: llamadas concurrentes comparten la misma promesa en curso, y
 * tras completarse, llamadas posteriores devuelven inmediatamente. Nunca
 * lanza — en web o ante cualquier error deja el store vacío y la app sigue
 * con el CDN.
 */
export async function initImageStore(): Promise<void> {
  if (ready) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (SUPPORTED) {
      try {
        const root = rootDir();
        if (root.exists) {
          const next = new Set<string>();
          for (const entry of root.list()) {
            if (!(entry instanceof Directory)) continue;
            for (const f of entry.list()) {
              if (f instanceof File) next.add(`${entry.name}/${f.name}`);
            }
          }
          present = next;
        }
      } catch (e) {
        console.warn('[imageStore] init failed', e);
      }
    }
    ready = true;
    emit();
  })();
  return initPromise;
}

export function isImageStoreReady(): boolean {
  return ready;
}

export function hasLocalImage(imageLocal: string): boolean {
  if (!SUPPORTED || !imageLocal) return false;
  const rel = toRelPath(imageLocal);
  return isValidRel(rel) && present.has(rel);
}

/** URI file:// del fichero guardado, o '' si no está en disco (o estamos en web). */
export function localImageUri(imageLocal: string): string {
  if (!hasLocalImage(imageLocal)) return '';
  try {
    return fileFor(toRelPath(imageLocal)).uri;
  } catch (e) {
    console.warn('[imageStore] localImageUri failed', imageLocal, e);
    return '';
  }
}

export function localImageCount(): number {
  return present.size;
}

/**
 * Descarga `url` a cards/<SET>/<fichero>. Si ya existe, no descarga (esto es
 * lo que hace el pack reanudable). Devuelve true si el fichero está en disco
 * al terminar. No lanza: un 404/403 del CDN se registra y se devuelve false.
 */
export async function downloadImage(imageLocal: string, url: string): Promise<boolean> {
  if (!SUPPORTED || !imageLocal || !url) return false;
  const rel = toRelPath(imageLocal);
  if (present.has(rel)) return true;
  try {
    const target = fileFor(rel);
    target.parentDirectory.create({ intermediates: true, idempotent: true });
    await File.downloadFileAsync(url, target, { idempotent: true });
    present.add(rel);
    emit();
    return true;
  } catch (e) {
    console.warn('[imageStore] download failed', rel, e);
    return false;
  }
}

/** Borra cards/ entero y vacía el Set. */
export async function clearImageStore(): Promise<void> {
  if (!SUPPORTED) return;
  try {
    const root = rootDir();
    if (root.exists) root.delete();
  } catch (e) {
    console.warn('[imageStore] clear failed', e);
  }
  present = new Set();
  emit();
}
