import { describe, expect, it } from 'vitest';
import { buildReadingHeatmap } from './heatmap';
import type { DailyActivity } from '@/types';

describe('buildReadingHeatmap', () => {
  it('builds a chronological 28-day window with intensity tiers and totals', () => {
    const refDate = new Date(2026, 11, 2, 12, 0, 0); // 2026-12-02 local
    const activities: DailyActivity[] = [
      { date: '2026-12-02', minutesRead: 25, xpEarned: 60, goalMet: true },
      { date: '2026-12-01', minutesRead: 12, xpEarned: 25, goalMet: false },
      { date: '2026-11-30', minutesRead: 4, xpEarned: 10, goalMet: false },
      { date: '2026-10-01', minutesRead: 30, xpEarned: 80, goalMet: true }, // outside 28d window
    ];

    const summary = buildReadingHeatmap(activities, 20, 28, refDate);

    expect(summary.days).toHaveLength(28);
    expect(summary.days[0].date).toBe('2026-11-05');
    expect(summary.days[27].date).toBe('2026-12-02');
    expect(summary.days[27].isToday).toBe(true);
    expect(summary.days[27].intensity).toBe(3);
    expect(summary.days[26].intensity).toBe(2);
    expect(summary.days[25].intensity).toBe(1);
    expect(summary.days[24].intensity).toBe(0);
    expect(summary.activeDays).toBe(3);
    expect(summary.goalMetDays).toBe(1);
  });
});
