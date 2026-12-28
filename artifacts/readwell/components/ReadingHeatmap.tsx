import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import { buildReadingHeatmap } from '@/utils/heatmap';
import type { DailyActivity } from '@/types';

interface Props {
  activities: DailyActivity[];
  goalMinutes: number;
}

export function ReadingHeatmap({ activities, goalMinutes }: Props) {
  const colors = useColors();
  const { t } = useLanguage();
  const { days, activeDays, goalMetDays } = useMemo(
    () => buildReadingHeatmap(activities, goalMinutes, 28),
    [activities, goalMinutes],
  );

  const weeks: typeof days[] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  const tileColor = (intensity: 0 | 1 | 2 | 3) => {
    switch (intensity) {
      case 3:
        return colors.sageDeep;
      case 2:
        return `${colors.sage}BB`;
      case 1:
        return `${colors.honey}99`;
      default:
        return colors.muted;
    }
  };

  return (
    <View testID="stats-reading-heatmap" style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.foreground }]}>
          {t('stats.consistency28Day')}
        </Text>
        <Text style={[styles.meta, { color: colors.mutedForeground }]}>
          {t('stats.consistencyMeta', { active: activeDays, goals: goalMetDays })}
        </Text>
      </View>

      <View style={styles.grid}>
        {weeks.map((week, rowIdx) => (
          <View key={rowIdx} style={styles.weekRow}>
            {week.map((day) => (
              <View
                key={day.date}
                accessibilityLabel={`${day.date}: ${day.minutesRead} minutes read`}
                style={[
                  styles.cell,
                  {
                    backgroundColor: tileColor(day.intensity),
                    borderColor: day.isToday ? colors.terracotta : 'transparent',
                    borderWidth: day.isToday ? 1.5 : 0,
                  },
                ]}
              />
            ))}
          </View>
        ))}
      </View>

      <View style={styles.legendRow}>
        <Text style={[styles.legendLabel, { color: colors.mutedForeground }]}>{t('stats.less')}</Text>
        {([0, 1, 2, 3] as const).map((level) => (
          <View
            key={level}
            style={[styles.legendSwatch, { backgroundColor: tileColor(level) }]}
          />
        ))}
        <Text style={[styles.legendLabel, { color: colors.mutedForeground }]}>{t('stats.goalMetLegend')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  title: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  meta: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  grid: {
    gap: 6,
  },
  weekRow: {
    flexDirection: 'row',
    gap: 6,
  },
  cell: {
    flex: 1,
    height: 22,
    borderRadius: 6,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 2,
  },
  legendLabel: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 3,
  },
});
