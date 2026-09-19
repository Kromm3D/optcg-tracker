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
const PART_SUFFIX = '.part';
const SUPPORTED = Platform.OS !== 'web';

let ready = false;
let initPromise: Promise<void> | null = null;
let present = new Set<string>();
const listeners = new Set<() => void>();
// Descargas en curso por ruta relativa: una petición duplicada espera a la
// existente en vez de abrir un segundo stream sobre el mismo fichero.
const inFlight = new Map<string, Promise<boolean>>();
// URI del directorio raíz (con '/' final), calculada una sola vez. Evita
// construir objetos nativos File/Directory en cada render de cada miniatura.
let rootUri: string | null = null;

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

function getRootUri(): string {
  if (rootUri === null) {
    const uri = rootDir().uri;
    rootUri = uri.endsWith('/') ? uri : `${uri}/`;
  }
  return rootUri;
}

/** Fichero final válido: acaba en .webp y no está vacío (una descarga
 *  truncada por corte de red / cierre de la app nunca debe indexarse). */
function isCompleteImage(f: File): boolean {
  return f.name.endsWith('.webp') && (f.size ?? 0) > 0;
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
              if (!(f instanceof File)) continue;
              if (f.name.endsWith(PART_SUFFIX)) {
                // Resto de una descarga interrumpida: fuera.
                try { f.delete(); } catch {}
                continue;
              }
              if (isCompleteImage(f)) next.add(`${entry.name}/${f.name}`);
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

/** URI file:// del fichero guardado, o '' si no está en disco (o estamos en web).
 *  Devuelve un string plano (sin instanciar File/Directory): esto corre en
 *  el render de cada miniatura de las FlatList. */
export function localImageUri(imageLocal: string): string {
  if (!hasLocalImage(imageLocal)) return '';
  try {
    return `${getRootUri()}${toRelPath(imageLocal)}`;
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
 *
 * Atómico: se descarga a `<fichero>.part` y se renombra al final, así un
 * corte a medias nunca deja un .webp truncado que luego se indexe como
 * presente. Si ya hay una descarga en curso para la misma ruta, se espera a
 * esa en vez de abrir un segundo stream sobre el mismo fichero.
 *
 * No emite a los listeners por fichero (serían miles de re-renders): el
 * progreso fluye por imagePrefetch; el store solo emite en init/clear.
 */
export async function downloadImage(imageLocal: string, url: string): Promise<boolean> {
  if (!SUPPORTED || !imageLocal || !url) return false;
  const rel = toRelPath(imageLocal);
  if (!isValidRel(rel)) return false;
  if (present.has(rel)) return true;
  const running = inFlight.get(rel);
  if (running) return running;

  const task = (async () => {
    let target: File | null = null;
    let part: File | null = null;
    try {
      target = fileFor(rel);
      part = new File(target.parentDirectory, `${target.name}${PART_SUFFIX}`);
      target.parentDirectory.create({ intermediates: true, idempotent: true });
      if (part.exists) part.delete();
      await File.downloadFileAsync(url, part, { idempotent: true });
      if ((part.size ?? 0) <= 0) throw new Error('empty download');
      part.moveSync(target, { overwrite: true });
      present.add(rel);
      return true;
    } catch (e) {
      console.warn('[imageStore] download failed', rel, e);
      try { if (part?.exists) part.delete(); } catch {}
      try { if (target?.exists) target.delete(); } catch {}
      return false;
    } finally {
      inFlight.delete(rel);
    }
  })();
  inFlight.set(rel, task);
  return task;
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
