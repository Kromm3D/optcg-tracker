# CLAUDE.md — HoroHoro.tcg

> Core operating instructions for any Claude session working in this repo.
> Read this top-to-bottom before doing anything else.

**HoroHoro.tcg** is a mobile app for the **One Piece Trading Card Game**: track your
collection, build decks, manage wishlists, and scan cards by their artwork, on-device.
It's an **Expo / React Native + TypeScript** app backed by a **Python scraper**
that builds the card database from the official card list, plus an **optional
Supabase backend** (accounts, sync, friends). There is also a web build.

---

## 0. The Four Workflow Rules (non-negotiable)

These govern *how* you work in this repo, not just *what* you build. Follow them
on every session.

### Rule 1 — State Management & Memory (`AGENTS.md`)

`AGENTS.md` (repo root) holds the **current state of the project** that lives
outside the code. `docs/DIARY.md` holds the **history**: why things were done,
measurements, rejected alternatives.

`AGENTS.md` contains, at minimum: uncommitted work and unmerged branches, what
exists today, open bugs, and the backlog.

Protocol:

- **Read** `AGENTS.md` at the **start of every session**. Do **not** read
  `docs/DIARY.md` in full; search it by keyword, file or bug id (`B-14`).
- At the **end of every feature** (or when you find a bug):
  - **Update `AGENTS.md` in place.** Rewrite what is no longer true instead of
    adding a dated entry on top. Remove fixed bugs. Keep it under ~20 KB.
  - **Add a dated entry at the top of `docs/DIARY.md`** with the reasoning,
    what was verified and what was not.

### Rule 2 — Initialization & Pre-flight Checks

Before writing **any** new feature, in this order:

1. **Read `AGENTS.md`** to restore context (Rule 1).
2. **Review current project state** — `git status`, `git log --oneline -10`,
   and the relevant files for the area you're about to touch.
3. **Spot bugs first.** Scan recent changes and the "Bugs abiertos" section of
   `AGENTS.md` for regressions, errors, or unresolved issues. Surface anything
   you find **before** starting new work — don't build on top of a known break.
4. Run `npm run typecheck` (from `app/`) when entering an unfamiliar state, so
   you start from a known-green baseline.

### Rule 3 — Version Control & Commit Discipline

- **Commit only working, reviewed state.** A commit happens once we *agree* a
  feature is fully working and you (the user) have manually reviewed it. Do not
  commit speculatively or to "save progress" on something unverified.
- **Pace yourself.** Do **not** propose moving on to the next major feature
  until the current working state is **committed and documented in `AGENTS.md`**.
- **Branching:** `main` is the main branch. For non-trivial features, branch
  first (e.g. `feature/<short-name>`) rather than committing straight to `main`.
- **Never** commit, push, branch, or amend unless the user has asked for it.
- Commit messages: imperative summary, scope prefix where useful
  (`feat:`, `fix:`, `chore:`). End with the Co-Authored-By trailer.

### Rule 4 — Autonomous work: no confirmation step

Eloi wants autonomous work, with no approval step (2026-12-25). The main session
orchestrates: it plans, decides, delegates to subagents when work is truly
parallel, verifies, and reports **once, at the end**. Never end with "shall I
continue?" and never stop halfway to wait for a "sí".

**Do without asking:**

- Reading, diagnosing, typecheck, evals, local builds, and editing this repo.
- Choosing between reasonable options: take the simplest one that is easy to
  undo and record the reason in `docs/DIARY.md`.
- Follow-up steps the task clearly implies, including changes to real services
  when the task is about them, they can be undone and they lose no data. Check
  the state before and after, and report it.

**Never block on these. Park them, finish everything else, and list them at the
end as "te toca a ti", ready to run:**

- Push, merge to `main`, or rewriting history. Commits still follow Rule 3.
- Deleting data or work that cannot be recovered.
- Spending money, creating accounts, handling credentials, messaging people.
- Making something public, or changing product, legal or design direction.

Parked is not approved: neither a subagent nor this rule stands in for Eloi's
own answer on those items.

---

## 1. Quick Reference — Commands

All app commands run from the **`app/`** directory.

```bash
# --- App (from app/) ---
npm install            # install deps
npm start              # expo start (QR for Expo Go / dev build)
npm run android        # expo run:android — REQUIRED for the scanner (native modules)
npm run ios            # expo run:ios
npm run web            # expo start --web (first render takes ~40 s)
npm run build:web      # static web export -> app/dist (see docs/WEB_DEPLOY.md)
npm run typecheck      # tsc --noEmit  ← run this before declaring work done

# --- Data pipeline (from repo root) ---
pip install requests beautifulsoup4 pillow imagehash
python scripts/build_card_database.py --index-only   # fast: metadata only -> data/index.json
python scripts/build_card_database.py                # index + hashes.json (card images are
                                                       # hashed in memory, never written to
                                                       # the repo — see lib/imageStore.ts in app/)
python scripts/build_card_database.py --hashes-only --only-missing   # what CI runs daily
cp data/index.json app/src/data/index.json           # REQUIRED after --index-only: Metro
                                                       # bundles the copy, not data/
python scripts/build_prices.py --browser             # Cardmarket prices (blocked from CI)
python scripts/build_web_images.py                   # web-only card art -> web-images/ (gitignored)
python scripts/compress_images.py                    # legacy: only relevant to the old
                                                       # committed-card-images pipeline
```

There is **no test runner and no linter** configured. `npm run typecheck` is the
primary automated gate — treat a clean typecheck as the bar for "done".

---

## 2. Architecture

### Repo layout

```
.
├── CLAUDE.md                     # this file
├── AGENTS.md                     # current project state (Rule 1) — read first
├── PRODUCT.md / DESIGN.md        # product intent / visual system
├── README.md                     # data-pipeline docs (Spanish)
├── docs/                         # DIARY.md (history), web deploy, mulligan, scanner
├── .github/workflows/            # refresh-data.yml: daily catalog refresh, opens a PR
├── supabase/                     # migrations + local config for two-user testing
├── scripts/
│   ├── build_card_database.py    # scrapes official site -> data/index.json + hashes.json
│   │                              # (+ images/boxart/, set covers only — no card art)
│   ├── build_prices.py           # Cardmarket prices -> data/prices.json
│   ├── build_web_images.py       # medium-size card art for the web build (R2)
│   ├── eval_*.py                 # offline scanner benchmarks
│   └── compress_images.py        # legacy, old committed-card-images pipeline only
├── data/
│   ├── index.json                # the card database the app consumes
│   ├── meta.json                 # small version file the app polls for updates
│   ├── hashes.json / prices.json / boxArt.json
│   └── index.example.json
├── images/boxart/<SET>[.<v>].webp # set box art only — NOT individual card art
│                                  # (card art is never committed here; the app
│                                  # fetches it from image_source and persists
│                                  # it locally — see lib/imageStore.ts)
└── app/                          # the Expo / React Native app
    ├── index.js                  # entry point: reads the theme, then requires App
    ├── App.tsx                   # root: NavigationContainer + stack + tabs
    ├── app.json                  # Expo config (name: HoroHoro.tcg)
    ├── metro.config.js           # watchFolders extended to read ../data
    └── src/
        ├── config.ts             # GitHub/CDN, web images and Supabase settings
        ├── types.ts              # Card, Variant, CollectionItem, Wishlist…
        ├── navigation.ts         # route param types
        ├── theme.ts              # colors + fonts (dark and light themes)
        ├── data/
        │   ├── index.json        # card DB loaded by the app
        │   └── loadIndex.ts      # CARDS / CARD_LIST / INDEX_META
        ├── i18n/{en,es}.ts       # translation dictionaries (TKey type from en.ts)
        ├── lib/                  # logic: collection, decks, wishlists, scanner, images, sync, prices…
        ├── components/           # CardThumb, CardRow, FilterSheet, sheets/modals…
        └── screens/              # one file per screen (see navigation below)
```

### Navigation (see `App.tsx` + `navigation.ts`)

- **Root native stack:** `Tabs`, `Detail` (modal), `Sets`, `SetDetail`,
  `DeckDetail`, `Mulligan`, `Scan` (modal), `Settings`, `WishlistDetail`,
  `Account`, `Friends`, `FriendProfile`, `PublicBinder`.
- **Bottom tabs:** `Home`, `Browse` (labelled "Cards"), `Binder`, `Decks`,
  `Profile`. The bar is one global overlay, hidden only on `Detail` and `Scan`.
  There is **no Scan FAB**: scanning opens from buttons inside the screens.
- `ProfileOnboardingScreen` is a first-run gate rendered outside the navigator.
- Only `PublicBinder` (`/u/:username`) and `Detail` (`/card/:code`) have URLs.
- Route params are typed in `navigation.ts`. When adding a screen: add it to
  `RootStackParamList`/`TabParamList`, register it in `App.tsx`, and export its
  `…ScreenProps` type.

### Data model (`types.ts`)

- A **`Card`** has a base `code` (e.g. `OP14-033`) and an array of **`Variant`s**
  (normal, parallel `_p1`, manga, alt art…), each with a `suffix`, `rarity`,
  `label`, and image fields.
- **Variant identity is `` `${code}${suffix}` ``** — this composite key is used
  everywhere (collection, wishlists). `suffix === ""` is the base variant.
- The scanner matches **artwork**, so it cannot always tell apart variants that
  share it. Keep the flow intact: scan → candidates → user confirms the variant.

---

## 3. Conventions & Gotchas

**Persistence (AsyncStorage).** `lib/collection.ts`, `lib/wishlists.ts`,
`lib/settings.ts`, `lib/decks.ts` (and the smaller stores) follow the same pattern: a single JSON record
under a **versioned key** (e.g. `optcg.collection.v4`; current keys are listed in `AGENTS.md` §2), an in-memory `cache`, and
a **listener set** with a `subscribe()` for re-rendering. When you change a
stored shape, **bump the key version** and handle migration — don't silently
break existing users' data.

**i18n — never hardcode UI strings.** All user-facing text goes through
`useT()` / `t()` from `lib/i18n.ts`, keyed by `TKey`. Add new keys to **both**
`src/i18n/en.ts` and `src/i18n/es.ts`. `en.ts` defines the `TKey` union and is
the fallback. Language is persisted in `settings.ts` (single source of truth).

**Card art (`lib/imageStore.ts`, `lib/images.ts`, `components/CachedImage.tsx`).**
**Exception (web only, decided 2026-10-04, see docs/DIARY.md):** the browser can't
hotlink the official site (CORP same-site), so the web build serves a medium-size
(~400 px) copy from a Cloudflare R2 bucket (`WEB_IMAGES_BASE_URL` in `config.ts`,
generated by `scripts/build_web_images.py`, never committed). Kill switch:
`WEB_IMAGES_ENABLED`. The mobile app still follows the rule below.

Card art is **never** (on mobile) served from our own CDN (copyright — we'd be
redistributing Bandai's art from infrastructure we control). `resolveImageUris()`
resolves to a locally-persisted file (`Paths.document/cards/<SET>/…`, via
`expo-file-system`) if the user already downloaded it, otherwise straight to
`image_source` (the official site). Settings' "Offline image pack"
(`lib/imagePrefetch.ts`) downloads the full catalog once, atomically and
resumably, into that same local store.

**Box art & data — CDN (`config.ts`, `lib/setBoxArt.ts`).** Set box art
(`images/boxart/`, 32 files — a *set's own* cover art, not per-card art) and
`data/index.json`/`meta.json`/`hashes.json` (text, no copyright) still come
from **jsDelivr** pointing at the public GitHub repo
(`GITHUB_USER`/`GITHUB_REPO`@`GITHUB_BRANCH`), gated by `CDN_AVAILABLE`. Box
art is kept there deliberately: the official site removes a set's product page
once it's no longer for sale, so our copy is the only surviving source for
older sets. Bump the version in the **file name** when replacing one: jsDelivr
ignores query strings when caching.

**The scanner needs a custom dev build. There is no OCR.** `lib/cardDetect.ts`
(OpenCV: find and rectify the card) → `lib/phash.ts` (hash of the illustration)
→ `lib/cardMatch.ts` (nearest hash) → `lib/scanVote.ts` (consensus and
confidence floor). The native modules (`react-native-vision-camera`,
`react-native-fast-opencv`, `react-native-worklets-core`) don't exist in Expo Go
or web: `isCardDetectAvailable()` gates them and `.web.ts(x)` stubs keep them out
of the web bundle. Keep that contract. `ART_CROP` and the hash algorithm must
match `scripts/build_card_database.py` exactly; if either changes, regenerate
`hashes.json`. Read B-14 and B-16 in `AGENTS.md` before tuning anything.

**Supabase is optional (`lib/supabase.ts`, `auth.ts`, `sync.ts`, `friends.ts`).**
The app must keep working offline with no account. Sync is local-first,
last-write-wins by `updatedAt`. Stores call `notifyLocalChange()` (`syncBus.ts`);
they never import `sync.ts`. Only the publishable key goes in `config.ts`, never
`service_role` or an `sbp_…` token. Schema changes are new files in
`supabase/migrations/`, with RLS on every table.

**The user profile hides UI, never data** (`settings.ts`). Gate advanced features
with `isFeatureEnabled()`, but keep recording their data in both profiles.

**The card DB and Metro.** The app reads the card index via
`src/data/loadIndex.ts`. `metro.config.js` extends `watchFolders` to the repo
root so `../data` is resolvable. The JSON is imported with `@ts-ignore` to avoid
tsc inferring the enormous literal type — keep that. The DB is generated by
`scripts/build_card_database.py`; don't hand-edit `index.json`.

**Theme & fonts (`theme.ts`, `App.tsx`).** Two themes, dark (default) and light;
switching needs an app restart because styles are evaluated once at import.
Display font = **Sora**,
UI font = **Manrope** (loaded via `useFonts`). Use `colors` and `fonts` from
`theme.ts`; don't hardcode hex values or font names in components. Text on an
`accent` fill uses `onAccent`, never white. (A redesign with a new palette and
display font is on GitHub but not merged here — see `AGENTS.md` §1.)

**Comment language.** The codebase mixes Spanish and English comments
(the user is Spanish-speaking). **Match the language and style of the file you're
editing** rather than rewriting existing comments.

**New Architecture is effectively ON.** `app.json` still says
`newArchEnabled: false`, but React Native ≥ 0.82 ignores it (we are on 0.85).
Check that new native deps support it. See B-18 in `AGENTS.md`.

---

## 4. Definition of Done (per feature)

A feature is done when **all** of the following hold:

1. `npm run typecheck` passes clean.
2. UI strings are in `en.ts` + `es.ts`; no hardcoded text or colors.
3. The user has **manually reviewed** the behavior and agrees it works.
4. `AGENTS.md` reflects the new state and `docs/DIARY.md` has the dated entry.
5. A commit has been made (per Rule 3) — and only then do we discuss what's next.
