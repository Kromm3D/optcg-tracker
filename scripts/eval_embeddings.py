#!/usr/bin/env python3
"""
eval_embeddings.py — ¿gana un embedding a la huella (rgb_average_hash) actual?

PROTOTIPO OFFLINE (spike). No toca la app. Compara, bajo las MISMAS
degradaciones simuladas de eval_scanner.py, el top-1 por código base de:
  * hash   — rgb_average_hash de producción (línea base)
  * dino   — DINOv2-small (CLS token y media de parches)
  * clip   — CLIP ViT-B/32 (image_embeds)
con dos recortes de entrada: la carta entera ("full") o solo la ilustración
("art", mismo ART_CROP que el hash).

LIMITACIÓN: todas las queries salen de la propia imagen de referencia
degradada. Es el mismo sesgo que ya nos engañó con B-14 (ver AGENTS.md): sirve
para COMPARAR descriptores entre sí, no para predecir la precisión en el móvil.

Requisitos: imágenes de referencia en web-images/ (scripts/build_web_images.py)
y modelos en scripts/models/ (ver README del spike en AGENTS.md). Solo usa
numpy + pillow + onnxruntime (sin torch).

    python scripts/eval_embeddings.py --sample 200
"""

import argparse
import random
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image as PILImage

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

sys.path.insert(0, str(Path(__file__).resolve().parent))
import eval_scanner as ev  # noqa: E402

bcdb = ev.bcdb
ROOT = ev.ROOT
WEB_DIR = ROOT / "web-images"
MODELS_DIR = Path(__file__).resolve().parent / "models"
SIZE = 224

MODELS = {
    "dino": dict(file="dinov2_small_q.onnx",
                 mean=(0.485, 0.456, 0.406), std=(0.229, 0.224, 0.225)),
    "clip": dict(file="clip_b32_vision_q.onnx",
                 mean=(0.48145466, 0.4578275, 0.40821073),
                 std=(0.26862954, 0.26130258, 0.27577711)),
}
CROPS = ("full", "art")

# Rotaciones fuera: el escáner real ya orienta la carta (orientCardQuad) y los
# embeddings no son invariantes a rotación por diseño.
DEGS = [(n, f) for n, f in ev.SINGLE_DEGRADATIONS if not n.startswith("rot")]
DEGS = list(dict(DEGS).items())  # quita duplicados de nombre
DEGS += [
    ("crop4+PHOTO_REAL", lambda im: ev.deg_photo_real(ev.deg_crop_jitter(im))),
    ("crop8+PHOTO_REAL", lambda im: ev.deg_photo_real(ev.deg_crop_jitter8(im))),
]


def rel_path(image_local: str) -> str:
    p = (image_local or "").replace("\\", "/").lstrip("/")
    return p[len("images/"):] if p.startswith("images/") else p


def load_refs():
    """[(key, Path)] de todas las variantes con imagen de referencia en disco."""
    index = bcdb.load_index()
    refs = []
    for code, entry in index.items():
        for v in entry.get("variants", []):
            rel = rel_path(v.get("image_local"))
            p = WEB_DIR / rel
            if rel and p.exists():
                refs.append((f"{code}{v['suffix']}", p))
    return refs


def crop_input(img: PILImage.Image, mode: str) -> PILImage.Image:
    if mode == "art":
        x, y, w, h = bcdb.ART_CROP
        W, H = img.size
        img = img.crop((round(x * W), round(y * H), round((x + w) * W), round((y + h) * H)))
    return img


def prep(img: PILImage.Image, mode: str, spec) -> np.ndarray:
    img = crop_input(img.convert("RGB"), mode).resize((SIZE, SIZE), PILImage.BICUBIC)
    a = np.asarray(img, dtype=np.float32) / 255.0
    a = (a - np.array(spec["mean"], dtype=np.float32)) / np.array(spec["std"], dtype=np.float32)
    return a.transpose(2, 0, 1)


def l2(x: np.ndarray) -> np.ndarray:
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9)


class Embedder:
    def __init__(self, name):
        self.name = name
        self.spec = MODELS[name]
        self.sess = ort.InferenceSession(str(MODELS_DIR / self.spec["file"]),
                                         providers=["CPUExecutionProvider"])
        self.ms = []

    def __call__(self, imgs, mode):
        """-> {variante: (N, D) normalizado}. dino da cls y mean; clip da uno."""
        x = np.stack([prep(i, mode, self.spec) for i in imgs])
        t = time.time()
        out = self.sess.run(None, {"pixel_values": x})[0]
        self.ms.append(1000 * (time.time() - t) / len(imgs))
        if self.name == "dino":
            return {"dino_cls": l2(out[:, 0]), "dino_mean": l2(out[:, 1:].mean(axis=1))}
        return {"clip": l2(out)}


def build_db(keys, paths, embedders, bs=32):
    """Embeddings de referencia, con caché en disco (clave = lista de keys)."""
    db = {}
    for name, emb in embedders.items():
        for mode in CROPS:
            cache = MODELS_DIR / f"cache_{name}_{mode}_{len(keys)}.npz"
            if cache.exists():
                z = np.load(cache, allow_pickle=True)
                if list(z["keys"]) == keys:
                    for k in z.files:
                        if k != "keys":
                            db[(k, mode)] = z[k]
                    print(f"  [cache] {name}/{mode}")
                    continue
            parts = {}
            t0 = time.time()
            for i in range(0, len(paths), bs):
                imgs = [PILImage.open(p) for p in paths[i:i + bs]]
                for var, e in emb(imgs, mode).items():
                    parts.setdefault(var, []).append(e)
            res = {var: np.concatenate(v) for var, v in parts.items()}
            np.savez(cache, keys=np.array(keys, dtype=object), **res)
            for var, e in res.items():
                db[(var, mode)] = e
            print(f"  {name}/{mode}: {len(keys)} refs en {time.time() - t0:.0f}s")
    return db


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", type=int, default=200, help="cartas de prueba")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--max-refs", type=int, default=0, help="limita la BD (prueba rápida)")
    args = ap.parse_args()

    refs = load_refs()
    if args.max_refs:
        refs = refs[: args.max_refs]
    keys = [k for k, _ in refs]
    paths = [p for _, p in refs]
    bases = np.array([ev.base_of(k) for k in keys])
    print(f"[refs] {len(keys)} variantes con imagen de referencia")
    if len(keys) < 50:
        sys.exit("Muy pocas referencias: termina scripts/build_web_images.py primero.")

    embedders = {n: Embedder(n) for n in MODELS}
    print("[db] embeddings de referencia")
    db = build_db(keys, paths, embedders)
    hash_db = np.stack([ev.rehash(PILImage.open(p).convert("RGB")) for p in paths])
    print("[db] hashes de referencia listos")

    configs = [(v, m) for m in CROPS for v in ("dino_cls", "dino_mean", "clip")]
    cols = ["hash"] + [f"{v}/{m}" for v, m in configs]
    sample = random.Random(args.seed).sample(range(len(keys)), min(args.sample, len(keys)))
    score = {d: {c: [0, 0] for c in cols} for d, _ in DEGS}  # [top1, top3]

    def tally(d, col, sims_or_dist, true_base, smaller_better):
        order = np.argsort(sims_or_dist if smaller_better else -sims_or_dist, kind="stable")[:3]
        score[d][col][0] += int(bases[order[0]] == true_base)
        score[d][col][1] += int(any(bases[j] == true_base for j in order))

    t0 = time.time()
    for n, idx in enumerate(sample, 1):
        img = PILImage.open(paths[idx]).convert("RGB")
        true_base = bases[idx]
        degs = [(d, fn(img)) for d, fn in DEGS]
        for d, q in degs:
            tally(d, "hash", ev.hamming_all(ev.rehash(q), hash_db), true_base, True)
        for mname, emb in embedders.items():
            for mode in CROPS:
                outs = emb([q for _, q in degs], mode)
                for var, Q in outs.items():
                    sims = Q @ db[(var, mode)].T
                    for (d, _), row in zip(degs, sims):
                        tally(d, f"{var}/{mode}", row, true_base, False)
        if n % 25 == 0:
            print(f"  {n}/{len(sample)}  ({time.time() - t0:.0f}s)")

    N = len(sample)
    w = 17
    for ti, label in ((0, "TOP-1 por código base"), (1, "TOP-3 por código base")):
        print("\n" + "=" * 100)
        print(f" {label}  ·  {N} cartas · BD de {len(keys)} variantes")
        print("=" * 100)
        print(f"{'degradación':<18}" + "".join(f"{c:>{w}}" for c in cols))
        avg = {c: 0.0 for c in cols}
        for d, _ in DEGS:
            row = ""
            for c in cols:
                v = score[d][c][ti] / N
                avg[c] += v / len(DEGS)
                row += f"{100 * v:>{w - 1}.1f}%"
            print(f"{d:<18}{row}")
        print(f"{'MEDIA':<18}" + "".join(f"{100 * avg[c]:>{w - 1}.1f}%" for c in cols))

    print("\nCoste CPU del PC (ms/imagen, solo orientativo — NO es el móvil):")
    for name, e in embedders.items():
        print(f"  {name}: {np.mean(e.ms):.1f} ms")


if __name__ == "__main__":
    main()
