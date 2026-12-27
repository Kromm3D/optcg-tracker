// Volcado de recortes de depuración del escáner — SOLO desarrollo.
//
// Con SCAN_DEBUG_DUMP=true (config.ts), cada recorte rectificado que entrega el
// detector nativo se guarda como PNG en Paths.document/scan-debug/<ms>.png, con
// un .json al lado con lo que identificó el matcher (top-k). Sirve para sacar los
// recortes REALES del móvil (adb, build debug: `adb exec-out run-as
// com.kromm.horohorotcg cat files/scan-debug/<f>`) y medir el encuadre del
// Stage-1 con fotos reales (ver AGENTS.md, spike de embeddings, 2026-10-16).
// Por defecto desactivado: no hace nada ni toca el disco.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { SCAN_DEBUG_DUMP } from '../config';

const DIR_NAME = 'scan-debug';
const MIN_GAP_MS = 1200; // el modo auto dispara en cada frame estable: no inundar
const MAX_FILES = 300;   // tope por sesión de app

let lastAt = 0;
let count = 0;

export function dumpScanCrop(
  uri: string,
  results: Array<{ code: string; suffix: string; score: number }>,
  mode: string,
): void {
  if (!SCAN_DEBUG_DUMP || Platform.OS === 'web') return;
  const now = Date.now();
  if (now - lastAt < MIN_GAP_MS || count >= MAX_FILES) return;
  const m = /^data:image\/\w+;base64,(.*)$/.exec(uri);
  if (!m) return; // la ruta nativa siempre entrega un data-URI PNG
  lastAt = now;
  count += 1;
  try {
    const bin = (globalThis as unknown as { atob: (s: string) => string }).atob(m[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dir = new Directory(Paths.document, DIR_NAME);
    dir.create({ intermediates: true, idempotent: true });
    new File(dir, `${now}.png`).write(bytes);
    new File(dir, `${now}.json`).write(JSON.stringify({ t: now, mode, results }));
  } catch (e) {
    console.warn('[scan-debug] dump failed', e);
  }
}
