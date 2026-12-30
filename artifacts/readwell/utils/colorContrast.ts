/**
 * WCAG 2.1 contrast, dynamic accent readability, and Unicode/RTL script helpers.
 */

const RTL_SCRIPT_REGEX = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;
const CJK_SCRIPT_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const EDGE_NON_LETTER_REGEX = /^[^\p{L}]+|[^\p{L}'’-]+$/gu;

export type RgbTuple = [number, number, number];

export function hexToRgb(hex: string): RgbTuple | null {
  if (typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  if (cleaned.length === 6 || cleaned.length === 8) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  return null;
}

function rgbToHex([r, g, b]: RgbTuple): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function blendRgb(from: RgbTuple, to: RgbTuple, t: number): RgbTuple {
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
}

function luminanceFromRgb([r, g, b]: RgbTuple): number {
  const lin = (channel: number) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  return rgb ? luminanceFromRgb(rgb) : 0;
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  if (!fg || !bg) return 1;
  const l1 = luminanceFromRgb(fg);
  const l2 = luminanceFromRgb(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Ensures an accent/cover color achieves at least `minRatio` contrast against `surfaceHex`
 * by blending minimally toward white (on dark surfaces) or charcoal ink (on light surfaces).
 */
export function ensureReadableAccent(
  accentHex: string,
  surfaceHex: string,
  minRatio = 4.5,
): string {
  const accent = hexToRgb(accentHex);
  const surface = hexToRgb(surfaceHex);
  if (!accent || !surface) return accentHex;

  if (contrastRatio(accentHex, surfaceHex) >= minRatio) {
    return accentHex;
  }

  const targetHex = luminanceFromRgb(surface) < 0.25 ? '#FFFFFF' : '#141210';
  const target = hexToRgb(targetHex)!;
  const goalRatio = minRatio + 0.05;

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const candidate = rgbToHex(blendRgb(accent, target, mid));
    if (contrastRatio(candidate, surfaceHex) >= goalRatio) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return rgbToHex(blendRgb(accent, target, hi));
}

export function readableTextOnFill(
  fillHex: string,
  darkInk = '#1F1C18',
  lightInk = '#FFFFFF',
): string {
  if (!hexToRgb(fillHex)) return lightInk;
  const darkRatio = contrastRatio(darkInk, fillHex);
  const lightRatio = contrastRatio(lightInk, fillHex);
  return darkRatio >= lightRatio ? darkInk : lightInk;
}

export function containsRTLScript(text: string | null | undefined): boolean {
  return Boolean(text && RTL_SCRIPT_REGEX.test(text));
}

const WORD_SPLIT_REGEX = /[\s،؛؟,，.。、;；:：!！?？"“”«»()（）[\]【】《》「」『』—–]+/u;

/**
 * Extracts unique, defineable words across Latin (including diacritics),
 * Arabic, Cyrillic, CJK, and other Unicode scripts.
 */
export function extractDefineableWords(text: string, maxWords = 18): string[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const rawTokens = text
    .split(WORD_SPLIT_REGEX)
    .map((w) => w.replace(EDGE_NON_LETTER_REGEX, '').trim())
    .filter((w) => {
      if (!w) return false;
      if (CJK_SCRIPT_REGEX.test(w)) return true;
      return Array.from(w).length >= 3;
    });
  return Array.from(new Set(rawTokens)).slice(0, maxWords);
}
