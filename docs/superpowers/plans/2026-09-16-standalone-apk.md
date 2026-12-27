# Standalone APK with on-device image pack — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A release `.apk` of HoroHoro.tcg that runs without Metro/dev server and, after a one-time in-app download, shows every card image with no network at all. Card art is **never** inside the APK (legal exposure) — the app fetches it from the existing CDN and stores it **persistently** on the device.

**Architecture:** The card DB, pHashes, meta and prices are already bundled by Metro; Supabase and the remote-index check already fail silently offline. The only online dependency is card art. Today `lib/imagePrefetch.ts` only warms the `expo-image` disk cache (evictable). We replace that with a real store: `lib/imageStore.ts` downloads each `.webp` into `Paths.document/cards/<SET>/<file>` via `expo-file-system` (already installed transitively, v56.0.10), keeps an in-memory `Set` of what exists (one directory scan at startup), and `resolveImageUris()` returns the `file://` URI first, CDN second, official site third. A Home banner nudges first-time users to download the pack; Settings keeps download/cancel/re-download and gains delete.

**Tech Stack:** Expo 56 / RN 0.85 (old arch), `expo-file-system` new API (`File`, `Directory`, `Paths`), expo-image, jsDelivr CDN (unchanged), Gradle `assembleRelease`.

**Spec:** No separate spec — the "Decisions" table below is the spec.

## Decisions (read before starting)

| Question | Decision | Why |
|---|---|---|
| Where do images live at runtime? | `Paths.document/cards/<SET>/<file>.webp` (app-private, persistent, survives restarts, removed on uninstall). | Not evictable like `expo-image`'s cache. Document dir is not backed up to cloud by default on Android → fine for 314 MB. |
| Where do they come from? | Existing jsDelivr CDN (`config.ts` → `IMAGE_BASE_URL`), fallback `image_source`. No new server. | Already works; "no servers up" in the ask means no *dev* server. Moving the CDN elsewhere is a separate task. |
| Full pack or per-set? | **Full pack** (4 704 files, ~314 MB). Per-set download → QoL later. | Existing UI already models "download all". |
| Resume? | Yes, by skipping files that already exist on disk. | Free with the per-file store; no extra state. |
| Browsing before/without the pack? | Unchanged: CDN URL → expo-image cache. Nothing gets worse. | Store is additive. |
| First-launch nudge? | Home banner (same visual pattern as `SetUpdateBanner`) while `!settings.imagesDownloaded`, dismissible per session; tap → Settings. | No modal in the way of a first-time user. |
| iOS/web? | `imageStore` is a no-op on web (`Platform.OS === 'web'` → never local). iOS uses the same code path (Paths.document works) but is **not verified** in this plan. | Ask is an APK. |
| Play Store? | Not addressed; APK stays small (~60–80 MB) so it is not blocked by size anymore. | Signing with a real keystore is still pending (QoL). |

## Global Constraints

- All app commands run from `app/`. Gate for "done" = `npm run typecheck` clean. **No test runner exists** and adding one is a structural change needing the user's OK — do not add one. Verification = typecheck + the device checks written in each task.
- UI strings only via `t()`; new keys go in **both** `src/i18n/en.ts` and `src/i18n/es.ts` (`en.ts` defines `TKey`). No hardcoded colors/fonts — use `theme.ts`.
- Do not hand-edit `data/index.json` / `app/src/data/*.json`.
- `newArchEnabled: false` — keep.
- Comments: match the language of the file you edit (mostly Spanish in `lib/`).
- Persistence pattern for anything new: in-memory cache + listener `Set` + `subscribe()`, like `settings.ts`.
- Branch `feature/standalone-apk`. Commits on a feature branch are pre-authorised; merging to `main` is **not**.
- Windows host: Gradle is `gradlew.bat`; in the Bash tool call it as `cmd //c gradlew.bat …`.
- Update `AGENTS.md` at the end (Rule 1).

---

### Task 0: Pre-flight (Rule 2)

- [ ] **Step 1: Branch from the current HEAD**

```bash
cd /d/Tools/OPTCG-Collector && git status --short && git log --oneline -3 && git checkout -b feature/standalone-apk
```

Expected: clean tree; branch created from `e0b69806` (feature/mulligan-trainer). Dirty tree → stop and ask.

- [ ] **Step 2: Baseline typecheck**

```bash
cd /d/Tools/OPTCG-Collector/app && npm run typecheck
```

Expected: exit 0. Red → stop and report.

- [ ] **Step 3: Note the diary/code mismatch (do not fix now)**

`AGENTS.md` ~lines 165–180 claim `CachedImage.tsx` "checks local storage first" and that `imagePrefetch.ts` writes to persistent storage via expo-file-system. The code on this branch does neither (`CachedImage` is primary→fallback→placeholder; `imagePrefetch` calls `Image.prefetch`). This plan **implements** what the diary described. Record in Task 6's `AGENTS.md` update: *"Diary entry for the offline pack described persistent storage that was never on `main`; now implemented (see Standalone APK)."*

---

### Task 1: `lib/imageStore.ts` — persistent on-device image store

**Files:**
- Create: `app/src/lib/imageStore.ts`

**Interfaces (produced — later tasks depend on these exact names):**
```ts
export function initImageStore(): Promise<void>;          // scan disk once; safe to call twice
export function isImageStoreReady(): boolean;
export function localImageUri(imageLocal: string): string; // 'file://…' or '' if not stored / web
export function hasLocalImage(imageLocal: string): boolean;
export function downloadImage(imageLocal: string, url: string): Promise<boolean>; // true = on disk now
export function localImageCount(): number;
export function clearImageStore(): Promise<void>;
export function subscribe(fn: () => void): () => void;      // fires after init, download, clear
export function toRelPath(imageLocal: string): string;      // 'images/OP01/X.webp' → 'OP01/X.webp'
```

- [ ] **Step 1: Write the module**

```ts
// Almacén persistente de imágenes de cartas en el dispositivo.
//
// Las imágenes NO viajan dentro del APK (el arte es de Bandai; empaquetarlo
// sería una reclamación fácil). La app las descarga del CDN una vez y las
// guarda en Paths.document/cards/<SET>/<fichero>.webp — almacenamiento
// privado de la app, persistente entre arranques, que Android no purga como
// sí hace con el caché de expo-image. Se borra al desinstalar.
//
// Mismo patrón que settings.ts: estado en memoria + listeners. El estado es
// un Set con las rutas relativas presentes en disco, construido con UN
// recorrido de directorios al arrancar (initImageStore) y mantenido al vuelo
// por downloadImage/clearImageStore — así resolveImageUris() es síncrono.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

const ROOT_NAME = 'cards';
const SUPPORTED = Platform.OS !== 'web';

let ready = false;
let present = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 'images/OP01/OP01-001.webp' → 'OP01/OP01-001.webp' (sin prefijo images/). */
export function toRelPath(imageLocal: string): string {
  return imageLocal.replace(/^\/?images\//, '');
}

function rootDir(): Directory {
  return new Directory(Paths.document, ROOT_NAME);
}

function fileFor(rel: string): File {
  const [set, name] = rel.split('/');
  return new File(new Directory(rootDir(), set), name);
}

/**
 * Recorre cards/<SET>/ una sola vez y llena `present`. Idempotente: la
 * segunda llamada no hace nada. Nunca lanza — en web o ante cualquier error
 * deja el store vacío y la app sigue con el CDN.
 */
export async function initImageStore(): Promise<void> {
  if (ready) return;
  if (SUPPORTED) {
    try {
      const root = rootDir();
      if (root.exists) {
        const next = new Set<string>();
        for (const entry of root.list()) {
          if (!(entry instanceof Directory)) continue;
          for (const f of entry.list()) {
            if (f instanceof File) next.add(`${entry.name}/${f.name}`);
          }
        }
        present = next;
      }
    } catch (e) {
      console.warn('[imageStore] init failed', e);
    }
  }
  ready = true;
  emit();
}

export function isImageStoreReady(): boolean {
  return ready;
}

export function hasLocalImage(imageLocal: string): boolean {
  return SUPPORTED && !!imageLocal && present.has(toRelPath(imageLocal));
}

/** URI file:// del fichero guardado, o '' si no está en disco (o estamos en web). */
export function localImageUri(imageLocal: string): string {
  if (!hasLocalImage(imageLocal)) return '';
  return fileFor(toRelPath(imageLocal)).uri;
}

export function localImageCount(): number {
  return present.size;
}

/**
 * Descarga `url` a cards/<SET>/<fichero>. Si ya existe, no descarga (esto es
 * lo que hace el pack reanudable). Devuelve true si el fichero está en disco
 * al terminar. No lanza: un 404/403 del CDN se registra y se devuelve false.
 */
export async function downloadImage(imageLocal: string, url: string): Promise<boolean> {
  if (!SUPPORTED || !imageLocal || !url) return false;
  const rel = toRelPath(imageLocal);
  if (present.has(rel)) return true;
  try {
    const target = fileFor(rel);
    target.parentDirectory.create({ intermediates: true, idempotent: true });
    await File.downloadFileAsync(url, target, { idempotent: true });
    present.add(rel);
    emit();
    return true;
  } catch (e) {
    console.warn('[imageStore] download failed', rel, e);
    return false;
  }
}

/** Borra cards/ entero y vacía el Set. */
export async function clearImageStore(): Promise<void> {
  if (!SUPPORTED) return;
  try {
    const root = rootDir();
    if (root.exists) root.delete();
  } catch (e) {
    console.warn('[imageStore] clear failed', e);
  }
  present = new Set();
  emit();
}
```

- [ ] **Step 2: Typecheck**

```bash
cd /d/Tools/OPTCG-Collector/app && npm run typecheck
```

Expected: exit 0. If `parentDirectory` or `File.name` is not a property in this `expo-file-system` version, check `node_modules/expo-file-system/build/File.d.ts` / `Directory.d.ts` and use the closest equivalent (`new Directory(rootDir(), set).create(...)` before constructing the file is an acceptable rewrite of `fileFor`+`create`).

- [ ] **Step 3: Commit**

```bash
cd /d/Tools/OPTCG-Collector && git add app/src/lib/imageStore.ts && git commit -m "feat(images): persistent on-device image store (expo-file-system)

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: Resolver — local file first, CDN second, official site third

**Files:**
- Modify: `app/src/lib/images.ts` (function `resolveImageUris`, lines ~22-40)
- Modify: `app/src/lib/setBoxArt.ts:28-33` (`boxArtUrl`)
- Modify: `app/App.tsx:268-273` (startup effect)

**Interfaces:**
- Consumes: `localImageUri`, `initImageStore` from Task 1.
- Produces: `resolveImageUris(v): { uri: string; fallback?: string }` — signature unchanged, **no call-site edits** (17 components keep working).

- [ ] **Step 1: `images.ts` — add the local layer**

Add the import after the existing ones:

```ts
import { localImageUri } from './imageStore';
```

Replace `resolveImageUris` with:

```ts
/**
 * Returns { uri, fallback? } ready to pass to <CachedImage>.
 *
 * Local (pack descargado) → uri = file://…, fallback = CDN.
 * CDN available          → uri = jsDelivr URL (.webp comprimido del repo),
 *                          fallback = image_source (sitio oficial) por si 403/404.
 * CDN blocked            → uri = image_source, no fallback.
 *
 * El fichero local se busca en un Set en memoria (lib/imageStore.ts), así que
 * esta función sigue siendo síncrona y barata para FlatList.
 */
export function resolveImageUris(v: Pick<Variant, 'image_local' | 'image_source'>): {
  uri: string;
  fallback?: string;
} {
  const cdn = imageUrl(v.image_local);
  const local = localImageUri(v.image_local);
  if (local) return { uri: local, fallback: cdn || v.image_source || undefined };
  if (cdn) return { uri: cdn, fallback: v.image_source || undefined };
  return { uri: v.image_source };
}
```

- [ ] **Step 2: `setBoxArt.ts` — same rule for box art**

Change `import { imageUrl } from './images';` to:

```ts
import { imageUrl } from './images';
import { localImageUri } from './imageStore';
```

Replace the last line of `boxArtUrl` (`return imageUrl(\`images/boxart/${file}\`);`) with:

```ts
  const path = `images/boxart/${file}`;
  return localImageUri(path) || imageUrl(path);
```

- [ ] **Step 3: `App.tsx` — scan the store at startup**

Add to the imports: `import { initImageStore } from './src/lib/imageStore';`

Change the effect at ~line 268 to:

```ts
  useEffect(() => {
    if (fontsLoaded) {
      void initImageStore();
      checkForUpdate();
      void initPriceHistory();
    }
  }, [fontsLoaded]);
```

(The scan is fast and non-blocking; screens mounted before it finishes just show CDN URLs and re-render via the `imageStore` subscription added in Task 4's banner. Grid cells are recycled anyway. If a visible blank-then-swap is noticed on device, gate the splash on `isImageStoreReady()` the same way `needsProfile` is gated — do this only if observed.)

- [ ] **Step 4: Typecheck**

```bash
cd /d/Tools/OPTCG-Collector/app && npm run typecheck
```

Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
cd /d/Tools/OPTCG-Collector && git add app/src/lib/images.ts app/src/lib/setBoxArt.ts app/App.tsx && git commit -m "feat(images): resolve card art from the local store before the CDN

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: `lib/imagePrefetch.ts` — download the pack into the store (resumable)

**Files:**
- Modify: `app/src/lib/imagePrefetch.ts` (whole file, 53 lines)

**Interfaces:**
- Consumes: `downloadImage`, `hasLocalImage`, `clearImageStore` from Task 1; `imageUrl` from `images.ts`; `CARD_LIST` from `data/loadIndex`.
- Produces (SettingsScreen already imports the first three — keep names):
```ts
export type PrefetchProgress = { done: number; total: number; failed: number };
export type PrefetchCancel = { cancelled: boolean };
export function countAllImageUrls(): number;                 // total variants with a CDN url
export function countMissingImages(): number;                // not yet on disk
export function prefetchAllImages(onProgress, cancel): Promise<boolean>;
export function deleteImagePack(): Promise<void>;
```

- [ ] **Step 1: Rewrite the module (whole file)**

```ts
// Pack de imágenes offline — descarga todas las imágenes del CDN al
// almacenamiento persistente del dispositivo (lib/imageStore.ts), para que la
// app funcione sin conexión tras la primera descarga.
//
// Reanudable: los ficheros ya presentes en disco se saltan, así que cancelar
// y volver a pulsar "Descargar" continúa donde se quedó. Los fallos por
// fichero (403/404 del CDN) no abortan el pack: se cuentan en `failed`.

import { CARD_LIST } from '../data/loadIndex';
import { imageUrl } from './images';
import { clearImageStore, downloadImage, hasLocalImage } from './imageStore';

export type PrefetchProgress = { done: number; total: number; failed: number };
export type PrefetchCancel = { cancelled: boolean };

const BATCH = 8;

type Job = { imageLocal: string; url: string };

function allJobs(): Job[] {
  const jobs: Job[] = [];
  for (const card of CARD_LIST) {
    for (const v of card.variants) {
      const url = imageUrl(v.image_local);
      if (url) jobs.push({ imageLocal: v.image_local, url });
    }
  }
  return jobs;
}

export function countAllImageUrls(): number {
  return allJobs().length;
}

/** Cuántas faltan en disco (lo que realmente se va a descargar). */
export function countMissingImages(): number {
  return allJobs().filter((j) => !hasLocalImage(j.imageLocal)).length;
}

/**
 * Descarga al disco, en lotes de BATCH, todo lo que falte. Llama a onProgress
 * tras cada lote. Si cancel.cancelled = true, para limpiamente.
 * Devuelve true si recorrió todo (aunque haya `failed` > 0), false si se canceló.
 */
export async function prefetchAllImages(
  onProgress: (p: PrefetchProgress) => void,
  cancel: PrefetchCancel,
): Promise<boolean> {
  const jobs = allJobs();
  const total = jobs.length;
  let done = 0;
  let failed = 0;
  onProgress({ done, total, failed });

  for (let i = 0; i < jobs.length; i += BATCH) {
    if (cancel.cancelled) return false;
    const batch = jobs.slice(i, i + BATCH);
    const results = await Promise.all(batch.map((j) => downloadImage(j.imageLocal, j.url)));
    failed += results.filter((ok) => !ok).length;
    done = Math.min(i + BATCH, total);
    onProgress({ done, total, failed });
  }
  return true;
}

/** Borra el pack del disco. La app vuelve a usar el CDN. */
export async function deleteImagePack(): Promise<void> {
  await clearImageStore();
}
```

- [ ] **Step 2: Typecheck**

```bash
cd /d/Tools/OPTCG-Collector/app && npm run typecheck
```

Expected: exit 0. `SettingsScreen.tsx` still compiles because `PrefetchProgress` only gained a field.

- [ ] **Step 3: Commit**

```bash
cd /d/Tools/OPTCG-Collector && git add app/src/lib/imagePrefetch.ts && git commit -m "feat(images): resumable offline pack download into the persistent store

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Settings — accurate size, failed count, delete pack; Home banner

**Files:**
- Modify: `app/src/i18n/en.ts:408-415` and `app/src/i18n/es.ts:409-416` (the `offline.*` block)
- Modify: `app/src/screens/SettingsScreen.tsx:79-95` (handlers) and `:340-397` (JSX)
- Create: `app/src/components/ImagePackBanner.tsx`
- Modify: `app/src/screens/HomeScreen.tsx:31,242`

**Interfaces:**
- Consumes: `prefetchAllImages`, `deleteImagePack`, `PrefetchProgress` (Task 3); `subscribe`, `localImageCount` (Task 1); `setImagesDownloaded`/`useSettings` (existing `settings.ts`).

- [ ] **Step 1: i18n — replace the `offline.*` block in `en.ts`**

```ts
  'offline.title': 'Offline card images',
  'offline.desc': 'Download all card art to this device (~320 MB) so the app works with no connection. Recommended on Wi-Fi. Images are not included in the app and are stored only on your device.',
  'offline.download': 'Download all',
  'offline.resume': 'Resume download',
  'offline.redownload': 'Check for missing images',
  'offline.cancel': 'Cancel download',
  'offline.progress': '{done} / {total} images',
  'offline.failed': '{failed} could not be downloaded — try again later.',
  'offline.done': 'Downloaded',
  'offline.doneDesc': 'All card art is available offline ({count} images).',
  'offline.delete': 'Delete downloaded images',
  'offline.banner.title': 'Get card images for offline use',
  'offline.banner.body': '~320 MB one-time download. Best on Wi-Fi.',
  'offline.banner.cta': 'Download',
```

And in `es.ts`:

```ts
  'offline.title': 'Imágenes sin conexión',
  'offline.desc': 'Descarga todo el arte de cartas a este dispositivo (~320 MB) para usar la app sin conexión. Recomendado con Wi-Fi. Las imágenes no van dentro de la app: se guardan solo en tu dispositivo.',
  'offline.download': 'Descargar todo',
  'offline.resume': 'Continuar descarga',
  'offline.redownload': 'Buscar imágenes que falten',
  'offline.cancel': 'Cancelar descarga',
  'offline.progress': '{done} / {total} imágenes',
  'offline.failed': '{failed} no se pudieron descargar — inténtalo más tarde.',
  'offline.done': 'Descargado',
  'offline.doneDesc': 'Todo el arte está disponible sin conexión ({count} imágenes).',
  'offline.delete': 'Borrar imágenes descargadas',
  'offline.banner.title': 'Descarga las imágenes para usar la app sin conexión',
  'offline.banner.body': '~320 MB, una sola vez. Mejor con Wi-Fi.',
  'offline.banner.cta': 'Descargar',
```

- [ ] **Step 2: SettingsScreen handlers**

Update the import from `../lib/imagePrefetch` to also bring `countMissingImages, deleteImagePack`, and add `import { localImageCount, subscribe as subImageStore } from '../lib/imageStore';`.

Replace `startDownload`/`cancelDownload` (lines ~79-94) with:

```ts
  const [lastFailed, setLastFailed] = useState(0);
  const [, forceStoreTick] = useState(0);
  useEffect(() => subImageStore(() => forceStoreTick((n) => n + 1)), []);
  const missing = countMissingImages();

  async function startDownload() {
    cancelRef.current = { cancelled: false };
    setLastFailed(0);
    setDlProgress({ done: 0, total: 0, failed: 0 });
    await setImagesDownloaded(false);
    let lastP: PrefetchProgress | null = null; // el estado de React sería un closure viejo aquí
    const completed = await prefetchAllImages(
      (p) => { lastP = p; setDlProgress(p); },
      cancelRef.current,
    );
    setDlProgress(null);
    setLastFailed(lastP?.failed ?? 0);
    if (completed && countMissingImages() === 0) await setImagesDownloaded(true);
  }

  function cancelDownload() {
    cancelRef.current.cancelled = true;
    setDlProgress(null);
  }

  async function deletePack() {
    await deleteImagePack();
    await setImagesDownloaded(false);
    setLastFailed(0);
  }
```

- [ ] **Step 3: SettingsScreen JSX**

In the `{/* Offline images */}` block keep the three-way ternary but:

1. In the "downloading" branch, nothing changes.
2. In the `settings.imagesDownloaded` branch, replace the done text with
   `{t('offline.doneDesc').replace('{count}', String(localImageCount()))}` and add a second outline button after "Re-download":

```tsx
            <Pressable
              style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
              onPress={deletePack}
              accessibilityRole="button"
              accessibilityLabel={t('offline.delete')}
            >
              <Text style={s.btnOutlineText}>{t('offline.delete')}</Text>
            </Pressable>
```

3. In the idle branch (not downloaded), show "Resume" when something is already on disk, and the failure note if any:

```tsx
        ) : (
          <View style={s.offlineBox}>
            {lastFailed > 0 ? (
              <Text style={s.desc}>{t('offline.failed').replace('{failed}', String(lastFailed))}</Text>
            ) : null}
            <Pressable
              style={({ pressed }) => [s.btnPrimary, pressed && pressedStyle]}
              onPress={startDownload}
              accessibilityRole="button"
              accessibilityLabel={localImageCount() > 0 ? t('offline.resume') : t('offline.download')}
            >
              <Text style={s.btnPrimaryText}>
                {localImageCount() > 0 ? t('offline.resume') : t('offline.download')}
              </Text>
            </Pressable>
            {localImageCount() > 0 ? (
              <Pressable
                style={({ pressed }) => [s.btnOutline, pressed && pressedStyle]}
                onPress={deletePack}
                accessibilityRole="button"
                accessibilityLabel={t('offline.delete')}
              >
                <Text style={s.btnOutlineText}>{t('offline.delete')}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
```

`missing` (from step 2) is available if you want to show it; not required.

- [ ] **Step 4: `ImagePackBanner.tsx`**

Copy the shell of `SetUpdateBanner.tsx` (animation, dismiss X, styles) and change the data/actions:

```tsx
// Aviso en Home para descargar el pack de imágenes offline. Aparece mientras
// el pack no esté completo (settings.imagesDownloaded=false) y no se haya
// descartado en esta sesión. Tap = Ajustes (donde vive la descarga).
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSettings } from '../lib/settings';
import { colors, fonts, radii, spacing, type, pressedSurface, pressedStyle, HIT_SLOP } from '../theme';
import { Icon } from './Icon';
import { useT } from '../lib/i18n';

export function ImagePackBanner() {
  const t = useT();
  const navigation = useNavigation<any>();
  const settings = useSettings();
  const [dismissed, setDismissed] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-8)).current;

  const visible = !settings.imagesDownloaded && !dismissed;

  useEffect(() => {
    if (!visible) return;
    let duration = 280;
    AccessibilityInfo.isReduceMotionEnabled?.().then((reduced) => {
      if (reduced) duration = 0;
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 0, duration, useNativeDriver: true }),
      ]).start();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;

  return (
    <Animated.View style={[s.wrap, { opacity, transform: [{ translateY }] }]}>
      <Pressable
        style={({ pressed }) => [s.card, pressed && pressedSurface]}
        onPress={() => navigation.navigate('Settings')}
        accessibilityRole="button"
        accessibilityLabel={t('offline.banner.title')}
      >
        <Icon name="download" size={18} color={colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={s.title}>{t('offline.banner.title')}</Text>
          <Text style={s.body}>{t('offline.banner.body')}</Text>
        </View>
        <Text style={s.cta}>{t('offline.banner.cta')}</Text>
        <Pressable onPress={() => setDismissed(true)} hitSlop={HIT_SLOP} accessibilityRole="button">
          <Icon name="x" size={16} color={colors.textMuted} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

// Reutiliza los estilos de SetUpdateBanner (copiar el StyleSheet tal cual y
// renombrar si hace falta). `s.wrap`, `s.card`, `s.title`, `s.body`, `s.cta`.
const s = StyleSheet.create({ /* copiar de SetUpdateBanner.tsx */ });
```

Check `Icon` names: `grep -n "download\|'x'" app/src/components/Icon.tsx` — if `download` does not exist use `cloud` or the closest existing glyph; never add an inline SVG for this. Check `useSettings` exists in `settings.ts` (`grep -n "export function useSettings" app/src/lib/settings.ts`); if the hook is named differently (`useSettingsValue`, etc.) use that.

- [ ] **Step 5: Mount it in Home**

`HomeScreen.tsx`: add `import { ImagePackBanner } from '../components/ImagePackBanner';` next to the `SetUpdateBanner` import (line 31) and render `<ImagePackBanner />` right after `<SetUpdateBanner />` (line 242).

- [ ] **Step 6: Typecheck**

```bash
cd /d/Tools/OPTCG-Collector/app && npm run typecheck
```

Expected: exit 0 (a missing `TKey` in `es.ts` shows up here — fix by adding the key).

- [ ] **Step 7: Device check (debug build, online)**

```bash
cd /d/Tools/OPTCG-Collector/app && npx expo run:android
```

- Home shows the banner; X hides it; tap → Settings.
- Settings → "Download all": progress climbs; **Cancel** mid-way; button now reads "Resume download"; resume → continues from where it was (done jumps forward fast, no re-download).
- Let it finish (Wi-Fi, ~314 MB). Expected: "Downloaded — All card art is available offline (4704 images)" (number may differ by a few if the CDN 404s; then `offline.failed` text shows).
- Kill app → reopen → banner gone; Settings still says downloaded.

- [ ] **Step 8: Commit**

```bash
cd /d/Tools/OPTCG-Collector && git add app/src/i18n/en.ts app/src/i18n/es.ts app/src/screens/SettingsScreen.tsx app/src/components/ImagePackBanner.tsx app/src/screens/HomeScreen.tsx && git commit -m "feat(offline): image pack banner, resume/delete controls, failure count

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: Release APK + full offline smoke test

**Files:**
- Output (not committed): `app/android/app/build/outputs/apk/release/app-release.apk`

- [ ] **Step 1: Build**

```bash
cd /d/Tools/OPTCG-Collector/app/android && cmd //c gradlew.bat assembleRelease -q && ls -la app/build/outputs/apk/release/app-release.apk
```

Expected: `BUILD SUCCESSFUL`, APK ≈ 60–90 MB (timeout `600000`). Signed with the debug keystore (see `build.gradle` release block) — OK for sideloading, not for a store.

- [ ] **Step 2: Install fresh and test with network, then without**

```bash
adb uninstall com.kromm.horohorotcg; adb install app/build/outputs/apk/release/app-release.apk
```

**With Wi-Fi:** open app (no Metro running — it must boot on its own) → banner → Settings → Download all → wait for done.

**Then airplane mode (Wi-Fi + data off), kill and reopen. Tick every row:**

| Screen | Expected |
|---|---|
| Home | loads; banner gone; no stuck spinner |
| Browse | thumbnails visible; filters work |
| Detail | big image + all variant thumbs |
| Sets → a set | box art + cards |
| Binder | add a card → persists after kill |
| Decks → Mulligan | card images visible |
| Scan (FAB) | camera opens; a card resolves (pHash bundled) |
| Settings | shows "Downloaded (N images)"; delete → images fall back to blank placeholders offline (expected), Settings shows "Download all" |
| Account | sign-in UI renders, no crash |

Any crash / blank grid while the pack is downloaded → stop and fix before Task 6.

---

### Task 6: `AGENTS.md` + final commit

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Update the diary**

Under **Implemented features**:

```
- **APK standalone + pack de imágenes persistente (2026-09-16)** — el arte NO
  va en el APK (reclamación fácil). `lib/imageStore.ts` descarga cada .webp del
  CDN a `Paths.document/cards/<SET>/` (expo-file-system, ya venía con expo) y
  mantiene un Set en memoria (un scan al arrancar desde App.tsx).
  `resolveImageUris()` → file:// local > CDN > image_source, sin tocar los 17
  call-sites. `lib/imagePrefetch.ts` es reanudable (salta lo que ya está) y
  cuenta fallos; Ajustes gana "Continuar"/"Borrar"; Home muestra
  `ImagePackBanner` hasta completar el pack. Build:
  `cd app/android && gradlew.bat assembleRelease` → ~70 MB, firma debug.
  Verificado en dispositivo: descarga completa + modo avión, todas las pestañas.
```

Under **Workflow applied**: the Decisions table rows (no bundling — legal; document dir vs expo-image cache; full pack vs per-set; resume by skip-existing; banner vs modal).

Under **Known bugs / stale notes**: the Task 0 note (diary described persistent storage before it existed; now real).

Under **QoL / future**: per-set download; move the CDN off the public GitHub repo if takedown risk matters there too; real release keystore; iOS verification; Play Store AAB.

- [ ] **Step 2: Commit and hand over**

```bash
cd /d/Tools/OPTCG-Collector && git add AGENTS.md && git commit -m "docs(agents): standalone APK with persistent downloaded image pack

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

Stop. Give the user the APK path for manual review (Rule 3). Do **not** merge to `main`.
