// Pack de imágenes offline — descarga el arte de cada carta directamente del
// sitio oficial (image_source) y el box art del CDN propio, al almacenamiento
// persistente del dispositivo (lib/imageStore.ts), para que la app funcione
// sin conexión tras la primera descarga.
//
// Reanudable: los ficheros ya presentes en disco se saltan, así que pausar
// (o que el sistema mate la app) y volver a descargar solo baja lo que falta.
//
// Fallos: un 404 es de ESA imagen (se cuenta en `failed` y se sigue). Un fallo
// de red, de servidor o una conexión colgada se reintenta con espera; si se
// acumulan PAUSE_AFTER_FAILURES sin un solo éxito, el pack se PAUSA y se dice
// por qué, en vez de recorrer 5000 imágenes marcándolas como fallidas.
//
// El estado de la descarga vive AQUÍ (mismo patrón que settings.ts: estado en
// memoria + listeners + subscribe), no en la pantalla: salir de Ajustes y
// volver muestra el progreso real en vez de ofrecer "Reanudar" y arrancar una
// segunda descarga sobre los mismos ficheros.

import { CARD_LIST } from '../data/loadIndex';
import { imageUrl } from './images';
import {
  clearImageStore,
  downloadImage,
  hasLocalImage,
  localImageBytes,
  type DownloadFailure,
} from './imageStore';
import { boxArtLocalPath, boxArtSetCodes } from './setBoxArt';

export type PrefetchProgress = {
  done: number;
  total: number;
  failed: number;
  /** En disco más lo que va llegando. */
  bytesDone: number;
  /** Estimación del pack completo (ver estimateTotalBytes). */
  bytesTotal: number;
  /** Bytes por segundo suavizados; null hasta tener unos segundos de datos. */
  speed: number | null;
  /** Segundos que quedan; null si no se puede saber. */
  eta: number | null;
  /** true mientras los últimos intentos están fallando. */
  retrying: boolean;
};

/** Por qué se ha parado sola la descarga. */
export type PauseReason = 'network' | 'server' | 'storage';

// El cliente nativo (OkHttp) ya no pasa de 5 peticiones por host: con más
// workers las sobrantes esperan en su cola y parecerían colgadas.
const CONCURRENCY = 5;
const RETRY_DELAYS_MS = [1000, 3000, 8000];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
// 3 rondas de los 5 workers: se pausa antes de que ninguna imagen agote sus
// intentos.
const PAUSE_AFTER_FAILURES = 15;

// Media medida el 2026-12-27 sobre 100 imágenes (ver
// docs/IMAGE_DOWNLOAD_THROUGHPUT.md). Se corrige con lo que se va bajando.
export const AVERAGE_IMAGE_BYTES = 305_000;
// Peso de esa media, en "ficheros ya vistos", frente a los de esta sesión.
const AVERAGE_WEIGHT = 100;
const SPEED_SMOOTHING = 0.2;
const SPEED_WARMUP_TICKS = 5;

type Job = { imageLocal: string; url: string };

// --- Estado del módulo -----------------------------------------------------

let running: Promise<boolean> | null = null;
let progress: PrefetchProgress | null = null;
let abort = new AbortController();
// "Reanudar" pulsado mientras la pausa aún se estaba cerrando.
let restart = false;
let lastFailed = 0;
let pauseReason: PauseReason | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** true mientras hay una descarga del pack en curso (no una ya pausada). */
export function isPrefetching(): boolean {
  return running !== null && (!abort.signal.aborted || restart);
}

/** Progreso de la descarga en curso, o null si no hay ninguna. */
export function getPrefetchProgress(): PrefetchProgress | null {
  return progress;
}

/** Ficheros que no existen o fallaron en la última descarga. */
export function getLastFailed(): number {
  return lastFailed;
}

/** Motivo por el que la última descarga se pausó sola, o null. */
export function getPauseReason(): PauseReason | null {
  return pauseReason;
}

/** Pausa: corta las descargas en vuelo. Lo ya bajado se queda. */
export function cancelPrefetch(): void {
  if (!running) return;
  restart = false;
  abort.abort();
  emit();
}

// --- Trabajos --------------------------------------------------------------

function allJobs(): Job[] {
  const jobs: Job[] = [];
  for (const card of CARD_LIST) {
    for (const v of card.variants) {
      const url = v.image_source;
      if (url) jobs.push({ imageLocal: v.image_local, url });
    }
  }
  // El box art de los sets que lo tienen también forma parte del pack: sin
  // esto, los banners de set quedaban en blanco sin conexión.
  for (const code of boxArtSetCodes()) {
    const path = boxArtLocalPath(code);
    if (!path) continue;
    const url = imageUrl(path);
    if (url) jobs.push({ imageLocal: path, url });
  }
  return jobs;
}

export function countAllImageUrls(): number {
  return allJobs().length;
}

/** Cuántas faltan en disco (lo que realmente se va a descargar). */
export function countMissingImages(): number {
  return allJobs().filter((j) => !hasLocalImage(j.imageLocal)).length;
}

/** Espera cancelable: pausar no tiene que aguardar al siguiente reintento. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

function toPauseReason(f: DownloadFailure): PauseReason {
  return f === 'server' || f === 'storage' ? f : 'network';
}

/** Una pasada por todo lo que falta. true si la recorrió entera. */
async function runPass(): Promise<boolean> {
  abort = new AbortController();
  const { signal } = abort;
  pauseReason = null;
  lastFailed = 0;

  const all = allJobs();
  const jobs = all.filter((j) => !hasLocalImage(j.imageLocal));
  const total = all.length;
  const present = total - jobs.length;

  let processed = 0;
  let failed = 0;
  let consecutive = 0;
  let gaveUp = 0; // agotaron los reintentos por red/servidor
  let lastFailure: DownloadFailure = 'network';
  let sessionFiles = 0;
  let sessionFileBytes = 0;
  const inFlightBytes = new Map<number, number>();
  // Todo lo recibido, incluido lo que luego se tira: es para la velocidad.
  let received = 0;
  let speed: number | null = null;
  let ticks = 0;
  let lastTick = Date.now();
  let lastReceived = 0;

  const publish = () => {
    let partial = 0;
    for (const b of inFlightBytes.values()) partial += b;
    const average =
      (AVERAGE_IMAGE_BYTES * AVERAGE_WEIGHT + sessionFileBytes) / (AVERAGE_WEIGHT + sessionFiles);
    const stored = localImageBytes();
    const remaining = Math.max(0, total - present - processed) * average;
    const bytesDone = stored + partial;
    const bytesTotal = Math.max(bytesDone, stored + remaining);
    const shown = ticks >= SPEED_WARMUP_TICKS ? speed : null;
    progress = {
      done: present + processed,
      total,
      failed,
      bytesDone,
      bytesTotal,
      speed: shown,
      eta: shown && shown > 1000 ? (bytesTotal - bytesDone) / shown : null,
      retrying: consecutive > 0,
    };
    emit();
  };

  const tick = setInterval(() => {
    const now = Date.now();
    const seconds = (now - lastTick) / 1000;
    if (seconds <= 0) return;
    const sample = (received - lastReceived) / seconds;
    speed = speed === null ? sample : speed + SPEED_SMOOTHING * (sample - speed);
    ticks++;
    lastTick = now;
    lastReceived = received;
    publish();
  }, 1000);

  const pause = (reason: PauseReason) => {
    pauseReason = reason;
    abort.abort();
  };

  const download = async (i: number) => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS && !signal.aborted; attempt++) {
      let written = 0;
      const result = await downloadImage(jobs[i].imageLocal, jobs[i].url, {
        signal,
        onBytes: (n) => {
          received += Math.max(0, n - written);
          written = n;
          inFlightBytes.set(i, n);
        },
      });
      inFlightBytes.delete(i);

      if (result.ok) {
        received += Math.max(0, result.bytes - written);
        sessionFiles++;
        sessionFileBytes += result.bytes;
        consecutive = 0;
        processed++;
        return;
      }
      if (result.reason === 'aborted' || signal.aborted) return;
      if (result.reason === 'missing') {
        consecutive = 0; // el servidor contesta: la conexión está bien
        failed++;
        processed++;
        return;
      }
      lastFailure = result.reason;
      consecutive++;
      if (result.reason === 'storage' || consecutive >= PAUSE_AFTER_FAILURES) {
        pause(toPauseReason(result.reason));
        return;
      }
      publish();
      if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt], signal);
    }
    if (signal.aborted) return;
    gaveUp++;
    failed++;
    processed++;
  };

  try {
    publish();
    // Cola continua: CONCURRENCY workers sacan trabajos de un índice
    // compartido, así una descarga lenta no frena a las demás.
    let next = 0;
    const worker = async () => {
      while (!signal.aborted) {
        const i = next++;
        if (i >= jobs.length) return;
        await download(i);
        publish();
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));

    // Cola demasiado corta para llegar al umbral (quedaban pocas imágenes y
    // no hay red): sigue siendo un problema de conexión, no de esas imágenes.
    if (
      !signal.aborted &&
      gaveUp > 0 &&
      consecutive >= MAX_ATTEMPTS &&
      (toPauseReason(lastFailure) === 'network' || consecutive > MAX_ATTEMPTS)
    ) {
      pauseReason = toPauseReason(lastFailure);
    }
    return !signal.aborted && pauseReason === null;
  } finally {
    clearInterval(tick);
    // Al pausarse sola, los reintentos agotados no son "imágenes fallidas".
    lastFailed = pauseReason ? failed - gaveUp : failed;
  }
}

/**
 * Descarga al disco, con una cola de CONCURRENCY a la vez, todo lo que falte.
 * Devuelve true si recorrió todo (aunque haya `failed` > 0), false si se pausó
 * (a mano o sola, ver getPauseReason).
 *
 * Si ya hay una descarga en curso devuelve ESA promesa sin arrancar otra:
 * dos bucles sobre los mismos ficheros escribirían el mismo path a la vez. Si
 * estaba cerrándose tras una pausa, arranca otra pasada al terminar.
 */
export function prefetchAllImages(): Promise<boolean> {
  if (running) {
    if (abort.signal.aborted) {
      restart = true;
      emit();
    }
    return running;
  }
  running = (async () => {
    try {
      let completed: boolean;
      do {
        restart = false;
        completed = await runPass();
      } while (restart);
      return completed;
    } finally {
      progress = null;
      running = null;
      restart = false;
      emit();
    }
  })();
  emit();
  return running;
}

/** Borra el pack del disco. La app vuelve a usar el CDN. */
export async function deleteImagePack(): Promise<void> {
  // Una descarga aún cerrándose escribiría sobre la carpeta recién borrada.
  cancelPrefetch();
  await running;
  lastFailed = 0;
  pauseReason = null;
  await clearImageStore();
  emit();
}
