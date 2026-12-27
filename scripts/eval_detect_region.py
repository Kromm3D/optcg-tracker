#!/usr/bin/env python3
"""
eval_detect_region.py
---------------------
Segunda ronda del fix de Stage-1 para foils: detectar la carta como REGIÓN en
vez de por su borde.

POR QUÉ: eval_detect_foil.py demostró (sobre fotos reales de SR/alt-art que
fallan en dispositivo) que la receta actual (Canny + approxPolyDP==4) da 0/3, y
que sustituirla por minAreaRect da "3/3" pero es un FALSO POSITIVO: los overlays
mostraron que el quad encontrado era un rectángulo INTERNO (la caja de efecto, o
la zona de arte), no la carta. El borde exterior de estas cartas —marco holo
claro sobre mesa clara— casi no genera gradiente, así que no hay contorno externo
que encontrar.

IDEA: el fondo (mesa) es liso y desaturado; la carta es colorida y con mucha
textura. Segmentando por SATURACIÓN o por DENSIDAD DE BORDES se aísla la carta
entera como blob, y de ahí se saca el rectángulo con minAreaRect.

Este script NO puntúa con un criterio automático débil (área+aspecto acepta
rectángulos erróneos, ya nos engañó). Vuelca OVERLAYS de cada receta para
inspección visual — el criterio es "¿el quad abraza la carta entera?".

Además de las máscaras exploradas, dibuja lo que hace la app hoy («hoy_contorno»)
y la candidata de la rama wip («wip_region», sin normalize ni convexHull).

RESULTADO (ver eval_detect_synthetic.py): la región rescata foils de borde claro
sobre mesa lisa, pero inventa cartas en escenas sin carta. No está en la app.

USO:
    python scripts/eval_detect_region.py --dir fotos/ --out overlays/
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scan_stage1 as s1  # noqa: E402
from scan_stage1 import RES_W, RES_H, CARD_ASPECT, ASPECT_TOL, AREA_MIN_FRACTION, order_corners, quad_area  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

def aspect_of(q):
    w = (np.linalg.norm(q[0] - q[1]) + np.linalg.norm(q[3] - q[2])) / 2
    h = (np.linalg.norm(q[0] - q[3]) + np.linalg.norm(q[1] - q[2])) / 2
    if w == 0 or h == 0:
        return 0.0
    return min(w, h) / max(w, h)


# ---------------------------------------------------------------------------
# Máscaras de REGIÓN candidatas (devuelven binario: 255 = carta)
# ---------------------------------------------------------------------------
def mask_saturation(bgr, gray):
    """La carta está saturada; la mesa no."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    s = hsv[:, :, 1]
    s = cv2.GaussianBlur(s, (9, 9), 0)
    _t, m = cv2.threshold(s, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return m


def mask_edge_density(bgr, gray):
    """La carta tiene mucho detalle (arte); la mesa es lisa.
    Densidad local de bordes -> umbral."""
    e = cv2.Canny(gray, 40, 120)
    dens = cv2.boxFilter(e.astype(np.float32), -1, (25, 25), normalize=True)
    dens = cv2.normalize(dens, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    _t, m = cv2.threshold(dens, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return m


def mask_local_std(bgr, gray):
    """Desviación típica local: textura del arte vs mesa lisa."""
    g = gray.astype(np.float32)
    mean = cv2.boxFilter(g, -1, (21, 21), normalize=True)
    sq = cv2.boxFilter(g * g, -1, (21, 21), normalize=True)
    std = np.sqrt(np.maximum(sq - mean * mean, 0))
    std = cv2.normalize(std, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    _t, m = cv2.threshold(std, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return m


def mask_sat_plus_density(bgr, gray):
    """Unión de saturación y densidad de bordes (se complementan: arte oscuro
    poco saturado pero muy texturado, y viceversa)."""
    a = mask_saturation(bgr, gray)
    b = mask_edge_density(bgr, gray)
    return cv2.bitwise_or(a, b)


MASK_RECIPES = {
    "saturation": mask_saturation,
    "edge_density": mask_edge_density,
    "local_std": mask_local_std,
    "sat_or_density": mask_sat_plus_density,
}


def clean_mask(m, close_k=25, open_k=9):
    """Cierra huecos internos (texto, zonas lisas del arte) y quita motas."""
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE,
                         cv2.getStructuringElement(cv2.MORPH_RECT, (close_k, close_k)))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN,
                         cv2.getStructuringElement(cv2.MORPH_RECT, (open_k, open_k)))
    return m


def quad_from_mask(m):
    """Blob más grande -> convexHull -> minAreaRect -> 4 esquinas."""
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None
    c = max(cnts, key=cv2.contourArea)
    hull = cv2.convexHull(c)
    box = cv2.boxPoints(cv2.minAreaRect(hull))
    return order_corners(box)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    src = Path(args.dir)
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    imgs = sorted([p for p in src.iterdir()
                   if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
                   and not p.name.startswith(("thumb_", "det_", "reg_"))])

    print("=" * 74)
    print(" Stage-1 por REGIÓN (no por borde) — validación VISUAL de overlays")
    print("=" * 74)
    print(f" {len(imgs)} fotos · buffer {RES_W}x{RES_H}\n")
    print(f" {'foto':34} {'receta':16} {'área%':>7} {'aspecto':>8}  plausible")

    frame_area = RES_W * RES_H
    for p in imgs:
        im = cv2.imread(str(p))
        if im is None:
            continue
        small = s1.to_frame(im)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        quads = {"hoy_contorno": s1.detect_edge(small), "wip_region": s1.detect_region(small)}
        for rname, rfn in MASK_RECIPES.items():
            quads[rname] = quad_from_mask(clean_mask(rfn(small, gray)))
        for rname, q in quads.items():
            vis = small.copy()
            if q is None:
                print(f" {p.name[:34]:34} {rname:16} {'-':>7} {'-':>8}  sin blob")
                continue
            a = quad_area(q) / frame_area
            asp = aspect_of(q)
            ok = a >= AREA_MIN_FRACTION and abs(asp - CARD_ASPECT) <= ASPECT_TOL
            cv2.polylines(vis, [q.astype(np.int32)], True, (0, 0, 255), 2)
            cv2.imwrite(str(out / f"reg_{rname}_{p.stem}.png"), vis)
            print(f" {p.name[:34]:34} {rname:16} {a*100:>6.1f}% {asp:>8.3f}  {'sí' if ok else 'NO'}")
        print()

    print(f" [OK] overlays -> {out}")
    print(" NOTA: 'plausible' sólo mira área+aspecto. El criterio REAL es mirar el")
    print("       overlay y ver si el rectángulo abraza la carta entera.")


if __name__ == "__main__":
    main()
