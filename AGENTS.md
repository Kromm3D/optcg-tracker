# AGENTS.md — HoroHoro.tcg: estado actual

> Léelo al empezar cada sesión. Dice **cómo está el proyecto hoy**, no cómo llegó aquí.
> El porqué de cada decisión, las mediciones y las sesiones antiguas están en
> [`docs/DIARY.md`](docs/DIARY.md): búscalo por palabra clave o por código de bug, no lo leas entero.
> Protocolo de mantenimiento: CLAUDE.md §0, Regla 1.

**Última actualización:** 2026-12-27 · **Rama:** `main` · **Versión:** 0.1.0 (pre-release)

---

## 1. Antes de tocar nada

### Dónde está el trabajo (2026-12-27)
- **Todo está en `main-aihyvf`**, que contiene `origin/main` (rediseño Hot Pink Night) y los commits que
  solo existían en local. Pendiente de revisión manual de Eloi y de fusionar en `main`.
- **Hasta que llegue a `main`, el repo público sigue sirviendo 4672 fotos de carta (~317 MB)** y el
  workflow viejo sigue activo. Eloi decidió no reescribir el historial.
- `scripts/models/` y `scripts/real-photos/` (material del escáner, con fotos personales) están en
  `.gitignore`: el repo es público, no añadirlos nunca.

### Ramas

| Rama | Estado |
|---|---|
| `origin/claude/busy-babbage-05u4ck`, `origin/claude/determined-cori-g9w9ap`, `origin/fix/qa-sync-tombstones-trade`, `origin/price-tracking`, `origin/feature/scan-action-modes` | Integradas en `main-aihyvf`. Se pueden borrar cuando esté en `main` |
| `origin/data/catalog-refresh` (PR #5) | **No mergear**: trae fotos de carta. Sus datos ya están, regenerados con el scraper actual. Cerrar el PR |
| `origin/feature/wishlist-acquired`, `origin/feature/scanner-embeddings`, `origin/feature/image-download-throughput`, `origin/chore/web-launch-pending` | Integradas en `main-aihyvf` (2026-12-27) |
| `origin/wip/scanner-foil-regionseg` | Cerrada: solo entraron los bancos de prueba. La detección por región se descartó con mediciones (B-16) |

### Migraciones pendientes en producción, en este orden
Aplicadas: 0001-0005. La app nueva funciona sin las demás, con las limitaciones indicadas.
1. `0006_trade_offer_applied.sql`: sin ella, "oferta ya aplicada" solo se recuerda por dispositivo.
2. `0007_collection_costs_owner_only.sql`: en una sola transacción. Cierra B-20. Las apps antiguas dejan
   de sincronizar hasta actualizarse, sin perder datos. Semanas después, a mano:
   `supabase/followups/drop_legacy_collection_cost_columns.sql`.
3. `0008_deck_card_qty_limit.sql`: sin ella, un mazo con más de 4 copias de una carta no sincroniza.
4. `0009_atomic_doc_save.sql`: cierra B-22. Sin ella la app sube mazos y wishlists en varios pasos.
   Probada en un Postgres local, no en producción.

En producción hay además dos migraciones de agosto que no están en el repo: `add_profiles_is_premium`
y `add_entitlements_table`.

---

## 2. Qué existe hoy

"Verificado" = probado en un móvil real. Lo demás se indica.

### Navegación y diseño
- 5 pestañas (`Home · Cards · Binder · Decks · Profile`; la ruta de Cards es `Browse`). La
  barra es global y solo se oculta en `Detail` y `Scan`. No hay botón de escaneo flotante: se
  entra desde Browse, Binder, Decks y Home.
- Paleta Hot Pink Night y Bricolage Grotesque en titulares (`DESIGN.md`). Dos temas, Hollow Night (oscuro,
  por defecto) y Ghost Day (claro). Cambiar de tema pide
  reiniciar, porque los `StyleSheet` se evalúan una vez al importar (`index.js`, `lib/themeMode.ts`).
- Perfil de usuario **Sencillo / Completo** (`settings.ts`): oculta interfaz, nunca datos. Verificado.
- Enlaces públicos: `/u/:username`, `/u/:username/wishlist` y `/card/:code`. En web todas las pantallas
  tienen ruta para que funcionen atrás, adelante y recargar.

### Datos
- **Catálogo** (`scripts/build_card_database.py`): 3004 cartas y 5187 variantes (2026-12-27, con OP17,
  OP18 y EB05). CI diario que abre PR; nunca empuja a `main` ni commitea fotos.
- `app/src/data/index.json` está en `.gitignore`; los scripts de npm lo copian solos (`sync-data`).
- **Actualización remota** (`lib/remoteIndex.ts`): compara `meta.json` del CDN y ofrece lo nuevo con un
  aviso en Home. Nunca se aplica sin aceptar; una vez aceptado, sobrevive al reinicio. En móvil se guarda en
  `remote-index.json` (documentos); en web se vuelve a bajar al arrancar.
- **Precios** (`lib/prices.ts`, `remotePrices.ts`): vienen de CardTrader (2026-08-13, ~3200 con precio) y
  se refrescan por CDN. Sin precio propio se estima por rareza; una paralela nunca hereda el de la base.
  El job de CI necesita el secreto `CARDTRADER_API_TOKEN` (cuenta en EUR); sin él no hace nada.
- **Arte de carta**: en móvil, fichero local → `image_source` (sitio oficial). Nunca nuestro
  CDN. Pack offline (~1,6 GB medidos) atómico y reanudable (`imageStore.ts`, `imagePrefetch.ts`):
  5 a la vez, reintentos, pausa con motivo tras 15 fallos seguidos, y MB, velocidad y tiempo. Sin
  verificar en móvil. En web, copia mediana desde R2 (bucket sin crear todavía).
- **Box art**: 37 portadas en `images/boxart/`, por jsDelivr. Se conservan a propósito: el
  sitio oficial las retira. La versión va en el nombre del fichero porque jsDelivr ignora `?v=`.

### Colección, wishlists y mazos
- **Colección**: por variante (`code + suffix`), con estado, idioma, gradeo y coste. Esos datos
  describen todo el montón de la variante, no cada copia (decisión cerrada).
- **Valor**: P&L contra coste (`portfolio.ts`), histórico diario privado (`valueHistory.ts`),
  gráfica, alertas de precio dentro de la app y divisas con tasa fija.
- **Binder**: Collection, Wishlist y Trade, con selección múltiple.
- **Wishlists**: varias, con coste para completar y página pública. `needed` es el total que quieres
  (la pantalla le resta lo que posees). "La tengo" suma una copia de esa variante a la colección, con
  Deshacer; la entrada sale al tener `needed` copias de la variante (`acquireCard`). Verificado en web.
- **Ficha de carta**: "En tus mazos" lista los mazos que la llevan (sin borrados ni archivados).
- **Mazos**: estadísticas, % completado, importar y exportar OPTCGSim. Pasar de 50 cartas avisa, no bloquea, igual que
  las cartas sin ningún color del líder (sin líder no se comprueba). Se pueden archivar (solo local).
- **Estadísticas, coincidencias con amigos e historial de intercambios**: `StatsScreen`, `MatchesScreen`, `FriendProfileScreen`.
- **Premium: apagado** (`PREMIUM_ENABLED = false` en `config.ts`), no bloquea ni muestra nada. Antes de
  encenderlo: tienda, migración de `is_premium` en el repo y que nadie pueda concedérselo solo.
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
- La app funciona sin cuenta. Migraciones pendientes: §1.
- **Sync** (`sync.ts`, `syncMerge.ts`): gana el cambio más reciente y va en una cola, de una en una. Un
  borrado deja lápida; uno hecho en otro dispositivo se detecta con la marca `synced`. No es en tiempo
  real: reconcilia al entrar, tras cada cambio y, en web, al volver a la pestaña.
- **Costes** en `collection_costs`, que solo lee su dueño.
- **Varias cuentas en un dispositivo** (`accountData.ts`, `accountSwap.ts`): cada una guarda sus datos aparte.
- **Dos pestañas** (`tabSync.ts`): colección, mazos y wishlists se fusionan registro a registro; ajustes,
  historial de valor, trade y alertas adoptan lo último del disco antes de escribir.
- La sesión se guarda en SecureStore en móvil: **hace falta un build nativo nuevo**.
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
| Wishlists | `optcg.wishlists.v4` |
| Mazos | `optcg.decks.v3` |
| Histórico de precios | `optcg.priceHistory.v2` |
| Ajustes, tema, trade, mulligan, alertas, valor, índice y precios remotos, `tradeApplied`, `syncOwner` | `optcg.<nombre>.v1` |

---

## 3. Bugs abiertos

- **B-20 — Costes de compra.** Arreglado en el código; queda cerrado al aplicar la 0007 (§1).
- **B-18 — New Architecture.** Se quitó `newArchEnabled`, que RN 0.85 ignora. fast-opencv, worklets-core y
  vision-camera-resize-plugin siguen compilando en modo antiguo. Si un `expo prebuild` vuelve a escribir
  `newArchEnabled=true`, probar el escáner en un móvil.
- **B-16 — Fundas y foils dan falsos positivos.** Mitigado con el umbral 0,80, no arreglado. El
  margen medido entre acierto y fallo es de 8 milésimas: recalibrar con más lecturas. Buscar la carta
  por región rescata foils de borde claro (0 → 96 % en simulación) pero inventa cartas (325 de 1000
  escenas vacías): descartado. **Probar en móvil** si esos foils se leen sobre fondo oscuro.
- **B-14 — El escáner falla si el encuadre se desvía más de ~4-5 %.** Descartado con mediciones
  (no repetir): más resolución, esquinas subpíxel, bajar `epsilon`, varios recortes y margen
  entre 1.º y 2.º. Un embedding tampoco ganó claramente con 11 fotos reales (5/9 contra 5/9).
  **Siguiente paso:** 20-30 escaneos reales con el volcado (§3.1).
- **Datos:** OP17 no tiene portada ni precios reales, OP18 no tiene fecha, faltan alt-arts en el catálogo y 19 eventos tienen `cost: null` (también en la web oficial).

Cerrados: B-01, B-02, B-03, B-05, B-06, B-08, B-10 a B-13, B-15, B-17, B-19, B-21, B-22 (necesita la
0009, §1; una app sin actualizar aún sube en varios pasos), B-23 y B-24. Detalle en el diario.

### 3.1 Cómo medir el encuadre real (B-14), en el PC, con Git Bash desde la raíz

El volcado solo existe compilando con `EXPO_PUBLIC_SCAN_DEBUG=1`, y solo se pueden sacar los ficheros
de una build debug. Sin probar en un móvil.

```bash
cd app && npm install && EXPO_PUBLIC_SCAN_DEBUG=1 npm run android   # escanear 20-30 cartas
cd .. && mkdir -p scripts/real-photos
adb exec-out run-as com.kromm.horohorotcg tar c -C files scan-debug > scan-debug.tar
tar xf scan-debug.tar -C scripts/real-photos && rm scan-debug.tar
# fotos anteriores aparte, sin salir de la carpeta ignorada por git
mkdir -p scripts/real-photos/antiguas
mv scripts/real-photos/*.{jpg,jpeg,png,webp} scripts/real-photos/labels.json scripts/real-photos/antiguas/ 2>/dev/null
python - <<'PY'
import json, pathlib
d = pathlib.Path('scripts/real-photos'); lab = {}
for j in sorted(d.glob('scan-debug/*.json')):
    r = json.loads(j.read_text())['results']; png = j.with_suffix('.png')
    (d / png.name).write_bytes(png.read_bytes())
    lab[png.name] = {'base': r[0]['code'] if r else '', 'quad_pct': [[0,0],[100,0],[100,100],[0,100]]}
(d / 'labels.json').write_text(json.dumps(lab, indent=1))
PY
```

Abrir cada PNG y corregir `base` en `labels.json` (viene con lo que creyó el matcher; vacío si no
acertó nada). Después, con `dinov2_small_q.onnx` en `scripts/models/`:

```bash
pip install numpy pillow opencv-python onnxruntime imagehash requests beautifulsoup4
python scripts/build_web_images.py
python scripts/eval_real_photos.py --sheet scripts/output/recortes.jpg
```

La fila `recorte manual` es el recorte tal cual lo entregó la app (la fila `auto` se ignora). En la hoja
se ve cuánto se desvía el encuadre.

---

## 4. Pendiente y mejoras

**Verificar en un móvil real**
- APK standalone: descarga del pack (pausar, reanudar, modo avión a medias, matar la app) y tiempo de arranque.
- Tras actualizar: sesión conservada (SecureStore), catálogo aceptado que sobrevive al reinicio y escáner.
- Mulligan, hoja de resultado del escáner, modo LOTE, tema claro y borrado sincronizado entre dos dispositivos.

**Código**
- Config plugin para excluir `cards/` del backup de Android: `expo prebuild --clean` borra el ajuste manual.
- Keystore de release propio (hoy firma con el de debug).
- Notificaciones push: instalar `expo-notifications` y hacer prebuild; `priceAlerts.ts` ya está preparado.
- Ideas: leer el código impreso como apoyo al escáner (identificaría alt-arts que no están en el
  catálogo), realtime entre dispositivos, OAuth.

**Decisiones de Eloi**
- Si las promos de evento deben salir también en una pestaña PROMO (hoy van en SPECIAL).
- Si la edición de mazos debe permitir más de 4 copias (el importador ya lo permite).

---

## 5. Notas de trabajo

- **Android:** para un solo móvil, `-PreactNativeArchitectures=arm64-v8a` baja la release de ~262 a ~70 MB.
  Debug necesita Metro abierto; release no.
- **No quitar el pin de CameraX** en `android/app/build.gradle`: evita un choque entre `expo-camera` y `vision-camera`.
- **`adb devices` vacío:** `adb kill-server && adb start-server`.
- **`npm run web`** tarda ~40 s en el primer render.
- **Web y worklets:** el código nativo necesita su versión `.web.ts(x)`; sin ella la web sale en blanco (B-10).
- **Typecheck verde no es "funciona":** B-11 y B-15 solo aparecieron en un móvil real.
- **Probar la web con dos usuarios en local:** receta en `docs/WEB_LAUNCH_PENDING.md` §4.
