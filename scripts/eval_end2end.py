#!/usr/bin/env python3
"""
eval_end2end.py
---------------
Pipeline COMPLETO offline sobre fotos reales: detección por región → rectificado
→ hash → match contra data/hashes.json. Responde a "¿la carta que sale es la
correcta?", que es lo único que importa al usuario.

POR QUÉ: tras arreglar la segmentación, el dispositivo YA detecta los foils pero
"se inventa cartas" (añade la equivocada). Dos sospechas, y este script las separa:
  (a) el quad de región queda METIDO respecto al borde real (el blob de textura
      cubre el ARTE, no el margen liso de la carta) → encuadre desviado → hash
      de la zona equivocada. eval_scanner.py ya midió que un 8 % de error de
      encuadre hunde el acierto al 39 %.
  (b) el umbral de aceptación (AHASH_MAX_DISTANCE = 235) es tan flojo que un
      recorte malo casa igualmente con algo, en vez de rechazarse.

USO:
    python scripts/eval_end2end.py --dir fotos/ [--grow 0.06]

--grow expande el rect detectado un % por lado, para probar la hipótesis (a).
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image as PILImage

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_card_database as bcdb  # noqa: E402
import eval_scanner as ev           # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RES_W, RES_H = 480, 640
RECT_W, RECT_H = 350, 490
CARD_ASPECT = 63 / 88
ASPECT_TOL = 0.18
AREA_MIN_FRACTION = 0.04
# Debe coincidir con cardMatch.ts
AHASH_MAX_DISTANCE = 235
HASH_BITS = 768


def order(pts):
    p = np.array(pts, dtype=np.float32).reshape(-1, 2)
    s = p.sum(1); d = p[:, 1] - p[:, 0]
    return np.float32([p[np.argmin(s)], p[np.argmin(d)], p[np.argmax(s)], p[np.argmax(d)]])


def quad_area(q):
    x, y = q[:, 0], q[:, 1]
    return 0.5 * abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def detect_region(small, grow=0.0):
    """Réplica de detectCardRegionQuad (ya SIN normalize, SIN convexHull)."""
    g = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    e = cv2.Canny(g, 40, 120)
    d = cv2.boxFilter(e, -1, (25, 25), normalize=True)
    _t, m = cv2.threshold(d, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (25, 25)))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)))
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    frame_area = RES_W * RES_H
    best, ba = None, 0.0
    for c in cnts:
        (cx, cy), (rw, rh), ang = cv2.minAreaRect(c)
        if rw <= 0 or rh <= 0:
            continue
        if grow:
            rw *= (1 + 2 * grow); rh *= (1 + 2 * grow)
        q = order(cv2.boxPoints(((cx, cy), (rw, rh), ang)))
        a = quad_area(q)
        w = (np.linalg.norm(q[0] - q[1]) + np.linalg.norm(q[3] - q[2])) / 2
        h = (np.linalg.norm(q[0] - q[3]) + np.linalg.norm(q[1] - q[2])) / 2
        if w == 0 or h == 0:
            continue
        asp = min(w, h) / max(w, h)
        if a > ba and a >= AREA_MIN_FRACTION * frame_area and abs(asp - CARD_ASPECT) <= ASPECT_TOL:
            best, ba = q, a
    return best


def orient(q):
    """Espejo de orientCardQuad: lado corto = ancho del lienzo."""
    w = (np.linalg.norm(q[0] - q[1]) + np.linalg.norm(q[3] - q[2])) / 2
    h = (np.linalg.norm(q[0] - q[3]) + np.linalg.norm(q[1] - q[2])) / 2
    return np.float32([q[1], q[2], q[3], q[0]]) if w > h else q


def rectify(small, q):
    dst = np.float32([[0, 0], [RECT_W, 0], [RECT_W, RECT_H], [0, RECT_H]])
    M = cv2.getPerspectiveTransform(orient(q).astype(np.float32), dst)
    out = cv2.warpPerspective(small, M, (RECT_W, RECT_H), flags=cv2.INTER_LINEAR)
    return PILImage.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--grow", type=float, default=0.0,
                    help="Expandir el rect detectado un % por lado (prueba hipótesis a).")
    ap.add_argument("--dump", default="", help="Volcar los recortes rectificados aquí.")
    args = ap.parse_args()

    keys, db_bits, _ = ev.load_hash_db()
    keys_bases = [ev.base_of(k) for k in keys]
    index = bcdb.load_index()

    def name_of(code):
        return (index.get(code) or {}).get("name", "?")

    src = Path(args.dir)
    imgs = sorted([p for p in src.iterdir()
                   if p.suffix.lower() in (".jpg", ".jpeg", ".png")
                   and not p.name.startswith(("thumb_", "t_", "det_", "reg_"))])

    print("=" * 88)
    print(f" PIPELINE COMPLETO offline · grow={args.grow:.0%} · floor={AHASH_MAX_DISTANCE} bits")
    print("=" * 88)
    print(f" {'foto':26} {'detecta':>8}  {'top match':>14} {'dist':>6} {'score':>6}  {'¿acepta?':>9}  nombre")

    if args.dump:
        Path(args.dump).mkdir(parents=True, exist_ok=True)

    for p in imgs:
        im = cv2.imread(str(p))
        if im is None:
            continue
        small = cv2.resize(im, (RES_W, RES_H), interpolation=cv2.INTER_AREA)
        q = detect_region(small, args.grow)
        if q is None:
            print(f" {p.name[:26]:26} {'NO':>8}")
            continue
        crop = rectify(small, q)
        if args.dump:
            crop.save(Path(args.dump) / f"crop_{p.stem}.png")
        # matchTopK: mejor sobre 0°/180°
        qs = np.stack([ev.rehash(crop), ev.rehash(crop.rotate(180, expand=True))], axis=0)
        d = ev.hamming_all_multi(qs, db_bits)
        i = int(d.argmin())
        dist = int(d[i]); score = 1 - dist / HASH_BITS
        accepted = dist <= AHASH_MAX_DISTANCE
        print(f" {p.name[:26]:26} {'sí':>8}  {keys[i]:>14} {dist:>6} {score:>6.3f}"
              f"  {'AÑADE':>9}  {name_of(keys_bases[i])}" if accepted else
              f" {p.name[:26]:26} {'sí':>8}  {keys[i]:>14} {dist:>6} {score:>6.3f}"
              f"  {'rechaza':>9}  {name_of(keys_bases[i])}")


if __name__ == "__main__":
    main()
