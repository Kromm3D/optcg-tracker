// Profile: hub de la pestaña Perfil. Reúne identidad (sesión) + accesos a
// Cuenta/sync, Amigos y Ajustes. Reemplaza la entrada que antes vivía sólo en
// el engranaje de la cabecera; ese engranaje se mantiene (acceso redundante).
// Las pantallas destino (Account/Friends/Settings) son del stack raíz.

import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ProfileScreenProps } from '../navigation';
import { colors, fonts, radii, spacing, pressedStyle, pressedSurface } from '../theme';
import { Icon } from '../components/Icon';
import { useT } from '../lib/i18n';
import type { TKey } from '../i18n/en';
import { isSupabaseEnabled } from '../lib/supabase';
import { getProfile, isSignedIn, subscribe as subAuth } from '../lib/auth';
import { publicBinderUrl } from '../lib/publicBinder';
import { getIncomingPending, refreshOffers, subscribe as subOffers } from '../lib/tradeOffers';
import { publicWishlistUrl } from '../lib/publicWishlist';
import { useHasEntitlement } from '../lib/entitlements';
import { CloudLockedTeaser } from '../components/CloudLockedTeaser';

type Row = { icon: string; title: TKey; desc: TKey; route: 'Account' | 'Friends' | 'Settings' };

/** Comparte (nativo) o copia al portapapeles (web) un enlace público. */
async function shareLink(url: string, logTag: string): Promise<void> {
  if (Platform.OS === 'web') {
    // `navigator.clipboard` sólo existe en contexto seguro; si no está, el
    // fallo silencioso sería peor que no ofrecer nada, así que se avisa.
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      console.warn(`[profile] clipboard unavailable (${logTag}):`, url);
    }
    return;
  }
  await Share.share({ message: url, url });
}

export function ProfileScreen({ navigation }: ProfileScreenProps) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [, force] = useState(0);
  useEffect(() => subAuth(() => force((n) => n + 1)), []);
  const hasUnlocks = useHasEntitlement('unlocks');

  const backendEnabled = isSupabaseEnabled();
  const signedIn = isSignedIn();
  const profile = getProfile();
  const name = signedIn ? (profile?.username ?? '…') : t('profile.guest');
  const initial = signedIn ? (profile?.username?.[0]?.toUpperCase() ?? '?') : null;

  // Ofertas de intercambio pendientes de respuesta. Hasta ahora sólo se veían
  // entrando al perfil del amigo concreto, así que una propuesta podía quedarse
  // días sin que nadie se enterara. El contador vive en la fila de Amigos, que
  // es la puerta natural a todo lo social.
  const [pendingOffers, setPendingOffers] = useState(0);
  useEffect(() => {
    if (!backendEnabled || !signedIn) {
      setPendingOffers(0);
      return;
    }
    void refreshOffers();
    return subOffers(() => setPendingOffers(getIncomingPending().length));
  }, [backendEnabled, signedIn]);

  // Friends sólo tiene sentido con backend y sesión iniciada (igual que en
  // AccountScreen, que esconde el acceso a Friends tras el estado signed-in).
  const rows: Row[] = [
    { icon: 'user', title: 'profile.account', desc: signedIn ? 'profile.accountDescIn' : 'profile.accountDesc', route: 'Account' },
    ...(backendEnabled && signedIn
      ? [{ icon: 'binder', title: 'profile.friends', desc: 'profile.friendsDesc', route: 'Friends' } as Row]
      : []),
    { icon: 'gear', title: 'profile.settings', desc: 'profile.settingsDesc', route: 'Settings' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[s.header, { paddingTop: insets.top + 10 }]}>
        <Text style={s.headerTitle}>{t('profile.title')}</Text>
      </View>

      <ScrollView contentContainerStyle={s.scroll}>
        {/* Identity card — tap to manage the account (sign in / sync). */}
        <Pressable
          style={({ pressed }) => [s.idCard, pressed && pressedSurface]}
          onPress={() => navigation.navigate('Account')}
          accessibilityRole="button"
          accessibilityLabel={t('profile.account')}
        >
          <View style={s.avatar}>
            {initial ? (
              <Text style={s.avatarText}>{initial}</Text>
            ) : (
              <Icon name="user" size={26} color={colors.accent} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.idName} numberOfLines={1}>{name}</Text>
            <Text style={s.idDesc} numberOfLines={2}>
              {signedIn ? t('account.synced') : t('profile.guestDesc')}
            </Text>
          </View>
          <Icon name="chevR" size={20} color={colors.textMut} />
        </Pressable>

        {/* Hub rows */}
        <View style={{ gap: spacing.sm, marginTop: spacing.lg }}>
          {rows.map((row) => (
            <Pressable
              key={row.route}
              style={({ pressed }) => [s.navRow, pressed && pressedSurface]}
              onPress={() => navigation.navigate(row.route)}
              accessibilityRole="button"
              accessibilityLabel={t(row.title)}
            >
              <View style={s.navIcon}>
                <Icon name={row.icon} size={20} color={colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.navTitle}>{t(row.title)}</Text>
                <Text style={s.navDesc} numberOfLines={1}>
                  {row.route === 'Friends' && pendingOffers > 0
                    ? t('trade.pendingOffers', { n: pendingOffers })
                    : t(row.desc)}
                </Text>
              </View>
              {row.route === 'Friends' && pendingOffers > 0 ? (
                <View style={s.badge}>
                  <Text style={s.badgeText}>{pendingOffers}</Text>
                </View>
              ) : null}
              <Icon name="chevR" size={18} color={colors.textMut} />
            </Pressable>
          ))}

          {/* Compartir binder: sólo con sesión, porque el enlace es
              /u/<username> y un invitado no tiene username que compartir.
              Libre para todos — el guardrail no lo restringe. */}
          {signedIn && profile?.username ? (
            <Pressable
              style={({ pressed }) => [s.navRow, pressed && pressedSurface]}
              onPress={() => shareLink(publicBinderUrl(profile.username), 'binder')}
              accessibilityRole="button"
              accessibilityLabel={t('public.share')}
            >
              <View style={s.navIcon}>
                <Icon name="external" size={20} color={colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.navTitle}>{t('public.share')}</Text>
                {/* El aviso es parte de la fila, no una sorpresa después:
                    la visibilidad por defecto es 'friends' y sin cambiarla el
                    enlace no le abre a nadie. */}
                <Text style={s.navDesc} numberOfLines={2}>{t('public.shareNeedsPublic')}</Text>
              </View>
              <Icon name="chevR" size={18} color={colors.textMut} />
            </Pressable>
          ) : null}

          {/* Compartir wishlist: a diferencia del binder, es parte de
              `unlocks` (ToDo.md §3) — el matching por-amigo (Trade tab) sigue
              gratis, pero exponerla como enlace público a cualquiera no. */}
          {signedIn && profile?.username ? (
            hasUnlocks ? (
              <Pressable
                style={({ pressed }) => [s.navRow, pressed && pressedSurface]}
                onPress={() => shareLink(publicWishlistUrl(profile.username), 'wishlist')}
                accessibilityRole="button"
                accessibilityLabel={t('public.shareWishlist')}
              >
                <View style={s.navIcon}>
                  <Icon name="heart" size={20} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.navTitle}>{t('public.shareWishlist')}</Text>
                  <Text style={s.navDesc} numberOfLines={2}>{t('public.shareWishlistNeedsPublic')}</Text>
                </View>
                <Icon name="chevR" size={18} color={colors.textMut} />
              </Pressable>
            ) : (
              <CloudLockedTeaser
                label="premium.wishlistShareLocked"
                onPress={() => navigation.navigate('Premium')}
              />
            )
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 30,
    fontFamily: fonts.display,
    color: colors.text,
    letterSpacing: -0.6,
  },
  scroll: { padding: spacing.lg, paddingBottom: 120 },
  idCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 22, fontFamily: fonts.display, color: colors.accent },
  idName: { fontSize: 18, fontFamily: fonts.uiBold, color: colors.text },
  idDesc: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut, marginTop: 2, lineHeight: 17 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  navIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTitle: { fontSize: 15, fontFamily: fonts.uiSemi, color: colors.text },
  navDesc: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut, marginTop: 1 },
  badge: {
    minWidth: 22,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontFamily: fonts.uiBold, color: colors.onAccent },
});
