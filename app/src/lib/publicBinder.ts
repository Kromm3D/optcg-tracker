// publicBinder.ts — leer el binder de alguien por su nombre de usuario, sin
// tener cuenta ni ser su amigo.
//
// Es el mismo dato que sirve `lib/friends.ts`, pero por una puerta distinta:
// allí el permiso viene de una amistad aceptada; aquí, de que el dueño haya
// puesto ese recurso en 'public'. La migración 0004 abrió esas lecturas al rol
// `anon`, así que este módulo funciona con la sesión que haya — incluida
// ninguna.
//
// Un `null` de `fetchPublicBinder` significa "no hay nada público que ver":
// puede ser un usuario que no existe o uno que no comparte. Se devuelven
// iguales a propósito — distinguirlos convertiría el enlace en un oráculo para
// averiguar qué nombres de usuario están registrados.

import { supabase } from './supabase';
import { escapeLike, publicUserUrl } from './publicLinks';
import { fetchAll, type Row } from './fetchAll';
import type { CollectionItem, FriendProfile } from '../types';

export interface PublicBinder {
  profile: FriendProfile;
  collection: CollectionItem[];
}

/** URL canónica del binder público de un usuario. */
export const publicBinderUrl = publicUserUrl;

export async function fetchPublicBinder(username: string): Promise<PublicBinder | null> {
  if (!supabase) return null;

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_url')
    .ilike('username', escapeLike(username))
    .maybeSingle();
  if (error || !profile) return null;

  const sb = supabase;
  const items = await fetchAll((from, to) =>
    sb
      .from('collection_items')
      .select('code, suffix, count')
      .eq('user_id', profile.id)
      // Las lápidas de borrado (count 0) no son cartas — ver B-17 en AGENTS.md.
      .gt('count', 0)
      .order('code')
      .order('suffix')
      .range(from, to),
  ).catch((): Row[] => []);

  // Perfil visible pero colección no pública: RLS devuelve cero filas. Se
  // trata como "nada que enseñar" en vez de como un binder vacío, que
  // insinuaría falsamente que la persona no tiene cartas.
  if (!items.length) return null;

  return {
    profile: profile as FriendProfile,
    collection: items.map((r) => ({
      key: `${r.code}${r.suffix}`,
      code: r.code,
      suffix: r.suffix,
      count: r.count,
    })),
  };
}
