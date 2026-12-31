import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from './AuthContext';
import { useEntitlements } from './EntitlementContext';
import { APP_LANGUAGE_STORAGE_KEY, useLanguage } from './LanguageContext';
import { tryResolveAppLanguage } from '@/i18n';
import { isSupabaseConfigured, supabase } from '../utils/supabase';
import {
  UserProfile,
  Book,
  ReadingSession,
  DailyActivity,
  BadgeKey,
  Segment,
  Quiz,
} from '@/types';
import { deletePdfPages } from '@/utils/api';
import { removeBookFromReviewQueue } from '@/utils/reviewQueue';
import { calculateReadingMinutes, evaluateStreakTransition, getLevelFromXp, todayDate } from '@/utils/xp';
import { runOrphanCleanup, type PendingPdfImport } from './orphanCleanup';
import { applyOcrMigration, parsePendingImports } from '../utils/ocr';
import { parseStoredJson, isArray } from '../utils/safeStorage';
import {
  getProfileFromDb,
  saveProfileToDb,
  getBooksFromDb,
  saveBookToDb,
  deleteBookFromDb,
  getSessionsFromDb,
  saveSessionToDb,
  getDailyActivitiesFromDb,
  saveDailyActivityToDb,
} from '../utils/supabaseDb';

const STORAGE_KEYS = {
  PENDING_PDF_IMPORTS: '@readwell/pending-pdf-imports',
  PENDING_PDF_DELETIONS: '@readwell/pending-pdf-deletions',
};

export const DEFAULT_PROFILE: UserProfile = {
  name: '',
  ageGroup: 'adult',
  readingLevel: 'intermediate',
  interests: [],
  dailyGoalMinutes: 20,
  xp: 0,
  xpDomains: { general: 0, fiction: 0, technical: 0, science: 0 },
  level: 1,
  comprehensionScore: 0,
  comprehensionTrend: 'flat',
  streakCurrent: 0,
  streakBest: 0,
  lastReadDate: null,
  streakFreezeCount: 0,
  lastStreakFreezeEarnedAt: null,
  lastStreakFreezeUsedDate: null,
  badges: [],
  onboardingComplete: false,
  totalMinutesRead: 0,
  totalBooksFinished: 0,
  createdAt: new Date().toISOString(),
};

interface AppContextType {
  profile: UserProfile;
  books: Book[];
  sessions: ReadingSession[];
  dailyActivities: DailyActivity[];
  isLoading: boolean;
  saveProfile: (profile: UserProfile) => Promise<void>;
  updateProfile: (partial: Partial<UserProfile>) => Promise<void>;
  addBook: (book: Book) => Promise<void>;
  updateBook: (id: string, partial: Partial<Book>) => Promise<void>;
  deleteBook: (id: string) => Promise<void>;
  cacheSegmentQuiz: (bookId: string, segmentIndex: number, quiz: Quiz) => Promise<void>;
  completeSession: (
    session: Omit<ReadingSession, 'id'>,
    opts?: { bookFinished?: boolean; isPerfectQuiz?: boolean }
  ) => Promise<{ newBadges: BadgeKey[] }>;
  recordReadAloudPractice: (params: {
    bookId: string;
    paragraphKey: string;
    secondsPracticed: number;
    xpEarned: number;
  }) => Promise<number>;
  getTodayActivity: () => DailyActivity | null;
  getBookById: (id: string) => Book | undefined;
  registerPendingPdfImport: (serverBookId: string) => Promise<void>;
  clearPendingPdfImport: (serverBookId: string) => Promise<void>;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const { isPro } = useEntitlements();
  const rewardedPracticeKeysRef = useRef<Set<string>>(new Set());
  const { language, hasExplicitChoice, setLanguage } = useLanguage();
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [books, setBooks] = useState<Book[]>([]);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [dailyActivities, setDailyActivities] = useState<DailyActivity[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Load from Supabase or Local Storage (wait for auth session hydration first)
  useEffect(() => {
    let isMounted = true;

    if (authLoading) {
      setIsLoading(true);
      return () => {
        isMounted = false;
      };
    }

    setIsLoading(true);

    const load = async () => {
      const currentUserId = user?.uid || 'guest_user';
      try {
        // Load Profile & reconcile preferred language without hydration race
        const loadedProfile = await getProfileFromDb(currentUserId, DEFAULT_PROFILE);
        const storedLangRaw = await AsyncStorage.getItem(APP_LANGUAGE_STORAGE_KEY).catch(() => null);
        const storedLang = tryResolveAppLanguage(storedLangRaw) ?? (hasExplicitChoice ? language : null);
        const profileLang =
          tryResolveAppLanguage(loadedProfile.preferredLanguage) ??
          tryResolveAppLanguage(user?.preferredLanguage);
        const isSignedInAccount = Boolean(user?.uid && user.provider !== 'guest');
        let nextProfile = loadedProfile;
        if (isSignedInAccount) {
          if (profileLang) {
            const existingCulturalTheme = await AsyncStorage.getItem('@readwell/cultural-theme').catch(() => null);
            setLanguage(profileLang, { syncCulturalTheme: !existingCulturalTheme }).catch(() => {});
            if (loadedProfile.preferredLanguage !== profileLang) {
              nextProfile = { ...loadedProfile, preferredLanguage: profileLang };
              saveProfileToDb(currentUserId, nextProfile).catch(() => {});
            }
          } else if (storedLang) {
            nextProfile = { ...loadedProfile, preferredLanguage: storedLang };
            saveProfileToDb(currentUserId, nextProfile).catch(() => {});
            if (isSupabaseConfigured()) {
              supabase.auth.updateUser({ data: { preferred_language: storedLang } }).catch(() => {});
            }
          }
        } else {
          if (storedLang) {
            if (loadedProfile.preferredLanguage !== storedLang) {
              nextProfile = { ...loadedProfile, preferredLanguage: storedLang };
              saveProfileToDb(currentUserId, nextProfile).catch(() => {});
            }
          } else if (profileLang) {
            const existingCulturalTheme = await AsyncStorage.getItem('@readwell/cultural-theme').catch(() => null);
            setLanguage(profileLang, { syncCulturalTheme: !existingCulturalTheme }).catch(() => {});
          }
        }
        if (isMounted) setProfile(nextProfile);

        // Load Books
        const loadedBooks = await getBooksFromDb(currentUserId);
        const { books: migratedBooks, dirty } = applyOcrMigration(loadedBooks);
        if (isMounted) setBooks(migratedBooks);
        if (dirty) {
          migratedBooks.forEach(b => saveBookToDb(currentUserId, b));
        }

        // Load Sessions
        const loadedSessions = await getSessionsFromDb(currentUserId);
        if (isMounted) setSessions(loadedSessions);

        // Load Daily Activities
        const loadedDaily = await getDailyActivitiesFromDb(currentUserId);
        if (isMounted) setDailyActivities(loadedDaily);

        // Orphan PDF cleanup
        const pendingRaw = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_IMPORTS);
        const pending = parsePendingImports(pendingRaw);
        if (pending !== null) {
          const { stillPending } = await runOrphanCleanup(
            pending,
            migratedBooks,
            Date.now(),
            (bookId) => deletePdfPages(bookId).catch(() => {})
          );
          await AsyncStorage.setItem(STORAGE_KEYS.PENDING_PDF_IMPORTS, JSON.stringify(stillPending));
        }

        // ── Pending deletion retry ─────────────────────────────────────────
        // If deletePdfPages failed (e.g. device was offline) when the user
        // deleted a book, the serverBookId was left in PENDING_PDF_DELETIONS.
        // On every launch we retry those deletions and remove the ones that
        // succeed.
        const deletionsRaw = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_DELETIONS);
        const { value: pendingDeletions } = parseStoredJson<string[]>(
          deletionsRaw,
          [],
          (v): v is string[] => Array.isArray(v) && v.every(item => typeof item === 'string')
        );
        if (pendingDeletions.length > 0) {
          const results = await Promise.allSettled(
            pendingDeletions.map(bookId => deletePdfPages(bookId)),
          );
          const stillFailing = pendingDeletions.filter((_, i) => results[i].status === 'rejected');
          await AsyncStorage.setItem(
            STORAGE_KEYS.PENDING_PDF_DELETIONS,
            JSON.stringify(stillFailing),
          );
        }
      } catch (e) {
        console.error('Failed to load application data:', e);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    load();

    return () => {
      isMounted = false;
    };
  }, [user?.uid, authLoading]);

  const saveProfile = useCallback(async (p: UserProfile) => {
    const currentUserId = user?.uid || 'guest_user';
    setProfile(p);
    await saveProfileToDb(currentUserId, p);
    const resolvedLang = tryResolveAppLanguage(p.preferredLanguage);
    if (resolvedLang && user?.uid && user.provider !== 'guest' && isSupabaseConfigured()) {
      supabase.auth.updateUser({ data: { preferred_language: resolvedLang } }).catch(() => {});
    }
  }, [user]);

  const updateProfile = useCallback(async (partial: Partial<UserProfile>) => {
    const currentUserId = user?.uid || 'guest_user';
    setProfile(prev => {
      const updated = { ...prev, ...partial };
      saveProfileToDb(currentUserId, updated).catch(console.error);
      return updated;
    });
    const resolvedLang = tryResolveAppLanguage(partial.preferredLanguage);
    if (resolvedLang && user?.uid && user.provider !== 'guest' && isSupabaseConfigured()) {
      supabase.auth.updateUser({ data: { preferred_language: resolvedLang } }).catch(() => {});
    }
  }, [user]);


  const addBook = useCallback(async (book: Book) => {
    const currentUserId = user?.uid || 'guest_user';
    setBooks(prev => {
      const updated = prev.some(b => b.id === book.id)
        ? prev.map(b => (b.id === book.id ? { ...b, ...book } : b))
        : [...prev, book];
      saveBookToDb(currentUserId, book).catch(console.error);
      return updated;
    });
  }, [user]);

  const updateBook = useCallback(async (id: string, partial: Partial<Book>) => {
    const currentUserId = user?.uid || 'guest_user';
    setBooks(prev => {
      const updated = prev.map(b => b.id === id ? { ...b, ...partial } : b);
      const bookDoc = updated.find(b => b.id === id);
      if (bookDoc) {
        saveBookToDb(currentUserId, bookDoc).catch(console.error);
      }
      return updated;
    });
  }, [user]);

  const deleteBook = useCallback(async (id: string) => {
    const currentUserId = user?.uid || 'guest_user';
    removeBookFromReviewQueue(id, currentUserId).catch(() => {});
    setBooks(prev => {
      const book = prev.find(b => b.id === id);
      const updated = prev.filter(b => b.id !== id);
      deleteBookFromDb(currentUserId, id).catch(console.error);

      if (book?.sourceType === 'pdf') {
        const candidateUrl = book.pages?.[0]?.imageUrl || book.originalFileUrl || '';
        const match = candidateUrl.match(/\/objects\/pdf-pages\/([^/]+)\//);
        if (match) {
          const serverBookId = match[1];
          // Enqueue the deletion before attempting it. If the network call
          // fails (e.g. device is offline), the entry stays in the queue and
          // is retried on the next app launch.
          AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_DELETIONS)
            .then(raw => {
              const { value: queue } = parseStoredJson<string[]>(
                raw,
                [],
                (v): v is string[] => Array.isArray(v) && v.every(item => typeof item === 'string')
              );
              if (!queue.includes(serverBookId)) {
                queue.push(serverBookId);
              }
              return AsyncStorage.setItem(
                STORAGE_KEYS.PENDING_PDF_DELETIONS,
                JSON.stringify(queue),
              );
            })
            .then(() => deletePdfPages(serverBookId))
            .then(() => {
              // Deletion succeeded — remove from the queue.
              AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_DELETIONS)
                .then(raw => {
                  const { value: queue } = parseStoredJson<string[]>(
                    raw,
                    [],
                    (v): v is string[] => Array.isArray(v) && v.every(item => typeof item === 'string')
                  );
                  const trimmed = queue.filter(bid => bid !== serverBookId);
                  return AsyncStorage.setItem(
                    STORAGE_KEYS.PENDING_PDF_DELETIONS,
                    JSON.stringify(trimmed),
                  );
                })
                .catch(() => {});
            })
            .catch(() => {
              // Deletion failed (offline or server error). The serverBookId
              // remains in PENDING_PDF_DELETIONS and will be retried on the
              // next app launch.
              console.warn(
                'deleteBook: PDF page deletion failed; will retry on next launch for bookId',
                serverBookId,
              );
            });
        }
      }
      return updated;
    });
  }, [user]);

  const cacheSegmentQuiz = useCallback(async (bookId: string, segmentIndex: number, quiz: Quiz) => {
    const currentUserId = user?.uid || 'guest_user';
    setBooks(prev => {
      const updated = prev.map(b => {
        if (b.id !== bookId) return b;
        const updatedSegments = b.segments.map((s: Segment) =>
          s.index === segmentIndex ? { ...s, quiz } : s
        );
        return { ...b, segments: updatedSegments };
      });
      const bookDoc = updated.find(b => b.id === bookId);
      if (bookDoc) {
        saveBookToDb(currentUserId, bookDoc).catch(console.error);
      }
      return updated;
    });
  }, [user]);

  const completeSession = useCallback(async (
    sessionData: Omit<ReadingSession, 'id'>,
    opts: { bookFinished?: boolean; isPerfectQuiz?: boolean } = {}
  ): Promise<{ newBadges: BadgeKey[] }> => {
    const currentUserId = user?.uid || 'guest_user';
    const session: ReadingSession = {
      ...sessionData,
      id: Date.now().toString() + Math.random().toString(36).substring(2, 9),
    };

    setSessions(prev => {
      const updated = [session, ...prev];
      saveSessionToDb(currentUserId, session).catch(console.error);
      return updated;
    });

    const today = todayDate();
    const minutesRead = calculateReadingMinutes(session.secondsRead);

    setDailyActivities(prev => {
      const existing = prev.find(a => a.date === today);
      const newMinutes = (existing?.minutesRead ?? 0) + minutesRead;
      const newXp = (existing?.xpEarned ?? 0) + session.xpEarned;
      const act = { date: today, minutesRead: newMinutes, xpEarned: newXp, goalMet: newMinutes >= profile.dailyGoalMinutes };
      
      saveDailyActivityToDb(currentUserId, act).catch(console.error);

      if (existing) {
        return prev.map(a => a.date === today ? act : a);
      } else {
        return [act, ...prev];
      }
    });

    const newTotalXp = profile.xp + session.xpEarned;

    const updatedSessions = [session, ...sessions];
    // Only count sessions where a quiz was actually scored (> 0 or non-skipped)
    const scoredSessions = updatedSessions
      .filter((s) => s.comprehensionScore > 0)
      .slice(0, 20);
    let newComprehensionScore = profile.comprehensionScore || 0;
    let newComprehensionTrend: 'up' | 'down' | 'flat' = profile.comprehensionTrend || 'flat';

    if (scoredSessions.length > 0 && session.comprehensionScore > 0) {
      let totalWeight = 0;
      let weightedSum = 0;
      scoredSessions.forEach((s, index) => {
        const weight = Math.pow(0.9, index);
        weightedSum += (s.comprehensionScore || 0) * weight;
        totalWeight += weight;
      });
      const calculatedScore = Math.round(weightedSum / totalWeight);

      const oldScore = profile.comprehensionScore || 0;
      if (oldScore > 0) {
        if (calculatedScore > oldScore + 2) newComprehensionTrend = 'up';
        else if (calculatedScore < oldScore - 2) newComprehensionTrend = 'down';
        else newComprehensionTrend = 'flat';
      }

      newComprehensionScore = calculatedScore;
    }

    const newXpDomains = {
      ...profile.xpDomains,
      general: (profile.xpDomains?.general || 0) + session.xpEarned,
    };
    const newLevel = getLevelFromXp(newTotalXp);
    const newTotalMinutes = profile.totalMinutesRead + minutesRead;

    const streakTransition = evaluateStreakTransition({
      lastReadDate: profile.lastReadDate,
      today,
      streakCurrent: profile.streakCurrent,
      streakFreezeCount: profile.streakFreezeCount ?? 0,
      isPro,
      lastStreakFreezeEarnedAt: profile.lastStreakFreezeEarnedAt ?? null,
      lastStreakFreezeUsedDate: profile.lastStreakFreezeUsedDate ?? null,
    });
    const newStreak = streakTransition.nextStreak;

    const newTotalBooksFinished = profile.totalBooksFinished + (opts.bookFinished ? 1 : 0);

    const newBadges: BadgeKey[] = [];
    const hour = new Date().getHours();
    if (!profile.badges.includes('night-owl') && hour >= 22) newBadges.push('night-owl');
    if (!profile.badges.includes('early-bird') && hour < 7) newBadges.push('early-bird');
    if (!profile.badges.includes('streak-7') && newStreak >= 7) newBadges.push('streak-7');
    if (!profile.badges.includes('streak-30') && newStreak >= 30) newBadges.push('streak-30');
    if (!profile.badges.includes('bookworm') && newTotalMinutes >= 100) newBadges.push('bookworm');
    if (!profile.badges.includes('comeback') && profile.lastReadDate) {
      const lastDate = new Date(profile.lastReadDate);
      const diff = Math.floor((Date.now() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
      if (diff >= 7) newBadges.push('comeback');
    }
    if (!profile.badges.includes('first-book') && newTotalBooksFinished >= 1) newBadges.push('first-book');
    if (!profile.badges.includes('perfect-quiz') && opts.isPerfectQuiz) newBadges.push('perfect-quiz');

    const updatedProfile: UserProfile = {
      ...profile,
      xp: newTotalXp,
      comprehensionScore: newComprehensionScore,
      comprehensionTrend: newComprehensionTrend,
      xpDomains: newXpDomains,
      level: newLevel,
      streakCurrent: newStreak,
      streakBest: Math.max(profile.streakBest, newStreak),
      lastReadDate: today,
      streakFreezeCount: streakTransition.nextFreezeCount,
      lastStreakFreezeEarnedAt: streakTransition.nextLastFreezeEarnedAt,
      lastStreakFreezeUsedDate: streakTransition.nextLastFreezeUsedDate,
      totalMinutesRead: newTotalMinutes,
      totalBooksFinished: newTotalBooksFinished,
      badges: [...profile.badges, ...newBadges],
    };
    setProfile(updatedProfile);
    saveProfileToDb(currentUserId, updatedProfile).catch(console.error);

    return { newBadges };
  }, [profile, sessions, user, isPro]);

  const recordReadAloudPractice = useCallback(
    async (params: {
      bookId: string;
      paragraphKey: string;
      secondsPracticed: number;
      xpEarned: number;
    }): Promise<number> => {
      const currentUserId = user?.uid || 'guest_user';
      const safeSeconds = Math.max(0, Math.round(params.secondsPracticed || 0));
      const safeXp = Math.max(0, Math.min(25, Math.round(params.xpEarned || 0)));
      const dedupeKey = `${params.bookId}:${params.paragraphKey}`;

      const alreadyRewarded = rewardedPracticeKeysRef.current.has(dedupeKey);
      const awardedXp = alreadyRewarded ? 0 : safeXp;
      if (awardedXp > 0) {
        rewardedPracticeKeysRef.current.add(dedupeKey);
      }

      const minutesAdded = calculateReadingMinutes(safeSeconds);
      if (awardedXp === 0 && minutesAdded === 0) {
        return 0;
      }

      const today = todayDate();
      setDailyActivities((prev) => {
        const existing = prev.find((a) => a.date === today);
        const newMinutes = (existing?.minutesRead ?? 0) + minutesAdded;
        const newXp = (existing?.xpEarned ?? 0) + awardedXp;
        const act: DailyActivity = {
          date: today,
          minutesRead: newMinutes,
          xpEarned: newXp,
          goalMet: newMinutes >= profile.dailyGoalMinutes,
        };
        saveDailyActivityToDb(currentUserId, act).catch(console.error);
        if (existing) {
          return prev.map((a) => (a.date === today ? act : a));
        }
        return [act, ...prev];
      });

      const newTotalXp = profile.xp + awardedXp;
      const newXpDomains = {
        ...profile.xpDomains,
        general: (profile.xpDomains?.general || 0) + awardedXp,
      };
      const streakTransition = evaluateStreakTransition({
        lastReadDate: profile.lastReadDate,
        today,
        streakCurrent: profile.streakCurrent,
        streakFreezeCount: profile.streakFreezeCount ?? 0,
        isPro,
        lastStreakFreezeEarnedAt: profile.lastStreakFreezeEarnedAt ?? null,
        lastStreakFreezeUsedDate: profile.lastStreakFreezeUsedDate ?? null,
      });

      const updatedProfile: UserProfile = {
        ...profile,
        xp: newTotalXp,
        xpDomains: newXpDomains,
        level: getLevelFromXp(newTotalXp),
        streakCurrent: streakTransition.nextStreak,
        streakBest: Math.max(profile.streakBest, streakTransition.nextStreak),
        lastReadDate: today,
        streakFreezeCount: streakTransition.nextFreezeCount,
        lastStreakFreezeEarnedAt: streakTransition.nextLastFreezeEarnedAt,
        lastStreakFreezeUsedDate: streakTransition.nextLastFreezeUsedDate,
        totalMinutesRead: profile.totalMinutesRead + minutesAdded,
      };
      setProfile(updatedProfile);
      saveProfileToDb(currentUserId, updatedProfile).catch(console.error);

      return awardedXp;
    },
    [profile, user, isPro],
  );

  const getTodayActivity = useCallback((): DailyActivity | null => {
    const today = todayDate();
    return dailyActivities.find(a => a.date === today) ?? null;
  }, [dailyActivities]);

  const getBookById = useCallback((id: string): Book | undefined => {
    return books.find(b => b.id === id);
  }, [books]);

  const registerPendingPdfImport = useCallback(async (serverBookId: string) => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_IMPORTS);
      const existing: PendingPdfImport[] = parsePendingImports(raw) ?? [];
      const filtered = existing.filter(e => e.serverBookId !== serverBookId);
      filtered.push({ serverBookId, registeredAt: new Date().toISOString() });
      await AsyncStorage.setItem(STORAGE_KEYS.PENDING_PDF_IMPORTS, JSON.stringify(filtered));
    } catch (e) {
      console.warn('registerPendingPdfImport failed', e);
    }
  }, []);

  const clearPendingPdfImport = useCallback(async (serverBookId: string) => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_PDF_IMPORTS);
      if (!raw) return;
      const existing: PendingPdfImport[] = parsePendingImports(raw) ?? [];
      const filtered = existing.filter(e => e.serverBookId !== serverBookId);
      await AsyncStorage.setItem(STORAGE_KEYS.PENDING_PDF_IMPORTS, JSON.stringify(filtered));
    } catch (e) {
      console.warn('clearPendingPdfImport failed', e);
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        profile,
        books,
        sessions,
        dailyActivities,
        isLoading,
        saveProfile,
        updateProfile,
        addBook,
        updateBook,
        deleteBook,
        cacheSegmentQuiz,
        completeSession,
        recordReadAloudPractice,
        getTodayActivity,
        getBookById,
        registerPendingPdfImport,
        clearPendingPdfImport,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
