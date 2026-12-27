// Cliente de Supabase para la app.
//
// El backend es OPCIONAL (la app es local-first). Si no hay credenciales en
// config.ts (`SUPABASE_ENABLED === false`), `supabase` es null y toda la lógica
// de cuenta/sync/amigos debe degradar elegantemente (mismo contrato que el resto
// de features nativas: comprobar disponibilidad antes de usar).
//
// La sesión (JWT + refresh token) se persiste en expo-secure-store (Keychain en
// iOS, clave del Keystore en Android) para no dejar el token en texto plano en
// disco. Una sesión guardada por una versión anterior en AsyncStorage se migra
// en la primera lectura, así que actualizar la app no cierra la sesión.
//
// **En web se usa AsyncStorage** (localStorage): `expo-secure-store` no tiene
// implementación web. `detectSessionInUrl` solo se activa en web: ahí el magic
// link vuelve a la app con la sesión en la URL (hash); en React Native no hay
// redirect por URL.
//
// Sin troceado: expo-secure-store 56 no limita el tamaño del valor (el aviso de
// 2048 bytes se retiró) y Android lo guarda cifrado en SharedPreferences.

import 'react-native-url-polyfill/auto';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_ENABLED, SUPABASE_URL } from '../config';

const nativeSessionStorage = {
  async getItem(key: string): Promise<string | null> {
    try {
      const value = await SecureStore.getItemAsync(key);
      if (value != null) return value;
    } catch (e) {
      // P. ej. una copia de seguridad restaurada sin la clave del Keystore.
      console.warn('[supabase] secure store read error:', e);
    }
    const legacy = await AsyncStorage.getItem(key);
    if (legacy == null) return null;
    try {
      await SecureStore.setItemAsync(key, legacy);
      await AsyncStorage.removeItem(key);
    } catch (e) {
      // Se conserva la copia antigua y se reintenta en la próxima lectura.
      console.warn('[supabase] session migration error:', e);
    }
    return legacy;
  },
  async setItem(key: string, value: string): Promise<void> {
    await SecureStore.setItemAsync(key, value);
    await AsyncStorage.removeItem(key);
  },
  async removeItem(key: string): Promise<void> {
    // La copia antigua primero: si sobreviviera, reabriría la sesión cerrada.
    await AsyncStorage.removeItem(key);
    await SecureStore.deleteItemAsync(key);
  },
};

const SessionStorageAdapter = Platform.OS === 'web' ? AsyncStorage : nativeSessionStorage;

export const supabase: SupabaseClient | null = SUPABASE_ENABLED
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storage: SessionStorageAdapter,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: Platform.OS === 'web',
      },
    })
  : null;

/** ¿Está configurado el backend? Gatea la UI de cuenta/sync/amigos. */
export function isSupabaseEnabled(): boolean {
  return supabase !== null;
}

/** Lanza si el backend no está configurado. Úsalo en helpers que lo requieren. */
export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error('Supabase no está configurado (revisa SUPABASE_URL / SUPABASE_ANON_KEY en config.ts).');
  }
  return supabase;
}
