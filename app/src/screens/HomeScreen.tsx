// HomeScreen — tile-grid dashboard. Full-width hero + 2-col section tiles.

import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HomeScreenProps } from '../navigation';
import { CARD_LIST, INDEX_META } from '../data/loadIndex';
import { colors, fonts, radii, spacing, pressedStyle, pressedSurface, HIT_SLOP } from '../theme';
import { Icon } from '../components/Icon';
import { getOwnedFor, getOwnedTotals, subscribe as subOwned } from '../lib/ownedAggregate';
import { HOLO_RARITIES } from '../lib/prices';
import { getPortfolio } from '../lib/portfolio';
import { ReleaseCalendar } from '../components/ReleaseCalendar';
import { formatEur } from '../lib/currency';
import { isFeatureEnabled } from '../lib/settings';
import { useHasEntitlement } from '../lib/entitlements';
import {
  checkAlerts,
  getTriggeredAlerts,
  subscribe as subAlerts,
  type TriggeredAlert,
} from '../lib/priceAlerts';
import { listDecks } from '../lib/decks';
import { useT } from '../lib/i18n';
import { SetUpdateBanner } from '../components/SetUpdateBanner';
import { ImagePackBanner } from '../components/ImagePackBanner';
import { VaultValueCard } from '../components/VaultValueCard';

// ─── Small inline SVG icons for tiles ────────────────────────────────────────

function TileIcon({ name, size = 36, color = colors.accent }: { name: string; size?: number; color?: string }) {
  const paths: Record<string, React.ReactNode> = {
    cards: (
      <>
        <Rect x="3" y="5" width="12" height="16" rx="2" stroke={color} strokeWidth="1.8" />
        <Rect x="9" y="3" width="12" height="16" rx="2" fill={colors.surface2} stroke={color} strokeWidth="1.8" />
      </>
    ),
    binder: (
      <Path d="M5 3h12a2 2 0 0 1 2 2v15l-3-2-3 2-3-2-3 2V5a2 2 0 0 1 2-2ZM9 7h6" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    ),
    decks: (
      <>
        <Rect x="4" y="8" width="11" height="14" rx="2" stroke={color} strokeWidth="1.8" />
        <Rect x="9" y="4" width="11" height="14" rx="2" fill={colors.surface2} stroke={color} strokeWidth="1.8" />
      </>
    ),
    scan: (
      <Path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    ),
    sets: (
      <Path d="M12 3 2 8.5 12 14l10-5.5L12 3ZM2 15.5 12 21l10-5.5M2 12 12 17.5 22 12" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    ),
    wishlist: (
      <Path d="M12 20.5 4.5 13a4.5 4.5 0 0 1 6.4-6.3l1.1 1 1.1-1A4.5 4.5 0 0 1 19.5 13Z" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    ),
    stats: (
      <Path d="M4 20V14M9 20V8M14 20V12M19 20V4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    ),
    settings: (
      <>
        <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth="1.8" />
        <Path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      </>
    ),
  };

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {paths[name]}
    </Svg>
  );
}

// ─── Tile components ──────────────────────────────────────────────────────────

function HeroTile({ onPress, totalOwned, uniqueOwned, completion }: {
  onPress: () => void;
  totalOwned: number;
  uniqueOwned: number;
  completion: number;
}) {
  const t = useT();
  return (
    <Pressable
      style={({ pressed }) => [s.heroTile, pressed && pressedSurface]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('home.collection')}
    >
      <View style={s.heroIconWrap}>
        <TileIcon name="binder" size={40} color={colors.onAccent} />
      </View>
      <Text style={s.heroTitle}>{t('home.collection')}</Text>
      <View style={s.heroStats}>
        <View style={s.heroStat}>
          <Text style={s.heroStatVal}>{totalOwned}</Text>
          <Text style={s.heroStatLbl}>{t('home.cardsLabel')}</Text>
        </View>
        <View style={s.heroStatDiv} />
        <View style={s.heroStat}>
          <Text style={s.heroStatVal}>{uniqueOwned}</Text>
          <Text style={s.heroStatLbl}>{t('home.unique')}</Text>
        </View>
        <View style={s.heroStatDiv} />
        <View style={s.heroStat}>
          <Text style={s.heroStatVal}>{completion}%</Text>
          <Text style={s.heroStatLbl}>{t('home.ofIndex')}</Text>
        </View>
      </View>
      {/* Progress bar */}
      <View style={s.progTrack}>
        <View style={[s.progFill, { width: `${completion}%` }]} />
      </View>
    </Pressable>
  );
}

function SectionTile({ icon, label, sub, onPress, accent = false, isNew = false }: {
  icon: string;
  label: string;
  sub?: string;
  onPress: () => void;
  accent?: boolean;
  isNew?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [s.tile, accent && s.tileAccent, pressed && pressedSurface]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
    >
      {isNew ? (
        <View style={s.ribbon}>
          <Text style={s.ribbonText}>NEW</Text>
        </View>
      ) : null}
      <TileIcon name={icon} size={32} color={colors.accent} />
      <Text style={s.tileLabel}>{label}</Text>
      {sub ? <Text style={s.tileSub}>{sub}</Text> : null}
    </Pressable>
  );
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export function HomeScreen({ navigation }: HomeScreenProps) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [tick, setTick] = useState(0);
  const [deckCount, setDeckCount] = useState(0);
  const hasCloud = useHasEntitlement('cloud');

  useEffect(() => {
    listDecks().then((d) => setDeckCount(d.length));
    return subOwned(() => setTick((n) => n + 1));
  }, []);

  // Alertas de precio: se comprueban al abrir Home (es el único punto por el
  // que pasa todo el mundo) y se refrescan si el usuario cambia un objetivo.
  const [triggeredAlerts, setTriggeredAlerts] = useState<TriggeredAlert[]>([]);
  useEffect(() => {
    void checkAlerts().then(setTriggeredAlerts);
    return subAlerts(() => setTriggeredAlerts(getTriggeredAlerts()));
  }, []);

  // Recalculate every time the collection changes (tick increments).
  const stats = useMemo(() => {
    const totals = getOwnedTotals();
    const uniqueOwned = Object.values(totals).filter((n) => n > 0).length;
    const totalOwned = Object.values(totals).reduce((a, b) => a + b, 0);
    const completion = CARD_LIST.length > 0
      ? Math.round((uniqueOwned / CARD_LIST.length) * 100)
      : 0;

    // El valor va por lib/portfolio: recorre la colección variante a variante
    // (precio del parallel concreto, no el de la base) y descuenta por estado
    // físico si el usuario tiene activado `valueByCondition`.
    const vaultValue = getPortfolio().marketValue;

    const byColor: Record<string, number> = {};
    for (const card of CARD_LIST) {
      const primary = card.colors?.[0];
      if (!primary) continue;
      byColor[primary] = (byColor[primary] ?? 0) + getOwnedFor(card.code);
    }

    return { uniqueOwned, totalOwned, completion, vaultValue, byColor };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  // Count unique sets
  const setCount = useMemo(() => {
    const s = new Set<string>();
    for (const c of CARD_LIST) {
      const p = c.code.split('-')[0];
      if (p) s.add(p);
    }
    return s.size;
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Branded header: wordmark centrado + buscar / ajustes */}
      <View style={[s.header, { paddingTop: insets.top + 10 }]}>
        <View style={s.headerSide} />
        <Text style={s.wordmark}>
          HoroHoro<Text style={{ color: colors.accent }}>.tcg</Text>
        </Text>
        <View style={[s.headerSide, { justifyContent: 'flex-end' }]}>
          <Pressable
            onPress={() => navigation.navigate('Browse')}
            accessibilityRole="button"
            accessibilityLabel={t('home.cards')}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [s.headerBtn, pressed && pressedStyle]}
          >
            <Icon name="search" size={21} color={colors.textMut} stroke={1.8} />
          </Pressable>
          <Pressable
            onPress={() => navigation.navigate('Settings')}
            accessibilityRole="button"
            accessibilityLabel={t('home.settings')}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [s.headerBtn, pressed && pressedStyle]}
          >
            <Icon name="gear" size={21} color={colors.textMut} stroke={1.8} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={s.scroll}
        showsVerticalScrollIndicator={false}
      >
      <SetUpdateBanner />
      <ImagePackBanner />

      {/* Hero tile */}
      <HeroTile
        onPress={() => navigation.navigate('Binder')}
        totalOwned={stats.totalOwned}
        uniqueOwned={stats.uniqueOwned}
        completion={stats.completion}
      />

      {/* Vault value over time */}
      <VaultValueCard
        currentValue={stats.vaultValue}
        onOpenPremium={() => navigation.navigate('Premium')}
      />

      {/* Alertas de precio disparadas. Aparece sólo si hay alguna: sin push
          (expo-notifications no está instalado) este banner ES el aviso. */}
      {isFeatureEnabled('priceAlerts') && hasCloud && triggeredAlerts.length > 0 && (
        <View style={s.alertCard}>
          <View style={s.alertHead}>
            <Icon name="bolt" size={16} color={colors.accent} />
            <Text style={s.alertHeadText}>{t('alert.triggered', { n: triggeredAlerts.length })}</Text>
          </View>
          {triggeredAlerts.slice(0, 3).map((a) => (
            <Pressable
              key={`${a.code}${a.suffix}`}
              style={({ pressed }) => [s.alertRow, pressed && pressedSurface]}
              onPress={() => navigation.navigate('Detail', { code: a.code, suffix: a.suffix })}
              accessibilityRole="button"
              accessibilityLabel={a.name}
            >
              <Text style={s.alertName} numberOfLines={1}>{a.name}</Text>
              <Text style={s.alertPrice}>
                {formatEur(a.currentEur)}
                <Text style={s.alertTarget}> / {formatEur(a.targetEur)}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <ReleaseCalendar onOpenSet={(setCode) => navigation.navigate('SetDetail', { setCode })} />

      {/* Main section tiles */}
      <View style={s.grid}>
        <SectionTile
          icon="cards"
          label={t('home.cards')}
          sub={`${INDEX_META.cardCount} ${t('home.inIndex')}`}
          onPress={() => navigation.navigate('Browse')}
        />
        <SectionTile
          icon="decks"
          label={t('home.decks')}
          sub={deckCount > 0 ? `${deckCount} ${deckCount > 1 ? t('home.decksPlural') : t('home.deck')}` : t('home.createDeck')}
          onPress={() => navigation.navigate('Decks')}
          accent
        />
        {Platform.OS !== 'web' && (
        <SectionTile
          icon="scan"
          label={t('home.scan')}
          sub={t('home.addCards')}
          onPress={() => navigation.navigate('Scan')}
          isNew
        />
        )}
        <SectionTile
          icon="sets"
          label={t('home.sets')}
          sub={`${setCount} ${t('home.setsCount')}`}
          onPress={() => navigation.navigate('Sets')}
        />
        <SectionTile
          icon="wishlist"
          label={t('home.wishlist')}
          onPress={() => navigation.navigate('Binder', { tab: 'wishlist' })}
        />
        <SectionTile
          icon="settings"
          label={t('home.settings')}
          onPress={() => navigation.navigate('Settings')}
        />
      </View>
      {Platform.OS === 'web' && <Text style={s.webDisclaimer}>{t('web.disclaimer')}</Text>}
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  webDisclaimer: {
    marginTop: 24,
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 17,
    color: colors.textDim,
    fontFamily: fonts.ui,
  },
  alertCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: 4,
  },
  alertHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  alertHeadText: { fontSize: 13, fontFamily: fonts.uiSemi, color: colors.accent },
  alertRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 6,
  },
  alertName: { flex: 1, fontSize: 14, fontFamily: fonts.ui, color: colors.text },
  alertPrice: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.up },
  alertTarget: { fontSize: 11, fontFamily: fonts.ui, color: colors.textDim },
  scroll: {
    padding: spacing.lg,
    paddingBottom: 128,
    gap: spacing.md,
  },

  // Branded header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: 8,
  },
  headerSide: {
    minWidth: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wordmark: {
    fontSize: 19,
    fontFamily: fonts.display,
    color: colors.text,
    letterSpacing: -0.4,
  },
  headerBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Hero tile
  heroTile: {
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radii.xxl,
    padding: 22,
    gap: 14,
  },
  heroIconWrap: {
    width: 56,
    height: 56,
    borderRadius: radii.lg,
    backgroundColor: colors.onAccent + '1f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 26,
    fontFamily: fonts.display,
    color: colors.onAccent,
    letterSpacing: -0.4,
    marginTop: -4,
  },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 0,
  },
  heroStat: { flex: 1, alignItems: 'center', gap: 2 },
  heroStatVal: {
    fontSize: 20,
    fontFamily: fonts.display,
    color: colors.onAccent,
    letterSpacing: -0.5,
  },
  heroStatLbl: {
    fontSize: 10,
    fontFamily: fonts.uiSemi,
    color: colors.onAccent,
  },
  heroStatDiv: {
    width: 1,
    height: 32,
    backgroundColor: colors.onAccent + '33',
  },
  progTrack: {
    height: 6,
    borderRadius: 99,
    backgroundColor: colors.onAccent + '33',
    overflow: 'hidden',
  },
  progFill: {
    height: '100%',
    borderRadius: 99,
    backgroundColor: colors.onAccent,
  },

  // Section tile grid
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  tile: {
    width: '48%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.xl,
    padding: 18,
    gap: 10,
    minHeight: 110,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  // Tile destacado: superficie normal con borde rosa (el hero ya es rosa macizo;
  // dos rellenos rosas juntos se comían la jerarquía).
  tileAccent: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  // Cinta diagonal "NEW" (cian fantasma) en la esquina superior derecha.
  ribbon: {
    position: 'absolute',
    top: 11,
    right: -26,
    transform: [{ rotate: '45deg' }],
    backgroundColor: colors.ghost,
    paddingHorizontal: 26,
    paddingVertical: 2,
  },
  ribbonText: {
    color: colors.onGhost,
    fontSize: 9,
    fontFamily: fonts.uiBold,
    letterSpacing: 1,
  },
  tileLabel: {
    fontSize: 16,
    fontFamily: fonts.uiBold,
    color: colors.text,
  },
  tileSub: {
    fontSize: 12,
    fontFamily: fonts.ui,
    color: colors.textMut,
    marginTop: -4,
  },
});
