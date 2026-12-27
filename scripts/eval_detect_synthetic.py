#!/usr/bin/env python3
"""
eval_detect_synthetic.py
------------------------
¿Ayuda la segmentación por región como RESPALDO de la detección por contorno?
Compone cartas reales sobre escenas sintéticas (con esquinas conocidas) y compara
el Stage-1 de hoy (contorno) con dos respaldos que SOLO actúan cuando el contorno
no encuentra nada: segmentación por región y contorno con cierre morfológico 3×3.

  detectado   hay quad
  bien        quad con error medio de esquina ≤ 4,5 % de la diagonal de la carta
              (la tolerancia de encuadre de B-14)
  acierta     el recorte rectificado casa con la carta correcta (score ≥ 0,694,
              el suelo de cardMatch.ts); «≥0,80» = además sin pedir confirmación
  MAL         se acepta OTRA carta (a ≥0,694 pide o añade; a ≥0,80 sin avisar)

y en escenas SIN carta cuenta los quads y las cartas inventadas.

RESULTADO (2026-12-27, 150 cartas, semilla 1; % de 1650 escenas / nº de 1000):
                        contorno (hoy)  + región   + cierre 3×3
  carta correcta             18            59          24
  carta equivocada            8            24          10
  idem, borde holo claro    0 / 1         96 / 3      11 / 3   (bien / mal)
  quads sin carta             1           660          60
  cartas inventadas           1           325           2
La región rescata el fallo que motivó la rama (foil claro sobre mesa clara) pero
inventa cartas en madera, manos, tapetes o cartas a medias: NO se ha llevado a la
app. Exigir relleno rectangular (--region-fill 0.9) no lo arregla (64 inventadas
y la mejora en borde claro cae a 25 %).

LÍMITES: son escenas sintéticas. La consulta sale de la misma imagen que el hash
de referencia (optimista), los brillos y fundas son aproximaciones y los tiempos
son de CPU de escritorio. Sirve para comparar recetas, no para predecir el móvil.

USO (las imágenes NO se versionan; bajar unas 150 de `image_source`, despacio,
a una carpeta fuera del repo, nombradas <variantKey>.png):
    pip install opencv-python-headless numpy pillow requests beautifulsoup4
    python scripts/eval_detect_synthetic.py --cards /tmp/cartas [--dump /tmp/out]
"""

import argparse
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image as PILImage

sys.path.insert(0, str(Path(__file__).resolve().parent))
import eval_scanner as ev  # noqa: E402
import scan_stage1 as s1   # noqa: E402

W, H = s1.RES_W, s1.RES_H
TOL = 0.045
MAX_DIST = 235                     # AHASH_MAX_DISTANCE
CONFIDENT_DIST = int(768 * 0.20)   # MIN_CONFIDENT_SCORE = 0.80


# ── Fondos ──────────────────────────────────────────────────────────────────
def smooth_bg(rng, base):
    img = np.ones((H, W, 3), np.float32) * np.array(base, np.float32)
    gx, gy = rng.uniform(-20, 20, 2)
    img += (np.linspace(-.5, .5, W)[None, :] * gx + np.linspace(-.5, .5, H)[:, None] * gy)[..., None]
    low = cv2.resize(rng.normal(0, 3, (16, 12)).astype(np.float32), (W, H))
    return np.clip(img + low[..., None], 0, 255)


def bg_light(rng):
    v = rng.uniform(185, 228)
    return smooth_bg(rng, (v - 8, v - 3, v))


def bg_dark(rng):
    v = rng.uniform(25, 70)
    return smooth_bg(rng, (v, v, v + 5))


def bg_wood(rng):
    base = smooth_bg(rng, (60, 105, 155) if rng.random() < .5 else (130, 165, 200))
    grain = rng.normal(0, 1, (H // 2, 24)).astype(np.float32)
    grain = cv2.resize(grain, (W, H), interpolation=cv2.INTER_CUBIC)
    base += grain[..., None] * rng.uniform(12, 28)
    for x in rng.integers(0, W, 3):                      # juntas de las tablas
        cv2.line(base, (int(x), 0), (int(x + rng.integers(-15, 15)), H), (40, 60, 90), 2)
    return np.clip(base, 0, 255)


def bg_busy(rng):
    img = smooth_bg(rng, rng.uniform(60, 200, 3)).astype(np.uint8)
    for _ in range(int(rng.integers(25, 60))):
        c = tuple(float(x) for x in rng.uniform(0, 255, 3))
        p = (int(rng.integers(0, W)), int(rng.integers(0, H)))
        kind = rng.integers(0, 4)
        if kind == 0:
            cv2.rectangle(img, p, (p[0] + int(rng.integers(10, 140)), p[1] + int(rng.integers(10, 140))), c, -1)
        elif kind == 1:
            cv2.circle(img, p, int(rng.integers(8, 70)), c, -1)
        elif kind == 2:
            cv2.line(img, p, (int(rng.integers(0, W)), int(rng.integers(0, H))), c, int(rng.integers(1, 8)))
        else:
            cv2.putText(img, "ONE PIECE 1234", p, cv2.FONT_HERSHEY_SIMPLEX, float(rng.uniform(.4, 1.3)), c, 2)
    return img.astype(np.float32)


def any_bg(rng):
    return [bg_light, bg_dark, bg_wood, bg_busy][rng.integers(0, 4)](rng)


# ── Carta y efectos ─────────────────────────────────────────────────────────
def rounded_mask(w, h, r):
    m = np.zeros((h, w), np.float32)
    cv2.rectangle(m, (r, 0), (w - r, h), 1, -1)
    cv2.rectangle(m, (0, r), (w, h - r), 1, -1)
    for c in ((r, r), (w - r, r), (r, h - r), (w - r, h - r)):
        cv2.circle(m, c, r, 1, -1)
    return m


def holo(w, h, rng):
    """Bandas irisadas diagonales, BGR float."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    ph = (x * rng.uniform(.5, 1.5) + y * rng.uniform(.5, 1.5)) / rng.uniform(40, 120)
    return np.dstack([127 + 127 * np.sin(2 * np.pi * (ph + k / 3)) for k in range(3)])


def light_holo_border(card, bg_color, rng):
    """Marco exterior claro, casi del tono de la mesa: el fallo documentado
    (foils de borde claro sobre mesa clara no generan gradiente exterior)."""
    h, w = card.shape[:2]
    b = int(w * rng.uniform(.045, .065))
    ring = np.ones((h, w), np.float32)
    ring[b:h - b, b:w - b] = 0
    frame = np.array(bg_color, np.float32) + (holo(w, h, rng) - 127) * .10 + rng.normal(0, 3, (h, w, 1))
    return card * (1 - ring[..., None]) + frame * ring[..., None]


def foil_glare(card, rng):
    h, w = card.shape[:2]
    card = card + (holo(w, h, rng) - 100) * rng.uniform(.10, .28)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    ang = rng.uniform(0, np.pi)
    d = (x - w * rng.uniform(.2, .8)) * np.cos(ang) + (y - h * rng.uniform(.15, .6)) * np.sin(ang)
    streak = np.exp(-(d / (w * rng.uniform(.06, .18))) ** 2) * rng.uniform(.4, .85)
    return np.clip(card + (255 - card) * streak[..., None], 0, 255)


def camera(img, rng):
    """Balance de color, gamma, enfoque y ruido de sensor."""
    img = img * rng.uniform(.9, 1.1, 3)
    img = 255 * np.power(np.clip(img, 0, 255) / 255, rng.uniform(.9, 1.15))
    img = cv2.GaussianBlur(img, (0, 0), rng.uniform(.4, 1.0))
    img = img + rng.normal(0, rng.uniform(1.5, 4), img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def place(rng, tilt, rot=20, wmin=170, wmax=330):
    """Esquinas (TL,TR,BR,BL) de la carta en el frame."""
    cw = rng.uniform(wmin, wmax)
    ch = cw * 88 / 63
    a = np.radians(rng.uniform(-rot, rot))
    pts = np.array([[-cw, -ch], [cw, -ch], [cw, ch], [-cw, ch]], np.float32) / 2
    pts = pts @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]], np.float32)
    pts += rng.uniform(-tilt, tilt, (4, 2)) * cw
    lo, hi = pts.min(0), pts.max(0)
    c = np.array([
        rng.uniform(8 - lo[0], W - 8 - hi[0]) if W - 16 > hi[0] - lo[0] else W / 2,
        rng.uniform(8 - lo[1], H - 8 - hi[1]) if H - 16 > hi[1] - lo[1] else H / 2,
    ], np.float32)
    return np.float32(pts + c)


def paste(bg, layer, alpha, quad):
    h, w = layer.shape[:2]
    m = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), quad)
    lay = cv2.warpPerspective(layer.astype(np.float32), m, (W, H), flags=cv2.INTER_AREA)
    a = cv2.warpPerspective(alpha.astype(np.float32), m, (W, H))[..., None]
    return bg * (1 - a) + lay * a


def sleeve(bg, quad, rng):
    """Funda: plástico translúcido que sobresale de la carta, con su canto y un
    reflejo."""
    c = quad.mean(0)
    outer = np.float32(c + (quad - c) * np.float32([1.07, 1.05]))
    mask = np.zeros((H, W), np.float32)
    cv2.fillConvexPoly(mask, outer.astype(np.int32), 1)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    d = (x - c[0]) * .8 + (y - c[1]) * .6 - rng.uniform(-80, 80)
    a = mask * (.08 + .30 * np.exp(-(d / rng.uniform(20, 60)) ** 2))
    out = bg + (255 - bg) * a[..., None]
    cv2.polylines(out, [outer.astype(np.int32)], True, (215, 215, 215), 1, cv2.LINE_AA)
    return out


def fingers(img, quad, rng):
    for _ in range(int(rng.integers(1, 3))):
        e = int(rng.integers(0, 4))
        p = quad[e] + (quad[(e + 1) % 4] - quad[e]) * rng.uniform(.25, .75)
        cv2.ellipse(img, (int(p[0]), int(p[1])), (int(rng.integers(45, 75)), int(rng.integers(18, 30))),
                    float(rng.uniform(0, 180)), 0, 360, (120, 150, 200), -1, cv2.LINE_AA)
    return img


# (nombre, fondo, inclinación, efectos)
POSITIVE = [
    ("mesa_oscura",     bg_dark,  .02, ()),
    ("mesa_clara",      bg_light, .02, ()),
    ("madera",          bg_wood,  .02, ()),
    ("fondo_cargado",   bg_busy,  .02, ()),
    ("perspectiva",     any_bg,   .10, ()),
    ("brillo_foil",     any_bg,   .03, ("glare",)),
    ("funda",           any_bg,   .03, ("sleeve",)),
    ("dedos",           any_bg,   .03, ("fingers",)),
    ("borde_holo_claro", bg_light, .02, ("holo",)),
    ("holo+brillo",     bg_light, .03, ("holo", "glare")),
    ("holo+funda",      bg_light, .03, ("holo", "sleeve")),
]


def positive_scene(card_rgba, spec, rng):
    _name, bgf, tilt, fx = spec
    bg = bgf(rng)
    card = card_rgba[..., :3].astype(np.float32)
    h, w = card.shape[:2]
    if "holo" in fx:
        card = light_holo_border(card, bg.reshape(-1, 3).mean(0), rng)
    if "glare" in fx:
        card = foil_glare(card, rng)
    quad = place(rng, tilt)
    img = paste(bg, card, rounded_mask(w, h, int(w * .048)), quad)
    if "sleeve" in fx:
        img = sleeve(img, quad, rng)
    if "fingers" in fx:
        img = fingers(img, quad, rng)
    return camera(img, rng), quad


# ── Escenas SIN carta (o sin carta entera) ──────────────────────────────────
def neg_text(rng, _cards):
    img = bg_light(rng)
    for y in range(int(rng.integers(20, 120)), int(rng.integers(380, 620)), 18):
        cv2.putText(img, "".join(rng.choice(list("abcdefg hijklm nopqrs"), 34)),
                    (int(rng.integers(20, 70)), y), cv2.FONT_HERSHEY_SIMPLEX, .55, (50, 50, 50), 1, cv2.LINE_AA)
    return img


def neg_keyboard(rng, _cards):
    img = bg_dark(rng)
    k = int(rng.integers(36, 56))
    for y in range(150, 150 + k * 5, k):
        for x in range(20, W - k, k):
            cv2.rectangle(img, (x, y), (x + k - 7, y + k - 7), (170, 170, 170), 2)
            cv2.putText(img, "Q", (x + 8, y + k // 2), cv2.FONT_HERSHEY_SIMPLEX, .5, (230, 230, 230), 1)
    return img


def neg_hand(rng, _cards):
    img = any_bg(rng)
    c = (int(rng.integers(150, 330)), int(rng.integers(300, 460)))
    skin = (120, 150, 200)
    cv2.ellipse(img, c, (90, 110), float(rng.uniform(-30, 30)), 0, 360, skin, -1)
    for i in range(4):
        cv2.line(img, (c[0] - 70 + 45 * i, c[1] - 60), (c[0] - 90 + 62 * i, c[1] - 220), skin, 34, cv2.LINE_AA)
    return img


def neg_playmat(rng, cards):
    """Arte a sangre (tapete, póster): textura sin carta."""
    art = cards[rng.integers(0, len(cards))][..., :3]
    h, w = art.shape[:2]
    crop = art[int(h * .08):int(h * .55), int(w * .08):int(w * .92)]
    return cv2.resize(crop, (W, H)).astype(np.float32)


def neg_object(rng, cards):
    """Objeto texturado no-carta (libro, caja): arte recortado y apaisado/cuadrado."""
    art = cards[rng.integers(0, len(cards))][..., :3]
    h, w = art.shape[:2]
    crop = art[int(h * .1):int(h * .55), int(w * .08):int(w * .92)]
    ow = rng.uniform(220, 380)
    oh = ow * rng.uniform(.9, 1.7)
    x, y = (W - ow) / 2, (H - oh) / 2
    quad = np.float32([[x, y], [x + ow, y], [x + ow, y + oh], [x, y + oh]])
    return paste(any_bg(rng), crop, np.ones(crop.shape[:2]), quad)


def neg_partial(rng, cards):
    """Carta a medio entrar (cambio de carta): 30-55 % fuera del encuadre."""
    card = cards[rng.integers(0, len(cards))]
    h, w = card.shape[:2]
    quad = place(rng, .03)
    cw = np.linalg.norm(quad[1] - quad[0])
    out = rng.uniform(.30, .55)
    if rng.random() < .5:
        quad[:, 0] += -quad[:, 0].min() - cw * out
    else:
        quad[:, 1] += H - quad[:, 1].max() + cw * 1.4 * out
    return paste(any_bg(rng), card[..., :3], rounded_mask(w, h, int(w * .048)), np.float32(quad))


NEGATIVE = [
    ("vacia_clara",   lambda r, c: bg_light(r)),
    ("vacia_oscura",  lambda r, c: bg_dark(r)),
    ("vacia_madera",  lambda r, c: bg_wood(r)),
    ("trastos",       lambda r, c: bg_busy(r)),
    ("texto",         neg_text),
    ("teclado",       neg_keyboard),
    ("mano",          neg_hand),
    ("tapete_arte",   neg_playmat),
    ("objeto_arte",   neg_object),
    ("carta_a_medias", neg_partial),
]


# ── Medición ────────────────────────────────────────────────────────────────
def corner_error(q, gt):
    """Error medio de esquina / diagonal de la carta, sin penalizar el orden."""
    diag = (np.linalg.norm(gt[0] - gt[2]) + np.linalg.norm(gt[1] - gt[3])) / 2
    best = min(
        np.linalg.norm(np.roll(g, k, axis=0) - q, axis=1).mean()
        for g in (gt, gt[::-1]) for k in range(4)
    )
    return float(best / diag)


def identify(frame, q, db_bits, bases):
    """matchTopK sobre el recorte (0° y 180°): (código base, distancia)."""
    crop = PILImage.fromarray(cv2.cvtColor(s1.rectify(frame, q), cv2.COLOR_BGR2RGB))
    d = ev.hamming_all_multi(np.stack([ev.rehash(crop), ev.rehash(crop.rotate(180))]), db_bits)
    i = int(d.argmin())
    return bases[i], int(d[i])


def new_stats():
    return dict(n=0, det=0, good=0, ok=0, ok80=0, bad=0, bad80=0, err=[])


def score(st, frame, q, gt, truth, db_bits, bases):
    st["n"] += 1
    if q is None:
        return
    st["det"] += 1
    if gt is not None:
        e = corner_error(q, gt)
        st["err"].append(e)
        st["good"] += e <= TOL
    base, dist = identify(frame, q, db_bits, bases)
    if dist <= MAX_DIST:
        right = base == truth
        st["ok" if right else "bad"] += 1
        if dist <= CONFIDENT_DIST:
            st["ok80" if right else "bad80"] += 1


def add(total, st):
    for k, v in st.items():
        total[k] += v


def fmt(st):
    p = lambda v: f"{100 * v / st['n']:4.0f}"
    err = f"{100 * np.median(st['err']):5.1f}" if st["err"] else "    -"
    return f"{p(st['det'])} {p(st['good'])} {err}  {p(st['ok'])} {p(st['ok80'])}  {p(st['bad'])} {p(st['bad80'])}"


def load_cards(folder, limit):
    cards = []
    for p in sorted(Path(folder).glob("*.png"))[:limit]:
        im = PILImage.open(p).convert("RGBA")
        cards.append((p.stem, np.array(im)[..., [2, 1, 0, 3]]))
    return cards


def main():
    ap = argparse.ArgumentParser(description="Contorno vs contorno+región en escenas sintéticas.")
    ap.add_argument("--cards", required=True, help="Carpeta con <variantKey>.png (fuera del repo).")
    ap.add_argument("--limit", type=int, default=150)
    ap.add_argument("--negatives", type=int, default=100, help="Escenas por tipo sin carta.")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--region-fill", type=float, default=0.0,
                    help="Exigir este relleno mínimo (0-1) a los blobs de región.")
    ap.add_argument("--dump", default="", help="Volcar algunas escenas con los dos quads (fuera del repo).")
    args = ap.parse_args()

    cards = load_cards(args.cards, args.limit)
    if not cards:
        sys.exit(f"[!] No hay .png en {args.cards}")
    keys, db_bits, _ = ev.load_hash_db()
    bases = [ev.base_of(k) for k in keys]
    imgs = [c for _k, c in cards]
    dump = Path(args.dump) if args.dump else None
    if dump:
        dump.mkdir(parents=True, exist_ok=True)

    modes = ("contorno", "con_region", "con_cierre")
    times = {"contorno": [], "region": [], "cierre": []}

    def run(frame):
        t = time.perf_counter()
        qe = s1.detect_edge(frame)
        times["contorno"].append(time.perf_counter() - t)
        t = time.perf_counter()
        qr = s1.detect_region(frame, args.region_fill)
        times["region"].append(time.perf_counter() - t)
        t = time.perf_counter()
        qc = s1.detect_edge(frame, close_k=3)
        times["cierre"].append(time.perf_counter() - t)
        return {
            "contorno": qe,
            "con_region": qe if qe is not None else qr,
            "con_cierre": qe if qe is not None else qc,
        }, qr

    def dump_one(name, i, frame, qs, qr):
        if not dump or i >= 3:
            return
        vis = frame.copy()
        for q, color in ((qr, (0, 0, 255)), (qs["contorno"], (0, 255, 0))):
            if q is not None:
                cv2.polylines(vis, [q.astype(np.int32)], True, color, 2)
        cv2.imwrite(str(dump / f"{name}_{i}.png"), vis)

    head = "  det bien err%   ok ok80  MAL MAL80"
    print(f"{len(cards)} cartas · tolerancia de esquina {100 * TOL:.1f} % · porcentajes salvo err% (mediana)\n")
    print(f"{'escena':18}| contorno (hoy){'':20}| + respaldo región{'':17}| + respaldo cierre 3×3")
    print(f"{'':18}|{head} |{head} |{head}")
    totals = {m: new_stats() for m in modes}
    for si, spec in enumerate(POSITIVE):
        st = {m: new_stats() for m in modes}
        only_region = new_stats()
        for i, (key, card) in enumerate(cards):
            rng = np.random.default_rng([args.seed, si, i])
            frame, gt = positive_scene(card, spec, rng)
            qs, qr = run(frame)
            for m in modes:
                score(st[m], frame, qs[m], gt, ev.base_of(key), db_bits, bases)
            if qs["contorno"] is None:
                score(only_region, frame, qr, gt, ev.base_of(key), db_bits, bases)
            dump_one(spec[0], i, frame, qs, qr)
        for m in modes:
            add(totals[m], st[m])
        print(f"{spec[0]:18}|  " + " |  ".join(fmt(st[m]) for m in modes))
        if only_region["n"]:
            o = only_region
            print(f"{'':18}   rescate: contorno falla {o['n']}; región da quad {o['det']}, "
                  f"bien {o['good']}, acierta {o['ok']}, carta MAL {o['bad']}")
    print(f"{'TOTAL':18}|  " + " |  ".join(fmt(totals[m]) for m in modes))

    print(f"\nSIN carta entera ({args.negatives} por tipo): quads / cartas aceptadas (≥0,694) / sin confirmar (≥0,80)")
    print(f"{'escena':18}| contorno (hoy)  | + resp. región  | + resp. cierre")
    totals = {m: new_stats() for m in modes}
    for si, (name, fn) in enumerate(NEGATIVE):
        st = {m: new_stats() for m in modes}
        for i in range(args.negatives):
            rng = np.random.default_rng([args.seed, 100 + si, i])
            frame = camera(fn(rng, imgs), rng)
            qs, qr = run(frame)
            for m in modes:
                score(st[m], frame, qs[m], None, None, db_bits, bases)
            dump_one(name, i, frame, qs, qr)
        for m in modes:
            add(totals[m], st[m])
        print(f"{name:18}| " + " | ".join(f"{st[m]['det']:4d} {st[m]['bad']:4d} {st[m]['bad80']:4d}  " for m in modes))
    print(f"{'TOTAL':18}| " + " | ".join(
        f"{totals[m]['det']:4d} {totals[m]['bad']:4d} {totals[m]['bad80']:4d}  " for m in modes))

    print("\nCoste por frame 480×640 en ESTA máquina (ms, mediana / p95):")
    for k, v in times.items():
        ms = 1000 * np.array(v)
        print(f"  {k:9} {np.median(ms):5.2f} / {np.percentile(ms, 95):5.2f}")
    print("  (con respaldo: el coste de región se suma SOLO en frames sin contorno)")


if __name__ == "__main__":
    main()
