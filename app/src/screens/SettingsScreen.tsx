// SettingsScreen — language, set-completion mode, playset size, grid columns.
// All controls read/write lib/settings.ts; the i18n layer re-renders on change.

import React, { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SettingsScreenProps } from '../navigation';
import { smartGoBack } from '../lib/nav';
import { colors, fonts, radii, spacing, pressedStyle, HIT_SLOP, themeMode } from '../theme';
import { Icon } from '../components/Icon';
import { Counter } from '../components/Counter';
import { useToast } from '../components/Toast';
import { useT } from '../lib/i18n';
import { getStoredThemeMode, setThemeMode, type ThemeMode } from '../lib/themeMode';
import {
  getSettings,
  setColumns,
  setCountParallels,
  setCurrency,
  setImagesDownloaded,
  setLanguage,
  setPlaysetSize,
  setFeatureOverride,
  setProfile,
  setShowAlternateArt,
  setValueByCondition,
  isFeatureEnabled,
  DEFAULT_PROFILE,
  type FeatureKey,
  type UserProfile,
  setWishlistDefaultVariant,
  subscribe as subSettings,
  type Language,
  type WishlistDefaultVariant,
} from '../lib/settings';
import { CURRENCIES, CURRENCY_CODES } from '../lib/currency';
import type { TKey } from '../i18n/en';

/** Las piezas que el perfil apaga, en el orden en que se explican solas:
 *  primero lo que describe la carta, después lo que la valora. */
const FEATURE_ROWS: Array<{ key: FeatureKey; label: TKey }> = [
  { key: 'condition',   label: 'settings.featCondition' },
  { key: 'grading',     label: 'settings.featGrading' },
  { key: 'costBasis',   label: 'settings.featCostBasis' },
  { key: 'priceChart',  label: 'settings.featPriceChart' },
  { key: 'priceAlerts', label: 'settings.featPriceAlerts' },
];
import {
  prefetchAllImages,
  cancelPrefetch,
  deleteImagePack,
  getLastFailed,
  getPauseReason,
  getPrefetchProgress,
  isPrefetching,
  subscribe as subPrefetch,
  type PauseReason,
} from '../lib/imagePrefetch';
import { localImageBytes, localImageCount, subscribe as subImageStore } from '../lib/imageStore';
import { buildCollectionCsv } from '../lib/exportCsv';
import { listCollection } from '../lib/collection';
import { useHasEntitlement } from '../lib/entitlements';
import { CloudLockedTeaser } from '../components/CloudLockedTeaser';
import { PREMIUM_ENABLED } from '../config';

const PAUSE_TEXT: Record<PauseReason, TKey> = {
  network: 'offline.pausedNetwork',
  server: 'offline.pausedServer',
  storage: 'offline.pausedStorage',
};

/** 850 KB, 320 MB, 1.6 GB (1,6 GB en español). */
function formatBytes(bytes: number, language: Language): string {
  if (bytes < 1e6) return `${Math.round(bytes / 1e3)} KB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  const gb = (bytes / 1e9).toFixed(1);
  return `${language === 'es' ? gb.replace('.', ',') : gb} GB`;
}

export function SettingsScreen({ navigation }: SettingsScreenProps) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [, force] = useState(0);
  useEffect(() => subSettings(() => force((n) => n + 1)), []);
  const settings = getSettings();

  // El tema activo (themeMode, de theme.ts) ya quedó fijado al arrancar — ver
  // lib/themeMode.ts. `pendingMode` es la preferencia GUARDADA, que puede
  // diferir de la activa si el usuario cambió de forma y aún no reinició.
  const [pendingMode, setPendingMode] = useState<ThemeMode>(themeMode);
  useEffect(() => { getStoredThemeMode().then(setPendingMode); }, []);

  const handlePickThemeMode = async (mode: ThemeMode) => {
    if (mode === pendingMode) return;
    setPendingMode(mode);
    await setThemeMode(mode);
    toast({ message: t('settings.themeRestartNotice') });
  };

  // El estado de la descarga vive en lib/imagePrefetch.ts, no aquí: si el
  // usuario sale de Ajustes y vuelve, sigue viendo el progreso real en vez de
  // un botón "Reanudar" que arrancaría una segunda descarga.
  const [, forceStoreTick] = useState(0);
  useEffect(() => subImageStore(() => forceStoreTick((n) => n + 1)), []);
  const [, forcePrefetchTick] = useState(0);
  useEffect(() => subPrefetch(() => forcePrefetchTick((n) => n + 1)), []);
  const dlProgress = getPrefetchProgress();
  const downloading = isPrefetching();
  const lastFailed = getLastFailed();
  const pauseReason = getPauseReason();

  const hasUnlocks = useHasEntitlement('unlocks');
  const [exportingCsv, setExportingCsv] = useState(false);

  async function exportCollectionCsv() {
    setExportingCsv(true);
    try {
      const items = await listCollection();
      const csv = buildCollectionCsv(items);
      if (!csv || items.every((it) => it.count <= 0)) {
        toast({ message: t('settings.exportEmpty') });
        return;
      }
      if (Platform.OS === 'web') {
        const clip = (globalThis as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } } }).navigator?.clipboard;
        if (clip) {
          await clip.writeText(csv);
          toast({ message: t('deck.copied') });
        }
      } else {
        await Share.share({ message: csv });
      }
    } catch (e) {
      console.warn('[settings] export failed:', e);
    } finally {
      setExportingCsv(false);
    }
  }

  async function startDownload() {
    // Si ya hay una descarga en curso, prefetchAllImages devuelve esa misma.
    const completed = await prefetchAllImages();
    // Recorrió todo el pack: se marca como descargado aunque algún fichero
    // fallara (el aviso de fallos se enseña igualmente).
    if (completed) await setImagesDownloaded(true);
  }

  function cancelDownload() {
    cancelPrefetch();
  }

  function deletePack() {
    const size = formatBytes(localImageBytes(), settings.language);
    Alert.alert(t('offline.deleteConfirm', { size }), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          await deleteImagePack();
          await setImagesDownloaded(false);
        },
      },
    ]);
  }

  const stored = localImageCount();
  const storedSize = formatBytes(localImageBytes(), settings.language);

  /** "210 KB/s · quedan unos 1 h 50 min" */
  function speedLine(speed: number | null, eta: number | null): string {
    if (speed === null) return t('offline.measuring');
    const rate = formatBytes(speed, settings.language);
    if (eta === null) return t('offline.speedOnly', { speed: rate });
    if (eta < 60) return t('offline.speedSoon', { speed: rate });
    const minutes = Math.round(eta / 60);
    const time = minutes < 60
      ? t('offline.minutes', { m: minutes })
      : t('offline.hours', { h: Math.floor(minutes / 60), m: minutes % 60 });
    return t('offline.speed', { speed: rate, time });
  }

  const failedNote = lastFailed > 0
    ? <Text style={s.desc}>{t('offline.failed').replace('{failed}', String(lastFailed))}</Text>
    : null;
  const deleteBtn = (
    <Pressable
      style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
      onPress={deletePack}
      accessibilityRole="button"
      accessibilityLabel={t('offline.delete')}
    >
      <Text style={s.btnOutlineText}>{t('offline.delete')}</Text>
    </Pressable>
  );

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
        <Text style={s.headerTitle}>{t('settings.title')}</Text>
      </View>

      <ScrollView contentContainerStyle={s.scroll}>
        {/* Account & cloud sync */}
        <Pressable
          style={({ pressed }) => [s.accountRow, pressed && pressedStyle]}
          onPress={() => navigation.navigate('Account')}
          accessibilityRole="button"
          accessibilityLabel={t('account.openSettings')}
        >
          <Icon name="user" size={18} color={colors.accent} />
          <Text style={s.accountRowText}>{t('account.openSettings')}</Text>
          <Icon name="chevR" size={18} color={colors.textMut} />
        </Pressable>

        {PREMIUM_ENABLED && (
          <Pressable
            style={({ pressed }) => [s.accountRow, pressed && pressedStyle]}
            onPress={() => navigation.navigate('Premium')}
            accessibilityRole="button"
            accessibilityLabel={t('premium.openScreen')}
          >
            <Icon name="sparkle" size={18} color={colors.accent} />
            <Text style={s.accountRowText}>{t('premium.openScreen')}</Text>
            <Icon name="chevR" size={18} color={colors.textMut} />
          </Pressable>
        )}

        <Pressable
          style={({ pressed }) => [s.accountRow, pressed && pressedStyle]}
          onPress={() => navigation.navigate('Stats')}
          accessibilityRole="button"
          accessibilityLabel={t('stats.openScreen')}
        >
          <Icon name="trend" size={18} color={colors.accent} />
          <Text style={s.accountRowText}>{t('stats.openScreen')}</Text>
          <Icon name="chevR" size={18} color={colors.textMut} />
        </Pressable>

        {/* Zeus's form — light/dark theme */}
        <Text style={s.sectionLabel}>{t('settings.appearance')}</Text>
        <Text style={s.desc}>{t('settings.appearanceDesc')}</Text>
        <View style={s.row}>
          {(['dark', 'light'] as ThemeMode[]).map((mode) => {
            const on = pendingMode === mode;
            const label = mode === 'dark' ? t('settings.thundercloud') : t('settings.regularForm');
            return (
              <Pressable
                key={mode}
                style={({ pressed }) => [s.chip, s.chipWithIcon, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => handlePickThemeMode(mode)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={label}
              >
                <Icon name="cloud" size={14} color={on ? colors.accent : colors.textMut} />
                <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {pendingMode !== themeMode ? (
          <Text style={s.desc}>{t('settings.themeRestartNotice')}</Text>
        ) : null}

        {/* Language */}
        <Text style={s.sectionLabel}>{t('settings.language')}</Text>
        <View style={s.row}>
          {(['en', 'es'] as Language[]).map((lang) => {
            const on = settings.language === lang;
            return (
              <Pressable
                key={lang}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => setLanguage(lang)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={lang === 'en' ? t('settings.english') : t('settings.spanish')}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>
                  {lang === 'en' ? t('settings.english') : t('settings.spanish')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Perfil: cuánta app enseñar. Es un preset, no un modo cerrado — los
            interruptores de abajo mandan sobre él. */}
        <Text style={s.sectionLabel}>{t('settings.profile')}</Text>
        <Text style={s.desc}>{t('settings.profileDesc')}</Text>
        <View style={s.row}>
          {(['simple', 'full'] as UserProfile[]).map((p) => {
            const on = (settings.profile ?? DEFAULT_PROFILE) === p;
            const label = p === 'simple' ? t('settings.profileSimple') : t('settings.profileFull');
            return (
              <Pressable
                key={p}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => setProfile(p)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={label}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Interruptores sueltos. Se listan SIEMPRE los cinco, también en
            perfil Sencillo: si sólo apareciesen los ya activos, nadie
            descubriría lo que se está perdiendo. */}
        <Text style={s.sectionLabel}>{t('settings.advanced')}</Text>
        <Text style={s.desc}>{t('settings.advancedDesc')}</Text>
        {FEATURE_ROWS.map(({ key, label }) => {
          const on = isFeatureEnabled(key);
          return (
            <View key={key} style={s.featureRow}>
              <Text style={s.featureLabel}>{t(label)}</Text>
              <Pressable
                style={[s.toggle, on && s.toggleOn]}
                onPress={() => setFeatureOverride(key, !on)}
                accessibilityRole="switch"
                accessibilityState={{ checked: on }}
                accessibilityLabel={t(label)}
              >
                <View style={[s.knob, on && s.knobOn]} />
              </Pressable>
            </View>
          );
        })}

        {/* Currency — el catálogo se scrapea en EUR, el resto es conversión. */}
        <Text style={s.sectionLabel}>{t('settings.currency')}</Text>
        <Text style={s.desc}>{t('settings.currencyDesc')}</Text>
        <View style={s.row}>
          {CURRENCY_CODES.map((code) => {
            const on = settings.currency === code;
            return (
              <Pressable
                key={code}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => setCurrency(code)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={code}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>
                  {CURRENCIES[code].symbol} {code}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Value by condition — sin estado de carta no hay nada que
            descontar, así que el ajuste no tendría efecto ni sentido. */}
        {isFeatureEnabled('condition') ? (
          <>
            <Text style={s.sectionLabel}>{t('settings.valueByCondition')}</Text>
            <Text style={s.desc}>{t('settings.valueByConditionDesc')}</Text>
            <Pressable
              style={[s.toggle, settings.valueByCondition && s.toggleOn]}
              onPress={() => setValueByCondition(!settings.valueByCondition)}
              accessibilityRole="switch"
              accessibilityState={{ checked: settings.valueByCondition }}
              accessibilityLabel={t('settings.valueByCondition')}
            >
              <View style={[s.knob, settings.valueByCondition && s.knobOn]} />
            </Pressable>
          </>
        ) : null}

        {/* Count parallels */}
        <Text style={s.sectionLabel}>{t('settings.countParallels')}</Text>
        <Text style={s.desc}>{t('settings.countParallelsDesc')}</Text>
        <Pressable
          style={[s.toggle, settings.countParallels && s.toggleOn]}
          onPress={() => setCountParallels(!settings.countParallels)}
          accessibilityRole="switch"
          accessibilityState={{ checked: settings.countParallels }}
          accessibilityLabel={t('settings.countParallels')}
        >
          <View style={[s.knob, settings.countParallels && s.knobOn]} />
        </Pressable>

        {/* Playset size */}
        <Text style={s.sectionLabel}>{t('settings.playsetSize')}</Text>
        <Text style={s.desc}>{t('settings.playsetSizeDesc')}</Text>
        <View style={s.stepper}>
          <Counter
            value={settings.playsetSize}
            onAdjust={(d) => setPlaysetSize(settings.playsetSize + d)}
            min={1}
            max={4}
            label={t('settings.playsetSize')}
          />
        </View>

        {/* Show alternate art */}
        <Text style={s.sectionLabel}>{t('settings.showAltArt')}</Text>
        <Text style={s.desc}>{t('settings.showAltArtDesc')}</Text>
        <Pressable
          style={[s.toggle, settings.showAlternateArt && s.toggleOn]}
          onPress={() => setShowAlternateArt(!settings.showAlternateArt)}
          accessibilityRole="switch"
          accessibilityState={{ checked: settings.showAlternateArt }}
          accessibilityLabel={t('settings.showAltArt')}
        >
          <View style={[s.knob, settings.showAlternateArt && s.knobOn]} />
        </Pressable>

        {/* Wishlist default variant */}
        <Text style={s.sectionLabel}>{t('settings.wishlistDefault')}</Text>
        <View style={s.row}>
          {(['normal', 'parallel'] as WishlistDefaultVariant[]).map((v) => {
            const on = settings.wishlistDefaultVariant === v;
            return (
              <Pressable
                key={v}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => setWishlistDefaultVariant(v)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={v === 'normal' ? t('settings.wishlistNormal') : t('settings.wishlistParallel')}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>
                  {v === 'normal' ? t('settings.wishlistNormal') : t('settings.wishlistParallel')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Grid columns */}
        <Text style={s.sectionLabel}>{t('settings.gridColumns')}</Text>
        <View style={s.row}>
          {([2, 3, 4, 5] as const).map((n) => {
            const on = settings.columns === n;
            return (
              <Pressable
                key={n}
                style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                onPress={() => setColumns(n)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${n}`}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>{n}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Offline images — solo móvil: en web no hay almacenamiento de imágenes */}
        {Platform.OS !== 'web' && (<>
        <Text style={s.sectionLabel}>{t('offline.title')}</Text>
        <Text style={s.desc}>{t('offline.desc')}</Text>

        {!hasUnlocks ? (
          <CloudLockedTeaser label="premium.offlineImagesLocked" onPress={() => navigation.navigate('Premium')} />
        ) : downloading && dlProgress ? (
          <View style={s.offlineBox}>
            <View style={s.progressTrack}>
              <View
                style={[
                  s.progressFill,
                  {
                    width: dlProgress.bytesTotal > 0
                      ? `${Math.round((dlProgress.bytesDone / dlProgress.bytesTotal) * 100)}%`
                      : '0%',
                  },
                ]}
              />
            </View>
            <Text style={s.progressBytes}>
              {t('offline.bytes', {
                done: formatBytes(dlProgress.bytesDone, settings.language),
                total: formatBytes(dlProgress.bytesTotal, settings.language),
              })}
            </Text>
            <Text style={s.progressLabel}>
              {t('offline.progress', { done: dlProgress.done, total: dlProgress.total })}
            </Text>
            <Text style={s.progressLabel}>
              {dlProgress.retrying
                ? t('offline.retrying')
                : speedLine(dlProgress.speed, dlProgress.eta)}
            </Text>
            <Pressable
              style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
              onPress={cancelDownload}
              accessibilityRole="button"
              accessibilityLabel={t('offline.cancel')}
            >
              <Text style={s.btnOutlineText}>{t('offline.cancel')}</Text>
            </Pressable>
          </View>
        ) : settings.imagesDownloaded && !pauseReason ? (
          <View style={s.offlineBox}>
            <View style={s.offlineDoneRow}>
              <Icon name="check" size={16} color={colors.accent} />
              <Text style={s.offlineDoneText}>
                {t(lastFailed > 0 ? 'offline.doneSome' : 'offline.doneDesc', {
                  count: stored,
                  size: storedSize,
                })}
              </Text>
            </View>
            {failedNote}
            <Pressable
              style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
              onPress={startDownload}
              accessibilityRole="button"
              accessibilityLabel={t('offline.redownload')}
            >
              <Text style={s.btnOutlineText}>{t('offline.redownload')}</Text>
            </Pressable>
            {deleteBtn}
          </View>
        ) : (
          <View style={s.offlineBox}>
            {pauseReason ? (
              <View style={s.pauseNotice} accessibilityRole="alert">
                <Text style={s.pauseText}>{t(PAUSE_TEXT[pauseReason])}</Text>
              </View>
            ) : null}
            {stored > 0 ? (
              <Text style={s.progressLabel}>{t('offline.stored', { size: storedSize })}</Text>
            ) : null}
            {failedNote}
            <Pressable
              style={({ pressed }) => [s.btnPrimary, pressed && pressedStyle]}
              onPress={startDownload}
              accessibilityRole="button"
              accessibilityLabel={stored > 0 ? t('offline.resume') : t('offline.download')}
            >
              <Text style={s.btnPrimaryText}>
                {stored > 0 ? t('offline.resume') : t('offline.download')}
              </Text>
            </Pressable>
            {stored > 0 ? deleteBtn : null}
          </View>
        )}
        </>)}

        {/* Export colección — compra única 'unlocks' (coste marginal cero). */}
        <Text style={s.sectionLabel}>{t('settings.exportCollection')}</Text>
        <Text style={s.desc}>{t('settings.exportCollectionDesc')}</Text>
        {hasUnlocks ? (
          <Pressable
            style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
            onPress={exportCollectionCsv}
            disabled={exportingCsv}
            accessibilityRole="button"
            accessibilityLabel={t('settings.exportCollection')}
          >
            <Text style={s.btnOutlineText}>
              {exportingCsv ? t('settings.exporting') : t('settings.exportCsv')}
            </Text>
          </Pressable>
        ) : (
          <CloudLockedTeaser
            label="premium.exportLocked"
            onPress={() => navigation.navigate('Premium')}
          />
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: 14,
    gap: 12,
  },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 26, fontFamily: fonts.display, color: colors.text, letterSpacing: -0.4 },
  scroll: { padding: spacing.lg, gap: 10, paddingBottom: 110 },
  sectionLabel: {
    fontSize: 12,
    fontFamily: fonts.uiSemi,
    color: colors.textMut,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 14,
  },
  desc: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut, marginTop: -4 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipText: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.textMut },
  chipTextOn: { color: colors.accent },
  toggle: {
    width: 52,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    justifyContent: 'center',
  },
  toggleOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.textDim },
  knobOn: { backgroundColor: colors.accent, alignSelf: 'flex-end' },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
  },
  featureLabel: { flex: 1, fontSize: 14, fontFamily: fonts.ui, color: colors.text },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepSign: { fontSize: 20, color: colors.text, fontFamily: fonts.uiBold, lineHeight: 24 },
  stepVal: { fontSize: 20, fontFamily: fonts.display, color: colors.text, minWidth: 28, textAlign: 'center' },
  offlineBox: { gap: 10 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  progressLabel: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut },
  progressBytes: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.text },
  pauseNotice: {
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
    padding: spacing.md,
  },
  pauseText: { fontSize: 13, fontFamily: fonts.ui, color: colors.text },
  offlineDoneRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  offlineDoneText: { fontSize: 13, fontFamily: fonts.ui, color: colors.textMut, flex: 1 },
  btnPrimary: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: radii.lg,
    backgroundColor: colors.accent,
    alignSelf: 'flex-start',
  },
  btnPrimaryText: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.onAccent },
  btnOutline: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    alignSelf: 'flex-start',
  },
  btnOutlineText: { fontSize: 13, fontFamily: fonts.uiSemi, color: colors.textMut },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  accountRowText: { flex: 1, fontSize: 15, fontFamily: fonts.uiSemi, color: colors.text },
});
