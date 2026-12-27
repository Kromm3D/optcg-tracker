#!/usr/bin/env python3
"""
build_web_images.py — genera las imágenes MEDIANAS que sirve la versión web.

Por qué existe: el sitio oficial manda `Cross-Origin-Resource-Policy: same-site`,
así que un navegador no puede enlazar su arte directamente (la app móvil sí, no
aplica CORP). La web necesita su propia copia. Decisión de Eloi (2026-10-04):
copia mediana (~400 px de ancho), servida desde un bucket de Cloudflare R2 —
NUNCA se commitea al repo. Interruptor de emergencia: WEB_IMAGES_ENABLED en
app/src/config.ts. Ver AGENTS.md.

Uso (desde la raíz del repo):
    python scripts/build_web_images.py              # genera lo que falta
    python scripts/build_web_images.py --limit 5    # prueba rápida
    python scripts/build_web_images.py --force      # regenera todo

Salida: web-images/<SET>/<fichero>.webp  (misma ruta que `image_local` del
índice, para que la app solo tenga que anteponer la URL base del bucket).
Después subes la carpeta al bucket a mano (panel de Cloudflare o rclone); este
script no sube nada ni necesita claves.
"""

import argparse
import io
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_card_database as db  # noqa: E402

PILImage = db.PILImage

OUT_DIR = db.ROOT / "web-images"
WEB_MAX_WIDTH = 400
WEB_WEBP_QUALITY = 78
WORKERS = 6


def rel_path(image_local):
    """`image_local` sin el prefijo `images/` opcional: `<SET>/<fichero>.webp`."""
    p = (image_local or "").replace("\\", "/").lstrip("/")
    return p[len("images/"):] if p.startswith("images/") else p


def one(session, url, dest):
    """Descarga en memoria, reduce y escribe `dest` (atómico). -> (ok, error)."""
    try:
        r = session.get(url, timeout=db.HTTP_TIMEOUT)
        if not (r.ok and r.content):
            return False, f"HTTP {r.status_code}"
        img = db.to_webp_ready(PILImage.open(io.BytesIO(r.content)))
        img = db.resize_if_needed(img, WEB_MAX_WIDTH)
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(".webp.tmp")
        img.save(tmp, "WEBP", quality=WEB_WEBP_QUALITY, method=6)
        tmp.replace(dest)
        return True, None
    except Exception as e:  # noqa: BLE001 — una carta mala no debe parar el lote
        return False, str(e)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--limit", type=int, default=0, help="procesa solo N imágenes (prueba)")
    ap.add_argument("--force", action="store_true", help="regenera aunque ya exista")
    args = ap.parse_args()

    index = db.load_index()
    tasks = []
    for code, entry in index.items():
        for v in entry.get("variants", []):
            rel, url = rel_path(v.get("image_local")), v.get("image_source")
            if not rel or not url:
                continue
            dest = OUT_DIR / rel
            if dest.exists() and not args.force:
                continue
            tasks.append((f"{code}{v['suffix']}", url, dest))
    if args.limit:
        tasks = tasks[: args.limit]

    print(f"[web-images] {len(tasks)} por generar en {OUT_DIR}")
    if not tasks:
        return

    session = db.make_session()
    done = failed = 0
    started = time.time()
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futs = {pool.submit(one, session, url, dest): key for key, url, dest in tasks}
        for fut in as_completed(futs):
            ok, err = fut.result()
            if ok:
                done += 1
            else:
                failed += 1
                print(f"    [!] {futs[fut]}: {err}")
            if (done + failed) % 200 == 0:
                print(f"    {done + failed}/{len(tasks)}  ({time.time() - started:.0f}s)")

    size_mb = sum(f.stat().st_size for f in OUT_DIR.rglob("*.webp")) / 1e6
    print(f"[OK] {done} generadas, {failed} fallidas. Carpeta total: {size_mb:.0f} MB")


if __name__ == "__main__":
    main()
