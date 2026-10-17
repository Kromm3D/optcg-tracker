# HoroHoro.tcg — App

App para gestionar tu colección de One Piece TCG: cartas, mazos, wishlists, precios
y escaneo con la cámara. Hecha con **Expo 56 / React Native 0.85** y TypeScript.
Funciona sin conexión y sin cuenta; con cuenta añade sync y amigos.

## Arranque

Necesitas Node.js 20 o superior.

```bash
cd app
npm install
npm start            # QR para Expo Go o build de desarrollo
npm run android      # build nativo: necesario para el escáner
npm run web          # versión web (el primer render tarda ~40 s)
npm run typecheck    # comprobación antes de dar algo por terminado
```

## Qué necesita build nativo

En **Expo Go** no están el detector de cartas ni compartir como imagen. La app
sigue funcionando y ofrece alternativas. En **web** no se ofrece el escáner.

## Configuración (`src/config.ts`)

Viene lista para usar. Lo que quizá quieras tocar:

| Valor | Para qué sirve |
|---|---|
| `GITHUB_USER`, `GITHUB_REPO`, `GITHUB_BRANCH` | Repo público del que salen datos y portadas de set |
| `PUBLIC_WEB_BASE` | Dominio de la web. **Provisional**, aún no hay nada publicado |
| `WEB_IMAGES_BASE_URL` | Imágenes de carta para la web. Vacío = marcadores |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Variables de entorno para usar un Supabase local |

En móvil, la imagen de cada carta se pide al sitio oficial y se guarda en el
dispositivo. No pasa por nuestro CDN.

## Estructura

```
app/
├── index.js            # entrada: lee el tema guardado y carga App
├── App.tsx             # navegación y barra de pestañas
├── public/_headers     # cabeceras de seguridad de la web
├── android/            # proyecto nativo
└── src/
    ├── config.ts       # configuración
    ├── navigation.ts   # tipos de las rutas
    ├── theme.ts        # colores y fuentes
    ├── types.ts        # modelo de datos
    ├── data/           # copia local de índice, hashes y precios
    ├── i18n/           # textos en inglés y español
    ├── lib/            # lógica: colección, mazos, escáner, sync…
    ├── components/
    └── screens/
```

## Más información

- `../AGENTS.md`: estado actual, bugs abiertos y pendientes.
- `../CLAUDE.md`: convenciones del código.
- `../docs/WEB_DEPLOY.md`: cómo publicar la web.
