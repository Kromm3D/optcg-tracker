# Product

## Register

product

## Users
Collectors and players of the One Piece Trading Card Game who want to track what they own, build decks, manage wishlists, and scan physical cards into their digital collection. They use the app one-handed, often while physically sorting cards or at a game store/event, sometimes in low light. They already know OPTCG terminology (rarities, colors, set codes, parallels) — the UI does not need to explain the hobby to them.

The target is the **average player/collector, not the power seller**. A first-run profile picks how much UI is shown: *Simple* (default if skipped) hides condition, grading, cost basis/P&L, price chart and price alerts; *Full* shows them. A profile hides interface, never data.

## Product Purpose
HoroHoro.tcg is a mobile collection tracker for OPTCG: catalog owned cards and variants, see set-completion progress, manage decks and wishlists, and scan a physical card with on-device artwork recognition to add it quickly. Success looks like a collector trusting the app as the single source of truth for "what do I own, what am I missing, what's it worth" — fast enough to use mid-sort, accurate enough to bet a trade on.

## Brand Personality
Gothic-cute ghost-princess collector. **Perona** (the Ghost Princess, user of the Horo Horo no Mi) themed, in the "Hot Pink Night" palette: **Hot Pink** as the brand/action color, **light Pink** as the collection/progress color, and **Red** for the scanner alone, on a near-black base. The app's name doubles as a pun: "Horo Horo" is Perona's fruit *and* reads as **holographic**, the foil rarity every TCG collector chases, so the one signature flourish is a pink-to-white **foil** reserved for premium/holo cards. Two themes are two moods, not two characters: **Hollow Night** (dark, default) and **Ghost Day** (light). Playful and a little spooky-cute, never childish; the ghost motif is seasoning on a serious tracking tool, not the point. (Palette revamped 2026-10-17, replacing the earlier purple-black + spectral-cyan version. See DESIGN.md for the full color system.)

## Anti-references
No specific named anti-reference. Default to avoiding: generic SaaS/Material admin-dashboard look, undifferentiated "card grid app" sameness shared by most TCG trackers, and AI-slop scaffolding (gradient text, uppercase eyebrows, numbered section markers, side-stripe borders) creeping into UI chrome.

## Design Principles
- **Tool first, theme second.** The Perona/ghost motif decorates a fast utility app — never slow down scanning, browsing, or set-progress checks for the sake of flavor.
- **Every color has one job.** `accent` (Hot Pink, deepened in Ghost Day) means brand/primary action; `ghost` (light Pink, legacy token name) means collection/progress; `red` means scan. Don't introduce another decorative color. The only sanctioned extra is the **foil**, on holo-rarity moments.
- **One-handed, glanceable, low-light safe.** Dark theme (Hollow Night) is the default and primary target; a light theme (Ghost Day) also exists, switchable in Settings (restart-to-apply, see AGENTS.md). Large enough touch targets (44pt min, already enforced); contrast checked deliberately per theme (see `theme.ts` comments on textMut/textDim ratios) rather than left to chance.
- **Respect player domain knowledge.** Don't over-explain OPTCG concepts (rarities, parallels, set codes) in copy; surface them tersely and correctly instead.
- **Completion is the emotional payoff.** Set/family progress (rings, bars, the "materialized" set count) is the reward loop — keep it visually legible at a glance, not buried in stats.

## Accessibility & Inclusion
- Dark (Hollow Night) theme is the default; a light (Ghost Day) theme also exists, switchable in Settings, restart-to-apply (see AGENTS.md for why it can't be live). Text, `textMut` and `textDim` pass WCAG AA (4.5:1) on all three background levels in both themes (measured ratios in DESIGN.md §2); textDim is reserved for non-critical secondary text (codes/captions), never nav labels or anything under 14px that matters.
- Minimum touch target 44pt (`MIN_TOUCH`, or a smaller control plus `HIT_SLOP`, in `theme.ts`), with a defined `pressedStyle`/`pressedSurface` for tactile press feedback.
- Scanning (`lib/cardDetect.ts`) degrades gracefully outside a custom dev build — `isCardDetectAvailable()` gates the native detector rather than crashing.
- i18n is mandatory: all UI strings route through `en.ts`/`es.ts`, no hardcoded text.
