// Pack de imágenes offline — descarga todas las imágenes del CDN al
// almacenamiento persistente del dispositivo (lib/imageStore.ts), para que la
// app funcione sin conexión tras la primera descarga.
//
// Reanudable: los ficheros ya presentes en disco se saltan, así que cancelar
// y volver a pulsar "Descargar" continúa donde se quedó. Los fallos por
// fichero (403/404 del CDN) no abortan el pack: se cuentan en `failed`.

import { CARD_LIST } from '../data/loadIndex';
import { imageUrl } from './images';
import { clearImageStore, downloadImage, hasLocalImage } from './imageStore';

export type PrefetchProgress = { done: number; total: number; failed: number };
export type PrefetchCancel = { cancelled: boolean };

const BATCH = 8;

type Job = { imageLocal: string; url: string };

function allJobs(): Job[] {
  const jobs: Job[] = [];
  for (const card of CARD_LIST) {
    for (const v of card.variants) {
      const url = imageUrl(v.image_local);
      if (url) jobs.push({ imageLocal: v.image_local, url });
    }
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
 * Descarga al disco, en lotes de BATCH, todo lo que falte. Llama a onProgress
 * tras cada lote. Si cancel.cancelled = true, para limpiamente.
 * Devuelve true si recorrió todo (aunque haya `failed` > 0), false si se canceló.
 */
export async function prefetchAllImages(
  onProgress: (p: PrefetchProgress) => void,
  cancel: PrefetchCancel,
): Promise<boolean> {
  const jobs = allJobs();
  const total = jobs.length;
  let done = 0;
  let failed = 0;
  onProgress({ done, total, failed });

  for (let i = 0; i < jobs.length; i += BATCH) {
    if (cancel.cancelled) return false;
    const batch = jobs.slice(i, i + BATCH);
    const results = await Promise.all(batch.map((j) => downloadImage(j.imageLocal, j.url)));
    failed += results.filter((ok) => !ok).length;
    done = Math.min(i + BATCH, total);
    onProgress({ done, total, failed });
  }
  return true;
}

/** Borra el pack del disco. La app vuelve a usar el CDN. */
export async function deleteImagePack(): Promise<void> {
  await clearImageStore();
}
