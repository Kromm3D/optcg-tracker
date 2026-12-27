// Entrenador de mulligan: reparte manos reales de un mazo, el usuario decide
// quedarse o mulligan y SOLO después se revela la puntuación con su desglose.
//
// Toda la lógica de puntuación vive en lib/mulligan.ts (pura). Aquí sólo hay
// estado de pantalla: fase de la mano, sesión acumulada y panel de simulación.
// La configuración (key cards, líder rival, matchup) la persiste
// lib/mulliganConfig.ts y se edita en components/MulliganSetupSheet.tsx.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MulliganScreenProps } from '../navigation';
import { smartGoBack } from '../lib/nav';
import { MissingItem } from '../components/MissingItem';
import { colors, fonts, radii, spacing, pressedStyle } from '../theme';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { CachedImage } from '../components/CachedImage';
import { MulliganSetupSheet } from '../components/MulliganSetupSheet';
import { CARDS } from '../data/loadIndex';
import { resolveImageUris } from '../lib/images';
import { useT } from '../lib/i18n';
import { getDeck, subscribe as subDecks, deckTotal } from '../lib/decks';
import type { Deck } from '../lib/decks';
import {
  curveFor,
  drawHand,
  scoreHand,
  resolveTurnOrder,
  simulate,
  LEGAL_DECK_SIZE,
  DEFAULT_SIMULATION_HANDS,
} from '../lib/mulligan';
import type {
  BreakdownLine,
  HandScore,
  Matchup,
  SimulationResult,
  TurnOrder,
  Verdict,
} from '../lib/mulligan';
import {
  getDeckConfig,
  getKeyCardsFor,
  getMatchup,
  getSets,
  loadMulliganConfig,
  setLastSetup,
  subscribe as subConfig,
  DEFAULT_TURN_ORDER,
} from '../lib/mulliganConfig';

// ---------------------------------------------------------------------------
// Tipos de pantalla
// ---------------------------------------------------------------------------

/** 'deciding': mano en mesa, sin veredicto. 'revealed': el usuario ya decidió
 *  y se muestra la nota. 'mulliganed': segunda mano tras un mulligan — se
 *  muestra puntuada directamente, ya no hay decisión que tomar. */
type Phase = 'deciding' | 'revealed' | 'mulliganed';

/** Una mano decidida, para las estadísticas de sesión. */
interface SessionStat {
  hand: string[];
  score: HandScore;
  userKept: boolean;
}

const MATCHUPS: Matchup[] = ['good', 'even', 'bad'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function verdictColor(v: Verdict): string {
  if (v === 'keep') return colors.up;
  if (v === 'mulligan') return colors.down;
  return colors.warn;
}

/** Traduce una línea del desglose. El módulo puro no tiene texto: aquí se pone. */
function breakdownText(t: ReturnType<typeof useT>, line: BreakdownLine): string {
  const d = line.detail;
  switch (d.kind) {
    case 'curve': {
      const hit = d.turns.filter((x) => x.playedCode).map((x) => x.don);
      const miss = d.turns.filter((x) => !x.playedCode).map((x) => x.don);
      return t('mulligan.bd.curve', { hit: hit.join('/') || '—', miss: miss.join('/') || '—' });
    }
    case 'keyCards':
      return t('mulligan.bd.keyCards', { found: d.found.length, total: d.total });
    case 'counter':
      return t('mulligan.bd.counter', { n: d.totalCounter });
    case 'floodHigh':
      return t('mulligan.bd.floodHigh', { n: d.count });
    case 'floodLow':
      return t('mulligan.bd.floodLow', { n: d.count });
    case 'setOrphan':
      return t('mulligan.bd.setOrphan', {
        cards: d.orphans.map((c) => CARDS[c]?.name ?? c).join(', '),
      });
  }
}

/** Coincidir = quedarse cuando el evaluador no dice mulligan. Un "depende"
 *  cuenta como acuerdo en ambos sentidos: es justo lo que significa. */
function agrees(stat: SessionStat): boolean {
  if (stat.score.verdict === 'judgment') return true;
  return stat.userKept === (stat.score.verdict === 'keep');
}

// ---------------------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------------------

export function MulliganScreen({ route, navigation }: MulliganScreenProps) {
  const { deckId } = route.params;
  const t = useT();
  const insets = useSafeAreaInsets();
  // Ancho real de la fila de cartas (en web la app vive en una columna estrecha,
  // así que el ancho de ventana no sirve).
  const [handW, setHandW] = useState(0);

  const [deck, setDeck] = useState<Deck | null | undefined>(undefined);
  const [configTick, setConfigTick] = useState(0);

  // Setup de la sesión (persistido como "último usado" en la config)
  const [turnOrder, setTurnOrder] = useState<TurnOrder>(DEFAULT_TURN_ORDER);
  const [opponent, setOpponent] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  // Mano en mesa
  const [hand, setHand] = useState<string[]>([]);
  const [goingFirst, setGoingFirst] = useState(true);
  const [phase, setPhase] = useState<Phase>('deciding');
  const [result, setResult] = useState<HandScore | null>(null);
  const [userKept, setUserKept] = useState(true);
  const [isSecondHand, setIsSecondHand] = useState(false);

  // Sesión + simulación
  const [session, setSession] = useState<SessionStat[]>([]);
  const [sim, setSim] = useState<SimulationResult | null>(null);
  const [simulating, setSimulating] = useState(false);

  // --- Carga de datos ------------------------------------------------------
  useEffect(() => {
    const refresh = () => getDeck(deckId).then(setDeck);
    refresh();
    return subDecks(refresh);
  }, [deckId]);

  useEffect(() => subConfig(() => setConfigTick((n) => n + 1)), []);

  // Restaurar el último setup usado en este mazo (una vez, cuando la config
  // ha llegado de disco)
  const [configReady, setConfigReady] = useState(false);
  useEffect(() => {
    let alive = true;
    loadMulliganConfig().then(() => {
      if (!alive) return;
      const cfg = getDeckConfig(deckId);
      setTurnOrder(cfg.lastTurnOrder ?? DEFAULT_TURN_ORDER);
      setOpponent(cfg.lastOpponentLeader ?? null);
      setConfigTick((n) => n + 1); // la lectura inicial no notifica a los listeners
      setConfigReady(true);
    });
    return () => { alive = false; };
  }, [deckId]);

  const keySet = useMemo(() => getKeyCardsFor(deckId, opponent), [deckId, opponent, configTick]);
  const keyCards = keySet.codes;
  const sets = useMemo(() => getSets(deckId), [deckId, configTick]);
  const matchup = getMatchup(deckId, opponent);

  const total = deck ? deckTotal(deck) : 0;
  const librarySize = deck
    ? deck.cards.reduce((n, dc) => (CARDS[dc.code]?.type === 'Leader' ? n : n + dc.qty), 0)
    : 0;
  const canDeal = librarySize >= 5;

  // --- Reparto -------------------------------------------------------------
  const deal = useCallback(
    (second: boolean) => {
      if (!deck || !canDeal) return;
      const first = second ? goingFirst : resolveTurnOrder(turnOrder);
      setGoingFirst(first);
      const h = drawHand(deck);
      setHand(h);
      setIsSecondHand(second);
      setResult(null);
      if (second) {
        // La segunda mano no se decide: se muestra puntuada.
        setResult(scoreHand(h, { goingFirst: first, keyCards, matchup, sets }));
        setPhase('mulliganed');
      } else {
        setPhase('deciding');
      }
    },
    [deck, canDeal, goingFirst, turnOrder, keyCards, matchup, sets],
  );

  // Primera mano en cuanto hay mazo Y config (si no, se repartiría con el
  // orden de turno y las key cards por defecto en vez de las guardadas)
  useEffect(() => {
    if (deck && configReady && canDeal && hand.length === 0) deal(false);
  }, [deck, configReady, canDeal, hand.length, deal]);

  const decide = (kept: boolean) => {
    const score = scoreHand(hand, { goingFirst, keyCards, matchup, sets });
    setUserKept(kept);
    setResult(score);
    setPhase('revealed');
    setSession((s) => [...s, { hand, score, userKept: kept }]);
  };

  const runSimulation = () => {
    if (!deck) return;
    setSimulating(true);
    // Cede un frame para que el botón pinte el estado "simulando".
    setTimeout(() => {
      setSim(simulate(deck, { turnOrder, keyCards, sets }, DEFAULT_SIMULATION_HANDS));
      setSimulating(false);
    }, 0);
  };

  const onTurnOrder = (v: TurnOrder) => {
    setTurnOrder(v);
    setLastSetup(deckId, { turnOrder: v });
  };
  const onOpponent = (code: string | null) => {
    setOpponent(code);
    setLastSetup(deckId, { opponentLeader: code });
  };

  // --- Render --------------------------------------------------------------
  if (deck === null) return <MissingItem messageKey="deck.missing" onBack={() => smartGoBack(navigation)} />;
  if (!deck) return <View style={s.root} />;

  const cardW = handW ? Math.floor((handW - 8 * 4) / 5) : 0;
  const cardH = Math.round((cardW * 88) / 63);
  const opponentName = opponent ? CARDS[opponent]?.name ?? opponent : t('mulligan.opponentNone');
  const agreeRate = session.length
    ? Math.round((session.filter(agrees).length / session.length) * 100)
    : 0;
  const avg = session.length
    ? session.reduce((n, x) => n + x.score.score, 0) / session.length
    : 0;
  const simMax = sim ? Math.max(1, ...sim.histogram) : 1;

  return (
    <View style={s.root}>
      <View style={[s.header, { paddingTop: insets.top + 12 }]}>
        <Pressable
          onPress={() => smartGoBack(navigation)}
          accessibilityRole="button"
          accessibilityLabel={t('common.done')}
          style={({ pressed }) => [s.backBtn, pressed && pressedStyle]}
        >
          <Icon name="chevL" size={22} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle} numberOfLines={1}>{t('mulligan.title')}</Text>
          <Text style={s.headerSub} numberOfLines={1}>{deck.name}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [s.iconBtn, pressed && pressedStyle]}
          onPress={() => setSetupOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('mulligan.setup')}
        >
          <Icon name="gear" size={20} color={colors.text} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={[s.body, { paddingBottom: insets.bottom + 24 }]}>
        {/* Chips de contexto */}
        <View style={s.chips}>
          <Text style={s.chip}>{goingFirst ? t('mulligan.first') : t('mulligan.second')}</Text>
          <Text style={s.chip} numberOfLines={1}>{opponentName}</Text>
          <Text style={s.chip}>{t(`mulligan.matchup.${matchup}` as const)}</Text>
          {keySet.specific && opponent ? (
            <Text style={[s.chip, s.chipAccent]} numberOfLines={1}>
              {t('mulligan.keyCardsVs', { name: CARDS[opponent]?.name ?? opponent })}
            </Text>
          ) : null}
        </View>

        {!canDeal ? (
          <Text style={s.warn}>{t('mulligan.emptyDeck')}</Text>
        ) : total < LEGAL_DECK_SIZE ? (
          <Text style={s.warn}>{t('mulligan.incompleteDeck', { n: total })}</Text>
        ) : null}
        {keyCards.length === 0 && canDeal ? (
          <Text style={s.warn}>{t('mulligan.noKeyCards')}</Text>
        ) : null}

        {/* Mano */}
        <View onLayout={(e) => setHandW(e.nativeEvent.layout.width)} />
        {hand.length > 0 && cardW > 0 ? (
          <View style={s.hand}>
            {hand.map((code, i) => {
              const card = CARDS[code];
              const isKey = keyCards.includes(code);
              const art = card ? resolveImageUris(card.variants[0]) : null;
              return (
                <View key={`${code}-${i}`} style={{ width: cardW }}>
                  <View style={[s.cardFrame, isKey && s.cardKey, { height: cardH }]}>
                    {art ? (
                      <CachedImage uri={art.uri} fallbackUri={art.fallback} style={s.cardImg} />
                    ) : null}
                  </View>
                  <Text style={s.cost}>
                    {card?.cost != null ? `${card.cost}` : '—'}
                    {card?.counter ? ` · ${card.counter / 1000}k` : ''}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* Decisión / veredicto */}
        {phase === 'deciding' ? (
          <View style={s.row}>
            <Button title={t('mulligan.keep')} onPress={() => decide(true)} style={s.half} />
            <Button
              title={t('mulligan.mulligan')}
              variant="secondary"
              onPress={() => decide(false)}
              style={s.half}
            />
          </View>
        ) : null}

        {result ? (
          <View style={s.card}>
            <View style={s.scoreRow}>
              <Text style={s.score}>
                {result.score.toFixed(1)}
                <Text style={s.scoreOf}>/10</Text>
              </Text>
              <View style={[s.pill, { borderColor: verdictColor(result.verdict) }]}>
                <Text style={[s.pillText, { color: verdictColor(result.verdict) }]}>
                  {t(`mulligan.verdict.${result.verdict}` as const)}
                </Text>
              </View>
            </View>
            <Text style={s.sub}>{t('mulligan.threshold', { n: result.threshold.toFixed(1) })}</Text>
            {phase === 'revealed' ? (
              <Text style={[s.sub, { color: agreesNow(userKept, result.verdict) ? colors.up : colors.down }]}>
                {agreesNow(userKept, result.verdict) ? t('mulligan.agree') : t('mulligan.disagree')}
              </Text>
            ) : (
              <Text style={s.sub}>{t('mulligan.secondHand')}</Text>
            )}
            <View style={s.bd}>
              {result.breakdown.map((line) => (
                <View key={line.kind} style={s.bdRow}>
                  <Text style={s.bdPts}>
                    {line.points > 0 ? '+' : ''}
                    {line.points.toFixed(1)}
                  </Text>
                  <Text style={s.bdText}>{breakdownText(t, line)}</Text>
                </View>
              ))}
            </View>
            <View style={s.row}>
              {phase === 'revealed' && !userKept && !isSecondHand ? (
                <Button title={t('mulligan.drawNew')} onPress={() => deal(true)} style={s.half} />
              ) : null}
              <Button
                title={t('mulligan.nextHand')}
                variant={phase === 'revealed' && !userKept && !isSecondHand ? 'secondary' : 'primary'}
                onPress={() => deal(false)}
                style={s.half}
              />
            </View>
          </View>
        ) : null}

        {/* Sesión */}
        {session.length > 0 ? (
          <View style={s.strip}>
            <Text style={s.stripLabel}>{t('mulligan.session')}</Text>
            <Text style={s.stripVal}>{t('mulligan.sessionHands', { n: session.length })}</Text>
            <Text style={s.stripVal}>{t('mulligan.sessionAgree', { n: agreeRate })}</Text>
            <Text style={s.stripVal}>{t('mulligan.sessionAvg', { n: avg.toFixed(1) })}</Text>
          </View>
        ) : null}

        {/* Simulación */}
        {canDeal ? (
          <Button
            title={simulating ? t('mulligan.simulating') : t('mulligan.simulate')}
            variant="secondary"
            loading={simulating}
            disabled={simulating}
            onPress={runSimulation}
          />
        ) : null}

        {sim ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>{t('mulligan.simTitle')}</Text>
            <Text style={s.sub}>{t('mulligan.simAvg', { n: sim.averageScore.toFixed(1) })}</Text>
            <View style={s.histo}>
              {sim.histogram.map((n, i) => (
                <View key={i} style={s.histoCol}>
                  <View style={[s.histoBar, { height: Math.max(2, (n / simMax) * 72) }]} />
                  <Text style={s.histoLabel}>{i}</Text>
                </View>
              ))}
            </View>
            <Text style={s.bdText}>{t('mulligan.simKeep')}</Text>
            {MATCHUPS.map((m) => (
              <View key={m} style={s.bdRow}>
                <Text style={s.bdPts}>{Math.round(sim.keepRate[m] * 100)}%</Text>
                <Text style={s.bdText}>{t(`mulligan.matchup.${m}` as const)}</Text>
              </View>
            ))}
            {keyCards.length > 0 ? (
              <Text style={s.sub}>{t('mulligan.simKeyCard', { n: Math.round(sim.keyCardRate * 100) })}</Text>
            ) : null}
            {sim.curveCoverage.map((c) => (
              <Text key={c.turn} style={s.sub}>
                {t('mulligan.simCurve', {
                  turn: c.turn,
                  // Con orden aleatorio el turno mezcla DON!! distintos: no se etiqueta.
                  don: turnOrder === 'random' ? '' : ` (DON!! ${curveFor(turnOrder === 'first')[c.turn - 1]})`,
                  n: Math.round(c.rate * 100),
                })}
              </Text>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <MulliganSetupSheet
        visible={setupOpen}
        onClose={() => setSetupOpen(false)}
        deck={deck}
        turnOrder={turnOrder}
        onTurnOrder={onTurnOrder}
        opponentLeader={opponent}
        onOpponentLeader={onOpponent}
      />
    </View>
  );
}

function agreesNow(userKept: boolean, verdict: Verdict): boolean {
  return agrees({ hand: [], userKept, score: { verdict } as HandScore });
}

// ---------------------------------------------------------------------------
// Estilos
// ---------------------------------------------------------------------------

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: 14,
    gap: 12,
  },
  backBtn: { padding: 4 },
  headerTitle: {
    fontSize: 22,
    fontFamily: fonts.display,
    color: colors.text,
    letterSpacing: -0.3,
  },
  headerSub: {
    fontSize: 12,
    fontFamily: fonts.ui,
    color: colors.textMut,
    marginTop: 2,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: spacing.lg, gap: spacing.md },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    fontSize: 12,
    fontFamily: fonts.uiSemi,
    color: colors.textMut,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.xxl,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: '60%',
  },
  chipAccent: { borderColor: colors.accent, color: colors.accent },
  warn: {
    fontSize: 13,
    fontFamily: fonts.ui,
    color: colors.warn,
  },
  hand: { flexDirection: 'row', gap: 8 },
  cardFrame: {
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardKey: { borderColor: colors.accent, borderWidth: 2 },
  cardImg: { width: '100%', height: '100%' },
  cost: {
    fontSize: 11,
    fontFamily: fonts.uiSemi,
    color: colors.textMut,
    textAlign: 'center',
    marginTop: 4,
  },
  row: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: 10,
  },
  cardTitle: { fontSize: 16, fontFamily: fonts.display, color: colors.text },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  score: { fontSize: 40, fontFamily: fonts.display, color: colors.text },
  scoreOf: { fontSize: 16, color: colors.textMut },
  pill: {
    borderWidth: 1.5,
    borderRadius: radii.xxl,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillText: { fontSize: 13, fontFamily: fonts.uiBold },
  sub: { fontSize: 13, fontFamily: fonts.ui, color: colors.textMut },
  bd: { gap: 6 },
  bdRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  bdPts: {
    width: 44,
    fontSize: 13,
    fontFamily: fonts.uiBold,
    color: colors.text,
    textAlign: 'right',
  },
  bdText: { flex: 1, fontSize: 13, fontFamily: fonts.ui, color: colors.text },
  strip: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  stripLabel: { fontSize: 12, fontFamily: fonts.uiBold, color: colors.textMut },
  stripVal: { fontSize: 12, fontFamily: fonts.uiSemi, color: colors.text },
  histo: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 90 },
  histoCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  histoBar: { width: '100%', backgroundColor: colors.accent, borderRadius: 3 },
  histoLabel: { fontSize: 10, fontFamily: fonts.ui, color: colors.textMut },
});
