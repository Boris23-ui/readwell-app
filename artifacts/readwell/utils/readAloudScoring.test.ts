import { describe, expect, it } from 'vitest';
import {
  alignLivePrefix,
  calculateReadAloudXp,
  normalizeWordForComparison,
  scoreReadAloudAttempt,
  tokenizePassage,
} from './readAloudScoring';

describe('readAloudScoring', () => {
  it('normalizes punctuation, curly quotes, case, and Arabic diacritics', () => {
    expect(normalizeWordForComparison('“Reader’s,”')).toBe('readers');
    expect(normalizeWordForComparison('الْقِرَاءَةُ')).toBe('القراءة');
  });

  it('tokenizes English words and CJK characters properly', () => {
    const enTokens = tokenizePassage('Once upon a time, there was a calm library.');
    expect(enTokens.map((t) => t.normalized)).toEqual([
      'once',
      'upon',
      'a',
      'time',
      'there',
      'was',
      'a',
      'calm',
      'library',
    ]);
    expect(enTokens.every((t) => !t.isCjk)).toBe(true);

    const zhTokens = tokenizePassage('我喜欢读书。');
    expect(zhTokens.map((t) => t.normalized)).toEqual(['我', '喜', '欢', '读', '书']);
    expect(zhTokens.every((t) => t.isCjk)).toBe(true);
  });

  it('highlights live prefix without marking unread trailing words as missed', () => {
    const ref = tokenizePassage('The quick brown fox jumps over the lazy dog');
    const live = alignLivePrefix(ref, [
      { text: 'The', start: 0.0, end: 0.2 },
      { text: 'quick', start: 0.25, end: 0.5 },
      { text: 'brown', start: 0.55, end: 0.8 },
    ]);

    expect(live.slice(0, 3)).toEqual(['correct', 'correct', 'correct']);
    expect(live[3]).toBe('active');
    expect(live.slice(4)).toEqual(['pending', 'pending', 'pending', 'pending', 'pending']);
  });

  it('scores a perfect reading with 100% accuracy, timestamp WPM, and XP', () => {
    const ref = tokenizePassage('Reading opens doors to quiet worlds everywhere');
    const spoken = [
      { text: 'Reading', start: 1.0, end: 1.4 },
      { text: 'opens', start: 1.45, end: 1.8 },
      { text: 'doors', start: 1.85, end: 2.2 },
      { text: 'to', start: 2.25, end: 2.4 },
      { text: 'quiet', start: 2.45, end: 2.8 },
      { text: 'worlds', start: 2.85, end: 3.3 },
      { text: 'everywhere', start: 3.35, end: 4.0 },
    ];
    const summary = scoreReadAloudAttempt(ref, spoken);
    expect(summary.accuracyPercent).toBe(100);
    expect(summary.practiceWords).toEqual([]);
    expect(summary.activeDurationSeconds).toBeCloseTo(3.0, 2);
    expect(summary.wordsPerMinute).toBe(140);
    expect(summary.xpEarned).toBeGreaterThanOrEqual(15);
  });

  it('classifies close, misread, and missed words and surfaces practice chips', () => {
    const ref = tokenizePassage('She quietly walked beneath the ancient cedar trees');
    const spoken = [
      { text: 'She', start: 0.0, end: 0.2 },
      { text: 'quiet', start: 0.25, end: 0.6 }, // different (len diff 2/7 = 0.71)
      { text: 'walked', start: 0.65, end: 1.0 },
      // skipped "beneath"
      { text: 'the', start: 1.05, end: 1.2 },
      { text: 'ancients', start: 1.25, end: 1.7 }, // close (edit distance 1 on length 7)
      { text: 'cedar', start: 1.75, end: 2.1 },
      { text: 'breeze', start: 2.15, end: 2.6 }, // misread
    ];
    const summary = scoreReadAloudAttempt(ref, spoken);
    expect(summary.tokens.find((t) => t.normalized === 'she')?.status).toBe('correct');
    expect(summary.tokens.find((t) => t.normalized === 'ancient')?.status).toBe('close');
    expect(summary.tokens.find((t) => t.normalized === 'beneath')?.status).toBe('missed');
    expect(summary.tokens.find((t) => t.normalized === 'trees')?.status).toBe('misread');
    expect(summary.practiceWords).toContain('beneath');
    expect(summary.practiceWords).toContain('trees');
    expect(summary.accuracyPercent).toBeGreaterThan(40);
    expect(summary.accuracyPercent).toBeLessThan(100);
  });

  it('handles Arabic diacritic-insensitive matching and CJK WPM normalization', () => {
    const arRef = tokenizePassage('الْقِرَاءَةُ مِفْتَاحُ الْمَعْرِفَةِ');
    const arSpoken = [
      { text: 'القراءة', start: 0, end: 0.6 },
      { text: 'مفتاح', start: 0.65, end: 1.2 },
      { text: 'المعرفة', start: 1.25, end: 2.0 },
    ];
    const arSummary = scoreReadAloudAttempt(arRef, arSpoken);
    expect(arSummary.accuracyPercent).toBe(100);

    const zhRef = tokenizePassage('今天天气真好');
    const zhSpoken = [
      { text: '今天', start: 0, end: 0.6 },
      { text: '天气', start: 0.6, end: 1.2 },
      { text: '真好', start: 1.2, end: 2.0 },
    ];
    const zhSummary = scoreReadAloudAttempt(zhRef, zhSpoken);
    expect(zhSummary.accuracyPercent).toBe(100);
    // 6 CJK chars => 3 effective words over 2.0s => 90 WPM
    expect(zhSummary.wordsPerMinute).toBe(90);
  });

  it('returns zero XP for empty or very low-accuracy attempts and caps at 25', () => {
    expect(calculateReadAloudXp(10, 0, 0)).toBe(0);
    expect(calculateReadAloudXp(10, 95, 2)).toBe(0);
    expect(calculateReadAloudXp(10, 30, 10)).toBe(0);
    expect(calculateReadAloudXp(200, 100, 200)).toBe(25);
  });
});
