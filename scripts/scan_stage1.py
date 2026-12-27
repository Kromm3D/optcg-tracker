#!/usr/bin/env python3
"""
scan_stage1.py
--------------
Espejo en Python del Stage-1 del escáner (app/src/lib/cardDetect.ts), compartido
por los bancos eval_detect_*.py y eval_end2end.py. Si cambia cardDetect.ts, hay
que cambiar esto también.

  detect_edge    = detectCardQuad de HOY (lo que va en la app).
  detect_region  = candidata EXPERIMENTAL (rama wip/scanner-foil-regionseg),
                   segmentación por densidad de bordes. NO está en la app: ver
                   docs/DIARY.md.
"""

import cv2
import numpy as np

RES_W, RES_H = 480, 640
RECT_W, RECT_H = 350, 490
CARD_ASPECT = 63 / 88
ASPECT_TOL = 0.18
AREA_MIN_FRACTION = 0.04


def to_frame(img_bgr):
    """Lo mismo que vision-camera-resize-plugin: recorte centrado a 3:4 y luego
    480×640. Estirar la foto directamente deforma la carta."""
    h, w = img_bgr.shape[:2]
    if w * RES_H > h * RES_W:
        cw = round(h * RES_W / RES_H)
        x = (w - cw) // 2
        img_bgr = img_bgr[:, x:x + cw]
    else:
        ch = round(w * RES_H / RES_W)
        y = (h - ch) // 2
        img_bgr = img_bgr[y:y + ch]
    return cv2.resize(img_bgr, (RES_W, RES_H), interpolation=cv2.INTER_AREA)


def order_corners(pts):
    """TL, TR, BR, BL (mismo criterio de sumas/diferencias que orderCorners)."""
    p = np.array(pts, dtype=np.float32).reshape(-1, 2)
    s = p.sum(axis=1)
    d = p[:, 1] - p[:, 0]
    return np.float32([p[np.argmin(s)], p[np.argmin(d)], p[np.argmax(s)], p[np.argmax(d)]])


def quad_area(q):
    x, y = q[:, 0], q[:, 1]
    return 0.5 * abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def sides(q):
    w = (np.linalg.norm(q[0] - q[1]) + np.linalg.norm(q[3] - q[2])) / 2
    h = (np.linalg.norm(q[0] - q[3]) + np.linalg.norm(q[1] - q[2])) / 2
    return w, h


def is_card_quad(q, frame_area=RES_W * RES_H):
    if quad_area(q) < frame_area * AREA_MIN_FRACTION:
        return False
    w, h = sides(q)
    if w == 0 or h == 0:
        return False
    return abs(min(w, h) / max(w, h) - CARD_ASPECT) <= ASPECT_TOL


def _largest_card_quad(quads):
    best, best_area = None, 0.0
    for q in quads:
        a = quad_area(q)
        if a > best_area and is_card_quad(q):
            best, best_area = q, a
    return best


def detect_edge(frame, close_k=0):
    """Gris → Gauss 5×5 → Canny 60/180 → contornos externos → 4 vértices.

    close_k > 0 (EXPERIMENTAL, no está en la app): cierre morfológico de los
    bordes antes de buscar contornos, para tapar cortes de 1-2 px."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(gray, 60, 180)
    if close_k:
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (close_k, close_k))
        edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, k)
    cnts, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    quads = []
    for c in cnts:
        peri = cv2.arcLength(c, True)
        if peri <= 0:
            continue
        ap = cv2.approxPolyDP(c, 0.02 * peri, True)
        if len(ap) == 4:
            quads.append(order_corners(ap))
    return _largest_card_quad(quads)


def detect_region(frame, min_fill=0.0):
    """Canny 40/120 → densidad (boxFilter 25) → Otsu → cierre 25 → apertura 9 →
    minAreaRect de cada blob → el mayor con forma de carta.

    min_fill > 0 descarta blobs que no llenan su rectángulo (área del contorno /
    área del rectángulo): se probó para recortar falsos positivos."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 40, 120)
    dens = cv2.boxFilter(edges, cv2.CV_8U, (25, 25), normalize=True)
    _t, m = cv2.threshold(dens, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    for op, k in ((cv2.MORPH_CLOSE, 25), (cv2.MORPH_OPEN, 9)):
        m = cv2.morphologyEx(m, op, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    quads = []
    for c in cnts:
        rect = cv2.minAreaRect(c)
        area = rect[1][0] * rect[1][1]
        if area > 0 and cv2.contourArea(c) / area >= min_fill:
            quads.append(order_corners(cv2.boxPoints(rect)))
    return _largest_card_quad(quads)


def detect_fallback(frame):
    """Contorno primero; región SOLO si el contorno no encuentra nada."""
    q = detect_edge(frame)
    return q if q is not None else detect_region(frame)


def rectify(frame, q):
    """orientCardQuad + rectifyCardCrop. Devuelve BGR 350×490."""
    w, h = sides(q)
    if w > h:
        q = np.float32([q[1], q[2], q[3], q[0]])
    dst = np.float32([[0, 0], [RECT_W, 0], [RECT_W, RECT_H], [0, RECT_H]])
    m = cv2.getPerspectiveTransform(q.astype(np.float32), dst)
    return cv2.warpPerspective(frame, m, (RECT_W, RECT_H), flags=cv2.INTER_LINEAR)
