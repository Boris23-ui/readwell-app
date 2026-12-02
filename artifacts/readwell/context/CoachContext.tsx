import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from './AuthContext';
import { useApp } from './CloudAppContext';
import { useEntitlements } from './EntitlementContext';
import { shouldFetchCoachFlashcards } from './entitlementHelpers';
import {
  CoachMessage,
  StrategyDoc,
  Flashcard,
  CoachDigest,
  Book,
} from '@/types';
import {
  chatWithCoach,
  fetchCoachStrategy,
  fetchCoachDigest,
  fetchCoachFlashcards,
  reviewCoachFlashcard,
  createCoachFlashcard,
  triggerCoachEvolution,
  isUpgradeRequiredError,
} from '@/utils/api';

const CACHE_COACH_MESSAGES = '@readwell/coach-messages';
const CACHE_COACH_FLASHCARDS = '@readwell/coach-flashcards';
const CACHE_COACH_DIGEST_DISMISSED = '@readwell/coach-digest-dismissed';

interface CoachContextType {
  messages: CoachMessage[];
  strategy: StrategyDoc | null;
  digest: CoachDigest | null;
  flashcards: Flashcard[];
  dueFlashcards: Flashcard[];
  isLoading: boolean;
  isSending: boolean;
  selectedBook: Book | null;
  setSelectedBook: (book: Book | null) => void;
  sendMessage: (text: string, customBookContext?: CoachMessage['bookContext']) => Promise<void>;
  reviewCard: (cardId: string, quality: number, front?: string) => Promise<void>;
  addCard: (card: { front: string; back: string; bookTitle?: string; chapter?: number; cardType?: Flashcard['cardType'] }) => Promise<void>;
  evolveStrategy: (reason?: string) => Promise<void>;
  dismissDigest: () => void;
  refreshFlashcards: () => Promise<void>;
  refreshStrategy: () => Promise<void>;
  clearConversation: () => Promise<void>;
}

const CoachContext = createContext<CoachContextType | null>(null);

const DEFAULT_STRATEGY: StrategyDoc = {
  version: 1,
  lastUpdated: new Date().toISOString(),
  tone: 'Encouraging, thoughtful, Socratic',
  difficultyLevel: 0.5,
  preferredQuestionStyle: 'Open-ended Socratic with personal reflection',
  effectiveTactics: ['Connect themes across books', 'Real-world analogies', 'Personal reflection hooks'],
  ineffectiveTactics: ['Pop-quiz interrogation', 'Long lectures'],
  sessionPace: '10-15 minute check-ins',
  evolutionHistory: [],
};

export function CoachProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { books } = useApp();
  const {
    entitlement,
    isLoaded: entitlementLoaded,
    hasFeature,
    openUpgradeModal,
    refreshEntitlements,
  } = useEntitlements();

  const userId = user?.uid || 'guest_user';
  const canUseFlashcards = shouldFetchCoachFlashcards(entitlementLoaded, entitlement);

  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [strategy, setStrategy] = useState<StrategyDoc | null>(DEFAULT_STRATEGY);
  const [digest, setDigest] = useState<CoachDigest | null>(null);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);

  // Keep selectedBook synchronized with books state (progress updates, book deletions, or initial load)
  useEffect(() => {
    if (books.length === 0) {
      if (selectedBook) setSelectedBook(null);
      return;
    }
    if (selectedBook) {
      const updatedMatch = books.find(b => b.id === selectedBook.id);
      if (!updatedMatch) {
        const nextActive = books.find(b => b.status === 'in_progress') || books[0];
        setSelectedBook(nextActive);
      } else if (updatedMatch !== selectedBook) {
        setSelectedBook(updatedMatch);
      }
      return;
    }
    const active = books.find(b => b.status === 'in_progress') || books[0];
    setSelectedBook(active);
  }, [books, selectedBook]);

  // Load cached messages & remote strategy/digest on mount (never fire 402 flashcard fetch for Free users)
  useEffect(() => {
    if (!entitlementLoaded) return;
    let mounted = true;

    const initCoach = async () => {
      try {
        // 1. Load cached messages
        const cached = await AsyncStorage.getItem(`${CACHE_COACH_MESSAGES}_${userId}`);
        if (cached && mounted) {
          try {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const validMessages = parsed.filter(
                m => m && typeof m === 'object' && typeof m.id === 'string' && typeof m.content === 'string'
              );
              if (validMessages.length > 0) {
                setMessages(validMessages);
              }
            }
          } catch {
            // ignore
          }
        }

        // 1b. Load locally cached flashcards only if entitled (or clear on downgrade)
        const cachedCards = canUseFlashcards
          ? await AsyncStorage.getItem(`${CACHE_COACH_FLASHCARDS}_${userId}`)
          : null;
        if (cachedCards && mounted) {
          try {
            const parsedCards = JSON.parse(cachedCards);
            if (Array.isArray(parsedCards)) {
              setFlashcards(parsedCards);
            }
          } catch {
            // ignore
          }
        } else if (!canUseFlashcards && mounted) {
          setFlashcards([]);
        }

        // 2. Fetch Strategy & Digest (and Flashcards ONLY when Pro/entitled)
        const [stratRes, cardsRes, digestRes] = await Promise.allSettled([
          fetchCoachStrategy(userId),
          canUseFlashcards ? fetchCoachFlashcards(userId) : Promise.resolve(null),
          fetchCoachDigest(userId),
        ]);

        if (mounted && stratRes.status === 'fulfilled' && stratRes.value) {
          setStrategy(stratRes.value);
        }

        if (mounted && canUseFlashcards && cardsRes.status === 'fulfilled' && cardsRes.value) {
          const remoteCards: Flashcard[] = cardsRes.value.allCards || [];
          if (remoteCards.length > 0 || !cachedCards) {
            setFlashcards(remoteCards);
            AsyncStorage.setItem(
              `${CACHE_COACH_FLASHCARDS}_${userId}`,
              JSON.stringify(remoteCards),
            ).catch(() => {});
          }
        }

        if (mounted && digestRes.status === 'fulfilled' && digestRes.value) {
          const d = digestRes.value;
          const dismissedDate = await AsyncStorage.getItem(`${CACHE_COACH_DIGEST_DISMISSED}_${userId}`);
          const today = new Date().toISOString().split('T')[0];
          if (dismissedDate !== today && d.daysAway && d.daysAway >= 1) {
            setDigest(d);
          }
        }
      } catch (err) {
        console.warn('Coach initialization notice:', err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    initCoach();
    return () => { mounted = false; };
  }, [userId, entitlementLoaded, canUseFlashcards]);

  // Save messages to cache whenever they update
  const persistMessages = useCallback(async (newMessages: CoachMessage[]) => {
    try {
      await AsyncStorage.setItem(`${CACHE_COACH_MESSAGES}_${userId}`, JSON.stringify(newMessages));
    } catch (err) {
      console.warn('Failed to cache coach messages', err);
    }
  }, [userId]);

  const refreshStrategy = useCallback(async () => {
    try {
      const s = await fetchCoachStrategy(userId);
      setStrategy(s);
    } catch (err) {
      console.warn('Could not refresh coach strategy', err);
    }
  }, [userId]);

  const refreshFlashcards = useCallback(async () => {
    if (!hasFeature('sm2Flashcards')) {
      return;
    }
    try {
      const res = await fetchCoachFlashcards(userId);
      const remoteCards: Flashcard[] = res.allCards || [];
      setFlashcards(remoteCards);
      AsyncStorage.setItem(
        `${CACHE_COACH_FLASHCARDS}_${userId}`,
        JSON.stringify(remoteCards),
      ).catch(() => {});
    } catch (err) {
      if (!isUpgradeRequiredError(err)) {
        console.warn('Could not refresh coach flashcards', err);
      }
    }
  }, [userId, hasFeature]);

  const sendMessage = useCallback(async (
    text: string,
    customBookContext?: CoachMessage['bookContext'],
  ) => {
    if (!text.trim() || isSending) return;

    const derivedBookContext: CoachMessage['bookContext'] | undefined =
      customBookContext ||
      (selectedBook
        ? (() => {
            const safeIdx = Math.min(
              Math.max(0, selectedBook.currentSegmentIndex || 0),
              Math.max(0, selectedBook.segments.length - 1),
            );
            const activeSeg = selectedBook.segments[safeIdx];
            const segText = activeSeg?.paragraphs?.join('\n\n')?.trim()?.slice(0, 1200);
            return {
              bookId: selectedBook.id,
              title: selectedBook.title,
              author: selectedBook.author,
              chapter: safeIdx + 1,
              totalChapters: selectedBook.segments.length,
              segmentText: segText || undefined,
            };
          })()
        : undefined);

    const userMsg: CoachMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: text.trim(),
      timestamp: new Date().toISOString(),
      bookContext: derivedBookContext,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setIsSending(true);

    try {
      const bookContext = userMsg.bookContext
        ? {
            bookId: userMsg.bookContext.bookId,
            title: userMsg.bookContext.title,
            author: userMsg.bookContext.author,
            chapter: userMsg.bookContext.chapter,
            totalChapters: userMsg.bookContext.totalChapters,
            segmentText: userMsg.bookContext.segmentText,
          }
        : undefined;

      const result = await chatWithCoach({
        userId,
        message: userMsg.content,
        bookContext,
      });

      const assistantMsg: CoachMessage = {
        id: `asst_${Date.now()}`,
        role: 'assistant',
        content: result.reply,
        timestamp: new Date().toISOString(),
        strategyVersion: result.strategyVersion,
        agentName: result.agentName,
        intent: result.intent,
        bookContext: userMsg.bookContext,
      };

      const finalMessages = [...nextMessages, assistantMsg];
      setMessages(finalMessages);
      persistMessages(finalMessages);

      if (result.evolved) {
        refreshStrategy();
      }
      if (hasFeature('sm2Flashcards')) {
        refreshFlashcards();
      }
      refreshEntitlements().catch(() => {});
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        const upgradeNote: CoachMessage = {
          id: `upg_${Date.now()}`,
          role: 'assistant',
          content: "You've reached today's Free Coach message limit. Upgrade to ReadWell Pro for unlimited conversations anytime.",
          timestamp: new Date().toISOString(),
        };
        const finalMessages = [...nextMessages, upgradeNote];
        setMessages(finalMessages);
        persistMessages(finalMessages);
      } else {
        console.error('Failed to send coach message', err);
        const fallbackMsg: CoachMessage = {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: "I'm having a brief connection pause, but I'm right here with your book! Tell me what you're thinking about this chapter.",
          timestamp: new Date().toISOString(),
        };
        const finalMessages = [...nextMessages, fallbackMsg];
        setMessages(finalMessages);
        persistMessages(finalMessages);
      }
    } finally {
      setIsSending(false);
    }
  }, [
    userId,
    isSending,
    messages,
    selectedBook,
    persistMessages,
    refreshStrategy,
    refreshFlashcards,
    hasFeature,
    refreshEntitlements,
  ]);

  const reviewCard = useCallback(async (cardId: string, quality: number, front?: string) => {
    if (!hasFeature('sm2Flashcards')) {
      openUpgradeModal({ feature: 'sm2Flashcards' });
      throw new Error('UPGRADE_REQUIRED');
    }
    await reviewCoachFlashcard(userId, cardId, quality, front);
    await refreshFlashcards();
  }, [userId, refreshFlashcards, hasFeature, openUpgradeModal]);

  const addCard = useCallback(async (card: {
    front: string;
    back: string;
    bookTitle?: string;
    chapter?: number;
    cardType?: Flashcard['cardType'];
  }) => {
    if (!hasFeature('sm2Flashcards')) {
      openUpgradeModal({ feature: 'sm2Flashcards' });
      throw new Error('UPGRADE_REQUIRED');
    }
    await createCoachFlashcard(userId, {
      front: card.front,
      back: card.back,
      bookTitle: card.bookTitle || selectedBook?.title || 'General',
      chapter: card.chapter || (selectedBook ? selectedBook.currentSegmentIndex + 1 : 1),
      cardType: card.cardType || 'concept',
    });
    await refreshFlashcards();
  }, [userId, selectedBook, refreshFlashcards, hasFeature, openUpgradeModal]);

  const evolveStrategy = useCallback(async (reason?: string) => {
    try {
      await triggerCoachEvolution(userId, reason);
      await refreshStrategy();
    } catch (err) {
      console.warn('Failed to evolve strategy', err);
    }
  }, [userId, refreshStrategy]);

  const dismissDigest = useCallback(async () => {
    setDigest(null);
    const today = new Date().toISOString().split('T')[0];
    await AsyncStorage.setItem(`${CACHE_COACH_DIGEST_DISMISSED}_${userId}`, today);
  }, [userId]);

  const clearConversation = useCallback(async () => {
    setMessages([]);
    await AsyncStorage.removeItem(`${CACHE_COACH_MESSAGES}_${userId}`);
  }, [userId]);

  const nowIso = new Date().toISOString();
  const dueFlashcards = canUseFlashcards ? flashcards.filter(c => c.nextReview <= nowIso) : [];

  return (
    <CoachContext.Provider
      value={{
        messages,
        strategy,
        digest,
        flashcards,
        dueFlashcards,
        isLoading,
        isSending,
        selectedBook,
        setSelectedBook,
        sendMessage,
        reviewCard,
        addCard,
        evolveStrategy,
        dismissDigest,
        refreshFlashcards,
        refreshStrategy,
        clearConversation,
      }}
    >
      {children}
    </CoachContext.Provider>
  );
}

export function useCoach() {
  const ctx = useContext(CoachContext);
  if (!ctx) {
    throw new Error('useCoach must be used within a CoachProvider');
  }
  return ctx;
}
