import type { DailyActivity } from '@/types';

export interface HeatmapDay {
  date: string;
  minutesRead: number;
  goalMet: boolean;
  intensity: 0 | 1 | 2 | 3;
  isToday: boolean;
}

export interface ReadingHeatmapSummary {
  days: HeatmapDay[];
  activeDays: number;
  goalMetDays: number;
}

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildReadingHeatmap(
  activities: DailyActivity[] = [],
  goalMinutes = 20,
  totalDays = 28,
  referenceDate: Date = new Date(),
): ReadingHeatmapSummary {
  const safeGoal = Number.isFinite(goalMinutes) && goalMinutes > 0 ? goalMinutes : 20;
  const safeTotalDays = Math.max(7, Math.floor(totalDays));

  const byDate = new Map<string, DailyActivity>();
  for (const act of activities) {
    if (act && typeof act.date === 'string') {
      byDate.set(act.date, act);
    }
  }

  const todayKey = formatLocalDate(referenceDate);
  const days: HeatmapDay[] = [];
  let activeDays = 0;
  let goalMetDays = 0;

  for (let offset = safeTotalDays - 1; offset >= 0; offset--) {
    const d = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate() - offset,
    );
    const dateKey = formatLocalDate(d);
    const entry = byDate.get(dateKey);
    const minutesRead =
      entry && Number.isFinite(entry.minutesRead) ? Math.max(0, entry.minutesRead) : 0;
    const goalMet = Boolean(entry?.goalMet) || minutesRead >= safeGoal;

    let intensity: 0 | 1 | 2 | 3 = 0;
    if (goalMet) {
      intensity = 3;
    } else if (minutesRead >= safeGoal * 0.5) {
      intensity = 2;
    } else if (minutesRead > 0) {
      intensity = 1;
    }

    if (minutesRead > 0) activeDays += 1;
    if (goalMet) goalMetDays += 1;

    days.push({
      date: dateKey,
      minutesRead,
      goalMet,
      intensity,
      isToday: dateKey === todayKey,
    });
  }

  return { days, activeDays, goalMetDays };
}
