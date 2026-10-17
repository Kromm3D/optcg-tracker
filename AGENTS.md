# AGENTS.md — HoroHoro.tcg: estado actual

> Léelo al empezar cada sesión. Dice **cómo está el proyecto hoy**, no cómo llegó aquí.
> El porqué de cada decisión, las mediciones y las sesiones antiguas están en
> [`docs/DIARY.md`](docs/DIARY.md): búscalo por palabra clave o por código de bug, no lo leas entero.
> Protocolo de mantenimiento: CLAUDE.md §0, Regla 1.

**Última actualización:** 2026-12-27 · **Rama:** `main` · **Versión:** 0.1.0 (pre-release)

---

## 1. Antes de tocar nada

### Commit WIP sin revisar (2026-12-27)
Vive en `main-aihyvf` (sesión en la nube), encima de `main` y sin subir. No es definitivo hasta que Eloi lo revise.
- **Ideas "Pokedesk" (2026-10-18)**, typecheck OK, pendiente de revisión manual:
  - `SetRow.tsx`: barra de progreso y valor de lo que tienes del set (`setOwnedValue()` en
    `lib/setsStats.ts`, precio × copias, sin factor de estado ni gradeo).
  - `DetailScreen.tsx`: precio grande con variación ▲/▼ %, etiqueta "Estimado" si no hay
    precio real, y fondo teñido con el color de la carta. Claves `detail.avgPrice` y
    `detail.priceEstimate` (en + es).
- **Puesta al día de la documentación (2026-12-25)**: este fichero, `CLAUDE.md`, los README,
  `PRODUCT.md` y los docs web. El diario anterior pasó a `docs/DIARY.md`.
- `scripts/models/` y `scripts/real-photos/` (material del spike del escáner, con fotos
  personales) están en `.gitignore`: el repo es público, no añadirlos nunca.

### `main` local y GitHub han divergido (comprobado 2026-12-25)
- Local: **33 commits sin subir** (Mulligan, pack de imágenes, web, retirada de las fotos).
- GitHub: **3 commits que faltan aquí** (rediseño "Hot Pink Night", PR #6: otra paleta y
  Bricolage Grotesque en vez de Sora).
- **El repo público sigue sirviendo 4672 fotos de carta (~317 MB).** La retirada del 26/09
  solo existe en local. El workflow viejo sigue activo en GitHub con `--images-only`.
- **No mergear `origin/data/catalog-refresh` tal cual:** trae el catálogo nuevo (3004 cartas,
  con OP17, OP18 y EB05) pero también 515 fotos más. Primero subir la retirada y dejar que el
  workflow nuevo regenere la rama.
- Los commits viejos seguirán conteniendo las fotos: Eloi decidió no reescribir el historial.

### Ramas con trabajo sin mergear

| Rama | Contenido |
|---|---|
| `origin/claude/determined-cori-g9w9ap` | Rediseño + `DESIGN.md`/`PRODUCT.md` al día con él + arreglos de contraste |
| `fix/qa-sync-tombstones-trade` | Arregla B-19, premium, precios por CDN. Incluye `price-tracking` |
| `price-tracking` | Precios desde el feed público de Cardmarket, servidos por CDN |
| `feature/scanner-embeddings` | Spike DINOv2 vs hash y volcado de recortes reales |
| `wip/scanner-foil-regionseg` | Detección de foils. Aparcada: lleva `SCANDBG`, no mergear tal cual |
| `feature/wishlist-acquired` | Legalidad de color en mazos, "En tus mazos" y "Ya la tengo". Contiene `deck-color-legality`, `deck-used-in-decks` y `wishlist-migration` |
| `feature/image-download-throughput` | Doc sobre la velocidad de descarga del pack |
| `feature/local-image-storage` | Superada: lo útil ya se portó a `main` |

---

## 2. Qué existe hoy

"Verificado" = probado en un móvil real. Lo demás se indica.

### Navegación y diseño
- 5 pestañas (`Home · Cards · Binder · Decks · Profile`; la ruta de Cards es `Browse`). La
  barra es global y solo se oculta en `Detail` y `Scan`. No hay botón de escaneo flotante: se
  entra desde Browse, Binder, Decks y Home.
- Dos temas, Hollow Night (oscuro, por defecto) y Ghost Day (claro). Cambiar de tema pide
  reiniciar, porque los `StyleSheet` se evalúan una vez al importar (`index.js`, `lib/themeMode.ts`).
- Perfil de usuario **Sencillo / Completo** (`settings.ts`): oculta interfaz, nunca datos. Verificado.
- Enlaces directos solo para `/u/:username` y `/card/:code`.

### Datos
- **Catálogo** (`scripts/build_card_database.py`): 2665 cartas y 4672 variantes en local
  (2026-08-03). CI diario que abre PR; nunca empuja a `main`. Nombres y fechas de set se
  deducen solos, con `setMeta.ts` como respaldo.
- **Actualización remota** (`lib/remoteIndex.ts`): compara `meta.json` del CDN y ofrece el set
  nuevo con un aviso en Home. Nunca se aplica solo.
- **Precios** (`lib/prices.ts`): variante exacta → variante base → estimación por rareza.
  `prices.json` es del 2026-06-12 y solo trae **62 importes reales**, así que casi todo lo que
  se ve es estimado. Desde un runner de GitHub, Cardmarket devuelve 403.
- **Arte de carta**: en móvil, fichero local → `image_source` (sitio oficial). Nunca nuestro
  CDN. Pack offline (~1,7 GB) atómico y reanudable (`imageStore.ts`, `imagePrefetch.ts`), sin
  verificar en móvil. En web, copia mediana desde R2 (bucket sin crear todavía).
- **Box art**: 32 portadas en `images/boxart/`, por jsDelivr. Se conservan a propósito: el
  sitio oficial las retira. La versión va en el nombre del fichero porque jsDelivr ignora `?v=`.

### Colección, wishlists y mazos
- **Colección**: por variante (`code + suffix`), con estado, idioma, gradeo y coste. Esos datos
  describen todo el montón de la variante, no cada copia (decisión cerrada).
- **Valor**: P&L contra coste (`portfolio.ts`), histórico diario privado (`valueHistory.ts`),
  gráfica, alertas de precio dentro de la app y divisas con tasa fija.
- **Binder**: Collection, Wishlist y Trade, con selección múltiple.
- **Wishlists**: varias, con coste para completar.
- **Mazos**: estadísticas, % completado, importar y exportar OPTCGSim. Pasar de 50 cartas avisa, no bloquea.
- **Mulligan Trainer**: ver `docs/mulligan-trainer.md`. Verificado en web, no en móvil.

### Escáner (en el dispositivo, sin coste por uso)
1. `cardDetect.ts` detecta los bordes con OpenCV y endereza la carta.
2. `phash.ts` calcula un hash RGB de 768 bits **solo de la ilustración** (`ART_CROP`).
3. `cardMatch.ts` busca el más cercano (rotaciones 0° y 180°, distancia máxima 235).
4. `scanVote.ts`: AUTO y LOTE exigen 2 aciertos seguidos; por debajo de 0,80 pide confirmación.

- **No hay OCR.** `ART_CROP` y el algoritmo deben ser idénticos en `phash.ts` y
  `build_card_database.py`; si cambian, hay que regenerar `hashes.json`.
- Necesita build nativo. En Expo Go cae a un recorte con `expo-camera`; en web no se ofrece.
- Funciona con cartas sin funda. Fundas y foils fallan (B-14, B-16).

### Cuenta, sync y amigos (Supabase, opcional)
- La app funciona sin cuenta. Proyecto real **reactivado el 2026-12-25**; migraciones 0001-0005
  aplicadas. Sin cuenta no se pueden leer los costes de compra (comprobado con el rol `anon`).
- Producción tiene además dos migraciones de agosto que **no están en `supabase/migrations/`**:
  `add_profiles_is_premium` y `add_entitlements_table`. Son del trabajo premium sin mergear.
- Sync local-first: gana el cambio más reciente. No es en tiempo real; reconcilia al entrar y,
  en web, al volver a la pestaña.
- Amigos, privacidad por recurso, cruce de trades (verificado), ofertas y binder público.
- **El plan gratis se pausa por inactividad** y parece un fallo de credenciales (NXDOMAIN).
  Se arregla con Resume en el panel.

### Web
Código listo y probado en local con dos usuarios. Sin publicar: faltan R2, Cloudflare Pages y
ajustes de Supabase. Lista completa en `docs/WEB_LAUNCH_PENDING.md`.

### Claves de almacenamiento vigentes

| Dato | Clave |
|---|---|
| Colección | `optcg.collection.v4` |
| Wishlists | `optcg.wishlists.v3` |
| Mazos | `optcg.decks.v2` |
| Histórico de precios | `optcg.priceHistory.v2` |
| Ajustes, tema, trade, mulligan, alertas, valor, índice remoto | `optcg.<nombre>.v1` |

---

## 3. Bugs abiertos

- **B-20 — Un usuario con cuenta puede leer por la API lo que pagó otro.** Afecta a colecciones
  públicas y a amigos: la 0005 solo restringe a `anon`. La app no lo pide ni lo muestra. Hoy sin
  exposición real (0 colecciones públicas, 0 amistades aceptadas). Arreglo: mover los costes a una
  tabla que solo lea su dueño y adaptar `sync.ts`. **Hacerlo antes de publicar la web.**
- **B-19 — Mazos y wishlists borrados pueden reaparecer al sincronizar.** `reconcileDecks` y
  `reconcileWishlists` reincorporan lo que está en el servidor y falta en local. La colección ya
  no lo sufre (B-17). Arreglo sin mergear en `fix/qa-sync-tombstones-trade`. Visto en el código,
  no reproducido.
- **B-18 — `newArchEnabled: false` ya no hace nada.** React Native ≥ 0.82 activa la New
  Architecture igualmente. Sin investigar si rompe algo. El APK de release pesó ~262 MB.
- **B-16 — Fundas y foils dan falsos positivos.** Mitigado con el umbral 0,80, no arreglado. El
  margen medido entre acierto y fallo es de 8 milésimas: recalibrar con más lecturas.
- **B-14 — El escáner falla si el encuadre se desvía más de ~4-5 %.** Descartado con mediciones
  (no repetir): más resolución, esquinas subpíxel, bajar `epsilon`, varios recortes y margen
  entre 1.º y 2.º. Un embedding tampoco ganó claramente con 11 fotos reales (5/9 contra 5/9).
  **Siguiente paso:** medir recortes reales del móvil con `feature/scanner-embeddings`.
- **Premium (sin mergear):** cualquier usuario puede ponerse `profiles.is_premium` a sí mismo. Por lo
  visto en la rama solo pinta una insignia; no usarlo nunca para dar acceso a funciones.
- **Datos:** faltan alt-arts en el catálogo y 19 eventos tienen `cost: null` (también en la web oficial).

Cerrados: B-01, B-02, B-03, B-05, B-06, B-08, B-10 a B-13, B-15 y B-17. Detalle en el diario.

---

## 4. Pendiente y mejoras

**Verificar en un móvil real**
- APK standalone: descarga completa del pack, matar la app a medias, modo avión y tiempo de arranque.
- Mulligan, hoja de resultado del escáner, modo LOTE, tema claro y borrado sincronizado entre dos dispositivos.

**Código**
- Config plugin para excluir `cards/` del backup de Android: `expo prebuild --clean` borra el ajuste manual.
- Keystore de release propio (hoy firma con el de debug).
- Notificaciones push: instalar `expo-notifications` y hacer prebuild; `priceAlerts.ts` ya está preparado.
- 14 hojas ocupan todo el ancho en web.
- Restos de OCR en comentarios de `cardDetect.ts`, `cardMatch.ts` y `NativeScanCamera.tsx`, y una
  ruta inexistente (`localImages.ts`) en `build_card_database.py`.
- Ideas: leer el código impreso como apoyo al escáner (identificaría alt-arts que no están en el
  catálogo), realtime entre dispositivos, OAuth.

**Decisiones de Eloi**
- Cómo unir `main` con GitHub y con qué diseño quedarse.
- Fuente de precios: feed de Cardmarket o CardTrader (ambas ya exploradas en ramas).

---

## 5. Notas de trabajo

- **Tras regenerar el catálogo**, copiar `data/index.json` a `app/src/data/index.json` (Metro lee la copia).
- **Android:** para un solo móvil, `-PreactNativeArchitectures=arm64-v8a` baja la release de ~262 a ~70 MB.
  Debug necesita Metro abierto; release no.
- **No quitar el pin de CameraX** en `android/app/build.gradle`: evita un choque entre `expo-camera` y `vision-camera`.
- **`adb devices` vacío:** `adb kill-server && adb start-server`.
- **`npm run web`** tarda ~40 s en el primer render.
- **Web y worklets:** el código nativo necesita su versión `.web.ts(x)`; sin ella la web sale en blanco (B-10).
- **Typecheck verde no es "funciona":** B-11 y B-15 solo aparecieron en un móvil real.
- **Probar la web con dos usuarios en local:** receta en `docs/WEB_LAUNCH_PENDING.md` §4.
