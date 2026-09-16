// Construye la URL final de una imagen a partir de `image_local` del índice.
// Lo aislamos en un único módulo para poder cambiar la estrategia (CDN,
// raw.githubusercontent, servidor propio) en un solo sitio.

import { IMAGE_BASE_URL, CDN_AVAILABLE } from '../config';
import type { Variant } from '../types';
import { localImageUri } from './imageStore';

/**
 * Devuelve la URL del CDN para una ruta local.
 * Ej.: imageUrl("images/OP01/OP01-001.jpg") ->
 *   https://cdn.jsdelivr.net/gh/USUARIO/REPO@main/images/OP01/OP01-001.jpg
 *
 * Si CDN_AVAILABLE=false (repo demasiado grande / no pusheado) devuelve ''
 * para que CachedImage use directamente el fallback image_source.
 */
export function imageUrl(imageLocal: string): string {
  if (!imageLocal || !CDN_AVAILABLE) return '';
  const path = imageLocal.startsWith('/') ? imageLocal : '/' + imageLocal;
  return IMAGE_BASE_URL + path;
}

/**
 * Returns { uri, fallback? } ready to pass to <CachedImage>.
 *
 * Local (pack descargado) → uri = file://…, fallback = CDN.
 * CDN available          → uri = jsDelivr URL (.webp comprimido del repo),
 *                          fallback = image_source (sitio oficial) por si 403/404.
 * CDN blocked            → uri = image_source, no fallback.
 *
 * El fichero local se busca en un Set en memoria (lib/imageStore.ts), así que
 * esta función sigue siendo síncrona y barata para FlatList.
 */
export function resolveImageUris(v: Pick<Variant, 'image_local' | 'image_source'>): {
  uri: string;
  fallback?: string;
} {
  const cdn = imageUrl(v.image_local);
  const local = localImageUri(v.image_local);
  if (local) return { uri: local, fallback: cdn || v.image_source || undefined };
  if (cdn) return { uri: cdn, fallback: v.image_source || undefined };
  return { uri: v.image_source };
}
