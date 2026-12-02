import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFrom, mockGetUserById, mockTables } = vi.hoisted(() => {
  const tables: Record<string, any[]> = {};
  const from = vi.fn((table: string) => {
    tables[table] ??= [];
    const filters: Array<[string, unknown]> = [];
    let single = false;

    const run = () => {
      const rows = tables[table].filter((r) =>
        filters.every(([c, v]) => r[c] === v),
      );
      if (single) {
        return rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { message: 'no rows' } };
      }
      return { data: rows, error: null };
    };

    const builder: any = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      single: () => {
        single = true;
        return builder;
      },
      upsert: vi.fn((row: any) => {
        const idx = tables[table].findIndex(
          (r) => (r.id ?? r.user_id) === (row.id ?? row.user_id),
        );
        if (idx >= 0) tables[table][idx] = { ...tables[table][idx], ...row };
        else tables[table].push(row);
        return Promise.resolve({ data: null, error: null });
      }),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(res, rej),
    };
    return builder;
  });

  return {
    mockFrom: from,
    mockGetUserById: vi.fn(),
    mockTables: tables,
  };
});

vi.mock('./supabase', () => ({
  getSupabaseAdmin: () => ({
    from: mockFrom,
    auth: {
      admin: {
        getUserById: mockGetUserById,
      },
    },
  }),
  isSupabaseConfigured: () => true,
}));

import { CoachMemoryBank, type CoachProfile } from './coachMemory';

function makeProfile(userId: string): CoachProfile {
  return {
    userId,
    name: 'Elena',
    readingGoals: ['Deep reading'],
    preferredDifficulty: 'hard',
    availableMinutesPerDay: 30,
    activeBooks: [],
    completedBooks: [],
    vocabularyBank: [],
    engagementSignals: [],
    streak: {
      currentStreak: 4,
      longestStreak: 12,
      lastReadDate: '2026-11-28',
      totalSessions: 10,
      totalMinutes: 250,
    },
    lastActive: '2026-11-28T10:00:00Z',
    onboarded: true,
  };
}

describe('CoachMemoryBank.saveProfile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTables.users = [];
  });

  it('skips Supabase writes for guest:* and non-UUID user IDs', async () => {
    const bank = new CoachMemoryBank();
    await bank.saveProfile(makeProfile('guest:reader_1'));
    await bank.saveProfile(makeProfile('test_user_123'));

    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('persists profile fields to public.users via upsert for valid UUID users', async () => {
    const uuid = '11111111-2222-4333-8444-555555555555';
    mockTables.users = [{ id: uuid, email: 'elena@readwell.test' }];

    const bank = new CoachMemoryBank();
    await bank.saveProfile(makeProfile(uuid));

    expect(mockTables.users[0]).toMatchObject({
      id: uuid,
      email: 'elena@readwell.test',
      display_name: 'Elena',
      reading_level: 'advanced',
      daily_goal_minutes: 30,
      streak_current: 4,
      streak_best: 12,
    });
  });

  it('guards invalid engagementSignals and null streak in saveProfile and getProfile', async () => {
    const bank = new CoachMemoryBank();
    const guestId = 'guest:corrupt_guard';

    await bank.saveProfile({
      ...makeProfile(guestId),
      engagementSignals: 12345 as any,
      streak: null as any,
    });

    const p1 = await bank.getProfile(guestId);
    expect(Array.isArray(p1.engagementSignals)).toBe(true);
    expect(p1.engagementSignals).toEqual([]);
    expect(p1.streak).toEqual({
      currentStreak: 0,
      longestStreak: 0,
      lastReadDate: '',
      totalSessions: 0,
      totalMinutes: 0,
    });

    await bank.saveProfile({
      ...makeProfile(guestId),
      engagementSignals: 'not-array' as any,
      streak: null as any,
    });

    const p2 = await bank.getProfile(guestId);
    expect(Array.isArray(p2.engagementSignals)).toBe(true);
    expect(p2.engagementSignals).toEqual([]);
    expect(p2.streak.currentStreak).toBe(0);
  });
});
