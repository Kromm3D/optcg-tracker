// Configuración pequeña que el usuario tiene que ajustar a su entorno.
//
// El CDN de jsDelivr desde el repo público (GITHUB_USER/GITHUB_REPO) sirve
// SOLO box art y datos (data/index.json, meta.json, hashes.json). El arte de
// cada carta nunca pasa por él: viene siempre de `image_source` (sitio
// oficial), con persistencia local a cargo de lib/imageStore.ts — ver
// lib/images.ts. La carpeta images/ tiene que estar commiteada y pusheada
// para que jsDelivr resuelva el box art.

export const GITHUB_USER = 'Kromm3D';
// Repo público que sirve las imágenes (coincide con el remote `origin`).
export const GITHUB_REPO = 'optcg-tracker';
export const GITHUB_BRANCH = 'main';

/**
 * Dónde vive el build web. Es la base de los enlaces compartibles al binder
 * público (`/u/:username`, ver lib/publicBinder.ts) y uno de los `prefixes`
 * del deep linking en App.tsx.
 *
 * **PLACEHOLDER — todavía no hay nada desplegado en este dominio.** Hasta que
 * lo haya, los enlaces que genere "Compartir mi binder" no abrirán nada.
 * Cambiar aquí (un solo sitio) al desplegar.
 */
export const PUBLIC_WEB_BASE = 'https://horohoro.tcg';

/**
 * Reservado para servir imágenes locales en web (app/public/images). Desactivado:
 * la estrategia actual es el CDN. Ver notas en lib/images.ts.
 */
export const USE_LOCAL_IMAGES = false;

/**
 * Estrategia de CDN, ahora limitada a box art y datos (el arte de cada carta
 * ya no la usa, ver nota arriba y lib/images.ts):
 *   true  → box art/datos vía jsDelivr CDN (.jpg comprimido del repo).
 *   false → sin CDN; box art cae a su propio fallback, datos se sirven solo
 *           del bundle local.
 *
 * Requisito para true: la carpeta images/ tiene que estar commiteada en el repo
 * público. jsDelivr rechaza repos enormes con 403; si el repo de imágenes supera
 * el límite (~50 MB), usa un repo de imágenes aparte o GitHub Releases y ajusta
 * IMAGE_BASE_URL en consecuencia.
 */
export const CDN_AVAILABLE = true;

/** Base URL del CDN para servir el box art del repo. */
export const IMAGE_BASE_URL =
  `https://cdn.jsdelivr.net/gh/${GITHUB_USER}/${GITHUB_REPO}@${GITHUB_BRANCH}`;

/**
 * Base URL del CDN para data/meta.json, data/index.json y data/hashes.json.
 * Permite comprobar si hay un set nuevo sin esperar a una actualización de la
 * app (ver lib/remoteIndex.ts). jsDelivr cachea contenido por branch durante
 * un rato; un set recién publicado puede tardar hasta ~24h en propagarse aquí.
 */
export const DATA_BASE_URL = `${IMAGE_BASE_URL}/data`;

/**
 * Arte de carta SOLO para la versión web (decisión de Eloi, 2026-10-04, que
 * revierte "nunca desde infraestructura nuestra" — ver AGENTS.md). El sitio
 * oficial manda CORP same-site, así que el navegador no puede enlazarlo; la web
 * sirve una copia mediana (~400 px) desde un bucket de Cloudflare R2, generada
 * con scripts/build_web_images.py. La app móvil NO la usa: sigue pidiendo a
 * `image_source`.
 *
 * WEB_IMAGES_BASE_URL: URL pública del bucket, sin barra final. Vacía hasta que
 *   exista el bucket → la web muestra marcadores en vez de arte.
 * WEB_IMAGES_ENABLED: interruptor de emergencia. `false` apaga TODO el arte de
 *   carta en web con un redeploy (p. ej. si llega una petición de retirada).
 */
export const WEB_IMAGES_BASE_URL = '';
export const WEB_IMAGES_ENABLED = true;

/**
 * SOLO desarrollo: true guarda en el móvil cada recorte rectificado del escáner
 * (+ lo que identificó) en Paths.document/scan-debug/, para sacarlos con adb y
 * medir el encuadre real del Stage-1. Ver lib/scanDebug.ts. Apagado por defecto;
 * se activa al compilar con `EXPO_PUBLIC_SCAN_DEBUG=1` (sin editar código).
 */
export const SCAN_DEBUG_DUMP = process.env.EXPO_PUBLIC_SCAN_DEBUG === '1';

/** URL base de la búsqueda de Cardmarket para One Piece TCG. */
export const CARDMARKET_BASE = 'https://www.cardmarket.com/en/OnePiece/Products/Search';

// ─── Supabase (cuentas + sync en la nube + amigos) ──────────────────────────
//
// El backend es OPCIONAL: la app funciona 100% offline sin cuenta. Al iniciar
// sesión, la colección/decks/wishlists se respaldan y sincronizan entre
// dispositivos (ver lib/sync.ts), y se habilita el sistema de amigos.
//
// Estos dos valores son PÚBLICOS y seguros de incluir en el bundle: la `anon
// key` es una JWT anónima cuyo acceso está limitado por las políticas RLS del
// proyecto (ver supabase/migrations/0001_init.sql). NUNCA pongas aquí la
// `service_role` key ni el Personal Access Token (`sbp_…`) — esos dan acceso
// total y solo se usan en local/CI para aprovisionar el proyecto.
//
// Se leen de variables de entorno EXPO_PUBLIC_* (ver `.env.example`) — Expo las
// inlinea en el bundle en build time, igual que si estuvieran hardcodeadas, pero
// así cada entorno (dev/CI/EAS) puede apuntar a su propio proyecto sin tocar
// código. El fallback son las credenciales del proyecto actual, para que la app
// siga funcionando sin configurar nada extra.
//
// Rellena estos valores desde el dashboard de Supabase:
//   Project Settings → API → Project URL  y  Project API keys → anon public.
// Para pruebas contra el Supabase LOCAL (`npx supabase start`, ver
// supabase/config.toml) basta con exportar EXPO_PUBLIC_SUPABASE_URL y
// EXPO_PUBLIC_SUPABASE_ANON_KEY al compilar. Sin ellas, producción.
export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://hphdhozwuvbhduqrwdxn.supabase.co';
export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_09JAOzY-z5arPdqSspfdgg_UOpKb8BI';

// ─── Premium ────────────────────────────────────────────────────────────────
//
// Todavía no hay tienda (RevenueCat / Google Play), así que premium NO puede
// capar nada. Con `false`, lib/entitlements.ts da todo por concedido y sin
// topes, y la interfaz de compra, candados, insignias y la entrada a la
// pantalla Premium quedan ocultas. No poner a `true` sin una tienda que venda.
export const PREMIUM_ENABLED: boolean = false;

/** true cuando hay credenciales configuradas; gatea toda la UI de cuenta/sync. */
export const SUPABASE_ENABLED = SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;
