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
// Ruta relativa → tamaño en bytes (para enseñar MB reales, no estimados).
let present = new Map<string, number>();
let presentBytes = 0;
const listeners = new Set<() => void>();
// Descargas en curso por ruta relativa: una petición duplicada espera a la
// existente en vez de abrir un segundo stream sobre el mismo fichero.
const inFlight = new Map<string, Promise<DownloadResult>>();
// URI del directorio raíz (con '/' final), calculada una sola vez. Evita
// construir objetos nativos File/Directory en cada render de cada miniatura.
let rootUri: string | null = null;

// Sin un solo byte nuevo durante este tiempo, la descarga se da por colgada.
// Los timeouts de OkHttp (10 s) suelen saltar antes en Android; esto cubre iOS
// (60 s) y cualquier caso en que el nativo no corte.
export const STALL_TIMEOUT_MS = 30_000;

/**
 * Por qué no está el fichero:
 *  - missing: el servidor contesta que ESA imagen no existe (404/410).
 *  - server: el servidor contesta otro error (403, 429, 5xx).
 *  - network: no se llegó al servidor, se cortó, o lo recibido no es una imagen.
 *  - stall: conexión abierta pero sin datos.
 *  - storage: no se pudo escribir (disco lleno).
 *  - aborted: lo ha parado quien llamaba.
 */
export type DownloadFailure = 'missing' | 'server' | 'network' | 'stall' | 'storage' | 'aborted';
export type DownloadResult = { ok: true; bytes: number } | { ok: false; reason: DownloadFailure };

export type DownloadControls = {
  signal?: AbortSignal;
  /** Bytes escritos hasta ahora de ESTE fichero. */
  onBytes?: (written: number) => void;
};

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
          const next = new Map<string, number>();
          let bytes = 0;
          for (const entry of root.list()) {
            if (!(entry instanceof Directory)) continue;
            for (const f of entry.list()) {
              if (!(f instanceof File)) continue;
              if (f.name.endsWith(PART_SUFFIX)) {
                // Resto de una descarga interrumpida: fuera.
                try { f.delete(); } catch {}
                continue;
              }
              if (isCompleteImage(f)) {
                const size = f.size ?? 0;
                next.set(`${entry.name}/${f.name}`, size);
                bytes += size;
              }
            }
          }
          present = next;
          presentBytes = bytes;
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

export function localImageBytes(): number {
  return presentBytes;
}

/** El servidor (o un wifi con portal de acceso) puede contestar 200 con HTML:
 *  eso no se puede guardar como si fuera la imagen. */
function looksLikeImage(f: File): boolean {
  const handle = f.open();
  try {
    const b = handle.readBytes(12);
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const webp = b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45;
    return png || jpg || webp;
  } finally {
    handle.close();
  }
}

/** El nativo solo da un mensaje de texto ("response has status: 404",
 *  "Unable to resolve host…"), así que se clasifica leyéndolo. */
function classifyError(e: unknown): DownloadFailure {
  const msg = String((e as { message?: unknown })?.message ?? e);
  const status = /(?:status:?|HTTP)\s*(\d{3})/i.exec(msg)?.[1];
  if (status === '404' || status === '410') return 'missing';
  if (status) return 'server';
  if (/ENOSPC|no space left|not enough space|disk full/i.test(msg)) return 'storage';
  return 'network';
}

/**
 * Descarga `url` a cards/<SET>/<fichero>. Si ya existe, no descarga (esto es
 * lo que hace el pack reanudable). No lanza: devuelve el motivo del fallo.
 *
 * Atómico: se descarga a `<fichero>.part` y se renombra al final, así un
 * corte a medias nunca deja un .webp truncado que luego se indexe como
 * presente. Si ya hay una descarga en curso para la misma ruta, se espera a
 * esa en vez de abrir un segundo stream sobre el mismo fichero.
 *
 * Se corta sola si pasan STALL_TIMEOUT_MS sin recibir nada, o al abortar
 * `controls.signal`.
 *
 * No emite a los listeners por fichero (serían miles de re-renders): el
 * progreso fluye por imagePrefetch; el store solo emite en init/clear.
 */
export async function downloadImage(
  imageLocal: string,
  url: string,
  controls: DownloadControls = {},
): Promise<DownloadResult> {
  if (!SUPPORTED || !imageLocal || !url) return { ok: false, reason: 'missing' };
  const rel = toRelPath(imageLocal);
  if (!isValidRel(rel)) return { ok: false, reason: 'missing' };
  if (present.has(rel)) return { ok: true, bytes: 0 };
  const running = inFlight.get(rel);
  if (running) return running;

  const task = (async (): Promise<DownloadResult> => {
    let target: File | null = null;
    let part: File | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stalled = false;
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    const armStallTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; abort.abort(); }, STALL_TIMEOUT_MS);
    };
    try {
      if (controls.signal?.aborted) return { ok: false, reason: 'aborted' };
      controls.signal?.addEventListener('abort', onAbort);
      target = fileFor(rel);
      part = new File(target.parentDirectory, `${target.name}${PART_SUFFIX}`);
      target.parentDirectory.create({ intermediates: true, idempotent: true });
      if (part.exists) part.delete();
      armStallTimer();
      await File.downloadFileAsync(url, part, {
        idempotent: true,
        signal: abort.signal,
        onProgress: ({ bytesWritten }) => {
          armStallTimer();
          controls.onBytes?.(bytesWritten);
        },
      });
      const bytes = part.size ?? 0;
      if (bytes <= 0 || !looksLikeImage(part)) throw new Error('not an image');
      part.moveSync(target, { overwrite: true });
      presentBytes += bytes - (present.get(rel) ?? 0);
      present.set(rel, bytes);
      return { ok: true, bytes };
    } catch (e) {
      try { if (part?.exists) part.delete(); } catch {}
      try { if (target?.exists) target.delete(); } catch {}
      if (stalled) return { ok: false, reason: 'stall' };
      if (controls.signal?.aborted) return { ok: false, reason: 'aborted' };
      console.warn('[imageStore] download failed', rel, e);
      return { ok: false, reason: classifyError(e) };
    } finally {
      clearTimeout(timer);
      controls.signal?.removeEventListener('abort', onAbort);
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
  present = new Map();
  presentBytes = 0;
  emit();
}
