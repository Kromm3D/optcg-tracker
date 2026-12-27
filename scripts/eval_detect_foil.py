#!/usr/bin/env python3
"""
eval_detect_foil.py
-------------------
Banco de pruebas de RECETAS DE DETECCIÓN (Stage-1) sobre FOTOS REALES de cartas.

POR QUÉ: en dispositivo se midió que las cartas normales se detectan de forma
sostenida (~2.5 s) pero muchas SR/alt-art holográficas NO se detectan en absoluto
al sostenerlas quietas: el marco con patrón rompe el contorno exterior, así que
`approxPolyDP` casi nunca devuelve los 4 vértices exactos que exige el detector.
Ajustar umbrales de estabilidad no arregla eso (ya probado y descartado).

Este script prueba varias recetas alternativas sobre fotos REALES (no sintéticas
— un simulador propio ya demostró ser poco fiable y se descartó) y mide cuál
encuentra un cuadrilátero de carta válido de forma consistente.

Las fotos originales (móvil de Eloi) NO están en el repo: son personales. Para
medir sin ellas, ver eval_detect_synthetic.py.

AVISO: «0/3 → 3/3» con minAreaRect era un falso positivo (rectángulos internos).
El criterio de abajo (área + aspecto) no basta: mirar siempre los overlays.

USO:
    # 1) Deja fotos de cartas en un directorio (jpg/png), idealmente:
    #    foils que fallan, un foil que sí va (Yamato), y alguna normal.
    python scripts/eval_detect_foil.py --dir path/a/fotos
    python scripts/eval_detect_foil.py --dir path/a/fotos --debug out/   # vuelca overlays

Criterio de éxito = el MISMO que app/src/lib/cardDetect.ts (isCardQuad):
área ≥ 4 % del frame y aspecto ≈ 0.716 ± 0.18, sobre el buffer reescalado 480×640.
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scan_stage1 as s1  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

from scan_stage1 import RES_W, RES_H, order_corners, quad_area, is_card_quad  # noqa: E402


# ---------------------------------------------------------------------------
# Recetas de detección. Cada una recibe el gris (ya suavizado) y devuelve el
# mapa binario de bordes/máscara del que extraer contornos.
# ---------------------------------------------------------------------------
def edges_canny(gray, lo=60, hi=180):
    return cv2.Canny(gray, lo, hi)

def edges_canny_low(gray):
    return cv2.Canny(gray, 25, 80)

def edges_canny_close(gray, k=5, lo=60, hi=180):
    """Cierre morfológico: puentea el borde holográfico ROTO."""
    e = cv2.Canny(gray, lo, hi)
    ker = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    return cv2.morphologyEx(e, cv2.MORPH_CLOSE, ker)

def edges_canny_close_big(gray):
    return edges_canny_close(gray, k=9)

def edges_canny_low_close(gray):
    return edges_canny_close(gray, k=7, lo=25, hi=80)

def edges_otsu(gray):
    _t, th = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return th

def edges_adaptive(gray):
    return cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                 cv2.THRESH_BINARY_INV, 31, 5)

EDGE_RECIPES = {
    "canny (actual)":      edges_canny,
    "canny_low":           edges_canny_low,
    "canny+close5":        edges_canny_close,
    "canny+close9":        edges_canny_close_big,
    "canny_low+close7":    edges_canny_low_close,
    "otsu":                edges_otsu,
    "adaptive":            edges_adaptive,
}


# ---------------------------------------------------------------------------
# Extractores de quad a partir de los contornos
# ---------------------------------------------------------------------------
def quad_approx4(cnt):
    """Lo que hace HOY cardDetect: exige exactamente 4 vértices."""
    peri = cv2.arcLength(cnt, True)
    if peri <= 0:
        return None
    ap = cv2.approxPolyDP(cnt, 0.02 * peri, True)
    return order_corners(ap) if len(ap) == 4 else None

def quad_minarearect(cnt):
    """minAreaRect: SIEMPRE da 4 puntos, tolera contornos rotos/ruidosos.
    fast-opencv expone minAreaRect, así que es portable al worklet."""
    rect = cv2.minAreaRect(cnt)
    box = cv2.boxPoints(rect)
    return order_corners(box)

def quad_hull_minarearect(cnt):
    """Envolvente convexa antes del minAreaRect: absorbe muescas del borde."""
    hull = cv2.convexHull(cnt)
    rect = cv2.minAreaRect(hull)
    return order_corners(cv2.boxPoints(rect))

QUAD_RECIPES = {
    "approx4 (actual)": quad_approx4,
    "minAreaRect":      quad_minarearect,
    "hull+minAreaRect": quad_hull_minarearect,
}


def detect(img_bgr, edge_fn, quad_fn):
    """Réplica del pipeline de detectCardQuad con receta parametrizable."""
    small = s1.to_frame(img_bgr)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    binmap = edge_fn(gray)
    cnts, _ = cv2.findContours(binmap, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best, best_area = None, 0.0
    for c in cnts:
        q = quad_fn(c)
        if q is None:
            continue
        a = quad_area(q)
        if a > best_area and is_card_quad(q):
            best, best_area = q, a
    return best, small


def main():
    ap = argparse.ArgumentParser(description="Prueba recetas de detección Stage-1 sobre fotos reales.")
    ap.add_argument("--dir", required=True, help="Directorio con fotos de cartas.")
    ap.add_argument("--debug", default="", help="Directorio donde volcar overlays de la mejor receta.")
    args = ap.parse_args()

    src = Path(args.dir)
    imgs = sorted([p for p in src.iterdir()
                   if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")])
    if not imgs:
        print(f"[!] No hay imágenes en {src}")
        sys.exit(1)

    print("=" * 78)
    print(" RECETAS DE DETECCIÓN Stage-1 sobre fotos reales")
    print("=" * 78)
    print(f" {len(imgs)} imágenes · buffer {RES_W}x{RES_H} · criterio = isCardQuad de cardDetect.ts\n")

    results = {}
    for ename, efn in EDGE_RECIPES.items():
        for qname, qfn in QUAD_RECIPES.items():
            hits, per_img = 0, []
            for p in imgs:
                im = cv2.imread(str(p))
                if im is None:
                    continue
                q, _ = detect(im, efn, qfn)
                ok = q is not None
                hits += int(ok)
                per_img.append((p.name, ok))
            results[(ename, qname)] = (hits, len(imgs), per_img)

    # Tabla: filas = receta de bordes, columnas = extractor de quad
    print(f" {'bordes':20} " + " ".join(f"{q:>18}" for q in QUAD_RECIPES))
    for ename in EDGE_RECIPES:
        row = f" {ename:20} "
        for qname in QUAD_RECIPES:
            h, n, _ = results[(ename, qname)]
            row += f"{h}/{n}".rjust(19)
        print(row)

    # Mejor combinación
    best_key = max(results, key=lambda k: results[k][0])
    bh, bn, bper = results[best_key]
    print(f"\n MEJOR: {best_key[0]}  +  {best_key[1]}   →  {bh}/{bn}")
    print(" detalle por imagen:")
    for name, ok in bper:
        print(f"   {'OK ' if ok else 'FALLA'}  {name}")

    # Comparación con lo que hay hoy
    cur = results[("canny (actual)", "approx4 (actual)")]
    print(f"\n ACTUAL (canny + approx4): {cur[0]}/{cur[1]}")
    for name, ok in cur[2]:
        print(f"   {'OK ' if ok else 'FALLA'}  {name}")

    if args.debug:
        out = Path(args.debug); out.mkdir(parents=True, exist_ok=True)
        efn = EDGE_RECIPES[best_key[0]]; qfn = QUAD_RECIPES[best_key[1]]
        for p in imgs:
            im = cv2.imread(str(p))
            if im is None:
                continue
            q, small = detect(im, efn, qfn)
            vis = small.copy()
            if q is not None:
                cv2.polylines(vis, [q.astype(np.int32)], True, (0, 0, 255), 2)
            cv2.imwrite(str(out / f"det_{p.stem}.png"), vis)
        print(f"\n [OK] overlays de la mejor receta -> {out}")


if __name__ == "__main__":
    main()
