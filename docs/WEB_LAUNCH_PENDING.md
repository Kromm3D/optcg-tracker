# Web — lo que queda para publicarla

> Creado el 2026-10-17 al cerrar `feature/web-mvp`. Ya está en `main` local,
> **sin subir a GitHub** (revisado el 2026-12-25). Esto es una lista de trabajo, no un diario: el
> detalle de lo ya hecho/verificado está en `docs/DIARY.md` (entradas 2026-10-04 y
> 2026-10-17) y la guía de pasos manuales en `docs/WEB_DEPLOY.md`.

## 1. Solo puede hacerlo Eloi (cuentas/paneles externos)

- [ ] **Antes de nada, unir y subir `main`:** local y GitHub han divergido (`AGENTS.md` §1).
      Cloudflare Pages construye desde GitHub, que aún no tiene la web.
- [ ] **R2:** crear el bucket, subir `web-images/` (`python scripts/build_web_images.py`
      ya la generó: 4672 variantes, ~230 MB), dominio público propio y regla WAF
      anti-hotlink. Poner la URL en `WEB_IMAGES_BASE_URL` (`app/src/config.ts`).
- [ ] **Cloudflare Pages:** proyecto (root `app`, build `npm install && npm run build:web`,
      output `dist`) y dominio. Cambiar `PUBLIC_WEB_BASE` en `config.ts`.
- [ ] **Supabase real:** Authentication → URL Configuration (Site URL + Redirect URLs
      del dominio) y **SMTP propio** (el integrado manda muy pocos correos/hora).
- [ ] **Token `sbp_…`:** `docs/DIARY.md` dice que se pegó en un chat y había que rotarlo.
      Confirmar que se hizo (supabase.com/dashboard/account/tokens).
- [ ] **Rate limiting del login y anti-bot** (puntos 11 y 12 del checklist global):
      Supabase Auth → Rate limits y Cloudflare Turnstile/WAF.
- [ ] **Decidir** si se quiere el MCP de Supabase del proyecto (`claude mcp add
      --scope project …`). No se ejecutó: cambia configuración persistente y da
      acceso de escritura al proyecto real. Si se añade, meter `.mcp.json` en `.gitignore`.
- [ ] **Supabase gratis se pausa por inactividad** (DNS NXDOMAIN): decidir plan
      de pago o un ping periódico antes de anunciar la web.

## 2. Puede hacerse en código

- [ ] **B-20, antes de publicar:** los costes de compra de una colección pública los puede leer
      cualquiera que se registre (`AGENTS.md` §3).
- [ ] **`npm audit --omit=dev`:** 43 avisos (1 crítico `shell-quote`, 26 altos).
      Casi todos son de las herramientas de Expo/Metro. Falta **confirmar que ninguno
      llega al bundle web** (`npm ls shell-quote`, mirar `dist/`) y decidir si se
      sube Expo (hay `~56.0.23` disponible; ahora 56.0.8).
- [ ] **Hojas a ancho completo en web:** 14 componentes usan `<Modal>` y en web ocupan
      toda la ventana en vez de la columna (`MAX_CONTENT_WIDTH`). `AddCardsModal` ya
      está arreglado; el resto (selector de wishlist, filtros, etc.) no. Solo estético;
      lo limpio es un envoltorio común (`AppModal.tsx` ya existe).
- [ ] **Recargar vuelve a Home** en Binder/Decks/Profile/DeckDetail/Mulligan (solo
      `u/:username` y `card/:code` tienen URL en `LINKING`). Decidir si se amplía.
- [ ] **Guardado de otras tiendas en web:** `collection.ts` ya vuelca al cerrar la
      pestaña (`pagehide`); `decks`/`wishlists`/`settings` no tienen debounce, pero
      conviene confirmarlo si se añade alguno.
- [ ] **Sync al volver a la pestaña** (`sync.ts`): implementado, **sin probar con dos
      pestañas reales**. Dos pestañas con el mismo `localStorage` siguen pudiendo
      pisarse (límite conocido, `docs/DIARY.md`, fase 5).
- [ ] **`localStorage` ~5 MB:** una colección enorme podría rozar el tope.
- [ ] **Mazo editado a mano perdido con sesión iniciada** (no reproducido desde la
      UI; probable carrera con la caché en memoria). Si reaparece, investigar
      `lib/decks.ts` + `reconcileDecks`.
- [ ] **Pruebas pendientes:** magic link contra el Supabase **real**; flujo completo
      en móvil real de las pantallas que ahora llevan `Platform.OS` guards.

## 3. Datos (no es de la web, pero se vio)

- [ ] `data/index.json` local no trae OP17 (2665 cartas, 2026-08-03). **El CI sí lo trae:**
      `origin/data/catalog-refresh` tiene 3004 cartas, con OP17, OP18 y EB05. No mergearla
      tal cual: añade también 515 fotos de carta (ver `AGENTS.md` §1).
- [ ] Faltan variantes alt-art en la BD (afecta al escáner y a la web).

## 4. Cómo probar en local con dos usuarios

Receta completa en `docs/DIARY.md` (entrada 2026-10-17, "prueba con DOS usuarios"). Resumen:

```bash
# PowerShell, con Docker Desktop abierto ("Engine running")
$env:PATH="$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:PATH"
npx supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,storage-api
python scripts/create_test_users.py        # ana@test.local / ben@test.local
$env:EXPO_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321'
$env:EXPO_PUBLIC_SUPABASE_ANON_KEY='<publishable key de `npx supabase status`>'
cd app; npx expo export --platform web      # servir dist/ con fallback SPA
npx supabase stop                           # al terminar
```

El correo del magic link local llega a Mailpit: http://127.0.0.1:54324.

## 5. Otras ramas relacionadas

- `feature/image-download-throughput` — descarga del pack de imágenes en el móvil
  (ver `docs/IMAGE_DOWNLOAD_THROUGHPUT.md`, solo en esa rama).
- `feature/scanner-embeddings` — spike de embeddings y volcado de recortes del
  escáner; pendiente medir el recorte real del Stage-1 con el móvil.
