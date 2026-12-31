import type { AsrTimedWord } from './asr';

export interface PassageToken {
  index: number;
  display: string;
  normalized: string;
  isCjk: boolean;
}

export type LiveTokenState = 'pending' | 'active' | 'correct' | 'close' | 'missed';
export type ScoredTokenStatus = 'correct' | 'close' | 'misread' | 'missed';

export interface ScoredPassageToken extends PassageToken {
  status: ScoredTokenStatus;
  spokenWord?: string;
  timestamp?: number;
}

export interface ReadAloudScoreSummary {
  tokens: ScoredPassageToken[];
  accuracyPercent: number;
  wordsPerMinute: number;
  activeDurationSeconds: number;
  correctCount: number;
  closeCount: number;
  misreadCount: number;
  missedCount: number;
  evaluatedCount: number;
  practiceWords: string[];
  xpEarned: number;
}

interface NormalizedSpokenToken {
  display: string;
  normalized: string;
  isCjk: boolean;
  start: number;
  end: number;
}

const CJK_SINGLE_RE = /[\u3040-\u30ff\u4e00-\u9fff]/;
const ARABIC_DIACRITICS_RE = /[\u0640\u064b-\u065f\u0670]/g;
const EDGE_PUNCT_RE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
const INNER_PUNCT_RE = /[\p{P}\p{S}]/gu;

export function normalizeWordForComparison(raw: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(EDGE_PUNCT_RE, '')
    .replace(INNER_PUNCT_RE, '')
    .trim();
}

export function stripEdgePunctuation(raw: string): string {
  return raw.replace(EDGE_PUNCT_RE, '').trim();
}

function isCjkChar(ch: string): boolean {
  return CJK_SINGLE_RE.test(ch);
}

/**
 * Splits a reading passage into comparable tokens.
 * - Space-delimited scripts (en, es, fr, de, it, pt, ru, ar) tokenize by word.
 * - CJK characters (zh, ja) tokenize per character for reliable alignment.
 */
export function tokenizePassage(text: string): PassageToken[] {
  const tokens: PassageToken[] = [];
  if (!text || !text.trim()) return tokens;

  const chunks = text.trim().split(/\s+/);
  for (const chunk of chunks) {
    if (!chunk) continue;
    let buffer = '';

    const flushBuffer = () => {
      if (!buffer) return;
      const norm = normalizeWordForComparison(buffer);
      if (norm) {
        tokens.push({
          index: tokens.length,
          display: buffer,
          normalized: norm,
          isCjk: false,
        });
      }
      buffer = '';
    };

    for (const ch of chunk) {
      if (isCjkChar(ch)) {
        flushBuffer();
        const norm = normalizeWordForComparison(ch);
        if (norm) {
          tokens.push({
            index: tokens.length,
            display: ch,
            normalized: norm,
            isCjk: true,
          });
        }
      } else {
        buffer += ch;
      }
    }
    flushBuffer();
  }

  return tokens;
}

function normalizeSpokenWords(words: AsrTimedWord[]): NormalizedSpokenToken[] {
  const out: NormalizedSpokenToken[] = [];
  for (const w of words) {
    if (!w || typeof w.text !== 'string') continue;
    const trimmed = w.text.trim();
    if (!trimmed) continue;

    const chars = Array.from(trimmed);
    const hasCjk = chars.some(isCjkChar);
    if (hasCjk) {
      const cjkUnits = chars.filter((ch) => normalizeWordForComparison(ch).length > 0);
      const dur = Math.max(0, (w.end ?? 0) - (w.start ?? 0));
      const step = cjkUnits.length > 0 ? dur / cjkUnits.length : 0;
      let idx = 0;
      for (const ch of chars) {
        const norm = normalizeWordForComparison(ch);
        if (!norm) continue;
        const start = (w.start ?? 0) + idx * step;
        out.push({
          display: ch,
          normalized: norm,
          isCjk: isCjkChar(ch),
          start,
          end: start + step,
        });
        idx += 1;
      }
    } else {
      const norm = normalizeWordForComparison(trimmed);
      if (!norm) continue;
      out.push({
        display: stripEdgePunctuation(trimmed) || trimmed,
        normalized: norm,
        isCjk: false,
        start: w.start ?? 0,
        end: w.end ?? w.start ?? 0,
      });
    }
  }
  return out;
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function tokenSimilarity(refNorm: string, hypNorm: string): 'exact' | 'close' | 'different' {
  if (refNorm === hypNorm) return 'exact';
  const maxLen = Math.max(refNorm.length, hypNorm.length);
  const minLen = Math.min(refNorm.length, hypNorm.length);
  if (minLen < 4) return 'different';

  const dist = levenshteinDistance(refNorm, hypNorm);
  if (dist <= 1) return 'close';
  const sim = 1 - dist / maxLen;
  return sim >= 0.78 ? 'close' : 'different';
}

const MATCH_EXACT = 3;
const MATCH_CLOSE = 2;
const MISMATCH = -2;
const GAP = -2;

interface AlignmentPair {
  refIdx: number; // -1 if insertion
  hypIdx: number; // -1 if deletion
  similarity?: 'exact' | 'close' | 'different';
}

function runNeedlemanWunsch(
  ref: PassageToken[],
  hyp: NormalizedSpokenToken[],
  freeRefTail: boolean,
): AlignmentPair[] {
  const m = ref.length;
  const n = hyp.length;
  const cols = n + 1;

  const dp = new Int32Array((m + 1) * cols);
  // 1 = diag, 2 = up (skip ref / missed), 3 = left (skip hyp / extra spoken)
  const bt = new Uint8Array((m + 1) * cols);

  for (let i = 1; i <= m; i++) {
    dp[i * cols] = i * GAP;
    bt[i * cols] = 2;
  }
  for (let j = 1; j <= n; j++) {
    dp[j] = j * GAP;
    bt[j] = 3;
  }

  for (let i = 1; i <= m; i++) {
    const rNorm = ref[i - 1].normalized;
    for (let j = 1; j <= n; j++) {
      const hNorm = hyp[j - 1].normalized;
      const sim = tokenSimilarity(rNorm, hNorm);
      const subScore = sim === 'exact' ? MATCH_EXACT : sim === 'close' ? MATCH_CLOSE : MISMATCH;

      const diag = dp[(i - 1) * cols + (j - 1)] + subScore;
      const up = dp[(i - 1) * cols + j] + GAP;
      const left = dp[i * cols + (j - 1)] + GAP;

      const idx = i * cols + j;
      if (diag >= up && diag >= left) {
        dp[idx] = diag;
        bt[idx] = 1;
      } else if (up >= left) {
        dp[idx] = up;
        bt[idx] = 2;
      } else {
        dp[idx] = left;
        bt[idx] = 3;
      }
    }
  }

  let endI = m;
  const endJ = n;
  if (freeRefTail && n > 0) {
    let bestScore = dp[0 * cols + endJ];
    endI = 0;
    for (let i = 1; i <= m; i++) {
      const score = dp[i * cols + endJ];
      if (score >= bestScore) {
        bestScore = score;
        endI = i;
      }
    }
  }

  const pairs: AlignmentPair[] = [];
  let i = endI;
  let j = endJ;
  while (i > 0 || j > 0) {
    const move = bt[i * cols + j];
    if (i > 0 && j > 0 && move === 1) {
      pairs.push({
        refIdx: i - 1,
        hypIdx: j - 1,
        similarity: tokenSimilarity(ref[i - 1].normalized, hyp[j - 1].normalized),
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || move === 2)) {
      pairs.push({ refIdx: i - 1, hypIdx: -1 });
      i -= 1;
    } else {
      pairs.push({ refIdx: -1, hypIdx: j - 1 });
      j -= 1;
    }
  }

  pairs.reverse();
  return pairs;
}

/**
 * Real-time prefix alignment for live highlighting while the reader is speaking.
 * Unread trailing tokens remain `'pending'`, and the next expected token is `'active'`.
 */
export function alignLivePrefix(
  referenceTokens: PassageToken[],
  spokenWords: AsrTimedWord[],
): LiveTokenState[] {
  const states: LiveTokenState[] = new Array(referenceTokens.length).fill('pending');
  if (referenceTokens.length === 0) return states;

  const hyp = normalizeSpokenWords(spokenWords);
  if (hyp.length === 0) {
    states[0] = 'active';
    return states;
  }

  const pairs = runNeedlemanWunsch(referenceTokens, hyp, true);
  let lastAlignedRef = -1;

  for (const pair of pairs) {
    if (pair.refIdx < 0) continue;
    if (pair.refIdx > lastAlignedRef) lastAlignedRef = pair.refIdx;

    if (pair.hypIdx >= 0) {
      states[pair.refIdx] =
        pair.similarity === 'exact'
          ? 'correct'
          : pair.similarity === 'close'
            ? 'close'
            : 'missed';
    } else {
      states[pair.refIdx] = 'missed';
    }
  }

  const nextActive = lastAlignedRef + 1;
  if (nextActive >= 0 && nextActive < states.length) {
    states[nextActive] = 'active';
  }
  return states;
}

export function calculateReadAloudXp(
  referenceTokenCount: number,
  accuracyPercent: number,
  spokenTokenCount?: number,
): number {
  const spoken = spokenTokenCount ?? referenceTokenCount;
  if (referenceTokenCount === 0 || spoken < 3 || accuracyPercent < 40) {
    return 0;
  }
  const base = Math.min(15, Math.max(5, Math.round(referenceTokenCount / 4)));
  const bonus = accuracyPercent >= 90 ? 10 : accuracyPercent >= 75 ? 5 : 0;
  return Math.min(25, base + bonus);
}

/**
 * Full-passage alignment and fluency scoring computed once the reader stops.
 */
export function scoreReadAloudAttempt(
  referenceTokens: PassageToken[],
  spokenWords: AsrTimedWord[],
): ReadAloudScoreSummary {
  const hyp = normalizeSpokenWords(spokenWords);

  if (referenceTokens.length === 0 || hyp.length === 0) {
    return {
      tokens: referenceTokens.map((t) => ({ ...t, status: 'missed' })),
      accuracyPercent: 0,
      wordsPerMinute: 0,
      activeDurationSeconds: 0,
      correctCount: 0,
      closeCount: 0,
      misreadCount: 0,
      missedCount: referenceTokens.length,
      evaluatedCount: referenceTokens.length,
      practiceWords: [],
      xpEarned: 0,
    };
  }

  const pairs = runNeedlemanWunsch(referenceTokens, hyp, false);
  const scored: ScoredPassageToken[] = referenceTokens.map((t) => ({
    ...t,
    status: 'missed',
  }));

  for (const pair of pairs) {
    if (pair.refIdx < 0) continue;
    const target = scored[pair.refIdx];
    if (pair.hypIdx >= 0) {
      const h = hyp[pair.hypIdx];
      target.spokenWord = h.display;
      target.timestamp = h.start;
      target.status =
        pair.similarity === 'exact'
          ? 'correct'
          : pair.similarity === 'close'
            ? 'close'
            : 'misread';
    } else {
      target.status = 'missed';
    }
  }

  let correctCount = 0;
  let closeCount = 0;
  let misreadCount = 0;
  let missedCount = 0;
  const practiceSet = new Set<string>();
  const practiceWords: string[] = [];

  for (const tok of scored) {
    if (tok.status === 'correct') {
      correctCount += 1;
    } else if (tok.status === 'close') {
      closeCount += 1;
    } else if (tok.status === 'misread') {
      misreadCount += 1;
    } else {
      missedCount += 1;
    }

    if ((tok.status === 'missed' || tok.status === 'misread') && practiceWords.length < 8) {
      const cleaned = stripEdgePunctuation(tok.display) || tok.display;
      const key = cleaned.toLowerCase();
      if (cleaned && !practiceSet.has(key)) {
        practiceSet.add(key);
        practiceWords.push(cleaned);
      }
    }
  }

  const evaluatedCount = referenceTokens.length;
  const accuracyPercent = Math.round(
    ((correctCount + 0.5 * closeCount) / Math.max(1, evaluatedCount)) * 100,
  );

  let minStart = Infinity;
  let maxEnd = -Infinity;
  let effectiveWords = 0;
  for (const h of hyp) {
    if (Number.isFinite(h.start) && h.start < minStart) minStart = h.start;
    if (Number.isFinite(h.end) && h.end > maxEnd) maxEnd = h.end;
    effectiveWords += h.isCjk ? 0.5 : 1;
  }

  const activeDurationSeconds =
    Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart
      ? Math.max(0.5, maxEnd - minStart)
      : Math.max(0.5, hyp.length * 0.4);

  const rawWpm = effectiveWords / (activeDurationSeconds / 60);
  const wordsPerMinute = Math.max(0, Math.min(400, Math.round(rawWpm)));
  const xpEarned = calculateReadAloudXp(evaluatedCount, accuracyPercent, hyp.length);

  return {
    tokens: scored,
    accuracyPercent,
    wordsPerMinute,
    activeDurationSeconds,
    correctCount,
    closeCount,
    misreadCount,
    missedCount,
    evaluatedCount,
    practiceWords,
    xpEarned,
  };
}
