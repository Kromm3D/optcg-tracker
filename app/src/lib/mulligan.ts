// Mulligan trainer — lógica pura: repartir manos, puntuarlas y simular en masa.
//
// Sin React, sin AsyncStorage, sin i18n: este módulo sólo hace cuentas, así que
// se puede razonar sobre él y probarlo aislado. La UI vive en
// screens/MulliganScreen.tsx; la configuración persistida, en lib/mulliganConfig.ts.
//
// El framework de evaluación sale de las notas del Vault
// (Methodology/Mulligan.md — Flesh's Fundamentals Masterclass — y
// Breakdowns/When to mulligan.md). Cuatro factores: curva, key cards, counter y
// penalizaciones, con el umbral de "quedarse" movido por el matchup. El detalle
// y el porqué de cada peso están en docs/mulligan-trainer.md.

import { CARDS } from '../data/loadIndex';
import type { Deck } from './decks';
import type { Card } from '../types';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

/** Quién juega primero. 'random' sólo existe en la configuración: al repartir
 *  ya se ha resuelto a un booleano concreto. */
export type TurnOrder = 'first' | 'second' | 'random';

/** Cómo de bueno es el emparejamiento para ti. Lo marca el usuario: no tenemos
 *  datos de winrate y la nota del Vault deja claro que el matchup lo conoces
 *  por repeticiones, no por una tabla. */
export type Matchup = 'good' | 'even' | 'bad';

/** Motivo de cada línea del desglose. La UI lo traduce; aquí no hay texto. */
export type BreakdownKind =
  | 'curve'
  | 'keyCards'
  | 'counter'
  | 'floodHigh'
  | 'floodLow'
  | 'setOrphan';

/** Mulligan set: dos cartas que sólo valen juntas (ramp + bicho gordo, buscador
 *  + objetivo). Sin su pareja en mano, la carta es "huérfana": no cuenta para
 *  la curva y penaliza. Las define el usuario por mazo. */
export type MulliganSet = [string, string];

/** Un turno de la curva y si la mano lo cubre. */
export interface CurveTurn {
  /** DON!! disponible ese turno (1/3/5 yendo primero, 2/4/6 yendo segundo). */
  don: number;
  /** Código de la carta asignada a ese turno, o null si no hay nada jugable. */
  playedCode: string | null;
}

/** Datos crudos de cada factor, para que la UI redacte la explicación sin
 *  recalcular nada. El discriminante repite `kind` para poder estrecharlo. */
export type BreakdownDetail =
  | { kind: 'curve'; turns: CurveTurn[] }
  | { kind: 'keyCards'; found: string[]; total: number }
  | { kind: 'counter'; totalCounter: number }
  | { kind: 'floodHigh'; count: number }
  | { kind: 'floodLow'; count: number }
  | { kind: 'setOrphan'; orphans: string[] };

export interface BreakdownLine {
  kind: BreakdownKind;
  /** Puntos aportados (negativo en las penalizaciones). */
  points: number;
  /** Máximo alcanzable por este factor (0 en las penalizaciones). */
  max: number;
  detail: BreakdownDetail;
}

export type Verdict = 'keep' | 'mulligan' | 'judgment';

export interface HandScore {
  /** Nota final 0–10, ya recortada. */
  score: number;
  verdict: Verdict;
  /** Umbral aplicado según el matchup. */
  threshold: number;
  breakdown: BreakdownLine[];
  /** true si el mazo no tiene key cards marcadas: la nota es menos fiable y la
   *  UI debe avisarlo en vez de presentarla como definitiva. */
  keyCardsUnset: boolean;
}

export interface ScoreOptions {
  /** Pares de cartas que sólo valen juntas. Opcional: sin sets no hay regla. */
  sets?: MulliganSet[];
  /** Resuelto ya a booleano — 'random' se decide al repartir, no al puntuar. */
  goingFirst: boolean;
  /** Códigos base de las cartas que el usuario marcó como clave en este mazo. */
  keyCards: string[];
  matchup: Matchup;
}

// ---------------------------------------------------------------------------
// Constantes de calibración
//
// Están aquí, con nombre y exportadas, porque son un punto de partida sacado
// del framework de la nota — no verdad revelada. Se calibran jugando, y hay que
// poder tocarlas sin desmontar la fórmula.
// ---------------------------------------------------------------------------

/** DON!! disponible por turno. Yendo primero no robas el primer turno, así que
 *  la curva es impar; yendo segundo, par. */
export const CURVE_FIRST = [1, 3, 5, 7, 9, 10] as const;
export const CURVE_SECOND = [2, 4, 6, 8, 10] as const;

/** Sólo se evalúan los 3 primeros turnos: es donde una mano de 5 cartas decide
 *  algo. Del turno 4 en adelante ya has robado y la mano inicial pesa poco. */
export const CURVE_TURNS_SCORED = 3;

/** Peso por turno de curva. Los turnos tempranos pesan más. Suma 4.0. */
export const CURVE_WEIGHTS = [1.5, 1.5, 1.0] as const;

/** Puntos por número de key cards en mano: índice 0 = ninguna, 2 = dos o más. */
export const KEY_CARD_POINTS = [0, 2.0, 3.0] as const;

/** Umbrales de counter total en mano → puntos. Se evalúa de mayor a menor. */
export const COUNTER_TIERS: ReadonlyArray<{ min: number; points: number }> = [
  { min: 3000, points: 2.0 },
  { min: 1000, points: 1.0 },
];

/** Flood de cartas caras: N o más cartas de coste >= cost → penalización. */
export const FLOOD_HIGH = { cost: 6, count: 3, penalty: -1.0 } as const;

/** Flood inverso: mano sin nada por encima de este coste → penalización. */
export const FLOOD_LOW = { maxCost: 3, penalty: -0.5 } as const;

/** Penalización por carta huérfana de un mulligan set (tope total). */
export const SET_ORPHAN = { penalty: -0.5, cap: -1.0 } as const;

/** Máximo de mulligan sets por mazo. Como con las key cards, es el framework:
 *  si todo es un set, la regla deja de medir. */
export const MAX_SETS = 4;

/** Nota mínima para quedarse la mano, según el matchup.
 *
 *  De la nota del Vault: en matchup bueno una mano media basta (no seas
 *  codicioso, mulliganear puede empeorarla); en matchup malo un 6/10 no vale,
 *  porque una mano media pierde igual — buscas un 8–10. */
export const THRESHOLDS: Record<Matchup, number> = {
  good: 5.0,
  even: 6.5,
  bad: 8.0,
};

/** Margen bajo el umbral donde no damos veredicto tajante sino "depende".
 *  Es el "7/10 depende del matchup" de la nota. */
export const JUDGMENT_MARGIN = 1.0;

/** Cartas de la mano inicial. Regla del juego. */
export const HAND_SIZE = 5;

/** Tamaño legal de un mazo (sin contar el líder). Se usa sólo para avisar. */
export const LEGAL_DECK_SIZE = 50;

// ---------------------------------------------------------------------------
// Reparto
// ---------------------------------------------------------------------------

/** Líder del mazo: el campo explícito si existe (sólo lo rellena el sync), si
 *  no la primera carta de tipo Leader. Misma derivación que DeckRow. */
export function deckLeader(deck: Deck): string | null {
  return (
    deck.leaderId ??
    deck.cards.find((dc) => CARDS[dc.code]?.type === 'Leader')?.code ??
    null
  );
}

/** Expande un decklist ({code, qty}) a la lista plana de cartas robables.
 *  El líder no entra: no se roba. Se filtra por tipo, no por `leaderId`,
 *  porque ese campo casi nunca está relleno en mazos creados en local. */
export function expandDeck(deck: Deck): string[] {
  const out: string[] = [];
  for (const slot of deck.cards) {
    if (CARDS[slot.code]?.type === 'Leader') continue;
    for (let i = 0; i < slot.qty; i++) out.push(slot.code);
  }
  return out;
}

/** Fisher-Yates sobre una copia. `rng` inyectable para que las simulaciones y
 *  los tests sean reproducibles. */
export function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/** Reparte una mano inicial. Devuelve códigos base (con repetidos si el mazo
 *  lleva varias copias). Si el mazo tiene menos de HAND_SIZE cartas, devuelve
 *  las que haya en vez de fallar. */
export function drawHand(deck: Deck, rng: () => number = Math.random): string[] {
  return shuffle(expandDeck(deck), rng).slice(0, HAND_SIZE);
}

/** Resuelve 'random' a un booleano concreto. */
export function resolveTurnOrder(order: TurnOrder, rng: () => number = Math.random): boolean {
  if (order === 'first') return true;
  if (order === 'second') return false;
  return rng() < 0.5;
}

/** La curva de DON!! que jugarás realmente. */
export function curveFor(goingFirst: boolean): readonly number[] {
  return goingFirst ? CURVE_FIRST : CURVE_SECOND;
}

// ---------------------------------------------------------------------------
// Puntuación
// ---------------------------------------------------------------------------

/** Coste jugable de una carta. `null`/desconocido → no se puede planificar con
 *  ella, así que queda fuera de la curva (no la regalamos como jugable).
 *  Afecta a 19 de 2529 cartas no-líder del índice actual. */
function costOf(code: string): number | null {
  const card: Card | undefined = CARDS[code];
  if (!card) return null;
  return typeof card.cost === 'number' ? card.cost : null;
}

/** Counter impreso. `null` en el índice significa "sin counter", no "falta el
 *  dato": las cartas sin valor de counter son mayoría legítima. */
function counterOf(code: string): number {
  const card: Card | undefined = CARDS[code];
  return typeof card?.counter === 'number' ? card.counter : 0;
}

/** Asigna cartas de la mano a los primeros turnos de la curva.
 *
 *  Greedy: en cada turno se juega la carta más cara que quepa y no se haya
 *  usado ya. No es el óptimo teórico, pero es exactamente lo que describe la
 *  nota — "usa el máximo DON!! posible cada turno" — y es explicable, que
 *  importa más que ser óptimo. */
export function fitCurve(
  hand: string[],
  goingFirst: boolean,
  excluded: ReadonlySet<string> = new Set(),
): CurveTurn[] {
  const curve = curveFor(goingFirst).slice(0, CURVE_TURNS_SCORED);
  const used = new Set<number>();
  return curve.map((don) => {
    let bestIdx = -1;
    let bestCost = -1;
    hand.forEach((code, i) => {
      if (used.has(i) || excluded.has(code)) return;
      const cost = costOf(code);
      if (cost === null || cost > don) return;
      if (cost > bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    });
    if (bestIdx === -1) return { don, playedCode: null };
    used.add(bestIdx);
    return { don, playedCode: hand[bestIdx] };
  });
}

/** Cartas de la mano que pertenecen a un set y no tienen a su pareja en mano.
 *  Una carta que aparece en varios sets sólo es huérfana si le falta la pareja
 *  en TODOS ellos. */
export function findOrphans(hand: string[], sets: MulliganSet[] | undefined): string[] {
  if (!sets || sets.length === 0) return [];
  const inHand = new Set(hand);
  const orphan = new Set<string>();
  for (const code of inHand) {
    const mine = sets.filter(([a, b]) => a === code || b === code);
    if (mine.length === 0) continue;
    const paired = mine.some(([a, b]) => inHand.has(a === code ? b : a));
    if (!paired) orphan.add(code);
  }
  return hand.filter((c) => orphan.has(c));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Puntúa una mano inicial. Ver docs/mulligan-trainer.md para el desglose. */
export function scoreHand(hand: string[], opts: ScoreOptions): HandScore {
  const breakdown: BreakdownLine[] = [];

  // --- Mulligan sets: huérfanas fuera de la curva ------------------------
  const orphans = findOrphans(hand, opts.sets);

  // --- Curva (0–4) -------------------------------------------------------
  const turns = fitCurve(hand, opts.goingFirst, new Set(orphans));
  const curvePoints = turns.reduce(
    (sum, turn, i) => sum + (turn.playedCode ? CURVE_WEIGHTS[i] : 0),
    0,
  );
  const curveMax = CURVE_WEIGHTS.reduce((a, b) => a + b, 0);
  breakdown.push({
    kind: 'curve',
    points: curvePoints,
    max: curveMax,
    detail: { kind: 'curve', turns },
  });

  // --- Key cards (0–3) ---------------------------------------------------
  // Sin key cards marcadas no podemos evaluar el factor más importante según
  // la nota. En vez de regalar o restar puntos (ambas mienten), se omite la
  // línea — el total se normaliza sobre lo realmente evaluado — y se marca
  // `keyCardsUnset` para que la UI lo diga en voz alta.
  const keySet = new Set(opts.keyCards);
  const uniqueFound = Array.from(new Set(hand.filter((code) => keySet.has(code))));
  const keyCardsUnset = opts.keyCards.length === 0;
  if (!keyCardsUnset) {
    breakdown.push({
      kind: 'keyCards',
      points: KEY_CARD_POINTS[Math.min(uniqueFound.length, KEY_CARD_POINTS.length - 1)],
      max: KEY_CARD_POINTS[KEY_CARD_POINTS.length - 1],
      detail: { kind: 'keyCards', found: uniqueFound, total: opts.keyCards.length },
    });
  }

  // --- Counter (0–2) -----------------------------------------------------
  const totalCounter = hand.reduce((sum, code) => sum + counterOf(code), 0);
  breakdown.push({
    kind: 'counter',
    points: COUNTER_TIERS.find((tier) => totalCounter >= tier.min)?.points ?? 0,
    max: COUNTER_TIERS[0].points,
    detail: { kind: 'counter', totalCounter },
  });

  // --- Penalizaciones ----------------------------------------------------
  const costs = hand.map(costOf).filter((c): c is number => c !== null);
  const highCount = costs.filter((c) => c >= FLOOD_HIGH.cost).length;
  if (highCount >= FLOOD_HIGH.count) {
    breakdown.push({
      kind: 'floodHigh',
      points: FLOOD_HIGH.penalty,
      max: 0,
      detail: { kind: 'floodHigh', count: highCount },
    });
  }
  // Sólo cuenta como flood de baratas si hay cartas y ninguna supera el corte:
  // una mano de puros 1–3 costes se queda sin gasolina a mitad de partida.
  if (costs.length > 0 && costs.every((c) => c <= FLOOD_LOW.maxCost)) {
    breakdown.push({
      kind: 'floodLow',
      points: FLOOD_LOW.penalty,
      max: 0,
      detail: { kind: 'floodLow', count: costs.length },
    });
  }

  if (orphans.length > 0) {
    breakdown.push({
      kind: 'setOrphan',
      points: Math.max(SET_ORPHAN.cap, SET_ORPHAN.penalty * orphans.length),
      max: 0,
      detail: { kind: 'setOrphan', orphans },
    });
  }

  // --- Total -------------------------------------------------------------
  // Se normaliza sobre el máximo realmente evaluado: así, cuando no hay key
  // cards, el peso de los factores restantes se reparte solo y la nota sigue
  // siendo sobre 10 en vez de tener un techo artificial de 7.
  const rawEarned = breakdown.reduce((sum, line) => sum + line.points, 0);
  const rawMax = breakdown.reduce((sum, line) => sum + line.max, 0);
  const score = rawMax > 0 ? clamp((rawEarned * 10) / rawMax, 0, 10) : 0;

  const threshold = THRESHOLDS[opts.matchup];
  const verdict: Verdict =
    score >= threshold
      ? 'keep'
      : score >= threshold - JUDGMENT_MARGIN
        ? 'judgment'
        : 'mulligan';

  return { score, verdict, threshold, breakdown, keyCardsUnset };
}

// ---------------------------------------------------------------------------
// Simulación en masa (feedback de construcción de mazo)
// ---------------------------------------------------------------------------

export interface SimulationResult {
  /** Manos simuladas. */
  hands: number;
  /** Histograma por nota entera: índice 0 = [0,1), … índice 10 = exactamente 10. */
  histogram: number[];
  averageScore: number;
  /** Fracción de manos que alcanzan el umbral, por tipo de matchup (0–1). */
  keepRate: Record<Matchup, number>;
  /** Fracción de manos que abren con al menos una key card (0–1).
   *  Contrastable con la mates de la nota: 4 copias en 50 cartas ≈ 0.35. */
  keyCardRate: number;
  /** Fracción de manos que cubren cada turno evaluado (0–1). Sirve para ver qué
   *  turno falla el mazo, no la mano.
   *
   *  El eje es el **número de turno** (1-based), no el DON!!, a propósito: con
   *  `turnOrder: 'random'` cada mano juega una curva distinta (1/3/5 o 2/4/6),
   *  así que etiquetar con un DON!! concreto sería mentir. La UI saca el DON!!
   *  con `curveFor(goingFirst)[turn - 1]` cuando el orden está fijado. */
  curveCoverage: { turn: number; rate: number }[];
  /** El mazo no tenía 50 cartas: las probabilidades no son las reales. */
  incompleteDeck: boolean;
}

export const DEFAULT_SIMULATION_HANDS = 200;

/** Reparte y puntúa N manos para ver la forma del mazo, no de una mano suelta.
 *
 *  `turnOrder` acepta 'random': cada mano tira su propio orden, que es lo que
 *  quieres para una media realista. */
export function simulate(
  deck: Deck,
  opts: { turnOrder: TurnOrder; keyCards: string[]; sets?: MulliganSet[] },
  hands: number = DEFAULT_SIMULATION_HANDS,
  rng: () => number = Math.random,
): SimulationResult {
  const pool = expandDeck(deck);
  const histogram = new Array<number>(11).fill(0);
  const keeps: Record<Matchup, number> = { good: 0, even: 0, bad: 0 };
  const curveHits = new Array<number>(CURVE_TURNS_SCORED).fill(0);
  const keySet = new Set(opts.keyCards);
  let keyHits = 0;
  let scoreSum = 0;

  for (let n = 0; n < hands; n++) {
    const goingFirst = resolveTurnOrder(opts.turnOrder, rng);
    const hand = shuffle(pool, rng).slice(0, HAND_SIZE);

    // El matchup no cambia la nota, sólo el umbral, así que se puntúa una vez
    // y se compara contra los tres umbrales.
    const result = scoreHand(hand, {
      goingFirst,
      keyCards: opts.keyCards,
      matchup: 'even',
      sets: opts.sets,
    });
    scoreSum += result.score;
    histogram[Math.min(10, Math.floor(result.score))] += 1;
    (Object.keys(keeps) as Matchup[]).forEach((m) => {
      if (result.score >= THRESHOLDS[m]) keeps[m] += 1;
    });

    if (hand.some((code) => keySet.has(code))) keyHits += 1;

    const curveLine = result.breakdown.find((l) => l.kind === 'curve');
    if (curveLine && curveLine.detail.kind === 'curve') {
      curveLine.detail.turns.forEach((turn, i) => {
        if (turn.playedCode) curveHits[i] += 1;
      });
    }
  }

  const safe = hands > 0 ? hands : 1;
  return {
    hands,
    histogram,
    averageScore: scoreSum / safe,
    keepRate: {
      good: keeps.good / safe,
      even: keeps.even / safe,
      bad: keeps.bad / safe,
    },
    keyCardRate: keyHits / safe,
    curveCoverage: curveHits.map((hits, i) => ({ turn: i + 1, rate: hits / safe })),
    incompleteDeck: pool.length !== LEGAL_DECK_SIZE,
  };
}
