// Detalle de carta. Adopta el look del handoff: hero con la imagen grande,
// chips de color/coste/poder/rareza, efecto, lista de variantes con
// contadores y boton de Cardmarket.

import React, { useCallback, useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { CachedImage } from '../components/CachedImage';
import type { DetailScreenProps } from '../navigation';
import { smartGoBack } from '../lib/nav';
import { setBrowseSearch } from '../lib/browseIntent';
import { CARDS } from '../data/loadIndex';
import { colors, fonts, colorOf, pressedStyle, HIT_SLOP } from '../theme';
import { useT } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { ColorDot } from '../components/ColorDot';
import { RarityPip } from '../components/RarityPip';
import { Counter } from '../components/Counter';
import { resolveImageUris } from '../lib/images';
import {
  adjust,
  getCount,
  getCountSync,
  getMetaSync,
  subscribe as subColl,
  type CollectionMeta,
} from '../lib/collection';
import { CopyDetailsSheet } from '../components/CopyDetailsSheet';
import { PriceChart } from '../components/PriceChart';
import { getPrice, hasRealPrice } from '../lib/prices';
import { getPriceChangePct } from '../lib/priceHistory';
import { formatEur } from '../lib/currency';
import { listDecks, subscribe as subDecks } from '../lib/decks';
import { buildCardmarketVariantUrl } from '../lib/cardmarket';
import {
  isInAnyWishlist,
  addCard as addToWishlistCard,
  subscribe as subWishlists,
} from '../lib/wishlists';
import { getDefaultWishlistSuffix, isFeatureEnabled } from '../lib/settings';
import { useHasEntitlement } from '../lib/entitlements';
import { WishlistPickerModal } from '../components/WishlistPickerModal';
import { CloudLockedTeaser } from '../components/CloudLockedTeaser';
import { EffectText } from '../components/EffectText';
import type { Variant, Wishlist } from '../types';

export function DetailScreen({ route, navigation }: DetailScreenProps) {
  const t = useT();
  const { code, suffix } = route.params;
  const insets = useSafeAreaInsets();
  const card = CARDS[code];
  const [wished, setWished] = useState(false);
  const [showWLPicker, setShowWLPicker] = useState(false);
  const hasCloud = useHasEntitlement('cloud');
  // Which variant's art is shown in the hero (index into card.variants).
  // Defaults to the tapped variant when a suffix was passed, else the first.
  const initialHero = Math.max(
    0,
    card?.variants.findIndex((v) => v.suffix === (suffix ?? '')) ?? 0,
  );
  const [heroIdx, setHeroIdx] = useState(initialHero);

  // Mazos que llevan esta carta (por código base). `listDecks` espera a la
  // lectura del disco (importa al entrar directo por /card/:code) y no trae
  // los borrados; los archivados tampoco se enseñan.
  const [usedInDecks, setUsedInDecks] = useState<Array<{ id: string; name: string; qty: number }>>([]);
  useEffect(() => {
    let alive = true;
    const compute = () => {
      listDecks().then((decks) => {
        if (!alive) return;
        setUsedInDecks(
          decks
            .filter((d) => !d.archived)
            .map((d) => ({ id: d.id, name: d.name, qty: d.cards.find((c) => c.code === code)?.qty ?? 0 }))
            .filter((d) => d.qty > 0),
        );
      });
    };
    compute();
    const unsub = subDecks(compute);
    return () => {
      alive = false;
      unsub();
    };
  }, [code]);

  const refreshWish = useCallback(() => {
    isInAnyWishlist(code).then(setWished);
  }, [code]);

  useEffect(() => {
    refreshWish();
    return subWishlists(refreshWish);
  }, [refreshWish]);

  const handleHeartPress = useCallback(() => {
    setShowWLPicker(true);
  }, []);

  const handleWishlistPicked = useCallback(async (wl: Wishlist) => {
    setShowWLPicker(false);
    // Use user's preferred default variant (Settings → wishlistDefaultVariant)
    const suffix = getDefaultWishlistSuffix(card?.variants ?? []);
    await addToWishlistCard(wl.id, code, suffix, 1);
  }, [card, code]);

  if (!card) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, padding: 16 }}>
        <Text style={{ color: colors.down }}>{t('detail.notFound')} ({code})</Text>
      </View>
    );
  }

  const main = card.variants[heroIdx] ?? card.variants[0];
  const { uri: url, fallback: urlFallback } = main ? resolveImageUris(main) : { uri: '', fallback: undefined };
  const tone = card.colors?.[0] ? colorOf(card.colors[0]) : colors.accent;
  const priceSuffix = main?.suffix ?? '';
  const price = getPrice(card, priceSuffix);
  const realPrice = hasRealPrice(card, priceSuffix);
  const pricePct = getPriceChangePct(card.code, priceSuffix);

  return (
    <>
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 40 }}
    >
      {/* Close + heart */}
      <View style={[s.topBar, { paddingTop: insets.top + 12 }]}>
        <Pressable
          onPress={() => smartGoBack(navigation)}
          accessibilityRole="button"
          accessibilityLabel={t('common.done')}
          style={({ pressed }) => [s.topBtn, pressed && pressedStyle]}
        >
          <Icon name="close" size={20} color={colors.text} />
        </Pressable>
        <Pressable
          onPress={handleHeartPress}
          accessibilityRole="button"
          accessibilityLabel={t('wl.pickTitle')}
          accessibilityState={{ selected: wished }}
          style={({ pressed }) => [s.topBtn, pressed && pressedStyle]}
        >
          <Icon
            name="heart"
            size={20}
            color={wished ? colors.accent : colors.textMut}
          />
        </Pressable>
      </View>

      {/* Hero image */}
      <View style={s.heroWrap}>
        {/* Tinte del color de la carta que se desvanece hacia abajo (sin bordes duros). */}
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="heroTint" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={tone} stopOpacity={0.28} />
              <Stop offset="1" stopColor={tone} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroTint)" />
        </Svg>
        <View
          style={[
            s.heroGlow,
            { backgroundColor: tone + '22', shadowColor: tone },
          ]}
        />
        <View style={s.hero}>
          {url ? (
            <CachedImage key={heroIdx} uri={url} fallbackUri={urlFallback} style={s.heroImg} contentFit="contain" />
          ) : (
            <View style={[s.heroImg, s.heroFallback]}>
              <Text style={{ color: colors.textDim }}>{card.code}</Text>
            </View>
          )}
        </View>
      </View>

      {/* Art gallery strip — tap a thumb to swap the hero image. */}
      {card.variants.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.galleryRow}
        >
          {card.variants.map((v, i) => {
            const { uri, fallback } = resolveImageUris(v);
            const active = i === heroIdx;
            return (
              <Pressable
                key={v.suffix || 'base'}
                onPress={() => setHeroIdx(i)}
                accessibilityRole="button"
                accessibilityLabel={v.label}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [s.galleryThumb, active && s.galleryThumbActive, pressed && pressedStyle]}
              >
                {uri ? (
                  <CachedImage uri={uri} fallbackUri={fallback} style={s.galleryImg} contentFit="contain" />
                ) : (
                  <View style={[s.galleryImg, s.heroFallback]}>
                    <Text style={{ color: colors.textDim, fontSize: 9 }}>{card.code}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Title block */}
      <View style={s.titleBlock}>
        <Text style={s.code}>{card.code}</Text>
        <Text style={s.name}>{card.name}</Text>

        {/* Precio grande del arte visible + variación frente a la última
            publicación de precios (solo si hay precio real de Cardmarket). */}
        <View style={s.priceBlock}>
          <Text style={s.priceLabel}>{t('detail.avgPrice')}</Text>
          <View style={s.priceRow}>
            <Text style={s.priceBig}>{formatEur(price, { grouped: true })}</Text>
            {pricePct != null && Math.abs(pricePct) >= 0.05 ? (
              <View style={s.pricePill}>
                <Text style={[s.pricePillText, { color: pricePct >= 0 ? colors.up : colors.down }]}>
                  {pricePct >= 0 ? '▲' : '▼'} {Math.abs(pricePct).toFixed(1)}%
                </Text>
              </View>
            ) : null}
            {!realPrice ? <Text style={s.priceEst}>{t('detail.priceEstimate')}</Text> : null}
          </View>
        </View>

        <View style={s.chipRow}>
          {(card.colors ?? []).map((c) => (
            <View key={c} style={[s.chip, { borderColor: colorOf(c) + '88' }]}>
              <ColorDot colors={[c]} size={8} />
              <Text style={[s.chipText, { color: colorOf(c) }]}>{c}</Text>
            </View>
          ))}
          {card.type ? (
            <View style={s.chip}>
              <Text style={s.chipText}>{card.type}</Text>
            </View>
          ) : null}
          {card.cost !== null && card.cost !== undefined ? (
            <View style={s.chip}>
              <Text style={s.chipText}>{t('detail.cost')} {card.cost}</Text>
            </View>
          ) : null}
          {card.power ? (
            <View style={s.chip}>
              <Text style={s.chipText}>{t('detail.power')} {card.power.toLocaleString()}</Text>
            </View>
          ) : null}
          {card.counter ? (
            <View style={s.chip}>
              <Text style={s.chipText}>{t('detail.counter')} {card.counter}</Text>
            </View>
          ) : null}
          {card.attribute ? (
            <View style={s.chip}>
              <Text style={s.chipText}>{card.attribute}</Text>
            </View>
          ) : null}
        </View>

        {/* Rasgos / familia — pulsables: llevan a Browse filtrado por el rasgo.
            El campo family puede venir como "Pirate/Whitebeard Pirates". */}
        {card.family ? (
          <View style={s.traitRow}>
            <Text style={s.traitLabel}>{t('detail.traits')}</Text>
            <View style={s.chipRow}>
              {card.family.split('/').map((raw) => {
                const trait = raw.trim();
                if (!trait) return null;
                return (
                  <Pressable
                    key={trait}
                    onPress={() => {
                      setBrowseSearch(trait);
                      navigation.navigate('Tabs', { screen: 'Browse' });
                    }}
                    hitSlop={HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel={t('detail.traitSearch', { trait })}
                    style={({ pressed }) => [s.traitChip, pressed && pressedStyle]}
                  >
                    <Text style={s.traitText}>{trait}</Text>
                    <Icon name="search" size={12} color={colors.accent} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>

      {/* Effect text */}
      {card.effect ? (
        <View style={s.panel}>
          <Text style={s.panelLabel}>{t('detail.effect')}</Text>
          <EffectText text={card.effect} />
        </View>
      ) : null}

      {/* Histórico de precio del arte actualmente visible — suscripción 'cloud' */}
      {isFeatureEnabled('priceChart') ? (
        hasCloud ? (
          <PriceChart code={code} suffix={main?.suffix ?? ''} />
        ) : (
          <View style={{ paddingHorizontal: 18 }}>
            <CloudLockedTeaser
              label="premium.priceChartLocked"
              onPress={() => navigation.navigate('Premium')}
            />
          </View>
        )
      ) : null}

      {/* Cardmarket button — URL específica del arte actualmente visible */}
      <Pressable
        style={({ pressed }) => [s.cmBtn, pressed && pressedStyle]}
        onPress={() => Linking.openURL(buildCardmarketVariantUrl(code, main?.suffix ?? ''))}
        accessibilityRole="link"
        accessibilityLabel={t('detail.priceCardmarket')}
      >
        <Text style={s.cmText}>{t('detail.priceCardmarket')}</Text>
        <Icon name="external" size={16} color={colors.onAccent} />
      </Pressable>

      {/* Used in your decks */}
      {usedInDecks.length > 0 ? (
        <View style={{ paddingHorizontal: 18, marginTop: 26 }}>
          <Text style={s.sectionTitle}>
            {t('detail.usedInDecks')} · {usedInDecks.length}
          </Text>
          {usedInDecks.map((d) => (
            <Pressable
              key={d.id}
              style={({ pressed }) => [s.deckRow, pressed && pressedStyle]}
              onPress={() => navigation.navigate('DeckDetail', { deckId: d.id })}
              accessibilityRole="button"
              accessibilityLabel={d.name}
            >
              <Icon name="layers" size={18} color={colors.accent} />
              <Text style={s.deckName} numberOfLines={1}>{d.name}</Text>
              <Text style={s.deckQty}>×{d.qty}</Text>
              <Icon name="chevR" size={16} color={colors.textMut} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Variants */}
      <View style={{ paddingHorizontal: 18, marginTop: 26 }}>
        <Text style={s.sectionTitle}>
          {t('detail.variants')} · {card.variants.length}
        </Text>
        {card.variants.map((v) => (
          <VariantRow key={v.suffix || 'base'} code={code} cardSet={code.split('-')[0]} variant={v} />
        ))}
      </View>
    </ScrollView>
    <WishlistPickerModal
      visible={showWLPicker}
      onClose={() => setShowWLPicker(false)}
      onSelect={handleWishlistPicked}
    />
    </>
  );
}

function VariantRow({ code, cardSet, variant }: { code: string; cardSet: string; variant: Variant }) {
  const t = useT();
  const [count, setCountState] = useState(0);
  const [showCopyDetails, setShowCopyDetails] = useState(false);
  // Se relee en cada cambio de colección para que la etiqueta refleje lo
  // guardado en la hoja nada más cerrarla.
  const [meta, setMetaState] = useState<CollectionMeta>({});

  useEffect(() => {
    let alive = true;
    getCount(code, variant.suffix).then((n) => {
      if (alive) setCountState(n);
    });
    const sync = () => {
      if (!alive) return;
      setCountState(getCountSync(code, variant.suffix));
      setMetaState(getMetaSync(code, variant.suffix));
    };
    sync();
    const unsub = subColl(sync);
    return () => {
      alive = false;
      unsub();
    };
  }, [code, variant.suffix]);

  // Resumen compacto de los metadatos: "PSA 10" o "LP · JP". Vacío si el
  // usuario no ha rellenado nada — no ensuciamos la fila con "sin datos".
  // La hoja de copia agrupa tres cosas independientes; basta con que una esté
  // activa para que valga la pena abrirla.
  const copyDetailsEnabled =
    isFeatureEnabled('condition') || isFeatureEnabled('grading') || isFeatureEnabled('costBasis');

  const metaLabel = meta.graded
    ? `${meta.graded.company} ${meta.graded.grade}`
    : [meta.condition, meta.language].filter(Boolean).join(' · ');

  const { uri: url, fallback: urlFallback } = resolveImageUris(variant);

  return (
    <View style={s.varRow}>
      <View style={s.varThumb}>
        {url ? (
          <CachedImage uri={url} fallbackUri={urlFallback} style={s.varImg} contentFit="contain" />
        ) : null}
      </View>
      <View style={s.varBody}>
        <Text style={s.varLabel}>{variant.label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 }}>
          <RarityPip rarity={variant.rarity} />
          <Text style={s.varFull} numberOfLines={1}>
            {variant.full_name}
            {(() => {
              const tag = variant.printed_set !== undefined
                ? (variant.printed_set ?? variant.get_info)
                : (variant.set_source !== cardSet ? variant.get_info : null);
              return tag ? <Text style={s.varSet}>{' · '}{tag}</Text> : null;
            })()}
          </Text>
        </View>
        <View style={s.counter}>
          <Counter
            value={count}
            onAdjust={(d) => adjust(code, variant.suffix, d)}
            size="sm"
            label={`${code} ${variant.label}`}
          />
          {/* Los metadatos físicos sólo tienen sentido sobre copias que
              existen: sin cartas del montón, no se ofrece la hoja. Y en perfil
              Sencillo la hoja entera se queda sin contenido, así que tampoco
              se ofrece el botón. */}
          {count > 0 && copyDetailsEnabled ? (
            <Pressable
              onPress={() => setShowCopyDetails(true)}
              hitSlop={HIT_SLOP}
              style={({ pressed }) => [s.metaBtn, { marginLeft: 'auto' }, pressed && pressedStyle]}
              accessibilityRole="button"
              accessibilityLabel={t('copy.title')}
            >
              <Icon name="tag" size={13} color={metaLabel ? colors.accent : colors.textMut} />
              <Text style={[s.metaBtnText, metaLabel ? { color: colors.accent } : null]}>
                {metaLabel || t('copy.add')}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => Linking.openURL(buildCardmarketVariantUrl(code, variant.suffix))}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [
              s.counterBtn,
              count > 0 && copyDetailsEnabled ? null : { marginLeft: 'auto' },
              pressed && pressedStyle,
            ]}
            accessibilityRole="link"
            accessibilityLabel={t('detail.priceCardmarket')}
          >
            <Icon name="external" size={14} color={colors.textMut} />
          </Pressable>
        </View>
      </View>

      <CopyDetailsSheet
        visible={showCopyDetails}
        code={code}
        suffix={variant.suffix}
        onClose={() => setShowCopyDetails(false)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  topBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroWrap: {
    alignItems: 'center',
    paddingVertical: 16,
    position: 'relative',
  },
  heroGlow: {
    position: 'absolute',
    width: 280,
    height: 280,
    borderRadius: 140,
    shadowOpacity: 0.8,
    shadowRadius: 60,
    top: 32,
  },
  hero: {
    width: '70%',
    aspectRatio: 600 / 838,
    borderRadius: 14,
    overflow: 'hidden',
  },
  heroImg: { width: '100%', height: '100%' },
  heroFallback: {
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 6,
  },
  galleryThumb: {
    width: 52,
    aspectRatio: 600 / 838,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  galleryThumbActive: { borderColor: colors.accent },
  galleryImg: { width: '100%', height: '100%' },
  titleBlock: { paddingHorizontal: 18, marginTop: 8 },
  priceBlock: { marginTop: 10 },
  priceLabel: { fontSize: 12, fontFamily: fonts.uiSemi, color: colors.textMut },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  priceBig: { fontSize: 34, fontFamily: fonts.display, color: colors.text, letterSpacing: -0.8 },
  pricePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pricePillText: { fontSize: 12, fontFamily: fonts.uiBold },
  priceEst: { fontSize: 11, fontFamily: fonts.uiSemi, color: colors.textDim },
  code: {
    fontSize: 13,
    color: colors.textMut,
    fontFamily: fonts.uiSemi,
    letterSpacing: 0.5,
  },
  name: {
    fontSize: 26,
    fontFamily: fonts.display,
    color: colors.text,
    letterSpacing: -0.4,
    marginTop: 2,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipText: {
    fontSize: 12,
    fontFamily: fonts.uiSemi,
    color: colors.textMut,
  },
  traitRow: { marginTop: 12, gap: 6 },
  traitLabel: {
    fontSize: 11,
    fontFamily: fonts.uiSemi,
    color: colors.textDim,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  traitChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.accent + '55',
    backgroundColor: colors.accentDim,
  },
  traitText: {
    fontSize: 12,
    fontFamily: fonts.uiSemi,
    color: colors.accent,
  },
  panel: {
    marginTop: 18,
    marginHorizontal: 18,
    padding: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
  },
  panelLabel: {
    fontSize: 11,
    fontFamily: fonts.uiSemi,
    color: colors.textDim,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  cmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    marginHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: colors.accent,
  },
  cmText: {
    fontSize: 14,
    fontFamily: fonts.uiBold,
    color: colors.onAccent,
  },
  sectionTitle: {
    fontSize: 14,
    fontFamily: fonts.uiBold,
    color: colors.text,
    marginBottom: 12,
    letterSpacing: 0.3,
  },
  deckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 8,
  },
  deckName: { flex: 1, fontSize: 14, fontFamily: fonts.uiSemi, color: colors.text },
  deckQty: { fontSize: 13, fontFamily: fonts.uiBold, color: colors.accent },
  varRow: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    gap: 12,
  },
  varThumb: {
    width: 70,
    aspectRatio: 600 / 838,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  varImg: { width: '100%', height: '100%' },
  varBody: { flex: 1, justifyContent: 'space-between' },
  varLabel: {
    fontSize: 14,
    fontFamily: fonts.uiBold,
    color: colors.text,
  },
  varFull: {
    fontSize: 12,
    fontFamily: fonts.ui,
    color: colors.textMut,
    flex: 1,
  },
  varSet: {
    fontSize: 11,
    fontFamily: fonts.uiSemi,
    color: colors.textDim,
  },
  counter: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 8,
  },
  metaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: colors.surface2,
  },
  metaBtnText: {
    fontSize: 11,
    fontFamily: fonts.uiSemi,
    color: colors.textMut,
  },
  counterBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterValue: {
    minWidth: 30,
    textAlign: 'center',
    fontSize: 16,
    fontFamily: fonts.display,
    color: colors.text,
  },
});
