// Lo que comparten las páginas públicas (`/u/:username` y su wishlist).

import { Platform } from 'react-native';
import { PUBLIC_WEB_BASE } from '../config';

/** URL del binder público de un usuario. En web el dominio es el de la propia
 *  página (el de config.ts es un placeholder hasta que se despliegue). */
export function publicUserUrl(username: string): string {
  const base = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : PUBLIC_WEB_BASE;
  return `${base}/u/${encodeURIComponent(username)}`;
}

/** Para buscar un username exacto con `ilike`: `_` y `%` son comodines, y `_`
 *  es normal en un nombre. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
