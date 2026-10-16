#!/usr/bin/env python3
"""
eval_real_photos.py — la prueba que de verdad importa: FOTOS REALES de móvil.

Complementa eval_embeddings.py (simulado). Para cada foto de scripts/real-photos/:
  1. detecta la carta (OpenCV: bordes -> cuadrilátero), la endereza a 400x559;
  2. prueba orientación [0, 180] (como producción: orientCardQuad + [0,180]);
  3. busca en la BD de referencia con la huella de producción y con DINOv2-small
     (media de parches, recorte de ilustración — el ganador del spike);
  4. imprime top-3 de cada método.

Detección = SOLO un sustituto en Python para poder probar fuera de la app (no es
cardDetect.ts). Un fallo de detección aquí penaliza a los dos métodos por igual.

Etiquetas: scripts/real-photos/labels.json  {"foto.jpg": "OP01-001", ...}
(código base). Sin etiquetas solo propone candidatos; con ellas calcula aciertos.
También guarda una hoja de contacto de verificación visual en --sheet.

    python scripts/eval_real_photos.py [--sheet ruta.jpg]
"""

import argparse
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image as PILImage, ImageOps, ImageDraw

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

sys.path.insert(0, str(Path(__file__).resolve().parent))
import eval_embeddings as ee  # noqa: E402

ev, bcdb = ee.ev, ee.bcdb
PHOTOS = Path(__file__).resolve().parent / "real-photos"
CARD_W, CARD_H = 400, 559  # aspecto 0.716


def order_quad(pts):
    """TL, TR, BR, BL a partir de 4 puntos."""
    pts = np.array(pts, dtype=np.float32).reshape(4, 2)
    s, d = pts.sum(1), np.diff(pts, axis=1).ravel()
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]], np.float32)


def detect_quad(bgr):
    """Mejor cuadrilátero con aspecto de carta. -> (quad|None, método)."""
    h, w = bgr.shape[:2]
    scale = 1000.0 / max(h, w)
    small = cv2.resize(bgr, (round(w * scale), round(h * scale)))
    sh, sw = small.shape[:2]
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    best, best_score = None, 0.0
    for lo, hi in ((40, 120), (20, 70), (60, 180)):
        edges = cv2.dilate(cv2.Canny(gray, lo, hi), np.ones((3, 3), np.uint8), iterations=2)
        cnts, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for c in cnts:
            area = cv2.contourArea(c)
            if area < 0.05 * sw * sh or area > 0.98 * sw * sh:
                continue
            peri = cv2.arcLength(c, True)
            ap = cv2.approxPolyDP(c, 0.02 * peri, True)
            quad = ap.reshape(-1, 2) if len(ap) == 4 and cv2.isContourConvex(ap) else None
            if quad is None:
                quad = cv2.boxPoints(cv2.minAreaRect(c))
            q = order_quad(quad)
            wd = (np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[3])) / 2
            ht = (np.linalg.norm(q[3] - q[0]) + np.linalg.norm(q[2] - q[1])) / 2
            if min(wd, ht) < 1:
                continue
            asp = min(wd, ht) / max(wd, ht)
            fit = 1.0 - abs(asp - 0.716) / 0.716
            if fit < 0.80:
                continue
            fill = area / max(cv2.contourArea(q.astype(np.float32)), 1.0)
            score = cv2.contourArea(q.astype(np.float32)) * fit * min(fill, 1.0)
            if score > best_score:
                best, best_score = q / scale, score
    return best, "edges" if best is not None else "none"


def rectify(bgr, quad):
    """Endereza a retrato 400x559 (el lado largo del cuadrilátero va vertical)."""
    q = order_quad(quad)
    wd = np.linalg.norm(q[1] - q[0])
    ht = np.linalg.norm(q[3] - q[0])
    if wd > ht:  # carta apaisada: gira el orden de esquinas 90 grados
        q = np.array([q[1], q[2], q[3], q[0]], np.float32)
    dst = np.array([[0, 0], [CARD_W, 0], [CARD_W, CARD_H], [0, CARD_H]], np.float32)
    M = cv2.getPerspectiveTransform(q, dst)
    out = cv2.warpPerspective(bgr, M, (CARD_W, CARD_H))
    return PILImage.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sheet", default="", help="guarda hoja de verificación visual")
    args = ap.parse_args()

    refs = ee.load_refs()
    keys = [k for k, _ in refs]
    paths = [p for _, p in refs]
    bases = np.array([ev.base_of(k) for k in keys])
    print(f"[refs] {len(keys)} variantes")

    emb = ee.Embedder("dino")
    cache = ee.MODELS_DIR / f"cache_real_dino_mean_art_{len(keys)}.npy"
    if cache.exists():
        db = np.load(cache)
    else:
        t0, parts = time.time(), []
        for i in range(0, len(paths), 32):
            imgs = [PILImage.open(p) for p in paths[i:i + 32]]
            parts.append(emb(imgs, "art")["dino_mean"])
        db = np.concatenate(parts)
        np.save(cache, db)
        print(f"[db] dino/art {len(keys)} refs en {time.time() - t0:.0f}s")
    hash_db = np.stack([ev.rehash(PILImage.open(p).convert("RGB")) for p in paths])

    labels = json.loads((PHOTOS / "labels.json").read_text(encoding="utf-8"))

    def identify(card):
        """-> {método: (orden_top3, valores)} probando orientación [0, 180]."""
        best = {}
        for rot in (0, 180):
            c = card if rot == 0 else card.rotate(180)
            hd = ev.hamming_all(ev.rehash(c), hash_db)
            sims = db @ emb([c], "art")["dino_mean"][0]
            for name, score, order, vals in (("hash", -hd.min(), np.argsort(hd)[:3], hd),
                                             ("dino", sims.max(), np.argsort(-sims)[:3], sims)):
                if name not in best or score > best[name][0]:
                    best[name] = (score, order, vals)
        return best

    def fmt(name, order, vals):
        f = (lambda j: f"{keys[j]}({vals[j]:.0f}b)") if name == "hash" else (lambda j: f"{keys[j]}({vals[j]:.2f})")
        return "  ".join(f(j) for j in order)

    files = sorted(p for p in PHOTOS.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))
    tally = {m: {"hash": [0, 0], "dino": [0, 0]} for m in ("manual", "auto")}
    n_lab = 0
    tiles = []
    for f in files:
        meta = labels[f.name]
        lab = meta["base"]
        pil = ImageOps.exif_transpose(PILImage.open(f)).convert("RGB")
        bgr = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
        H, W = bgr.shape[:2]
        crops = {}
        crops["manual"] = rectify(bgr, np.array([[x * W / 100, y * H / 100] for x, y in meta["quad_pct"]], np.float32))
        aq, _ = detect_quad(bgr)
        if aq is not None:
            crops["auto"] = rectify(bgr, aq)
        print(f"\n{f.name[:8]}  verdad={lab or 'FUERA DE LA BD (set nuevo)'}")
        if lab:
            n_lab += 1
        res = {}
        for mode, card in crops.items():
            best = identify(card)
            res[mode] = best
            for name in ("hash", "dino"):
                _, order, vals = best[name]
                print(f"   {mode:6} {name:5} {fmt(name, order, vals)}")
                if lab:
                    tally[mode][name][0] += int(bases[order[0]] == lab)
                    tally[mode][name][1] += int(any(bases[j] == lab for j in order))
        if "auto" not in crops:
            print("   auto   SIN DETECCION")
        if args.sheet:
            card = crops["manual"]
            t = PILImage.new("RGB", (3 * 200, 280), (25, 25, 25))
            t.paste(card.resize((200, 279)), (0, 0))
            for col, name in ((1, "hash"), (2, "dino")):
                j = res["manual"][name][1][0]
                t.paste(PILImage.open(paths[j]).convert("RGB").resize((200, 279)), (col * 200, 0))
            d = ImageDraw.Draw(t)
            d.text((4, 4), f"{f.name[:8]} {lab}", fill=(255, 255, 0))
            d.text((204, 4), f"hash:{keys[res['manual']['hash'][1][0]]}", fill=(255, 255, 0))
            d.text((404, 4), f"dino:{keys[res['manual']['dino'][1][0]]}", fill=(255, 255, 0))
            tiles.append(t)

    if args.sheet and tiles:
        cols = 2
        rws = (len(tiles) + cols - 1) // cols
        sheet = PILImage.new("RGB", (cols * 600, rws * 280), (25, 25, 25))
        for i, t in enumerate(tiles):
            sheet.paste(t, ((i % cols) * 600, (i // cols) * 280))
        sheet.save(args.sheet, quality=88)
        print(f"\n[sheet] {args.sheet}")

    print(f"\n=== ACIERTOS en {n_lab} fotos con carta en la BD (de {len(files)} fotos) ===")
    for mode in ("manual", "auto"):
        for name in ("hash", "dino"):
            a, b = tally[mode][name]
            print(f"  recorte {mode:6} {name:5} top-1 {a}/{n_lab}   top-3 {b}/{n_lab}")


if __name__ == "__main__":
    main()
