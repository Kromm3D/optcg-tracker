---
name: HoroHoro.tcg
description: A One Piece TCG collection tracker themed on Perona, in the "Hot Pink Night" palette. Two themes, Hollow Night (dark, default) and Ghost Day (light), switchable in Settings. Colors below are the dark theme.
colors:
  bg: "#121012"
  surface: "#1a1a1a"
  surface2: "#262226"
  border: "rgba(255,246,250,0.12)"
  text: "#fff6fa"
  text-mut: "#c7b3bd"
  text-dim: "#a2909a"
  accent: "#ff69b4"
  accent-dim: "rgba(255,105,180,0.16)"
  accent-glow: "rgba(255,105,180,0.40)"
  on-accent: "#1a1a1a"
  ghost: "#ffb6c1"
  ghost-dim: "rgba(255,182,193,0.14)"
  ghost-glow: "rgba(255,182,193,0.32)"
  on-ghost: "#1a1a1a"
  red: "#e60012"
  on-red: "#ffffff"
  badge: "#ff69b4"
  ring-track: "rgba(255,246,250,0.10)"
  up: "#4ec98b"
  down: "#ff5a68"
  warn: "#e8b04b"
  tab-bar-wash: "rgba(38,34,38,0.94)"
  on-scrim: "#f6f0fa"
  foil-1: "#ff69b4"
  foil-2: "#ffd1e6"
  foil-3: "#ffffff"
  foil-4: "#ffb6c1"
  optcg-red: "#e63946"
  optcg-green: "#52b788"
  optcg-blue: "#4a90e2"
  optcg-purple: "#9b5de5"
  optcg-black: "#a8a39a"
  optcg-yellow: "#f4a261"
typography:
  display:
    fontFamily: "BricolageGrotesque_800ExtraBold"
    fontSize: "30px"
    fontWeight: 800
  h1:
    fontFamily: "BricolageGrotesque_800ExtraBold"
    fontSize: "22px"
    fontWeight: 800
  h2:
    fontFamily: "BricolageGrotesque_700Bold"
    fontSize: "18px"
    fontWeight: 700
  title:
    fontFamily: "Manrope_700Bold"
    fontSize: "16px"
    fontWeight: 700
  body:
    fontFamily: "Manrope_400Regular"
    fontSize: "14px"
    fontWeight: 400
  label:
    fontFamily: "Manrope_600SemiBold"
    fontSize: "13px"
    fontWeight: 600
  caption:
    fontFamily: "Manrope_400Regular"
    fontSize: "12px"
    fontWeight: 400
  micro:
    fontFamily: "Manrope_400Regular"
    fontSize: "11px"
    fontWeight: 400
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  xxl: "28px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.pill}"
    padding: "0px 18px"
    height: "44px"
  button-secondary:
    backgroundColor: "{colors.surface2}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "0px 18px"
    height: "44px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-mut}"
    rounded: "{rounded.pill}"
    padding: "0px 18px"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.down}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "0px 18px"
    height: "44px"
  scan-button:
    backgroundColor: "{colors.red}"
    textColor: "{colors.on-red}"
    rounded: "{rounded.pill}"
  tab-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "24px"
  card-thumb:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
  count-bubble:
    backgroundColor: "{colors.badge}"
    textColor: "{colors.on-accent}"
    rounded: "13px"
    height: "26px"
---

# Design System: HoroHoro.tcg

## 1. Overview

**Creative North Star: "The Negative Hollow"**

HoroHoro.tcg borrows **Perona**, the Ghost Princess and user of the Horo Horo no Mi, as the operating metaphor for a card-collection tracker. Gothic-cute, a little spooky, never childish. The current palette is "Hot Pink Night" (2026-10-17). Each saturated color has one job:

- **Hot Pink** (`accent`): brand and action. Buttons, active tab, selection rings, stepper "+", count chips, the Home hero.
- **Pink** (`ghost`, a legacy code identifier): progress and collection. Rings, bars, percentages, "new" markers.
- **Red** (`red`): the scanner entry point, and nothing else.

"Horo Horo" also reads as *holographic*, the foil rarity collectors chase. That pun is the one sanctioned flourish: a pink-to-white **foil** (`FOIL_STOPS` / `FoilBadge`) on high-rarity cards, never loose decoration.

The two themes are two moods of the same character: **Hollow Night** (dark, default) and **Ghost Day** (light, pink-tinted).

This is a tool first. The ghost motif is a seasoning on top of fast, glanceable, one-handed utility — never a reason to slow down scanning a card, browsing a list, or checking a binder. The system explicitly rejects generic SaaS/Material dashboard chrome and the undifferentiated "card grid app" look shared by most TCG trackers; gothic-cute is the voice, but it stays in service of the tool.

**Key Characteristics:**
- Near-black (dark) or pale pink (light) base; text and app background are pink-tinted, never pure white or black
- One job per color: Hot Pink = action, Pink = progress, Red = scan
- Very rounded forms: pill buttons, floating pill tab bar, 16-28px containers
- Tonal layering for depth (bg → surface → surface2), shadows reserved for floating/stacked elements
- The OPTCG's own 6 official card colors are a separate, deliberately quieter palette — used only as data-color dots/tones on card art, never competing with the brand colors

## 2. Colors

### Roles

| Role | Token | Hollow Night | Ghost Day | Use |
|---|---|---|---|---|
| Hot Pink | `accent` | `#ff69b4` | `#d1237a` | Brand and primary action |
| Pink | `ghost` | `#ffb6c1` | `#b04a68` | Progress and collection only |
| Red | `red` | `#e60012` | `#e60012` | Scanner only; a fill, not a text color |
| Up / Down | `up` / `down` | `#4ec98b` / `#ff5a68` | `#157048` / `#c00a1e` | Price movement; `down` is also destructive |
| Warn | `warn` | `#e8b04b` | `#a86a12` | Low-confidence scan notice |

Hot Pink and Pink are deliberately close in hue, so **never rely on color alone to tell action from progress**. Shape carries it: actions are filled pills, progress is a ring, bar or number.

### Neutrals

| Token | Hollow Night | Ghost Day | Use |
|---|---|---|---|
| `bg` | `#121012` | `#fff5f9` | App background |
| `surface` | `#1a1a1a` | `#ffffff` | Cards, sheets, tiles |
| `surface2` | `#262226` | `#fde7f0` | Inputs, chips, nested rows |
| `border` | `rgba(255,246,250,0.12)` | `rgba(26,26,26,0.12)` | Hairlines |
| `text` | `#fff6fa` | `#1a1a1a` | Primary text |
| `textMut` | `#c7b3bd` | `#5c4a54` | Secondary text |
| `textDim` | `#a2909a` | `#7a6670` | Codes, captions, placeholders |

### Measured contrast (WCAG ratios, from `theme.ts`)

| Foreground | Night: bg / surface / surface2 | Day: bg / surface / surface2 |
|---|---|---|
| `text` | 17.9 / 16.4 / 14.8 | 16.3 / 17.4 / 14.8 |
| `textMut` | 9.6 / 8.8 / 7.9 | 7.7 / 8.2 / 7.0 |
| `textDim` | 6.3 / 5.8 / 5.2 | 5.0 / 5.3 / 4.5 |
| `accent` | 7.2 / 6.6 / 5.9 | 4.7 / 5.0 / **4.2** |
| `ghost` | 11.5 / 10.5 / 9.5 | 4.9 / 5.2 / **4.4** |
| `warn` | 9.7 / 8.9 / 8.0 | **4.2 / 4.4 / 3.8** |
| `red` | **4.0 / 3.6 / 3.3** | 4.5 / 4.8 / **4.1** |

Bold values miss 4.5:1: use them for icons, large text or fills, not small text. On fills: `onAccent` 6.6 / 5.0, `onGhost` 10.5 / 5.2, `onRed` 4.8 / 4.8 (Night / Day). **White on Night's Hot Pink is only 2.7:1**, which is why `onAccent` exists.

### Foil (`FOIL_STOPS`, both themes)
A gradient `#ff69b4 → #ffd1e6 → #ffffff → #ffb6c1`, rendered with react-native-svg in `FoilBadge`, ink `onFoil` (`#1a1a1a`). Used on card tiles whose rarity is in `HOT_RARITIES` (SR, L, SEC, SP). Not a semantic color.

### Data colors (OPTCG card colors — not UI accents)
Red `#e63946`, Green `#52b788`, Blue `#4a90e2`, Purple `#9b5de5`, Black `#a8a39a`, Yellow `#f4a261` — each paired with a dark `tone` background for thumbnail fallbacks. These represent the card game's own color identity system and must never be reused as UI state colors (success/error use `up`/`down`, not a card color), and must stay visually distinct from either theme's brand colors (see Roles above).

### Named Rules
**The One-Job Rule.** Hot Pink acts, Pink measures, Red scans. If a saturated color appears outside its job or outside card data, it's a bug, not a feature.

**The One Pink Block Rule.** At most one large solid Hot Pink surface per screen. On Home that is the hero, so the highlighted "Create deck" tile uses `accentDim` with an accent border instead of a second fill.

**The Tinted Border Rule.** Borders are low-alpha washes of the theme's text color (`border`), never an opaque gray.

**The Legacy Token Rule.** `colors.ghost` is now light pink, not the spectral cyan its name and some code comments suggest. The name is kept because components consume it everywhere. The icon key `cloud` draws a ghost. Trust this document and the hex values over names and comments.

### Two themes: Hollow Night and Ghost Day
The app ships **two** themes, picked in Settings and applied on next restart (see "The Restart Rule"). Roles are constant; values shift for legibility. Frontmatter values are Hollow Night; both sets are in the tables above. Ghost Day also changes `ring` to `rgba(26,26,26,0.08)` and `tabBarWash` to `rgba(255,255,255,0.94)`.

**The Ink-Flip Rule.** Hollow Night puts near-black ink on its bright pinks; Ghost Day puts white ink on its deepened pinks. Always use `onAccent` / `onGhost`. Red is the exception: white in both themes.

**The Scrim-Ink Rule.** A few elements sit on a backdrop that's *always* dark regardless of theme — SetBanner's back-button circle and DeckRow's "⋯" menu circle, both `rgba(21,16,26,~0.55)` over busy key art, chosen for legibility over art, not over `bg`. Their icon ink uses the dedicated `onScrim` export (`#f6f0fa`, fixed), **not** `colors.text` — `colors.text` flips dark in Ghost Day, which would put dark icons on a dark circle.

**The Restart Rule.** Every screen's `StyleSheet.create({...colors...})` is a **module-level constant** — it's evaluated once, when the screen is first imported, and never again. Switching `colors.ghost` (the variable) at runtime doesn't touch styles already baked into those constants. So theme choice is read **once, at app boot**, before any screen module loads (`index.js` reads the stored preference and only *then* `require()`s `App` — see `lib/themeMode.ts`), and changing the setting in Settings requires a restart to take effect. There is no live-preview toggle; don't build one without first solving the static-StyleSheet problem (a real refactor, not a quick fix).

## 3. Typography

**Display Font:** Bricolage Grotesque (800 ExtraBold = `fonts.display`, 700 Bold = `fonts.displayMed`)
**Body Font:** Manrope (400/500/600/700)

**Character:** Bricolage Grotesque is chunky and slightly irregular, which gives numbers and titles a playful, collectible presence. Manrope stays out of the way for everything functional. Display type is for titles and numbers, never for paragraphs or controls.

### Hierarchy
- **Display** (800, 30px): Tab headers and the biggest numbers.
- **Headline / H1** (800, 22px): Screen and section titles.
- **H2** (700, 18px): Sub-section titles, family card titles on the Sets screen.
- **Title** (700, 16px): Card titles, list-row primary text, button labels.
- **Body** (400, 14px): Standard UI text, descriptions.
- **Label** (600, 13px): Form labels, settings rows, secondary emphasis text.
- **Caption** (400, 12px): Metadata, counts, helper text.
- **Micro** (400, 11px): The smallest size in the `type` scale. Dense card tiles, tab labels and badges currently go below it (8.5-10.5px); don't add new text under 11px.

### Named Rules
**The Dim-Text Floor Rule.** `textDim` passes AA but is the floor, not a default. It's reserved for non-critical secondary text (card codes, captions, placeholders) and is never used for navigation labels or any text under 14px that matters to the task at hand.

## 4. Elevation

Tonal-first: depth comes primarily from three flat background steps (`bg` → `surface` → `surface2`), not from shadow stacking. Real shadows are reserved for elements that visually float above the tonal plane : the red scan button, toasts and modals, and stacked duplicate-copy layers behind an owned thumbnail. The result reads as layered stagecraft rather than a drop-shadow-heavy "card UI."

### Shadow Vocabulary
- **Card** (`shadowColor: #000, opacity 0.35, radius 8, offset (0,4), elevation 4`): Default elevation for any element that needs to lift off the tonal plane (`Toast`, `AppModal`).
- **Scan Glow** (`shadowColor: colors.red`, opacity 0.40-0.45, radius 6-8): The scan button only, so it's findable without looking.
- **Accent Glow** (`elevation.accent`): Defined in `theme.ts` but currently unused. Don't put it on ordinary buttons.

### Named Rules
**The Stagecraft Rule.** Depth is told through tone, not shadow, by default. A shadow only appears when an element is meant to feel like it's floating free of the surface (a stacked duplicate-copy, a toast, the scan button) — never as ambient decoration under a flat card.

## 5. Components

### Buttons
- **Shape:** Full pill (radius 999), 44px minimum height (the enforced minimum touch target), horizontal padding 18px, icon + label with an 8px gap.
- **Primary:** Solid `accent` fill with `onAccent` for **both label and icon**.
- **Secondary:** `surface2` fill, 1px `border`, `text` label.
- **Ghost:** Transparent, `textMut` label, for low-emphasis actions. (Unrelated to the `ghost` color.)
- **Danger:** Solid `down` fill, white text, destructive actions only.
- **Press feedback:** Controls dim to 0.55 opacity (`pressedStyle`); large surfaces such as tiles use 0.8 (`pressedSurface`). Prefer the shared `Button` and `Touchable` over hand-built pressables.

### Card Thumbnails (signature component)
The card-collection grid tile is the system's most distinctive component. Image fills a 200:280 aspect-ratio frame over a `surface2` placeholder background; the art clip uses a **small 8px corner radius** (the surrounding pill is the rounded container — a large radius on the inset art clips the card's own printed corners, so the art itself stays nearly square). Owned counts "bleed" an accent-colored count-bubble (`×3`) out of the top-right corner rather than sitting inside the card bounds — literal overflow as a design move, echoing a sticker peeling off the card. Multiple owned copies stack as faint duplicate layers offset 4px diagonally behind the front card (up to 4 layers), visually dramatizing "you own several of this" without extra UI chrome. Selection state is a 3px accent-colored ring + accent-tinted overlay; unowned/dimmed state is a flat dark scrim (`rgba(21,22,26,0.65)`, fixed regardless of theme — see "The Scrim-Ink Rule") rather than desaturating the art. **Every card grid** shares one Collectr-style framed tile — the universal "card pill" (`framed` + `priceMode` props on `CardThumb`, 2026-06-28): **Browse, Set-detail, and the Binder** (Collection + Trade tabs). (Scan only uses `CardThumb` as a tiny preview thumbnail, not a grid, so it stays plain.) Anatomy, top to bottom inside a rounded `surface` pill (hairline border, generous top padding):
- **Art inset to ~80%**, centred, with **reserved space for the duplicate-stack** beneath it: the ghost-stack caps at **4 cards** (3 offset layers) and the pill reserves that footprint (`STACK_RESERVE`) as `marginBottom` so a stacked card never bleeds onto its neighbours and there's always air between art and text.
- **No icons are drawn on top of the art** in this mode (the multi-art indicator is suppressed).
- A **name row**: card name (left) with **price + %-change stacked at the right**. Price from `lib/prices.ts`; %-change from `lib/priceHistory.ts` (diffs against the previous weekly release — `0.0%` muted until a prior snapshot exists, then green `up` / red `down`).
- Code · rarity line beneath.
- A **`− N +` stepper** at the bottom (the quantity sits between the buttons). **`+`** is accent-filled; **`−` uses a negative colour** (red `down` border + icon on a quiet surface) and is disabled/dimmed at 0. Both auto-repeat on hold: `+` adds +1 every 500 ms and, on reaching a **playset (4)**, pauses ~1.8 s then accelerates; `−` removes on the same cadence and floors at 0 (no playset pause). Constants `PLAYSET`/`ADD_STEP_MS`/`ADD_FAST_MS`/`PLAYSET_PAUSE_MS` in `CardThumb`. The top-right count-bubble is suppressed in this mode.

Framed grids run a tight inter-card gap but comfortable outer gutter via `useCardGrid(columns, { gap, hPadding })` (Browse/Sets/Binder all pass `{ gap: 8, hPadding: 18 }`, the 18 matching the header/search/sort rows so cards align with the chrome). The Binder's Trade tab routes the stepper to the trade-quantity store (`setTradeOverride`) instead of the collection. Wishlist and Deck grids use their own components (`DeckCardPile`, wishlist rows), not this tile.

### Progress Rings
- **Style:** SVG circular progress, light-pink stroke (`ghost` token — see Named Rules) over a low-alpha neutral track (`ring`), rounded line caps, percentage centered inside in bold UI text.
- **State:** At 100% the ring simply closes. The solid "materialized" ghost orb from earlier designs is not implemented in the current set rows or banner (a comment in `SetsScreen.tsx` still mentions it); completed sets show only as the "materialized" count. This is the biggest open opportunity for the completion payoff.
- **Exception:** on the Hot Pink hero, progress uses `onAccent`, because pink on pink disappears.

### Inputs / Fields
- **Style:** `surface2` or `surface` background with a 1px `border`. Modal inputs use a 16px radius (`rounded.lg`).
- **Disabled / off states:** Reduce opacity rather than recoloring (e.g. quick-action minus button at 0.4 opacity when count is zero).

### Navigation
- Bottom tabs: a **floating pill** (68px high, 34px radius, 16px side margins, `tabBarWash` fill, hairline border) with five items: `Home · Cards · Binder · Decks · Profile`. The active tab is a solid `accent` pill behind icon and label, in `onAccent`. It persists across stack screens (rendered once in `App.tsx`) and hides only on `Detail` and `Scan`. Scrolling screens need bottom padding to clear it (Home uses 128).
- **Scan entry point:** a **red** camera button with `onRed` ink. On Browse it sits at the left of the search field; on Binder it lives in the action row. There is no floating Scan FAB.
- In-screen tabs (Binder, Friend profile, Settings) use the shared `SegmentedControl`: a `surface` track with a solid `accent` active segment.
- **Mobile-first width.** The app is designed for phone widths. On **web** the whole shell is capped to a centred column (`MAX_CONTENT_WIDTH` = 480, `lib/layout.ts`; applied in `App.tsx`'s `appShell` and respected by `useCardGrid`) so the browser preview reads as a phone column instead of sprawling edge-to-edge. Native is unaffected (screens are narrower than the cap).

## 6. Do's and Don'ts

### Do:
- **Do** keep Hot Pink for action, light Pink for progress and Red for the scanner, with the foil only on high-rarity cards.
- **Do** tint every border and divider with a low-alpha wash (the `border` token), never an opaque gray.
- **Do** use tonal layering (`bg`/`surface`/`surface2`) as the primary depth tool; reserve real shadows for elements that float (the scan button, toasts and modals, stacked duplicate-copies).
- **Do** give every pressable a 44px target (`MIN_TOUCH`, or a smaller control plus `HIT_SLOP`) and press feedback.
- **Do** route every visible string through `en.ts`/`es.ts` — no hardcoded UI text, ever.
- **Do** keep the OPTCG's 6 official card colors confined to card-data rendering (dots, tone backgrounds) — never reuse them as UI state colors, and keep them visually distinct from either theme's brand colors.
- **Do** reference `colors.accent`/`colors.onAccent` (etc.) for theme-dependent values — never hardcode a hex that only happens to look right in one theme (see §7: this bug is live right now).

### Don't:
- **Don't** introduce another saturated "decorative" color, or lend Red to anything but scanning — this is the single fastest way to break the system's legibility.
- **Don't** let either theme slow down or obscure the tracking workflow — no decorative animation or chrome that delays scanning, browsing, or checking progress.
- **Don't** drift into kawaii-mascot territory — Perona is gothic-cute and a little spooky, not a cuddly sticker.
- **Don't** use `textDim` for navigation labels or any text under 14px that the user needs to read — it's a caption-only floor color, not a default secondary.
- **Don't** look like a generic SaaS/Material admin dashboard, or blend in with the undifferentiated "card grid" look of other TCG trackers — both are named anti-references.
- **Don't** reach for AI-slop scaffolding (gradient text, uppercase tracked eyebrows, numbered section markers `01/02/03`, side-stripe colored borders) anywhere in this UI.
- **Don't** use pure white (`#fff`) for primary text or pure black for backgrounds — use `colors.text` and `colors.bg`. (White is fine as `onRed`, as `onAccent` in Ghost Day, and as Ghost Day's `surface`.)

## 7. Known drift (code that breaks these rules)

Found by reading the code on 2026-12-23. Not fixed yet; remove each item when it is.

- **White icons on Hot Pink (2.7:1 in Hollow Night).** `color="#fff"` next to an `onAccent` label in `ShareSheet`, `WishlistPickerModal`, `WishlistDetailScreen`, `DeckDetailScreen`, `BinderScreen`, `DecksScreen`, `DetailScreen`, plus the spinner in `AccountScreen`. Should be `colors.onAccent`.
- **`RarityPip` ink is hardcoded dark** (`#0a0c10`), so it doesn't flip on Ghost Day's deep pink.
- **Status bar is always `light`** (`App.tsx`), giving white system icons over Ghost Day's pale background.
- **Danger buttons in Hollow Night** put white on `#ff5a68` (3.0:1).
- **Uppercase tracked labels** appear in 11 places (e.g. `StatTile`, `SettingsScreen`), against the "no uppercase eyebrows" rule.
- **Old-palette leftovers:** the scanner's `#22c55e` green and `#ec4899` pink, the `#0e0c1a` in `app.json`, comments still saying "cian", and the unused `@expo-google-fonts/sora` dependency.
