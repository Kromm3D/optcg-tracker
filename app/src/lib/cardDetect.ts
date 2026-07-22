// Stage-1 card detection — find & rectify the card in a live camera frame.
//
// ManaBox-style classic CV: grayscale → blur → Canny → contours → largest
// 4-point quad ≈ a 5:7 card → perspective-warp to an upright crop. The rectified
// crop then feeds the existing identifier (matchTopK in lib/ocr.ts).
//
// ⚠ NATIVE — requires a custom dev build with:
//     react-native-vision-camera@^4  react-native-worklets-core
//     vision-camera-resize-plugin    react-native-fast-opencv
//   See docs/scanner-native-handoff.md for the exact install, app.json plugins,
//   the ScanScreen <Camera> wiring, and the on-device build/verify steps.
//
// This module is intentionally NOT imported anywhere yet: it stays dormant (and
// out of the Metro bundle) until ScanScreen is wired per the handoff. It is kept
// typecheck-green without the native deps via the guarded import below — exactly
// the lazy-dependency contract used by lib/ocr.ts and lib/onnx.ts.

import { NativeModules } from 'react-native';

// Lazy require — fast-opencv calls global.__loadOpenCV() at module init time,
// which throws in Expo Go (native module not linked). Capturing the exports here
// keeps the module loadable everywhere; in Expo Go all values stay null and
// isCardDetectAvailable() returns false so none of these are ever called.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let OpenCV: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ObjectType: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ColorConversionCodes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let RetrievalModes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ContourApproximationModes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DataTypes: any = {};
// Enums needed by rectifyCardCrop's getPerspectiveTransform / warpPerspective
// (fast-opencv 0.4.x requires these as explicit trailing args — see below).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DecompTypes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let InterpolationFlags: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let BorderTypes: any = {};
// Enums for the region-segmentation path (see detectCardRegionQuad).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let MorphTypes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let MorphShapes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ThresholdTypes: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
try {
  // @ts-ignore — optional native dep; resolved only in the custom dev build.
  const cv = require('react-native-fast-opencv');
  OpenCV = cv.OpenCV;
  ObjectType = cv.ObjectType;
  ColorConversionCodes = cv.ColorConversionCodes;
  RetrievalModes = cv.RetrievalModes;
  ContourApproximationModes = cv.ContourApproximationModes;
  DataTypes = cv.DataTypes;
  DecompTypes = cv.DecompTypes;
  InterpolationFlags = cv.InterpolationFlags;
  BorderTypes = cv.BorderTypes;
  MorphTypes = cv.MorphTypes;
  MorphShapes = cv.MorphShapes;
  ThresholdTypes = cv.ThresholdTypes;
} catch {
  // Native module absent (Expo Go / web) — functions guarded by isCardDetectAvailable().
}

// ── Availability guard (mirrors isOcrAvailable / isOnnxAvailable) ────────────
/** True when the fast-opencv native module is linked (custom dev build only). */
export function isCardDetectAvailable(): boolean {
  // fast-opencv registers a JSI/Nitro module; absent in Expo Go.
  return !!(NativeModules as any).FastOpencv || !!(globalThis as any).__OpenCVProxy;
}

// ── Geometry (pure TS — unit-testable, no native) ────────────────────────────

export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];

/** OPTCG cards are ~63×88 mm → 0.716 aspect. Accept a tolerant band. */
const CARD_ASPECT = 63 / 88;
const ASPECT_TOL = 0.18;

/** Order 4 points as [top-left, top-right, bottom-right, bottom-left]. */
export function orderCorners(pts: Point[]): Quad {
  'worklet';
  const bySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const byDiff = [...pts].sort((a, b) => a.y - a.x - (b.y - b.x));
  const tl = bySum[0];
  const br = bySum[bySum.length - 1];
  const tr = byDiff[0];
  const bl = byDiff[byDiff.length - 1];
  return [tl, tr, br, bl];
}

function dist(a: Point, b: Point): number {
  'worklet';
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Shoelace area of a quad. */
export function quadArea(q: Quad): number {
  'worklet';
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

/**
 * Validate a quad looks like a card: convex-ish, big enough, ~5:7 aspect.
 * `frameArea` is the area of the (resized) frame the contour came from.
 */
// Min fraction of the (resized) frame the quad must occupy. Device-calibrated
// 2026-07-13: real in-hand scans topped out at 7.3-8.0% (the old 0.08 floor),
// consistently rejecting genuine card quads as "too small" — never device-
// tested before this session. Lowered with headroom for normal holding
// distance (not just close-up).
const AREA_MIN_FRACTION = 0.04;

/**
 * Re-roll the corner assignment so the card's SHORT side always becomes the
 * rectified canvas' width.
 *
 * Why: `orderCorners` labels corners by screen position (sums/diffs), not by the
 * card's own "top". Past ~45° of hand rotation the roles swap and the quad reads
 * landscape (w/h ≈ 1.40 instead of 0.716) — and `isCardQuad` happily accepts it,
 * because its `min/max` aspect test is symmetric. `rectifyCardCrop` then warps
 * that landscape quad onto the portrait RECTIFIED_W×RECTIFIED_H canvas.
 *
 * Measured (scripts/eval_rotation.py, true corners, 40 cards × 8 angles): the
 * squash is NOT fatal — ART_CROP is fractional and the hash force-resizes to
 * 16×16, so a whole-card anisotropic scale normalises away (distance 9 → 16 bits,
 * top-1 stays 100%). So this is not a correctness fix.
 *
 * It is a SPEED fix: with the quad correctly oriented, the only ambiguity left is
 * 180° (card upside down), so `matchTopK` needs 2 rotations instead of 4 — half
 * the hashing work, and half the chances for an unrelated card to win by
 * coincidence (the ~206-209 noise described in B-14). Verified at 100% top-1
 * across 0-90° with 2 rotations, distance 16 → 9.
 */
export function orientCardQuad(q: Quad): Quad {
  'worklet';
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  // Landscape → rotate the labels one step so the short side becomes the width.
  return w > h ? [q[1], q[2], q[3], q[0]] : q;
}

export function isCardQuad(q: Quad, frameArea: number): boolean {
  'worklet';
  const area = quadArea(q);
  if (area < frameArea * AREA_MIN_FRACTION) return false; // too small / spurious
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2; // avg top/bottom edge
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2; // avg left/right edge
  if (w === 0 || h === 0) return false;
  const aspect = Math.min(w, h) / Math.max(w, h);
  return Math.abs(aspect - CARD_ASPECT) <= ASPECT_TOL;
}

// ── Stage-1a: region segmentation (foil-safe) ────────────────────────────────
//
// WHY THIS EXISTS. The classic path below hunts the card's OUTER BORDER EDGE.
// That fails completely on many alt-arts/SRs: their light holographic border on a
// light surface produces almost no gradient, so Canny never yields the outer
// contour and detection dies (device-measured: those cards sustain ~220 ms before
// the quad is lost, vs ~2470 ms for a plain card — see AGENTS.md 2026-07-20).
// Notably it is the border CONTRAST, not the holo pattern: a Yamato SR with a
// BLACK border detects fine.
//
// So don't look for the border — segment the card as a REGION: card art is dense
// and textured, the table is smooth. Local edge-DENSITY separates them.
//
// Recipe (validated offline 7/7 on real photos — 3 failing foils, 1 working SR,
// 2 plain cards, plus an empty table correctly rejected; scripts/eval_detect_region.py):
//   Canny(40,120) → boxFilter 25×25 (density) → normalize → Otsu → close → open
//   → largest blob → convexHull → minAreaRect → 4 corners
//
// fast-opencv has no boxPoints, so the corners are derived from the RotatedRect
// (centre/size/angle) with plain trigonometry below.
const DENSITY_K = 25;   // box-filter window for the edge-density map
const CLOSE_K   = 25;   // fills interior gaps (smooth art areas, text boxes)
const OPEN_K    = 9;    // removes speckle

/** 4 corners of a RotatedRect (centre + size + angle), ordered TL,TR,BR,BL. */
function rotatedRectCorners(
  cx: number, cy: number, w: number, h: number, angleDeg: number,
): Quad {
  'worklet';
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const hw = w / 2;
  const hh = h / 2;
  // Local corner offsets rotated into frame space.
  const pts: Point[] = [
    { x: cx + (-hw * cos - -hh * sin), y: cy + (-hw * sin + -hh * cos) },
    { x: cx + (hw * cos - -hh * sin),  y: cy + (hw * sin + -hh * cos) },
    { x: cx + (hw * cos - hh * sin),   y: cy + (hw * sin + hh * cos) },
    { x: cx + (-hw * cos - hh * sin),  y: cy + (-hw * sin + hh * cos) },
  ];
  return orderCorners(pts);
}

/**
 * Find the card by texture-density segmentation. Returns null when nothing
 * card-shaped is found (e.g. an empty table — verified to reject).
 */
export function detectCardRegionQuad(
  resized: {
    data: Uint8Array;
    width: number;
    height: number;
  },
  /** SCANDBG only: log blob stats so a failure can be told apart from "no card". */
  debug = false,
): Quad | null {
  'worklet';
  const { data, width, height } = resized;

  const src = OpenCV.frameBufferToMat(height, width, 3, data);
  const gray = OpenCV.createObject(ObjectType.Mat, 0, 0, DataTypes.CV_8U ?? 0);
  const edges = OpenCV.createObject(ObjectType.Mat, 0, 0, DataTypes.CV_8U ?? 0);
  const dens = OpenCV.createObject(ObjectType.Mat, 0, 0, DataTypes.CV_8U ?? 0);

  OpenCV.invoke('cvtColor', src, gray, ColorConversionCodes.COLOR_BGR2GRAY);
  OpenCV.invoke('Canny', gray, edges, 40, 120);

  // Local edge density: card art is dense, the surface is smooth.
  const dk = OpenCV.createObject(ObjectType.Size, DENSITY_K, DENSITY_K);
  const anchor = OpenCV.createObject(ObjectType.Point, -1, -1);
  OpenCV.invoke(
    'boxFilter', edges, dens, DataTypes.CV_8U ?? 0, dk, anchor, true,
    BorderTypes.BORDER_DEFAULT ?? 4,
  );
  // NO normalize() here. fast-opencv's signature is (src, dst, alpha, normType)
  // — there is NO `beta`, so the usual 5-arg NORM_MINMAX call silently passes
  // 255 as the normType and produces an all-zero Mat → Otsu on zeros → empty
  // mask → 0 contours. That exact bug made this whole path return null on device
  // while working offline. Otsu does not need a pre-stretched range anyway:
  // verified offline that dropping it keeps 6/6 cards detected and still rejects
  // an empty table.
  OpenCV.invoke(
    'threshold', dens, dens, 0, 255,
    (ThresholdTypes.THRESH_BINARY ?? 0) + (ThresholdTypes.THRESH_OTSU ?? 8),
  );

  // Close interior gaps, then drop speckle.
  const closeK = OpenCV.invoke(
    'getStructuringElement', MorphShapes.MORPH_RECT ?? 0,
    OpenCV.createObject(ObjectType.Size, CLOSE_K, CLOSE_K),
  );
  OpenCV.invoke('morphologyEx', dens, dens, MorphTypes.MORPH_CLOSE ?? 3, closeK);
  const openK = OpenCV.invoke(
    'getStructuringElement', MorphShapes.MORPH_RECT ?? 0,
    OpenCV.createObject(ObjectType.Size, OPEN_K, OPEN_K),
  );
  OpenCV.invoke('morphologyEx', dens, dens, MorphTypes.MORPH_OPEN ?? 2, openK);

  const contours = OpenCV.createObject(ObjectType.MatVector);
  OpenCV.invoke(
    'findContours', dens, contours,
    RetrievalModes.RETR_EXTERNAL, ContourApproximationModes.CHAIN_APPROX_SIMPLE,
  );

  const frameArea = width * height;
  let best: Quad | null = null;
  let bestArea = 0;
  // SCANDBG: biggest blob regardless of validity, to see WHY it was rejected.
  let dbgBiggestFrac = 0;
  let dbgBiggestAspect = 0;

  const list = OpenCV.toJSValue(contours);
  const count: number = list?.array?.length ?? 0;
  for (let i = 0; i < count; i++) {
    // `contours` is a MatVector, so each element is a Mat — which is exactly what
    // minAreaRect expects. No convexHull step: minAreaRect of a point set is
    // mathematically identical to minAreaRect of its convex hull (verified on 16
    // real contours: max corner difference 0.0000 px), and fast-opencv's
    // convexHull wants a Mat output we cannot conveniently allocate here.
    const contour = OpenCV.copyObjectFromVector(contours, i);
    const rr = OpenCV.invoke('minAreaRect', contour);
    const r = OpenCV.toJSValue(rr) as {
      centerX: number; centerY: number; width: number; height: number; angle: number;
    };
    if (!r || !(r.width > 0) || !(r.height > 0)) continue;
    const quad = rotatedRectCorners(r.centerX, r.centerY, r.width, r.height, r.angle);
    const area = quadArea(quad);

    if (debug && area / frameArea > dbgBiggestFrac) {
      dbgBiggestFrac = area / frameArea;
      const bw = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2;
      const bh = (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2;
      dbgBiggestAspect = bw > 0 && bh > 0 ? Math.min(bw, bh) / Math.max(bw, bh) : 0;
    }

    if (area > bestArea && isCardQuad(quad, frameArea)) {
      best = quad;
      bestArea = area;
    }
  }

  if (debug) {
    console.log(
      '[SCANDBG] region blobs=' + count +
      ' biggest=' + (dbgBiggestFrac * 100).toFixed(1) + '%' +
      ' aspect=' + dbgBiggestAspect.toFixed(3) +
      ' (need >=' + (AREA_MIN_FRACTION * 100) + '% and ' +
      CARD_ASPECT.toFixed(3) + '+-' + ASPECT_TOL + ')' +
      ' accepted=' + (best ? 'YES' : 'no'),
    );
  }

  OpenCV.clearBuffers(); // critical: free Mats every frame
  return best;
}

// ── Detection worklet ─────────────────────────────────────────────────────────
// Runs on the vision-camera worklet runtime. `resized` is the downscaled BGR
// uint8 buffer from vision-camera-resize-plugin (small → fast Canny/contours).
//
// Returns the card quad in RESIZED coordinates (caller scales back to frame /
// screen space for the overlay and the warp). Returns null when no card found.
//
// ⚠ Verify the exact fast-opencv signatures against the installed version — the
// invoke() argument order has shifted between releases. Cross-check with
// docs/scanner-native-handoff.md (kept in sync with the document-scanner example).
export function detectCardEdgeQuad(resized: {
  data: Uint8Array;
  width: number;
  height: number;
}): Quad | null {
  'worklet';
  const { data, width, height } = resized;

  const src = OpenCV.frameBufferToMat(height, width, 3, data);
  const gray = OpenCV.createObject(ObjectType.Mat, 0, 0, OpenCV.DataTypes?.CV_8U ?? 0);
  const edges = OpenCV.createObject(ObjectType.Mat, 0, 0, OpenCV.DataTypes?.CV_8U ?? 0);

  OpenCV.invoke('cvtColor', src, gray, ColorConversionCodes.COLOR_BGR2GRAY);
  const blurSize = OpenCV.createObject(ObjectType.Size, 5, 5);
  OpenCV.invoke('GaussianBlur', gray, gray, blurSize, 0);
  OpenCV.invoke('Canny', gray, edges, 60, 180);

  const contours = OpenCV.createObject(ObjectType.MatVector);
  OpenCV.invoke(
    'findContours',
    edges,
    contours,
    RetrievalModes.RETR_EXTERNAL,
    ContourApproximationModes.CHAIN_APPROX_SIMPLE,
  );

  const frameArea = width * height;
  let best: Quad | null = null;
  let bestArea = 0;

  const list = OpenCV.toJSValue(contours);
  const count: number = list?.array?.length ?? 0;
  for (let i = 0; i < count; i++) {
    const contour = OpenCV.copyObjectFromVector(contours, i);
    // arcLength returns { value: number }, not a plain number.
    const periResult = OpenCV.invoke('arcLength', contour, true) as { value: number };
    const peri = periResult?.value ?? 0;
    // Skip degenerate contours — epsilon must be > 0 for approxPolyDP.
    if (!(peri > 0)) continue;
    const approx = OpenCV.createObject(ObjectType.PointVector);
    OpenCV.invoke('approxPolyDP', contour, approx, 0.02 * peri, true);

    const poly = OpenCV.toJSValue(approx);
    const pts: Point[] = poly?.array ?? [];
    if (pts.length === 4) {
      const quad = orderCorners(pts);
      const area = quadArea(quad);
      if (area > bestArea && isCardQuad(quad, frameArea)) {
        best = quad;
        bestArea = area;
      }
    }
  }

  OpenCV.clearBuffers(); // critical: free Mats every frame
  return best;
}

/**
 * Stage-1 entry point: find the card quad in a frame.
 *
 * ORDER MATTERS — edge first, region as rescue:
 *   • detectCardEdgeQuad finds the card's actual outer border, so when it works
 *     the corners are PRECISE. Measured end-to-end on real photos: matches land
 *     at distance 111-114 → correct card at rank 1.
 *   • detectCardRegionQuad wraps a texture blob, so its corners only APPROXIMATE
 *     the card. Same photos: distance 170-177. Good enough to identify, but
 *     noticeably worse.
 *
 * Running region first (the first version of this change) therefore *broke* the
 * plain cards that the edge pass already handled: Megalo fell from d=111 rank 1
 * to d=174 rank 3, and Momonosuke from d=114 rank 1 to d=230 rank 10 — i.e. the
 * scanner started confidently adding the WRONG card. With edge first the same
 * 6-photo set (3 light-border foils, 1 dark-border SR, 2 plain) is 6/6 correct,
 * and an empty table is still rejected.
 *
 * So: use the precise path whenever it succeeds, and only fall back to region
 * segmentation for the cards edge detection cannot see at all (light holographic
 * borders on a light surface). Both passes validate with isCardQuad.
 */
export function detectCardQuad(
  resized: {
    data: Uint8Array;
    width: number;
    height: number;
  },
  /** SCANDBG only — throttled by the caller; logs why the region pass failed. */
  debug = false,
): Quad | null {
  'worklet';
  const edge = detectCardEdgeQuad(resized);
  if (edge) return edge;
  return detectCardRegionQuad(resized, debug);
}

/** Target size for the rectified card crop fed to the identifier. */
export const RECTIFIED_W = 350;
export const RECTIFIED_H = 490; // 5:7

/**
 * Warp the detected quad to an upright RECTIFIED_W×RECTIFIED_H crop and return it
 * as a base64 PNG that computeAhash / computeEmbedding can consume directly.
 * Implemented in the handoff (uses getPerspectiveTransform + warpPerspective +
 * imencode); kept declared here so callers can be typed against the final API.
 */
export type RectifyFn = (
  resized: { data: Uint8Array; width: number; height: number },
  quad: Quad,
) => string | null;

/**
 * Warp the detected quad (in `resized` coords, ordered TL,TR,BR,BL) to an upright
 * RECTIFIED_W×RECTIFIED_H crop and return it as a base64 PNG data-URI that
 * computeAhash() in lib/phash can consume directly. Runs on the vision-camera
 * worklet runtime alongside detectCardQuad.
 *
 * ⚠ The getPerspectiveTransform / warpPerspective / toJSValue(..,'png')
 * signatures have drifted across fast-opencv releases — verify against the
 * installed version on the first on-device build. See docs/scanner-native-handoff.md.
 */
export const rectifyCardCrop: RectifyFn = (resized, rawQuad) => {
  'worklet';
  // Orient BEFORE warping so the card's short side maps to the canvas width.
  // Applied here rather than in detectCardQuad so the latter keeps returning
  // screen-ordered corners, which is what the overlay's corner brackets expect.
  const quad = orientCardQuad(rawQuad);
  const src = OpenCV.frameBufferToMat(resized.height, resized.width, 3, resized.data);

  // getPerspectiveTransform requires Point2fVector (float), not PointVector (int).
  // createObject(Point2fVector, points: Point2f[]) — must pass an array, not spread.
  const srcPts = OpenCV.createObject(ObjectType.Point2fVector, [
    OpenCV.createObject(ObjectType.Point2f, quad[0].x, quad[0].y),
    OpenCV.createObject(ObjectType.Point2f, quad[1].x, quad[1].y),
    OpenCV.createObject(ObjectType.Point2f, quad[2].x, quad[2].y),
    OpenCV.createObject(ObjectType.Point2f, quad[3].x, quad[3].y),
  ]);
  const dstPts = OpenCV.createObject(ObjectType.Point2fVector, [
    OpenCV.createObject(ObjectType.Point2f, 0, 0),
    OpenCV.createObject(ObjectType.Point2f, RECTIFIED_W, 0),
    OpenCV.createObject(ObjectType.Point2f, RECTIFIED_W, RECTIFIED_H),
    OpenCV.createObject(ObjectType.Point2f, 0, RECTIFIED_H),
  ]);

  // fast-opencv 0.4.x signatures (verified against the installed version):
  //   getPerspectiveTransform(src, dst, solveMethod)   ← solveMethod is REQUIRED
  //   warpPerspective(src, dst, M, size, flags, borderMode, borderValue) ← all 7 args
  // Omitting these trailing args makes the native invoke read an out-of-bounds
  // argument index and throws "Argument index (N) is out of bounds!", crashing the
  // frame processor. The `?? <literal>` fallbacks mirror the DataTypes guard above.
  const M = OpenCV.invoke('getPerspectiveTransform', srcPts, dstPts, DecompTypes.DECOMP_LU ?? 0);
  const out = OpenCV.createObject(ObjectType.Mat, RECTIFIED_H, RECTIFIED_W, DataTypes.CV_8UC3);
  const size = OpenCV.createObject(ObjectType.Size, RECTIFIED_W, RECTIFIED_H);
  const borderValue = OpenCV.createObject(ObjectType.Scalar, 0, 0, 0, 0);
  OpenCV.invoke(
    'warpPerspective',
    src,
    out,
    M,
    size,
    InterpolationFlags.INTER_LINEAR ?? 1,
    BorderTypes.BORDER_CONSTANT ?? 0,
    borderValue,
  );

  const encoded = OpenCV.toJSValue(out, 'png');
  OpenCV.clearBuffers(); // critical: free Mats every frame
  return encoded?.base64 ? `data:image/png;base64,${encoded.base64}` : null;
};
