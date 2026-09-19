// Pack de imágenes offline — descarga el arte de cada carta directamente del
// sitio oficial (image_source) y el box art del CDN propio, al almacenamiento
// persistente del dispositivo (lib/imageStore.ts), para que la app funcione
// sin conexión tras la primera descarga.
//
// Reanudable: los ficheros ya presentes en disco se saltan, así que cancelar
// y volver a pulsar "Descargar" continúa donde se quedó. Los fallos por
// fichero (403/404 del CDN) no abortan el pack: se cuentan en `failed`.
//
// El estado de la descarga vive AQUÍ (mismo patrón que settings.ts: estado en
// memoria + listeners + subscribe), no en la pantalla: salir de Ajustes y
// volver muestra el progreso real en vez de ofrecer "Reanudar" y arrancar una
// segunda descarga sobre los mismos ficheros.

import { CARD_LIST } from '../data/loadIndex';
import { imageUrl } from './images';
import { clearImageStore, downloadImage, hasLocalImage } from './imageStore';
import { boxArtLocalPath, boxArtSetCodes } from './setBoxArt';

export type PrefetchProgress = { done: number; total: number; failed: number };

const BATCH = 8;

type Job = { imageLocal: string; url: string };

// --- Estado del módulo -----------------------------------------------------

let running: Promise<boolean> | null = null;
let progress: PrefetchProgress | null = null;
let cancelled = false;
let lastFailed = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** true mientras hay una descarga del pack en curso. */
export function isPrefetching(): boolean {
  return running !== null;
}

/** Progreso de la descarga en curso, o null si no hay ninguna. */
export function getPrefetchProgress(): PrefetchProgress | null {
  return progress;
}

/** Ficheros que fallaron en la última descarga terminada. */
export function getLastFailed(): number {
  return lastFailed;
}

/** Pide parar. La descarga acaba el lote en curso y termina limpiamente. */
export function cancelPrefetch(): void {
  if (!running) return;
  cancelled = true;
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

/**
 * Descarga al disco, en lotes de BATCH, todo lo que falte. Devuelve true si
 * recorrió todo (aunque haya `failed` > 0), false si se canceló.
 *
 * Si ya hay una descarga en curso devuelve ESA promesa sin arrancar otra:
 * dos bucles sobre los mismos ficheros escribirían el mismo path a la vez.
 */
export function prefetchAllImages(): Promise<boolean> {
  if (running) return running;
  cancelled = false;
  lastFailed = 0;
  // El progreso se fija ANTES de crear la promesa: el primer emit() ya debe
  // ver isPrefetching() === true.
  progress = { done: 0, total: 0, failed: 0 };
  running = (async () => {
    try {
      const jobs = allJobs();
      const total = jobs.length;
      let done = 0;
      let failed = 0;
      progress = { done, total, failed };
      emit();

      for (let i = 0; i < jobs.length; i += BATCH) {
        if (cancelled) return false;
        const batch = jobs.slice(i, i + BATCH);
        const results = await Promise.all(batch.map((j) => downloadImage(j.imageLocal, j.url)));
        failed += results.filter((ok) => !ok).length;
        done = Math.min(i + BATCH, total);
        progress = { done, total, failed };
        emit();
      }
      return true;
    } finally {
      lastFailed = progress?.failed ?? 0;
      progress = null;
      running = null;
      cancelled = false;
      emit();
    }
  })();
  emit();
  return running;
}

/** Borra el pack del disco. La app vuelve a usar el CDN. */
export async function deleteImagePack(): Promise<void> {
  lastFailed = 0;
  await clearImageStore();
  emit();
}
