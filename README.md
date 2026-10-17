# One Piece TCG — Card Image Database

Base de datos de imágenes y metadatos de cartas de **One Piece Trading Card Game**,
pensada para alimentar una app comunitaria de escaneo y gestión de colección.

Los datos se obtienen scrapeando el **sitio oficial** de One Piece Card Game
([en.onepiece-cardgame.com/cardlist](https://en.onepiece-cardgame.com/cardlist/)),
recorriendo todas las series (boosters OP, EB, PRB, starter decks ST, promos…).

---

## ¿Qué contiene este repo?

```
.
├── scripts/
│   ├── build_card_database.py   # genera el índice + hashes; NO guarda imágenes de carta
│   └── build_prices.py          # precios de Cardmarket
├── images/
│   └── boxart/<SET>[.<versión>].webp   # solo portadas de set — no arte de carta individual
├── data/
│   ├── index.json                # índice que consume la app (lo genera el script)
│   ├── hashes.json               # hashes perceptuales para el escáner offline
│   ├── meta.json                 # versión del índice, para detectar actualizaciones
│   ├── prices.json               # precios (EUR)
│   └── index.example.json        # ejemplo de la estructura
├── app/                          # la app (ver app/README.md)
├── supabase/                     # backend opcional: cuentas, sync y amigos
├── docs/                         # guías e historial
└── README.md
```

**Este repo ya NO redistribuye el arte de cada carta.** `data/index.json` guarda
`image_source`, la URL oficial de cada imagen; la app la pide directamente al
sitio oficial la primera vez que hace falta y la guarda en su propio
almacenamiento local (nunca en un CDN nuestro). Solo las portadas de set
(`images/boxart/`, arte de portada del set, no de cada carta — ~30 ficheros)
siguen viviendo aquí, porque el sitio oficial las retira en cuanto el set deja
de estar a la venta y serían irrecuperables si no las guardásemos nosotros.

## El índice (`data/index.json`)

Es el corazón del sistema. Mapea cada **código** de carta a todas sus **variantes**
(normal, alt art, parallel...). La app móvil funciona así:

1. La cámara detecta la carta, la endereza y calcula un hash de su ilustración.
2. La app busca el hash más parecido en `hashes.json` y obtiene el código, p.ej. `OP14-033`.
3. Con ese código, `index.json` da **todas las variantes** de la carta.
4. El usuario confirma la que coincide con la carta que tiene en la mano.
5. La app abre el precio de esa versión en Cardmarket (EUR).

Confirmar la variante importa: algunas comparten ilustración y el escáner no
siempre puede distinguirlas, pero el usuario sí, de un vistazo.

## Cómo generar la base de datos

Necesitas Python 3 instalado.

```bash
# 1. Instala las dependencias
pip install requests beautifulsoup4 pillow imagehash

# 2. Genera solo el índice (rápido: metadatos de todas las series)
python scripts/build_card_database.py --index-only

# 3. Índice + hashes perceptuales (descarga cada imagen SOLO en memoria para
#    hashearla, nunca la guarda en el repo)
python scripts/build_card_database.py

# Modo incremental (lo que corre el CI a diario): solo hashea lo que falte
python scripts/build_card_database.py --hashes-only --only-missing
```

El script incluye una pausa entre peticiones para **no sobrecargar el sitio
oficial**. Por favor, no la reduzcas en exceso.

Después de regenerar el índice, cópialo también a la app, que usa su propia copia:

```bash
cp data/index.json app/src/data/index.json
```

## Servir los datos a la app (jsDelivr)

Una vez subido este repo a GitHub, `data/index.json`, `meta.json` y
`hashes.json` (texto, sin copyright) se pueden servir gratis y rápido a través
del CDN de jsDelivr:

```
https://cdn.jsdelivr.net/gh/<TU_USUARIO>/<TU_REPO>@main/data/index.json
```

Las portadas de set (`images/boxart/`) también se sirven así — ver el aviso
legal más abajo. **El arte de cada carta individual NO se sirve desde aquí**:
la app lo pide directamente al sitio oficial.

`raw.githubusercontent.com` también funciona, pero jsDelivr cachea y va mucho
mejor cuando hay muchos usuarios.

---

## ⚠️ Aviso legal / atribución

One Piece y el One Piece Trading Card Game son marcas de **Eiichiro Oda, Bandai,
Shonen Jump y Viz Media**. Este repositorio es un proyecto comunitario sin ánimo
de lucro. Las imágenes de las cartas son propiedad de sus respectivos dueños.

Antes de **distribuir públicamente** imágenes de cartas o datos de precios,
revisa los términos de uso de las fuentes (OPTCG API, Cardmarket, Bandai).
Distribuir contenido con copyright a una comunidad tiene implicaciones distintas
a un uso personal. Esto no es asesoramiento legal; consúltalo si tienes dudas.

Apoya el lanzamiento oficial del juego, el manga y el anime.
