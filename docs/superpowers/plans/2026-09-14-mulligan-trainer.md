# Mulligan Trainer — Implementation Plan (UI phase)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Mulligan Trainer screen on top of the already-written pure logic (`lib/mulligan.ts`, `lib/mulliganConfig.ts`): deal real hands from a deck, let the user decide keep/mulligan, then reveal the score + breakdown, plus a 200-hand simulation panel.

**Architecture:** One new stack screen (`MulliganScreen`) reached from `DeckDetailScreen`. Setup (turn order / opponent leader / matchup / key cards) lives in a bottom sheet (`MulliganSetupSheet`) using the same plain-`Modal` pattern as `VariantPickerSheet`. All state is local React state + `mulliganConfig` persistence; no Supabase sync.

**Tech Stack:** Expo / React Native, TypeScript, `@react-navigation/native-stack`, AsyncStorage (via `lib/mulliganConfig.ts`), `expo-image` via `CachedImage`.

**Spec:** `docs/mulligan-trainer.md` (sections 1–9). Steps 1–2 of §7 are done; this plan covers §7 steps 3–7.

## Global Constraints

- No test runner exists. Gate = `npm run typecheck` (from `app/`) + web preview (`npm run web`) smoke test.
- All UI strings via `useT()` with keys in **both** `src/i18n/en.ts` and `src/i18n/es.ts` (flat `'mulligan.*'` keys). `en.ts` defines `TKey`.
- Colors/fonts only from `src/theme.ts` (`colors`, `fonts`, `radii`, `spacing`, `type`, `pressedStyle`).
- Comments in Spanish in new files (matches `mulligan.ts`).
- **Commits only when Eloi says so** (CLAUDE.md Rule 3). Steps marked "Commit" mean: *stop and ask*.
- Working tree also contains unrelated uncommitted "local image storage" changes — do NOT touch or stage those files.
- Single mulligan only; user decides **before** seeing the score; max 4 key cards (`MAX_KEY_CARDS`).

---

### Task 0: Fix `expandDeck` so the Leader is never dealt

**Files:**
- Modify: `app/src/lib/mulligan.ts:148` (`expandDeck`)

**Why:** `deck.leaderId` is usually unset locally (only sync sets it). `DeckRow.tsx:31` derives the leader as `deck.leaderId ?? deck.cards.find(dc => CARDS[dc.code]?.type === 'Leader')?.code`. Without this fix the Leader card lands in hands.

**Interfaces:**
- Produces: `export function deckLeader(deck: Deck): string | null` — same derivation as `DeckRow`. Used by the screen to show "your leader".

- [ ] **Step 1: Add `deckLeader` and use it in `expandDeck`**

```ts
/** Líder del mazo: el campo explícito si existe, si no la primera carta de tipo Leader. */
export function deckLeader(deck: Deck): string | null {
  return deck.leaderId ?? deck.cards.find((dc) => CARDS[dc.code]?.type === 'Leader')?.code ?? null;
}

export function expandDeck(deck: Deck): string[] {
  const out: string[] = [];
  for (const slot of deck.cards) {
    if (CARDS[slot.code]?.type === 'Leader') continue; // el líder nunca está en la biblioteca
    for (let i = 0; i < slot.qty; i++) out.push(slot.code);
  }
  return out;
}
```

- [ ] **Step 2: Typecheck** — `cd app && npm run typecheck` → clean.

---

### Task 1: Navigation + i18n + minimal screen (deal → decide → reveal)

**Files:**
- Modify: `app/src/navigation.ts:8-23` (add `Mulligan: { deckId: string }`), add `export type MulliganScreenProps = NativeStackScreenProps<RootStackParamList, 'Mulligan'>;`
- Modify: `app/App.tsx:34` (import) and `:329` (register `<Stack.Screen name="Mulligan" component={MulliganScreen} options={{ headerShown: false }} />`)
- Modify: `app/src/screens/DeckDetailScreen.tsx:209` — new `s.iconBtn` before the export button, `Icon name="sparkle"`, `accessibilityLabel={t('mulligan.practice')}`, `onPress={() => navigation.navigate('Mulligan', { deckId })}`
- Modify: `app/src/i18n/en.ts` + `es.ts` — `mulligan.*` block (full list below)
- Create: `app/src/screens/MulliganScreen.tsx`

**Interfaces:**
- Consumes: `drawHand`, `scoreHand`, `resolveTurnOrder`, `deckLeader`, `HandScore`, `BreakdownLine`, `Verdict`, `Matchup`, `TurnOrder` from `../lib/mulligan`; `getDeckConfig`, `getMatchup`, `subscribe` from `../lib/mulliganConfig`; `getDeck`, `subscribe as subDecks`, `deckTotal` from `../lib/decks`; `CARDS` from `../data/loadIndex`; `resolveImageUris` from `../lib/images`; `CachedImage`, `Button`, `SegmentedControl`, `Icon`; `smartGoBack` from `../lib/nav`.
- Produces: screen state machine `phase: 'setup' | 'deciding' | 'revealed' | 'mulliganed'`; `SessionStat = { hand: string[]; score: HandScore; userKept: boolean }` (used by Task 3).

**Screen flow:**
1. On mount: `getDeck(deckId)` + `subDecks`; `subscribe` to mulligan config; read `getDeckConfig(deckId)` for `keyCards`, `lastTurnOrder`, `lastOpponentLeader`.
2. Header: back button, deck name, gear button (opens setup sheet — Task 2; in Task 1 it's a no-op placeholder that is wired in Task 2).
3. Sub-header chips: turn order (`first`/`second`, resolved per hand from `resolveTurnOrder(turnOrder)`), opponent leader name or "—", matchup label. Warning banner if `deckTotal(deck) < 50` (`mulligan.incompleteDeck`) and if `keyCards.length === 0` (`mulligan.noKeyCards`).
4. Hand: 5 `CachedImage`s in a row (`width = (screenW - 2*spacing.lg - 4*8) / 5`, aspect 63/88), each `resolveImageUris(CARDS[code].variants[0])`. Under each: cost badge.
5. Phase `deciding`: two big `Button`s — `mulligan.keep` (primary) / `mulligan.mulligan` (secondary). Choosing computes `scoreHand(hand, { goingFirst, keyCards, matchup })` → phase `revealed`.
6. Phase `revealed`: score card: big `score.toFixed(1)`/10, verdict pill (`keep`→`colors.up`, `mulligan`→`colors.down`, `judgment`→`colors.warn`), "you agreed / disagreed" line (`mulligan.agree` / `mulligan.disagree`), breakdown list (one line per `BreakdownLine`, text from `breakdownText()` below). Buttons: if user chose mulligan and it's the first hand → `mulligan.drawNew` (deals second hand, phase `mulliganed` = shows hand + score immediately, no decision); else `mulligan.nextHand` (fresh 5, re-resolve turn order if `random`).
7. Push each decided hand into `session: SessionStat[]` (Task 3 renders it).

**Breakdown text helper (inside screen file):**

```ts
function breakdownText(t: ReturnType<typeof useT>, line: BreakdownLine, goingFirst: boolean): string {
  const d = line.detail;
  switch (d.kind) {
    case 'curve': {
      const hit = d.turns.filter((x) => x.playedCode).map((x) => x.don);
      const miss = d.turns.filter((x) => !x.playedCode).map((x) => x.don);
      return t('mulligan.bd.curve', { hit: hit.join('/') || '—', miss: miss.join('/') || '—' });
    }
    case 'keyCards': return t('mulligan.bd.keyCards', { found: d.found.length, total: d.total });
    case 'counter': return t('mulligan.bd.counter', { n: d.totalCounter });
    case 'floodHigh': return t('mulligan.bd.floodHigh', { n: d.count });
    case 'floodLow': return t('mulligan.bd.floodLow', { n: d.count });
  }
}
```

**i18n keys (add to en.ts; es.ts mirrors):**

```ts
  // --- Mulligan trainer ---
  'mulligan.practice': 'Practice mulligan',
  'mulligan.title': 'Mulligan trainer',
  'mulligan.setup': 'Setup',
  'mulligan.turnOrder': 'Turn order',
  'mulligan.first': 'Going first',
  'mulligan.second': 'Going second',
  'mulligan.random': 'Random',
  'mulligan.opponent': 'Opponent leader',
  'mulligan.opponentNone': 'Any opponent',
  'mulligan.searchLeader': 'Search leader…',
  'mulligan.matchup': 'Matchup',
  'mulligan.matchup.good': 'Favorable',
  'mulligan.matchup.even': 'Even',
  'mulligan.matchup.bad': 'Unfavorable',
  'mulligan.keyCards': 'Key cards ({n}/{max})',
  'mulligan.keyCardsHint': 'Mark the 2–4 cards that win this matchup. Tap a card to toggle.',
  'mulligan.keyCardsFull': 'You can mark at most {max} key cards.',
  'mulligan.noKeyCards': 'Mark your key cards for a real score.',
  'mulligan.incompleteDeck': 'This deck has {n}/50 cards — odds are not the real ones.',
  'mulligan.emptyDeck': 'Add cards to this deck before practicing.',
  'mulligan.keep': 'Keep',
  'mulligan.mulligan': 'Mulligan',
  'mulligan.drawNew': 'Draw new hand',
  'mulligan.nextHand': 'Next hand',
  'mulligan.secondHand': 'Second hand — no more mulligans.',
  'mulligan.verdict.keep': 'Keep',
  'mulligan.verdict.mulligan': 'Mulligan',
  'mulligan.verdict.judgment': 'Judgment call',
  'mulligan.threshold': 'Keep threshold for this matchup: {n}',
  'mulligan.agree': 'You agreed with the scorer.',
  'mulligan.disagree': 'You disagreed with the scorer.',
  'mulligan.bd.curve': 'Curve: covers DON!! {hit}, misses {miss}',
  'mulligan.bd.keyCards': 'Key cards: {found} of {total}',
  'mulligan.bd.counter': 'Counter in hand: {n}',
  'mulligan.bd.floodHigh': 'Top-heavy: {n} cards cost 6+',
  'mulligan.bd.floodLow': 'All cheap: {n} cards, nothing above cost 3',
  'mulligan.session': 'Session',
  'mulligan.sessionHands': '{n} hands',
  'mulligan.sessionAgree': '{n}% agreement',
  'mulligan.sessionAvg': 'Avg {n}/10',
  'mulligan.simulate': 'Simulate 200 hands',
  'mulligan.simulating': 'Simulating…',
  'mulligan.simTitle': 'Deck check (200 hands)',
  'mulligan.simAvg': 'Average score: {n}',
  'mulligan.simKeep': 'Keepable hands',
  'mulligan.simKeyCard': '{n}% of hands open with a key card',
  'mulligan.simCurve': 'DON!! {don}: playable in {n}% of hands',
```

Spanish (es.ts):

```ts
  'mulligan.practice': 'Practicar mulligan',
  'mulligan.title': 'Entrenador de mulligan',
  'mulligan.setup': 'Configuración',
  'mulligan.turnOrder': 'Orden de turno',
  'mulligan.first': 'Voy primero',
  'mulligan.second': 'Voy segundo',
  'mulligan.random': 'Aleatorio',
  'mulligan.opponent': 'Líder rival',
  'mulligan.opponentNone': 'Cualquier rival',
  'mulligan.searchLeader': 'Buscar líder…',
  'mulligan.matchup': 'Matchup',
  'mulligan.matchup.good': 'Favorable',
  'mulligan.matchup.even': 'Igualado',
  'mulligan.matchup.bad': 'Desfavorable',
  'mulligan.keyCards': 'Key cards ({n}/{max})',
  'mulligan.keyCardsHint': 'Marca las 2–4 cartas que ganan este matchup. Toca una carta para marcarla.',
  'mulligan.keyCardsFull': 'Como mucho {max} key cards.',
  'mulligan.noKeyCards': 'Marca tus key cards para una puntuación real.',
  'mulligan.incompleteDeck': 'Este mazo tiene {n}/50 cartas — las probabilidades no son las reales.',
  'mulligan.emptyDeck': 'Añade cartas al mazo antes de practicar.',
  'mulligan.keep': 'Quedarse',
  'mulligan.mulligan': 'Mulligan',
  'mulligan.drawNew': 'Robar mano nueva',
  'mulligan.nextHand': 'Siguiente mano',
  'mulligan.secondHand': 'Segunda mano — ya no hay más mulligans.',
  'mulligan.verdict.keep': 'Quedarse',
  'mulligan.verdict.mulligan': 'Mulligan',
  'mulligan.verdict.judgment': 'Depende',
  'mulligan.threshold': 'Umbral para quedarse en este matchup: {n}',
  'mulligan.agree': 'Coincides con el evaluador.',
  'mulligan.disagree': 'No coincides con el evaluador.',
  'mulligan.bd.curve': 'Curva: cubres DON!! {hit}, te falta {miss}',
  'mulligan.bd.keyCards': 'Key cards: {found} de {total}',
  'mulligan.bd.counter': 'Counter en mano: {n}',
  'mulligan.bd.floodHigh': 'Mano cara: {n} cartas de coste 6+',
  'mulligan.bd.floodLow': 'Todo barato: {n} cartas, nada por encima de coste 3',
  'mulligan.session': 'Sesión',
  'mulligan.sessionHands': '{n} manos',
  'mulligan.sessionAgree': '{n}% de acuerdo',
  'mulligan.sessionAvg': 'Media {n}/10',
  'mulligan.simulate': 'Simular 200 manos',
  'mulligan.simulating': 'Simulando…',
  'mulligan.simTitle': 'Chequeo del mazo (200 manos)',
  'mulligan.simAvg': 'Puntuación media: {n}',
  'mulligan.simKeep': 'Manos para quedarse',
  'mulligan.simKeyCard': '{n}% de manos abren con key card',
  'mulligan.simCurve': 'DON!! {don}: jugable en el {n}% de manos',
```

- [ ] **Step 1:** Add route + props type in `navigation.ts`.
- [ ] **Step 2:** Add all i18n keys to `en.ts` and `es.ts`.
- [ ] **Step 3:** Write `MulliganScreen.tsx` implementing the flow above (setup sheet button no-op for now).
- [ ] **Step 4:** Register in `App.tsx`; add entry button in `DeckDetailScreen.tsx`.
- [ ] **Step 5:** `npm run typecheck` → clean.
- [ ] **Step 6:** Web preview: open a deck → sparkle button → hand appears → Keep → score + breakdown visible → Next hand works. Empty deck shows `mulligan.emptyDeck`.
- [ ] **Step 7: Commit** — ask Eloi.

---

### Task 2: `MulliganSetupSheet` (turn order, opponent leader, matchup, key cards)

**Files:**
- Create: `app/src/components/MulliganSetupSheet.tsx`
- Modify: `app/src/screens/MulliganScreen.tsx` — wire gear button → `setSetupOpen(true)`; re-read config on `subscribe` change.

**Interfaces:**
- Props:
```ts
type Props = {
  visible: boolean;
  onClose: () => void;
  deck: Deck;
  turnOrder: TurnOrder;
  onTurnOrder: (v: TurnOrder) => void;     // screen also calls setLastSetup
  opponentLeader: string | null;
  onOpponentLeader: (code: string | null) => void;
};
```
- Consumes: `SegmentedControl`, `Chip`, `CachedImage`, `fuzzyFilter` (`../lib/filters`), `CARD_LIST`/`CARDS`, `getDeckConfig`, `toggleKeyCard`, `setMatchup`, `getMatchup`, `MAX_KEY_CARDS`, `DeckMulliganConfig`, `useToast`.

**Layout (Modal slide, bottom sheet, `maxHeight: '90%'`, ScrollView):**
1. Handle + title `mulligan.setup`.
2. `mulligan.turnOrder` label + `SegmentedControl` segments `first/second/random`.
3. `mulligan.opponent` label + `TextInput` (`mulligan.searchLeader`) → list of up to 20 leaders from `fuzzyFilter(CARD_LIST.filter(c => c.type === 'Leader'), q)`, each a row (thumb 36×50 + name + code); tapping sets opponent; a `Chip` `mulligan.opponentNone` clears it. Currently selected leader shown as a highlighted row at top.
4. `mulligan.matchup` label + `SegmentedControl` good/even/bad; disabled (dimmed) when `opponentLeader === null`; onChange → `setMatchup(deck.id, opponentLeader, v)`.
5. `mulligan.keyCards` (`{n}/{max}`) + hint. Grid of the deck's non-Leader cards (`CardThumb` with `compact`, `width` for 4 columns, `selected={isKeyCard}`, `onPress={() => toggleKeyCard(...).then(ok => !ok && toast({ message: t('mulligan.keyCardsFull', { max: MAX_KEY_CARDS }) }))}`).

- [ ] **Step 1:** Write the sheet.
- [ ] **Step 2:** Wire into screen; on `onTurnOrder`/`onOpponentLeader` call `setLastSetup(deckId, {...})`; matchup shown in screen comes from `getMatchup(deckId, opponentLeader)`.
- [ ] **Step 3:** `npm run typecheck` → clean.
- [ ] **Step 4:** Web preview: open sheet, pick leader, set matchup, mark 2 key cards, close → chips update; reload → config persisted; 5th key card shows toast.
- [ ] **Step 5: Commit** — ask Eloi.

---

### Task 3: Session stats + simulation panel

**Files:**
- Modify: `app/src/screens/MulliganScreen.tsx`

**Interfaces:**
- Consumes: `simulate(deck, { turnOrder, keyCards }, 200)`, `SimulationResult`, `THRESHOLDS`.

- [ ] **Step 1:** Session strip under the hand (only when `session.length > 0`): `mulligan.sessionHands`, `mulligan.sessionAgree` (`% of stats where userKept === (score.verdict !== 'mulligan')`), `mulligan.sessionAvg`.
- [ ] **Step 2:** `Button` `mulligan.simulate` (variant `secondary`) at the bottom. On press: `setSimulating(true)`; `setTimeout(() => { setSim(simulate(deck, { turnOrder, keyCards })); setSimulating(false) }, 0)` (yield a frame; 200 hands is cheap). Render result card `mulligan.simTitle`:
  - `mulligan.simAvg` with `averageScore.toFixed(1)`.
  - Histogram: 11 bars (`histogram[i]`), height proportional to max, bar color `colors.accent`, labels 0…10.
  - `mulligan.simKeep` + three lines `good/even/bad → Math.round(keepRate[m]*100)%` using `mulligan.matchup.*` labels.
  - `mulligan.simKeyCard` (hidden when `keyCards.length === 0`).
  - `curveCoverage.map(c => t('mulligan.simCurve', { don: c.turn, n: Math.round(c.rate*100) }))`.
- [ ] **Step 3:** `npm run typecheck` → clean.
- [ ] **Step 4:** Web preview: play 3 hands → session strip updates; simulate → panel renders with sane numbers (avg between 0–10, rates ≤100%).
- [ ] **Step 5: Commit** — ask Eloi.

---

### Task 4: Verification + diary

**Files:**
- Modify: `AGENTS.md` — new dated entry under "Current uncommitted state" + feature line under "Implemented Features"; fix the stale `**Current branch:**` line (`feature/mulligan-trainer`) and note that the local-image-storage work is also sitting uncommitted in this tree.
- Modify: `docs/mulligan-trainer.md` §7 — tick steps 3–7.

- [ ] **Step 1:** `npm run typecheck` clean; web bundle compiles (`npm run web`, no red errors beyond the pre-existing `collapsable` warning).
- [ ] **Step 2:** Write AGENTS.md entry (what/why/verified-on-web/not-device-verified/risks: cost `null` data, weights uncalibrated).
- [ ] **Step 3:** Report to Eloi: what to review by hand, what I'd fix before publishing, and ask about committing (and about splitting the image-storage work onto its own branch).

---

## Self-review

- **Spec coverage:** §1 flow (Task 1), §2–3 scoring (already in lib; breakdown text Task 1), §3.6 explainability (Task 1 breakdown), §4 leaders/matchups (Task 2), §5 simulation (Task 3), §6 files (Tasks 1–2), §7 steps 3–7 (Tasks 1–4), §8 single mulligan / decide-before-score / user-marked key cards / max 4 / no sync (Tasks 1–2), §9 incomplete-deck warning (Task 1). Gap: §9 "cost null" data check — done as a one-liner in Task 4 Step 1 (grep index for non-Leader cards with null cost) and reported, not fixed.
- **Placeholders:** none.
- **Types:** `deckLeader` (Task 0) used in Task 1; `SessionStat` defined Task 1, used Task 3; sheet props match screen wiring in Task 2.
