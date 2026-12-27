// PublicWishlistScreen — la wishlist de alguien, vista desde un enlace
// compartido. Mismo patrón de sólo lectura que PublicBinderScreen (sin
// asumir sesión, con CTA final) pero para wishlist_cards en vez de
// collection_items — ver lib/publicWishlist.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PublicWishlistScreenProps } from '../navigation';
import { colors, fonts, radii, spacing, pressedStyle, HIT_SLOP } from '../theme';
import { smartGoBack } from '../lib/nav';
import { Icon } from '../components/Icon';
import { CachedImage } from '../components/CachedImage';
import { useT } from '../lib/i18n';
import { CARDS } from '../data/loadIndex';
import { resolveImageUris } from '../lib/images';
import { fetchPublicWishlist, type PublicWishlist } from '../lib/publicWishlist';
import type { WishlistCard } from '../types';

export function PublicWishlistScreen({ route, navigation }: PublicWishlistScreenProps) {
  const { username } = route.params;
  const t = useT();
  const insets = useSafeAreaInsets();
  // undefined = cargando, null = nada público que enseñar.
  const [pw, setPw] = useState<PublicWishlist | null | undefined>(undefined);

  useEffect(() => {
    void fetchPublicWishlist(username).then(setPw);
  }, [username]);

  const entries = useMemo(() => {
    if (!pw) return [];
    // La misma carta puede estar en varias listas: una sola celda (y key).
    const byKey = new Map<string, WishlistCard>();
    for (const c of pw.wishlists.flatMap((wl) => Object.values(wl.cards))) {
      const key = `${c.code}${c.suffix}`;
      const prev = byKey.get(key);
      if (!prev || c.needed > prev.needed) byKey.set(key, c);
    }
    return [...byKey.values()].sort((a, b) => `${a.code}${a.suffix}`.localeCompare(`${b.code}${b.suffix}`, undefined, { numeric: true }));
  }, [pw]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[s.header, { paddingTop: insets.top + 12 }]}>
        <Pressable
          onPress={() => smartGoBack(navigation)}
          hitSlop={HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={t('common.done')}
          style={({ pressed }) => [s.backBtn, pressed && pressedStyle]}
        >
          <Icon name="chevL" size={22} color={colors.text} />
        </Pressable>
        <Text style={s.headerTitle}>{username}</Text>
        {pw ? (
          <Text style={s.headerSub}>{t('public.wishCount', { n: entries.length })}</Text>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={s.scroll}>
        {pw === undefined ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
        ) : pw === null ? (
          <View style={s.empty}>
            <Icon name="close" size={28} color={colors.textDim} />
            <Text style={s.emptyTitle}>{t('public.notFound')}</Text>
            <Text style={s.desc}>{t('public.notFoundDesc')}</Text>
          </View>
        ) : (
          <>
            <View style={s.grid}>
              {entries.map((item) => {
                const card = CARDS[item.code];
                const variant = card?.variants.find((v) => v.suffix === item.suffix) ?? card?.variants[0];
                if (!variant) return null;
                const { uri, fallback } = resolveImageUris(variant);
                return (
                  <View key={`${item.code}${item.suffix}`} style={s.cell}>
                    <View>
                      <CachedImage uri={uri} fallbackUri={fallback} style={s.img} placeholderBg={colors.surface2} />
                      {item.needed > 1 ? (
                        <View style={s.countBubble}>
                          <Text style={s.countText}>×{item.needed}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={s.code} numberOfLines={1}>{item.code}{item.suffix}</Text>
                  </View>
                );
              })}
            </View>

            <Pressable
              onPress={() => navigation.navigate('Tabs', { screen: 'Home' })}
              accessibilityRole="button"
              style={({ pressed }) => [s.cta, pressed && pressedStyle]}
            >
              <Text style={s.ctaText}>{t('public.cta')}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 18, paddingBottom: 12, gap: 2 },
  backBtn: { padding: 4, alignSelf: 'flex-start', marginLeft: -4 },
  headerTitle: { fontSize: 22, fontFamily: fonts.display, color: colors.text },
  headerSub: { fontSize: 13, fontFamily: fonts.ui, color: colors.textMut },
  scroll: { padding: 18, gap: 18, paddingBottom: 60 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' },
  cell: { width: '31%' },
  img: { width: '100%', aspectRatio: 5 / 7, borderRadius: radii.md },
  countBubble: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 22,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
  },
  countText: { fontSize: 10, fontFamily: fonts.uiBold, color: colors.onAccent },
  code: { fontSize: 10, fontFamily: fonts.uiSemi, color: colors.textMut, marginTop: 4 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 60 },
  emptyTitle: { fontSize: 16, fontFamily: fonts.uiBold, color: colors.text },
  desc: { fontSize: 13, fontFamily: fonts.ui, color: colors.textMut, textAlign: 'center' },
  cta: {
    alignItems: 'center',
    backgroundColor: colors.accent,
    borderRadius: radii.lg,
    paddingVertical: 14,
    marginTop: spacing.lg,
  },
  ctaText: { fontSize: 15, fontFamily: fonts.uiBold, color: colors.onAccent },
});
