#!/usr/bin/env python3
"""
eval_end2end.py
---------------
Pipeline COMPLETO offline sobre fotos reales: detección por región → rectificado
→ hash → match contra data/hashes.json. Responde a "¿la carta que sale es la
correcta?", que es lo único que importa al usuario.

POR QUÉ: con la segmentación por región el dispositivo detectaba los foils pero
"se inventaba cartas". Este script separa dónde falla: (a) quad desviado respecto
al borde real (B-14: un 8 % de error de encuadre hunde el acierto) o (b) un
suelo de aceptación (235 bits) que deja casar un recorte malo con cualquier cosa.

Las fotos (personales) no están en el repo.

USO:
    python scripts/eval_end2end.py --dir fotos/ [--mode hoy|region|respaldo]
                                   [--grow 0.06] [--dump recortes/]

--mode hoy       lo que hace la app (contorno)
--mode region    solo segmentación por región (experimental, no está en la app)
--mode respaldo  contorno y, si no hay nada, región (por defecto)
--grow           expande el quad un % por lado, para probar la hipótesis (a)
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
import scan_stage1 as s1          # noqa: E402

# Deben coincidir con cardMatch.ts y scanVote.ts
AHASH_MAX_DISTANCE = 235
MIN_CONFIDENT_SCORE = 0.8
HASH_BITS = 768

DETECTORS = {"hoy": s1.detect_edge, "region": s1.detect_region, "respaldo": s1.detect_fallback}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--mode", choices=list(DETECTORS), default="respaldo")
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
    print(f" PIPELINE COMPLETO offline · modo={args.mode} · grow={args.grow:.0%} · floor={AHASH_MAX_DISTANCE} bits")
    print("=" * 88)
    print(f" {'foto':26} {'detecta':>8}  {'top match':>14} {'dist':>6} {'score':>6}  {'¿acepta?':>9}  nombre")

    if args.dump:
        Path(args.dump).mkdir(parents=True, exist_ok=True)

    for p in imgs:
        im = cv2.imread(str(p))
        if im is None:
            continue
        small = s1.to_frame(im)
        q = DETECTORS[args.mode](small)
        if q is not None and args.grow:
            c = q.mean(axis=0)
            q = np.float32(c + (q - c) * (1 + 2 * args.grow))
        if q is None:
            print(f" {p.name[:26]:26} {'NO':>8}")
            continue
        crop = PILImage.fromarray(cv2.cvtColor(s1.rectify(small, q), cv2.COLOR_BGR2RGB))
        if args.dump:
            crop.save(Path(args.dump) / f"crop_{p.stem}.png")
        # matchTopK: mejor sobre 0°/180°
        qs = np.stack([ev.rehash(crop), ev.rehash(crop.rotate(180, expand=True))], axis=0)
        d = ev.hamming_all_multi(qs, db_bits)
        i = int(d.argmin())
        dist = int(d[i]); score = 1 - dist / HASH_BITS
        if dist > AHASH_MAX_DISTANCE:
            verdict = "rechaza"
        elif score < MIN_CONFIDENT_SCORE:
            verdict = "pregunta"
        else:
            verdict = "acepta"
        print(f" {p.name[:26]:26} {'sí':>8}  {keys[i]:>14} {dist:>6} {score:>6.3f}"
              f"  {verdict:>9}  {name_of(keys_bases[i])}")


if __name__ == "__main__":
    main()
