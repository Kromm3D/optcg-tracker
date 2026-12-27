// SetBulkAddSheet — add every still-missing card of a set, in bulk, to either
// a wishlist or straight into the owned collection. The user chooses a
// destination, a printing (Normal / Parallel / Both), and tunes the number of
// copies per rarity (Leaders default to 1).

import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, radii, spacing, pressedStyle, pressedSurface } from '../theme';
import { Icon } from './Icon';
import { Counter } from './Counter';
import { useToast } from './Toast';
import { PremiumLimitModal } from './PremiumLimitModal';
import { useT } from '../lib/i18n';
import { useLimit } from '../lib/entitlements';
import { summarizeSet, isEntryComplete, baseRarityOf, type SetEntry } from '../lib/setsStats';
import { getSettings } from '../lib/settings';
import { adjust as adjustCollection } from '../lib/collection';
import {
  listWishlists,
  createWishlist,
  addCard,
  subscribe as subWishlists,
} from '../lib/wishlists';
import type { Variant, Wishlist } from '../types';
import { webColumn } from '../lib/layout';

type Printing = 'normal' | 'parallel' | 'both';
type Destination = 'wishlist' | 'collection';

// TR no es una rareza propia (ver baseRarityOf en setsStats.ts) — nunca
// aparecerá como clave aquí.
const RARITY_ORDER = ['L', 'SEC', 'SR', 'SP', 'R', 'UC', 'C', 'P'];

type Props = {
  visible: boolean;
  setCode: string;
  onClose: () => void;
};

/** Normal/base printing among this entry's in-set variants. */
function inSetNormal(entry: SetEntry): Variant | undefined {
  return entry.variants.find((v) => v.suffix === '') ?? entry.variants[0];
}

/** Parallel / alternate-art variants printed in this set (not the normal one). */
function inSetParallels(entry: SetEntry): Variant[] {
  const normalSuffix = inSetNormal(entry)?.suffix ?? '';
  return entry.variants.filter((v) => v.suffix !== normalSuffix);
}

const rarityOf = baseRarityOf;

export function SetBulkAddSheet({ visible, setCode, onClose }: Props) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [destination, setDestination] = useState<Destination>('wishlist');
  const [printing, setPrinting] = useState<Printing>('normal');
  const [qtyByRarity, setQtyByRarity] = useState<Record<string, number>>({});
  const [wishlists, setWishlists] = useState<Wishlist[]>([]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [showWlLimit, setShowWlLimit] = useState(false);
  const wishlistLimit = useLimit('wishlists');
  const atWlLimit = wishlistLimit !== null && wishlists.length >= wishlistLimit;

  // Missing entries + the rarities present among them.
  const missing = useMemo(
    () => summarizeSet(setCode).entries.filter((e) => !isEntryComplete(e)),
    // Recompute whenever the sheet opens (owned state may have changed).
    [setCode, visible],
  );
  const rarities = useMemo(() => {
    const present = new Set(missing.map(rarityOf));
    return RARITY_ORDER.filter((r) => present.has(r)).concat(
      [...present].filter((r) => !RARITY_ORDER.includes(r)),
    );
  }, [missing]);

  useEffect(() => {
    if (!visible) return;
    setDestination('wishlist');
    setPrinting('normal');
    setPickedId(null);
    setCreating(false);
    setNewName('');
    const playset = getSettings().playsetSize;
    const init: Record<string, number> = {};
    for (const r of rarities) init[r] = r === 'L' || r === 'SEC' ? 1 : playset;
    setQtyByRarity(init);
    listWishlists().then(setWishlists);
    return subWishlists(() => listWishlists().then(setWishlists));
  }, [visible, rarities]);

  const bumpRarity = (r: string, delta: number) =>
    setQtyByRarity((prev) => ({ ...prev, [r]: Math.max(0, (prev[r] ?? 0) + delta) }));

  const handleCreateWL = async () => {
    if (!newName.trim()) return;
    if (atWlLimit) {
      setCreating(false);
      setShowWlLimit(true);
      return;
    }
    const wl = await createWishlist(newName.trim());
    setCreating(false);
    setNewName('');
    setPickedId(wl.id);
  };

  const apply = async () => {
    if (destination === 'wishlist' && !pickedId) return;
    let entryCount = 0;
    for (const entry of missing) {
      const qty = qtyByRarity[rarityOf(entry)] ?? 0;
      if (qty <= 0) continue;
      const variants: Variant[] = [];
      const normal = inSetNormal(entry);
      if ((printing === 'normal' || printing === 'both') && normal) variants.push(normal);
      if (printing === 'parallel' || printing === 'both') variants.push(...inSetParallels(entry));
      for (const v of variants) {
        if (destination === 'wishlist') {
          await addCard(pickedId!, entry.card.code, v.suffix, qty);
        } else {
          await adjustCollection(entry.card.code, v.suffix, qty);
        }
        entryCount += 1;
      }
    }
    toast({
      message: t(destination === 'wishlist' ? 'setwl.added' : 'setwl.addedToCollection', { n: entryCount }),
    });
    onClose();
  };

  if (!visible) return null;

  const canConfirm = destination === 'collection' || !!pickedId;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <Pressable style={[s.sheet, { paddingBottom: insets.bottom + 20 }]} onPress={() => {}}>
          <View style={s.handle} />
          <Text style={s.title}>{t('setwl.title')}</Text>
          <Text style={s.subtitle}>{t('setwl.missingCount', { n: missing.length })}</Text>

          {missing.length === 0 ? (
            <Text style={s.empty}>{t('setwl.none')}</Text>
          ) : (
            <ScrollView contentContainerStyle={{ gap: 16 }}>
              {/* Destination choice */}
              <View>
                <Text style={s.sectionLabel}>{t('setwl.destination')}</Text>
                <View style={s.chipRow}>
                  {([
                    ['wishlist', t('setwl.destWishlist'), 'heart'],
                    ['collection', t('setwl.destCollection'), 'binder'],
                  ] as [Destination, string, string][]).map(([d, label, icon]) => {
                    const on = destination === d;
                    return (
                      <Pressable
                        key={d}
                        style={({ pressed }) => [s.chip, s.chipWithIcon, on && s.chipOn, pressed && pressedStyle]}
                        onPress={() => setDestination(d)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={label}
                      >
                        <Icon name={icon} size={14} color={on ? colors.accent : colors.textMut} />
                        <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Printing choice */}
              <View>
                <Text style={s.sectionLabel}>{t('setwl.printing')}</Text>
                <View style={s.chipRow}>
                  {(['normal', 'parallel', 'both'] as Printing[]).map((p) => {
                    const on = printing === p;
                    const label = p === 'normal' ? t('setwl.normal') : p === 'parallel' ? t('setwl.parallel') : t('setwl.both');
                    return (
                      <Pressable
                        key={p}
                        style={({ pressed }) => [s.chip, on && s.chipOn, pressed && pressedStyle]}
                        onPress={() => setPrinting(p)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={label}
                      >
                        <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Per-rarity steppers */}
              <View>
                <Text style={s.sectionLabel}>{t('setwl.perRarity')}</Text>
                <View style={{ gap: 8 }}>
                  {rarities.map((r) => (
                    <View key={r} style={s.rarityRow}>
                      <Text style={s.rarityLabel}>{r}</Text>
                      <Counter
                        value={qtyByRarity[r] ?? 0}
                        onAdjust={(d) => bumpRarity(r, d)}
                        min={0}
                        size="sm"
                        label={r}
                      />
                    </View>
                  ))}
                </View>
              </View>

              {/* Wishlist picker — only relevant when adding to a wishlist */}
              {destination === 'wishlist' && (
                <View>
                  <Text style={s.sectionLabel}>{t('wl.pickTitle')}</Text>
                  <View style={{ gap: 8 }}>
                    {wishlists.map((w) => (
                      <Pressable
                        key={w.id}
                        style={({ pressed }) => [s.item, pickedId === w.id && s.itemOn, pressed && pressedSurface]}
                        onPress={() => setPickedId(w.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: pickedId === w.id }}
                        accessibilityLabel={w.name}
                      >
                        <Icon name="heart" size={18} color={colors.accent} />
                        <Text style={s.itemName}>{w.name}</Text>
                      </Pressable>
                    ))}
                    {creating ? (
                      <View style={s.createBox}>
                        <TextInput
                          style={s.nameInput}
                          value={newName}
                          onChangeText={setNewName}
                          placeholder={t('wl.namePlaceholder')}
                          placeholderTextColor={colors.textDim}
                          autoFocus
                          returnKeyType="done"
                          onSubmitEditing={handleCreateWL}
                        />
                        <Pressable
                          style={({ pressed }) => [s.smallBtn, !newName.trim() && { opacity: 0.4 }, pressed && pressedStyle]}
                          onPress={handleCreateWL}
                          disabled={!newName.trim()}
                          accessibilityRole="button"
                          accessibilityLabel={t('wl.create')}
                        >
                          <Text style={s.smallBtnText}>{t('wl.create')}</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        style={({ pressed }) => [s.newRow, atWlLimit && s.newRowLocked, pressed && pressedStyle]}
                        onPress={() => (atWlLimit ? setShowWlLimit(true) : setCreating(true))}
                        accessibilityRole="button"
                        accessibilityLabel={t('wl.newWishlist')}
                      >
                        <Icon name={atWlLimit ? 'sparkle' : 'plus'} size={16} color={atWlLimit ? colors.textMut : colors.accent} />
                        <Text style={[s.newRowText, atWlLimit && s.newRowTextLocked]}>
                          {atWlLimit ? `${t('wl.newWishlist')} · ${wishlists.length}/${wishlistLimit}` : t('wl.newWishlist')}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              )}
            </ScrollView>
          )}

          {missing.length > 0 && (
            <Pressable
              style={({ pressed }) => [s.confirmBtn, !canConfirm && { opacity: 0.4 }, pressed && pressedStyle]}
              onPress={apply}
              disabled={!canConfirm}
              accessibilityRole="button"
              accessibilityLabel={t('wl.confirm')}
            >
              <Text style={s.confirmText}>{t('wl.confirm')}</Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>

      <PremiumLimitModal
        visible={showWlLimit}
        onClose={() => setShowWlLimit(false)}
        title={t('premium.wishlistLimitTitle')}
        body={t('premium.wishlistLimitBody', { n: String(wishlistLimit ?? '') })}
      />
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(21,22,26,0.75)', justifyContent: 'flex-end' },
  sheet: {
    ...webColumn,
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 14,
    maxHeight: '88%',
  },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: 4 },
  title: { fontSize: 20, fontFamily: fonts.display, color: colors.text },
  subtitle: { fontSize: 13, fontFamily: fonts.ui, color: colors.textMut },
  empty: { fontSize: 14, fontFamily: fonts.ui, color: colors.textMut, textAlign: 'center', paddingVertical: 24 },
  sectionLabel: {
    fontSize: 12, fontFamily: fonts.uiSemi, color: colors.textMut,
    textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8,
  },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: {
    flex: 1, alignItems: 'center',
    paddingVertical: 10, borderRadius: radii.lg,
    backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
  },
  chipWithIcon: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  chipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { fontSize: 13, fontFamily: fonts.uiSemi, color: colors.textMut },
  chipTextOn: { color: colors.accent },
  rarityRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
    borderRadius: radii.lg, paddingHorizontal: 14, paddingVertical: 8,
  },
  rarityLabel: { fontSize: 15, fontFamily: fonts.uiBold, color: colors.text },
  item: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
    borderRadius: radii.lg, padding: 14,
  },
  itemOn: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  itemName: { fontSize: 15, fontFamily: fonts.uiSemi, color: colors.text },
  newRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 12, borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed',
  },
  newRowText: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.accent },
  newRowLocked: { borderStyle: 'solid', opacity: 0.7 },
  newRowTextLocked: { color: colors.textMut },
  createBox: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  nameInput: {
    flex: 1, height: 44, borderRadius: radii.lg,
    backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: 14, fontSize: 15, fontFamily: fonts.ui, color: colors.text,
  },
  smallBtn: {
    height: 44, paddingHorizontal: 16, borderRadius: radii.lg,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  smallBtnText: { fontSize: 14, fontFamily: fonts.uiBold, color: colors.onAccent },
  confirmBtn: { backgroundColor: colors.accent, borderRadius: radii.xl, paddingVertical: 14, alignItems: 'center' },
  confirmText: { fontSize: 15, fontFamily: fonts.uiBold, color: colors.onAccent },
});
