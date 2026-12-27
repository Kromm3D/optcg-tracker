// Hoja de configuración del entrenador de mulligan: orden de turno, líder
// rival, matchup contra ese líder y key cards del mazo.
//
// Orden de turno y líder rival son estado de la pantalla (ella los persiste
// como "último usado"); matchup y key cards se escriben directamente en
// lib/mulliganConfig.ts, que notifica a la pantalla por su subscribe().

import React, { useMemo, useState } from 'react';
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
import { CachedImage } from './CachedImage';
import { CardThumb } from './CardThumb';
import { Chip } from './Chip';
import { SegmentedControl } from './SegmentedControl';
import { useToast } from './Toast';
import { colors, fonts, radii, spacing, pressedStyle } from '../theme';
import { useT } from '../lib/i18n';
import { CARDS, CARD_LIST } from '../data/loadIndex';
import { fuzzyFilter } from '../lib/filters';
import { resolveImageUris } from '../lib/images';
import type { Deck } from '../lib/decks';
import type { Matchup, MulliganSet, TurnOrder } from '../lib/mulligan';
import { MAX_SETS } from '../lib/mulligan';
import { Icon } from './Icon';
import {
  addSet,
  clearMatchupKeyCards,
  getSets,
  removeSet,
  getDeckConfig,
  getMatchup,
  isKeyCard,
  isMatchupKeyCard,
  setMatchup,
  toggleKeyCard,
  toggleMatchupKeyCard,
  MAX_KEY_CARDS,
} from '../lib/mulliganConfig';
import { webColumn } from '../lib/layout';

type Props = {
  visible: boolean;
  onClose: () => void;
  deck: Deck;
  turnOrder: TurnOrder;
  onTurnOrder: (v: TurnOrder) => void;
  opponentLeader: string | null;
  onOpponentLeader: (code: string | null) => void;
};

const LEADERS = CARD_LIST.filter((c) => c.type === 'Leader');
const MAX_LEADER_RESULTS = 20;
const KEY_COLUMNS = 4;

export function MulliganSetupSheet({
  visible,
  onClose,
  deck,
  turnOrder,
  onTurnOrder,
  opponentLeader,
  onOpponentLeader,
}: Props) {
  const t = useT();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [gridW, setGridW] = useState(0);
  // Qué lista de key cards se edita: la del mazo o la del matchup actual.
  const [keyScope, setKeyScope] = useState<'deck' | 'matchup'>('deck');
  // Constructor de mulligan sets: null = no estamos eligiendo; '' = esperando
  // la primera carta; código = primera elegida, esperando la pareja.
  const [pendingSet, setPendingSet] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Fuerza re-render tras toggles de key card (el módulo notifica por subscribe,
  // pero la hoja lee de forma síncrona y quiere reflejarlo al instante).
  const [tick, setTick] = useState(0);

  const leaders = useMemo(
    () => (query.trim() ? fuzzyFilter(LEADERS, query).slice(0, MAX_LEADER_RESULTS) : []),
    [query],
  );

  const deckCards = useMemo(
    () => deck.cards.map((dc) => CARDS[dc.code]).filter((c) => c && c.type !== 'Leader'),
    [deck.cards],
  );

  const cfg = getDeckConfig(deck.id);
  const matchup = getMatchup(deck.id, opponentLeader);
  const opponentCard = opponentLeader ? CARDS[opponentLeader] : null;
  const editingMatchup = keyScope === 'matchup' && !!opponentLeader;
  const matchupList = opponentLeader ? cfg.matchupKeyCards?.[opponentLeader] ?? [] : [];
  const keyCount = editingMatchup ? matchupList.length : cfg.keyCards.length;
  const isMarked = (code: string) =>
    editingMatchup && opponentLeader
      ? isMatchupKeyCard(deck.id, opponentLeader, code)
      : isKeyCard(deck.id, code);
  const thumbW = gridW ? Math.floor((gridW - 8 * (KEY_COLUMNS - 1)) / KEY_COLUMNS) : 0;

  const sets = getSets(deck.id);
  const cardName = (code: string) => CARDS[code]?.name ?? code;

  const onPickForSet = async (code: string) => {
    if (pendingSet === '') {
      setPendingSet(code);
      return;
    }
    if (pendingSet && pendingSet !== code) {
      const ok = await addSet(deck.id, [pendingSet, code]);
      if (!ok) toast({ message: t('mulligan.setRejected', { max: MAX_SETS }) });
      setPendingSet(null);
      setTick((n) => n + 1);
    }
  };

  const onToggleKey = async (code: string) => {
    if (pendingSet !== null) return onPickForSet(code);
    const ok =
      editingMatchup && opponentLeader
        ? await toggleMatchupKeyCard(deck.id, opponentLeader, code)
        : await toggleKeyCard(deck.id, code);
    if (!ok) toast({ message: t('mulligan.keyCardsFull', { max: MAX_KEY_CARDS }) });
    setTick((n) => n + 1);
  };

  const onMatchup = (m: Matchup) => {
    if (!opponentLeader) return;
    setMatchup(deck.id, opponentLeader, m).then(() => setTick((n) => n + 1));
  };

  void tick;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <Pressable style={[s.sheet, { paddingBottom: insets.bottom + 20 }]} onPress={() => {}}>
          <View style={s.handle} />
          <Text style={s.title}>{t('mulligan.setup')}</Text>

          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 14 }}
            keyboardShouldPersistTaps="handled"
          >
            {/* Orden de turno */}
            <Text style={s.label}>{t('mulligan.turnOrder')}</Text>
            <SegmentedControl<TurnOrder>
              segments={[
                { key: 'first', label: t('mulligan.first') },
                { key: 'second', label: t('mulligan.second') },
                { key: 'random', label: t('mulligan.random') },
              ]}
              value={turnOrder}
              onChange={onTurnOrder}
            />

            {/* Líder rival */}
            <Text style={s.label}>{t('mulligan.opponent')}</Text>
            <View style={s.rowWrap}>
              <Chip
                label={t('mulligan.opponentNone')}
                active={!opponentLeader}
                onPress={() => onOpponentLeader(null)}
              />
              {opponentCard ? (
                <Chip label={`${opponentCard.name} · ${opponentCard.code}`} active />
              ) : null}
            </View>
            <TextInput
              style={s.input}
              value={query}
              onChangeText={setQuery}
              placeholder={t('mulligan.searchLeader')}
              placeholderTextColor={colors.textDim}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            {leaders.map((c) => {
              const art = resolveImageUris(c.variants[0]);
              return (
                <Pressable
                  key={c.code}
                  style={({ pressed }) => [s.leaderRow, pressed && pressedStyle]}
                  onPress={() => {
                    onOpponentLeader(c.code);
                    setQuery('');
                  }}
                  accessibilityRole="button"
                >
                  <CachedImage uri={art.uri} fallbackUri={art.fallback} style={s.leaderThumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.leaderName} numberOfLines={1}>{c.name}</Text>
                    <Text style={s.leaderMeta} numberOfLines={1}>
                      {c.code}{c.colors?.length ? ` · ${c.colors.join('/')}` : ''}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            {/* Matchup */}
            <Text style={s.label}>{t('mulligan.matchup')}</Text>
            <View style={{ opacity: opponentLeader ? 1 : 0.4 }} pointerEvents={opponentLeader ? 'auto' : 'none'}>
              <SegmentedControl<Matchup>
                segments={[
                  { key: 'good', label: t('mulligan.matchup.good') },
                  { key: 'even', label: t('mulligan.matchup.even') },
                  { key: 'bad', label: t('mulligan.matchup.bad') },
                ]}
                value={matchup}
                onChange={onMatchup}
              />
            </View>
            {!opponentLeader ? <Text style={s.hint}>{t('mulligan.matchupHint')}</Text> : null}

            {/* Key cards */}
            <Text style={s.label}>{t('mulligan.keyCards', { n: keyCount, max: MAX_KEY_CARDS })}</Text>
            {opponentCard ? (
              <View style={s.rowWrap}>
                <Chip
                  label={t('mulligan.keyScopeDeck')}
                  active={!editingMatchup}
                  onPress={() => setKeyScope('deck')}
                />
                <Chip
                  label={t('mulligan.keyScopeMatchup', { name: opponentCard.name })}
                  active={editingMatchup}
                  onPress={() => setKeyScope('matchup')}
                />
                {editingMatchup && matchupList.length > 0 ? (
                  <Chip
                    label={t('mulligan.keyScopeReset')}
                    onPress={() =>
                      opponentLeader &&
                      clearMatchupKeyCards(deck.id, opponentLeader).then(() => setTick((n) => n + 1))
                    }
                  />
                ) : null}
              </View>
            ) : null}
            <Text style={[s.hint, pendingSet !== null && { color: colors.accent }]}>
              {pendingSet === null
                ? editingMatchup
                  ? t('mulligan.keyScopeHint')
                  : t('mulligan.keyCardsHint')
                : pendingSet === ''
                  ? t('mulligan.setPickFirst')
                  : t('mulligan.setPickSecond')}
            </Text>
            <View style={s.grid} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
              {thumbW > 0 && deckCards.map((c) => (
                <CardThumb
                  key={c.code}
                  card={c}
                  compact
                  width={thumbW}
                  selected={pendingSet ? pendingSet === c.code : isMarked(c.code)}
                  showFooter={false}
                  onPress={() => onToggleKey(c.code)}
                />
              ))}
            </View>

            {/* Mulligan sets */}
            <Text style={s.label}>{t('mulligan.sets', { n: sets.length, max: MAX_SETS })}</Text>
            <Text style={s.hint}>{t('mulligan.setsHint')}</Text>
            {sets.map((set: MulliganSet) => (
              <View key={set.join('+')} style={s.setRow}>
                <Text style={s.setText} numberOfLines={1}>
                  {cardName(set[0])} + {cardName(set[1])}
                </Text>
                <Pressable
                  onPress={() => removeSet(deck.id, set).then(() => setTick((n) => n + 1))}
                  accessibilityRole="button"
                  accessibilityLabel={t('mulligan.setRemove')}
                  style={({ pressed }) => [pressed && pressedStyle]}
                >
                  <Icon name="close" size={18} color={colors.textMut} />
                </Pressable>
              </View>
            ))}
            {sets.length < MAX_SETS ? (
              <View style={s.rowWrap}>
                <Chip
                  label={t('mulligan.setNew')}
                  active={pendingSet !== null}
                  onPress={() => setPendingSet(pendingSet === null ? '' : null)}
                />
              </View>
            ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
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
    maxHeight: '90%',
    flexShrink: 1,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: 4,
  },
  title: { fontSize: 20, fontFamily: fonts.display, color: colors.text },
  label: { fontSize: 13, fontFamily: fonts.uiBold, color: colors.textMut, marginTop: 4 },
  hint: { fontSize: 12, fontFamily: fonts.ui, color: colors.textDim },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.ui,
    fontSize: 14,
    color: colors.text,
  },
  leaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  leaderThumb: { width: 36, height: 50, borderRadius: radii.sm, backgroundColor: colors.surface2 },
  leaderName: { fontSize: 14, fontFamily: fonts.uiSemi, color: colors.text },
  leaderMeta: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  setRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface2,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  setText: { flex: 1, fontSize: 13, fontFamily: fonts.uiSemi, color: colors.text },
});
