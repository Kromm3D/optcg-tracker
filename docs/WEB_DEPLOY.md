# Desplegar la web de HoroHoro.tcg (Cloudflare Pages + Supabase)

Hecho por Claude el 2026-10-04. Lo que **tú** tienes que hacer a mano; el código ya está en `main` **local**. Súbelo a GitHub antes de conectar Cloudflare Pages: el `main` público todavía no lo tiene (2026-12-25).

## 1. Imágenes de carta (R2)
1. Desde la raíz del repo: `python scripts/build_web_images.py` (≈4700 descargas, ~230 MB en `web-images/`, ignorada por git).
2. Cloudflare → R2 → crear bucket (p. ej. `horohoro-cards`). Sube el contenido de `web-images/` conservando carpetas (`OP01/OP01-001.webp`…). Con rclone o arrastrando en el panel.
3. Dale un **dominio público propio** (R2 → Settings → Custom Domains, p. ej. `img.tudominio.com`). `r2.dev` está limitado y no sirve para producción.
4. Cloudflare → Security → WAF → regla: bloquear peticiones a `img.tudominio.com` cuyo `Referer` no sea tu dominio (y no esté vacío). Es el anti-hotlink.
5. Pon esa URL (sin barra final) en `WEB_IMAGES_BASE_URL` de `app/src/config.ts`.
6. **Interruptor de emergencia:** `WEB_IMAGES_ENABLED = false` + redeploy apaga todo el arte en web.

## 2. Cloudflare Pages
- Conecta el repo de GitHub (o subida directa de `app/dist`).
- Root directory: `app` · Build command: `npm install && npm run build:web` · Output directory: `dist`.
- Variable de entorno `NODE_VERSION` = la que uses en local (≥ 20).
- El fallback SPA (que `/Tabs/Home` funcione al recargar) es automático **si no existe un `404.html`**. No lo añadas.
- Las cabeceras de seguridad salen de `app/public/_headers`. **Incluye CSP** desde el 2026-10-17: si añades otro servicio externo, ponlo en `connect-src`.
- Dominio propio → Pages → Custom domains. Cuando lo tengas, cambia `PUBLIC_WEB_BASE` en `config.ts` (lo usan los enlaces compartidos desde el móvil; en web se usa el dominio de la propia página).

## 3. Supabase (panel del proyecto, Frankfurt)
- **Authentication → URL Configuration:** *Site URL* = `https://tudominio.com`. *Redirect URLs*: añade `https://tudominio.com/**` y, para probar en local, `http://localhost:8081/**` (y `http://localhost:8399/**`). Sin esto el magic link vuelve a una URL rechazada.
- **Authentication → Providers → Email:** activado (ya lo está para el login con contraseña). El template "Magic Link" viene por defecto.
- **Magic link solo para cuentas existentes** (`shouldCreateUser: false`). El alta sigue siendo correo+contraseña+usuario en el formulario, porque el trigger `handle_new_user` necesita el username.
- **Límite de correos:** el SMTP integrado de Supabase manda muy pocos correos por hora. Para un lanzamiento público configura un SMTP propio (Authentication → SMTP Settings).
- **CORS:** la API de Supabase acepta cualquier origen por defecto; no hay lista que tocar.
- **Claves:** la `publishable`/anon key de `config.ts` es pública por diseño. Lo que protege los datos es RLS (ya lo está, ver migraciones); nunca pongas la `service_role` en el cliente.
- **Riesgo (no resuelto):** el plan gratis **se pausa por inactividad** (DNS NXDOMAIN). Una web pública con poco tráfico dejaría de tener login/sync/amigos hasta que lo reactives.

## 4. Antes de anunciarlo
Repasa la checklist de seguridad pre-lanzamiento de tu `CLAUDE.md` global (en especial: RLS, rate limiting del login, `npm audit`, CSP).
