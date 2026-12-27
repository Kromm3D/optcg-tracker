// El arte de cada carta ya no pasa nunca por nuestro CDN (ver resolveImageUris
// más abajo): solo `image_source` (sitio oficial) o el almacenamiento local.
// `imageUrl()` se conserva aquí exclusivamente para box art (lib/setBoxArt.ts)
// y datos (data/index.json, meta.json, hashes.json) — arte del set, no de
// cada carta, decisión aparte y documentada en AGENTS.md.

import { Platform } from 'react-native';
import { IMAGE_BASE_URL, CDN_AVAILABLE, WEB_IMAGES_BASE_URL, WEB_IMAGES_ENABLED } from '../config';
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
 * El arte DE CADA CARTA ya no se sirve nunca desde nuestro CDN propio (evita
 * redistribuir arte con copyright de Bandai desde infraestructura nuestra):
 * la única fuente de red es `image_source`, el sitio oficial. El
 * almacenamiento local (lib/imageStore.ts) es lo único que puede evitar esa
 * petición de red. `imageUrl()`/CDN_AVAILABLE se conservan solo para box art
 * (lib/setBoxArt.ts) y datos — arte del set, no de cada carta, decisión
 * aparte y documentada en AGENTS.md.
 */
export function resolveImageUris(v: Pick<Variant, 'image_local' | 'image_source'>): {
  uri: string;
  fallback?: string;
} {
  // Web: el sitio oficial bloquea el hotlink (CORP same-site), así que o hay
  // copia propia en el bucket o no hay arte (CachedImage pinta el marcador).
  if (Platform.OS === 'web') {
    const rel = (v.image_local || '').replace(/^\/?(images\/)?/, '');
    return { uri: WEB_IMAGES_ENABLED && WEB_IMAGES_BASE_URL && rel ? `${WEB_IMAGES_BASE_URL}/${rel}` : '' };
  }
  const local = localImageUri(v.image_local);
  if (local) return { uri: local, fallback: v.image_source || undefined };
  return { uri: v.image_source };
}
