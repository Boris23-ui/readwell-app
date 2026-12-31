import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Animated,
  Platform,
  Modal,
  AppState,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { buildBookFromSnapshot, useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import {
  ensureReadableAccent,
  readableTextOnFill,
} from '@/utils/colorContrast';
import PdfReader from '@/components/PdfReader';
import { CoachChatView } from '@/components/CoachChatView';
import { OwlMascot } from '@/components/OwlMascot';
import { ReadAloudSheet } from '@/components/ReadAloudSheet';
import { ReaderTocModal } from '@/components/ReaderTocModal';
import { WordInsightPopover } from '@/components/WordInsightPopover';
import {
  BookPageView,
  BookLayoutMode,
  PAPER_PALETTES,
  PaperTheme,
} from '@/components/BookPageView';
import { OriginalDocumentView } from '@/components/OriginalDocumentView';
import { generateQuiz, isUpgradeRequiredError, simplifyText } from '@/utils/api';
import {
  type BookBlock,
  formatSegmentForBookReader,
  isTextQualityTooLow,
  splitIntoParagraphs,
} from '@/utils/content';
import { lookupWordInsight, type WordInsightResult } from '@/utils/dictionary';
import { speakText, stopSpeaking } from '@/utils/tts';
import { showAlert, showToast } from '@/utils/alert';
import { calculateReadingMinutes, calculateSessionXp } from '@/utils/xp';
import type { Bookmark, Highlight } from '@/types';

const READER_PREFS_KEY = '@readwell/reader-prefs';
const FONT_SIZES = [15, 17, 19, 22] as const;
const PAPER_THEMES: PaperTheme[] = ['paper', 'sepia', 'night'];
const TTS_RATES = [0.8, 1.0, 1.25, 1.5] as const;

export default function ReaderScreen() {
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isCompactHeader = width < 440;
  const {
    getBookById,
    addBook,
    updateBook,
    completeSession,
    cacheSegmentQuiz,
    profile,
    getTodayActivity,
  } = useApp();
  const { addCard } = useCoach();
  const { isPro, getQuota, hasFeature, openUpgradeModal, refreshEntitlements } = useEntitlements();
  const { effectiveRole, activeKidProfile, sharedBooks, sendPresenceHeartbeat } = useFamily();
  const { t, isRTL } = useLanguage();
  const { isDark } = useThemeMode();
  const rawBook = getBookById(bookId ?? '');
  const fallbackBook = useMemo(() => {
    if (rawBook || !bookId) return undefined;
    const matched = sharedBooks.find(
      (sb) => sb.bookId === bookId || sb.bookSnapshot?.id === bookId,
    );
    return matched ? buildBookFromSnapshot(matched) ?? undefined : undefined;
  }, [rawBook, bookId, sharedBooks]);
  const book = rawBook ?? fallbackBook;

  useEffect(() => {
    if (!rawBook && fallbackBook) {
      addBook(fallbackBook).catch(() => {});
    }
  }, [rawBook, fallbackBook, addBook]);

  const [showFinishCard, setShowFinishCard] = useState(false);
  const [showCoachModal, setShowCoachModal] = useState(false);
  const [coachExcerpt, setCoachExcerpt] = useState<string | null>(null);
  const [showTypographyBar, setShowTypographyBar] = useState(false);
  const [showTocModal, setShowTocModal] = useState(false);
  const [wordInsight, setWordInsight] = useState<WordInsightResult | null>(null);
  const [fontSizeIdx, setFontSizeIdx] = useState(1); // default 17px
  const [useSerif, setUseSerif] = useState(true); // default Newsreader serif for deep reading
  const [paperTheme, setPaperTheme] = useState<PaperTheme>(() => (isDark ? 'night' : 'paper'));
  const hasExplicitPaperThemeRef = useRef(false);
  const [layoutMode, setLayoutMode] = useState<BookLayoutMode>('classic');
  const [readerViewMode, setReaderViewMode] = useState<'original' | 'study'>('original');
  const [isSimplifying, setIsSimplifying] = useState(false);
  const [simplifiedText, setSimplifiedText] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [showTtsBar, setShowTtsBar] = useState(false);
  const [showReadAloud, setShowReadAloud] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsBlockIdx, setTtsBlockIdx] = useState(0);
  const [ttsRateIdx, setTtsRateIdx] = useState(1);
  const [scrollFraction, setScrollFraction] = useState(0);
  const elapsedRef = useRef(0);
  const prefetchedQuizKeyRef = useRef<string | null>(null);
  const keyActionRef = useRef<{
    onEscape: () => void;
    onPrev: () => void;
    onNext: () => void;
    onBookmark: () => void;
    onToc: () => void;
    blocked: boolean;
  } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const finishAnim = useRef(new Animated.Value(0)).current;
  const ttsPlayingRef = useRef(false);
  ttsPlayingRef.current = ttsPlaying;

  // Derived reading state computed unconditionally so all hooks stay above early returns (no React Error #300)
  const segmentIndex = Math.max(0, book?.currentSegmentIndex || 0);
  const segments = Array.isArray(book?.segments) ? book.segments : [];
  const segment = segments[segmentIndex];
  const totalSegments = segments.length;
  const progressFraction =
    totalSegments > 0 ? Math.min(1, (segmentIndex + scrollFraction) / totalSegments) : 0;

  const hasOriginalFile = Boolean(
    (book?.originalFormat === 'html' && book?.originalContent) ||
    (book?.originalFormat === 'image' && book?.originalFileUrl) ||
    ((book?.originalFormat === 'markdown' || book?.originalFormat === 'text') &&
      Boolean(segment?.rawContent)),
  );
  const showingOriginalView = hasOriginalFile && !simplifiedText && readerViewMode === 'original';

  const displayedParagraphs = useMemo(() => {
    if (simplifiedText) {
      const split = splitIntoParagraphs(simplifiedText);
      return split.length > 0 ? split : [simplifiedText];
    }
    return Array.isArray(segment?.paragraphs) ? segment.paragraphs : [];
  }, [simplifiedText, segment?.paragraphs]);

  const ttsBlocks = useMemo(
    () => formatSegmentForBookReader(displayedParagraphs).filter(b => b.type !== 'divider'),
    [displayedParagraphs],
  );

  useEffect(() => {
    AsyncStorage.getItem(READER_PREFS_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (typeof parsed.fontSizeIdx === 'number' && parsed.fontSizeIdx >= 0 && parsed.fontSizeIdx < FONT_SIZES.length) {
          setFontSizeIdx(parsed.fontSizeIdx);
        }
        if (typeof parsed.useSerif === 'boolean') {
          setUseSerif(parsed.useSerif);
        }
        if (parsed.paperTheme === 'paper' || parsed.paperTheme === 'sepia' || parsed.paperTheme === 'night') {
          hasExplicitPaperThemeRef.current = true;
          setPaperTheme(parsed.paperTheme);
        }
        if (parsed.layoutMode === 'classic' || parsed.layoutMode === 'separated') {
          setLayoutMode(parsed.layoutMode);
        }
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (!hasExplicitPaperThemeRef.current) {
      setPaperTheme(isDark ? 'night' : 'paper');
    }
  }, [isDark]);

  const persistReaderPrefs = (
    nextSizeIdx: number,
    nextSerif: boolean,
    nextTheme: PaperTheme = paperTheme,
    nextLayout: BookLayoutMode = layoutMode,
  ) => {
    AsyncStorage.setItem(
      READER_PREFS_KEY,
      JSON.stringify({
        fontSizeIdx: nextSizeIdx,
        useSerif: nextSerif,
        paperTheme: nextTheme,
        layoutMode: nextLayout,
      }),
    ).catch(() => { });
  };

  // Pause the reading timer & stop TTS automatically whenever Reader loses focus (e.g. during Quiz)
  useFocusEffect(
    useCallback(() => {
      const interval = setInterval(() => {
        elapsedRef.current += 1;
        setElapsed(elapsedRef.current);
      }, 1000);
      return () => {
        clearInterval(interval);
        stopSpeaking();
        setTtsPlaying(false);
      };
    }, []),
  );

  // Reset per-segment state whenever the user moves to a different segment
  useEffect(() => {
    stopSpeaking();
    setTtsPlaying(false);
    setTtsBlockIdx(0);
    setSimplifiedText(null);
    setShowFinishCard(false);
    finishAnim.setValue(0);
    elapsedRef.current = 0;
    setElapsed(0);
    setScrollFraction(0);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [segmentIndex, book?.id, finishAnim]);

  // Smart background quiz pre-warm after 15s of genuine reading engagement
  useEffect(() => {
    if (!book || !segment || segment.quiz || elapsed < 15) return;
    if (book.sourceType === 'pdf' && book.pages && book.pages.length > 0) return;

    const prefetchKey = `${book.id}:${segmentIndex}`;
    if (prefetchedQuizKeyRef.current === prefetchKey) return;

    const quizQuota = getQuota('dailyQuizzes');
    const hasHealthyQuota =
      isPro || quizQuota.remaining === null || quizQuota.remaining > 1;
    if (!hasHealthyQuota) return;

    const segmentText = Array.isArray(segment.paragraphs) ? segment.paragraphs.join('\n\n') : '';
    if (isTextQualityTooLow(segmentText)) return;

    prefetchedQuizKeyRef.current = prefetchKey;
    const wordCount = segmentText.split(/\s+/).filter(Boolean).length || 200;

    generateQuiz(
      segmentText,
      profile.readingLevel ?? 'intermediate',
      profile.comprehensionScore ?? 0,
      elapsedRef.current,
      wordCount,
      book.complexityIndex || 1.0,
    )
      .then((data) => {
        if (!Array.isArray(data?.questions) || data.questions.length === 0) return;
        cacheSegmentQuiz(book.id, segmentIndex, {
          questions: data.questions,
          complexityIndex: data.complexityIndex,
        }).catch(() => {});
        refreshEntitlements().catch(() => {});
      })
      .catch(() => {
        // Silent background pre-warm — QuizScreen handles explicit errors if user taps Take Quiz
      });
  }, [
    elapsed,
    book,
    segment,
    segmentIndex,
    isPro,
    getQuota,
    profile.readingLevel,
    profile.comprehensionScore,
    cacheSegmentQuiz,
    refreshEntitlements,
  ]);

  // Web power-reader keyboard shortcuts ([ / ArrowLeft, ] / ArrowRight, b, t, Escape)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const handlers = keyActionRef.current;
      if (!handlers) return;

      if (e.key === 'Escape') {
        handlers.onEscape();
        return;
      }
      if (handlers.blocked) return;

      if (e.key === 'ArrowLeft' || e.key === '[') {
        e.preventDefault();
        handlers.onPrev();
      } else if (e.key === 'ArrowRight' || e.key === ']') {
        e.preventDefault();
        handlers.onNext();
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        handlers.onBookmark();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        handlers.onToc();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isPdfBook = Boolean(book?.sourceType === 'pdf' && book?.pages && book.pages.length > 0);
  const currentPageRef = useRef(segmentIndex + 1);
  currentPageRef.current = segmentIndex + 1;

  // Send live kid reading presence heartbeat immediately & every 20s (pausing when backgrounded)
  useEffect(() => {
    if (effectiveRole !== 'kid' || !activeKidProfile || !book || isPdfBook) return;
    const isActive = () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        return document.visibilityState === 'visible';
      }
      return AppState.currentState === 'active';
    };

    const ping = () => {
      if (!isActive()) return;
      sendPresenceHeartbeat({
        isOnline: true,
        isReading: true,
        bookId: book.id,
        bookTitle: book.title,
        currentPage: currentPageRef.current,
      }).catch(() => {});
    };

    ping();
    const interval = setInterval(ping, 20_000);
    const appStateSub =
      Platform.OS !== 'web'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') ping();
          })
        : null;

    return () => {
      clearInterval(interval);
      appStateSub?.remove();
    };
  }, [effectiveRole, activeKidProfile?.id, book?.id, book?.title, isPdfBook, segmentIndex, sendPresenceHeartbeat]);

  // Clear reading status only when leaving the reader screen
  useEffect(() => {
    if (effectiveRole !== 'kid' || !activeKidProfile || !book || isPdfBook) return;
    return () => {
      sendPresenceHeartbeat({ isOnline: true, isReading: false }).catch(() => {});
    };
  }, [effectiveRole, activeKidProfile?.id, book?.id, isPdfBook, sendPresenceHeartbeat]);

  useEffect(() => {
    if (!ttsPlaying) {
      stopSpeaking();
      return;
    }
    const block = ttsBlocks[ttsBlockIdx];
    if (!block) {
      setTtsPlaying(false);
      setTtsBlockIdx(0);
      return;
    }
    const started = speakText(block.text, {
      rate: TTS_RATES[ttsRateIdx],
      onDone: () => {
        if (!ttsPlayingRef.current) return;
        if (ttsBlockIdx + 1 < ttsBlocks.length) {
          setTtsBlockIdx(idx => idx + 1);
        } else {
          setTtsPlaying(false);
          setTtsBlockIdx(0);
        }
      },
      onError: () => {
        setTtsPlaying(false);
      },
    });
    if (!started) {
      setTtsPlaying(false);
      showToast(t('reader.toastAudioUnavailable'), 'info');
    }
    return () => {
      stopSpeaking();
    };
  }, [ttsPlaying, ttsBlockIdx, ttsRateIdx, ttsBlocks]);

  if (!book) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorText, { color: colors.foreground }]}>{t('quiz.bookNotFound')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={[styles.backLink, { color: colors.primary }]}>{t('quiz.goBack')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (book.sourceType === 'pdf' && book.pages && book.pages.length > 0) {
    return <PdfReader book={book} />;
  }

  if (!segment) {
    const handleRestartBook = async () => {
      await updateBook(book.id, { currentSegmentIndex: 0, status: 'in_progress' });
    };

    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorText, { color: colors.foreground }]}>
          {totalSegments > 0 && segmentIndex >= totalSegments ? t('reader.finishedBook') : t('reader.unableToLoadSection')}
        </Text>
        <TouchableOpacity
          onPress={handleRestartBook}
          style={[styles.primaryBtn, { backgroundColor: colors.primary, marginBottom: 12 }]}
        >
          <Text style={styles.primaryBtnText}>{t('reader.readFromBeginning')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.replace('/(tabs)')}>
          <Text style={[styles.backLink, { color: colors.mutedForeground }]}>{t('summary.backToHome')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const bookmarks: Bookmark[] = Array.isArray(book.bookmarks) ? book.bookmarks : [];
  const highlights: Highlight[] = Array.isArray(book.highlights) ? book.highlights : [];
  const isBookmarked = bookmarks.some(b => b.segmentIndex === segmentIndex);

  const handleToggleBookmark = async () => {
    Haptics.selectionAsync();
    if (isBookmarked) {
      const next = bookmarks.filter(b => b.segmentIndex !== segmentIndex);
      await updateBook(book.id, { bookmarks: next });
      showToast(t('reader.toastBookmarkRemoved'), 'info');
    } else {
      const firstLine = (segment.paragraphs?.[0] || '').trim().slice(0, 48);
      const label = firstLine ? `Section ${segmentIndex + 1}: ${firstLine}…` : `Section ${segmentIndex + 1}`;
      const next: Bookmark[] = [
        ...bookmarks,
        {
          id: `bm_${Date.now()}`,
          segmentIndex,
          label,
          createdAt: new Date().toISOString(),
        },
      ];
      await updateBook(book.id, { bookmarks: next });
      showToast(t('reader.toastBookmarked'), 'success');
    }
  };

  const handleRemoveBookmark = async (bookmarkId: string) => {
    const next = bookmarks.filter(b => b.id !== bookmarkId);
    await updateBook(book.id, { bookmarks: next });
  };

  const handleRemoveHighlight = async (highlightId: string) => {
    const next = highlights.filter(h => h.id !== highlightId);
    await updateBook(book.id, { highlights: next });
    showToast(t('reader.toastHighlightRemoved'), 'info');
  };

  const handleToggleHighlight = async (block: BookBlock) => {
    Haptics.selectionAsync();
    const exists = highlights.some(
      h => h.segmentIndex === segmentIndex && ((h.blockId && h.blockId === block.id) || h.text === block.text),
    );
    const next = exists
      ? highlights.filter(
          h => !(h.segmentIndex === segmentIndex && ((h.blockId && h.blockId === block.id) || h.text === block.text)),
        )
      : [
          ...highlights,
          {
            id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            segmentIndex,
            blockId: block.id,
            text: block.text,
            createdAt: new Date().toISOString(),
          },
        ];
    await updateBook(book.id, { highlights: next });
    showToast(exists ? t('reader.toastHighlightRemoved') : t('reader.toastHighlighted'), 'success');
  };

  const handleSendToFlashcard = async (block: BookBlock) => {
    if (!hasFeature('sm2Flashcards')) {
      openUpgradeModal({ feature: 'sm2Flashcards' });
      return;
    }
    try {
      const prompt = block.text.length > 96 ? `${block.text.slice(0, 93).trim()}…` : block.text;
      await addCard({
        front: `Key takeaway from ${book.title} (Section ${segmentIndex + 1})`,
        back: prompt,
        bookTitle: book.title,
        chapter: segmentIndex + 1,
        cardType: 'quote',
      });
      showToast(t('reader.toastFlashcardSaved'), 'success');
    } catch {
      // 402 handled by CoachContext / UpgradeModal
    }
  };

  const handleSaveWordFlashcard = async (insight: WordInsightResult) => {
    if (!hasFeature('sm2Flashcards')) {
      setWordInsight(null);
      openUpgradeModal({ feature: 'sm2Flashcards' });
      return;
    }
    try {
      await addCard({
        front: `${insight.word} (${insight.partOfSpeech})`,
        back: insight.definition,
        bookTitle: book.title,
        chapter: segmentIndex + 1,
        cardType: 'vocabulary',
      });
      setWordInsight(null);
      showToast(`Saved "${insight.word}" flashcard`, 'success');
    } catch {
      // handled by CoachContext
    }
  };

  const handleToggleTts = () => {
    if (!hasFeature('ttsListen')) {
      openUpgradeModal({ feature: 'ttsListen' });
      return;
    }
    Haptics.selectionAsync();
    if (!showTtsBar) {
      setShowTtsBar(true);
      setTtsBlockIdx(0);
      setTtsPlaying(true);
    } else {
      setTtsPlaying(prev => !prev);
    }
  };

  const handleOpenReadAloud = () => {
    if (!hasFeature('readAloud')) {
      openUpgradeModal({ feature: 'readAloud' });
      return;
    }
    Haptics.selectionAsync();
    stopSpeaking();
    setTtsPlaying(false);
    setShowReadAloud(true);
  };

  const showFinish = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setShowFinishCard(true);
    Animated.spring(finishAnim, {
      toValue: 1,
      useNativeDriver: Platform.OS !== 'web',
      damping: 15,
      stiffness: 150,
    }).start();
  };

  const hideFinish = () => {
    Animated.timing(finishAnim, {
      toValue: 0,
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      setShowFinishCard(false);
    });
  };

  const handleSimplify = async () => {
    if (!segment || !Array.isArray(segment.paragraphs)) return;

    try {
      setIsSimplifying(true);
      const combinedText = segment.paragraphs.join(' ');
      const res = await simplifyText(combinedText, 'beginner');
      setSimplifiedText(res.text);
      refreshEntitlements().catch(() => {});
    } catch (err: any) {
      if (isUpgradeRequiredError(err)) return;
      console.error(err);
      await showAlert('Simplify Error', err?.message || 'Failed to simplify text.');
    } finally {
      setIsSimplifying(false);
    }
  };

  const handleTakeQuiz = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    stopSpeaking();
    setTtsPlaying(false);
    const secondsRead = elapsedRef.current;

    const wordCount = Array.isArray(segment?.paragraphs)
      ? segment.paragraphs.join(' ').split(/\s+/).filter(Boolean).length || 200
      : 200;

    router.push({
      pathname: '/quiz/[bookId]',
      params: {
        bookId: book.id,
        segmentIndex: String(segmentIndex),
        secondsRead: String(secondsRead),
        wordCount: String(wordCount),
      },
    });
  };

  const handleSkipQuiz = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    stopSpeaking();
    setTtsPlaying(false);
    const nextIndex = segmentIndex + 1;
    const secondsRead = elapsedRef.current;

    if (nextIndex >= totalSegments) {
      await updateBook(book.id, { status: 'finished', currentSegmentIndex: nextIndex });
      router.replace({
        pathname: '/session-summary/[bookId]',
        params: {
          bookId: book.id,
          segmentIndex: String(segmentIndex),
          score: '0',
          total: '0',
          secondsRead: String(secondsRead),
          skipped: 'true',
        },
      });
    } else {
      const minutesRead = calculateReadingMinutes(secondsRead);
      if (minutesRead > 0) {
        const todayMinutes = getTodayActivity()?.minutesRead ?? 0;
        const willMeetGoal =
          todayMinutes < profile.dailyGoalMinutes &&
          todayMinutes + minutesRead >= profile.dailyGoalMinutes;
        const xpEarned = calculateSessionXp(minutesRead, 0, 0, willMeetGoal, false);
        await completeSession(
          {
            bookId: book.id,
            startedAt: new Date().toISOString(),
            secondsRead,
            segmentsCompleted: 1,
            comprehensionScore: 0,
            xpEarned,
          },
          { bookFinished: false, isPerfectQuiz: false },
        );
      }
      setSimplifiedText(null);
      setShowFinishCard(false);
      finishAnim.setValue(0);
      elapsedRef.current = 0;
      setElapsed(0);
      await updateBook(book.id, { currentSegmentIndex: nextIndex });
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  };

  const handlePreviousSection = async () => {
    if (segmentIndex <= 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const prevIndex = segmentIndex - 1;
    setSimplifiedText(null);
    setShowFinishCard(false);
    finishAnim.setValue(0);
    elapsedRef.current = 0;
    setElapsed(0);
    await updateBook(book.id, { currentSegmentIndex: prevIndex });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const fontSize = FONT_SIZES[fontSizeIdx];
  const lineHeight = Math.round(fontSize * 1.72);
  const activePalette = PAPER_PALETTES[paperTheme] ?? PAPER_PALETTES.paper;
  const pagePrimary = ensureReadableAccent(colors.primary, activePalette.pageBg, 4.5);
  const pageHoney = ensureReadableAccent(colors.honeyDeep, activePalette.pageBg, 4.5);
  const pageCover = ensureReadableAccent(book.coverColor, activePalette.pageBg, 4.5);
  const cardCover = ensureReadableAccent(book.coverColor, colors.card, 4.5);
  const onCoverText = readableTextOnFill(book.coverColor);

  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

  const topPad = Platform.OS === 'web' ? 16 : insets.top;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;
  const activeTtsBlockId = ttsPlaying && ttsBlocks[ttsBlockIdx] ? ttsBlocks[ttsBlockIdx].id : null;
  const isQuizReady = Boolean(segment.quiz);

  keyActionRef.current = {
    blocked: showCoachModal || showTocModal || Boolean(wordInsight),
    onEscape: () => {
      if (wordInsight) {
        setWordInsight(null);
      } else if (showFinishCard) {
        hideFinish();
      } else if (showTypographyBar) {
        setShowTypographyBar(false);
      } else if (showTtsBar) {
        stopSpeaking();
        setTtsPlaying(false);
        setShowTtsBar(false);
      }
    },
    onPrev: () => {
      if (!showFinishCard && segmentIndex > 0) {
        handlePreviousSection();
      }
    },
    onNext: () => {
      if (!showFinishCard) {
        showFinish();
      }
    },
    onBookmark: () => {
      handleToggleBookmark();
    },
    onToc: () => {
      setShowTocModal(true);
    },
  };

  return (
    <View style={[styles.container, { backgroundColor: activePalette.canvasBg }]}>
      {/* Fixed header */}
      <View
        style={[
          styles.header,
          isCompactHeader && { paddingHorizontal: 10, gap: 6 },
          {
            paddingTop: topPad + 8,
            backgroundColor: activePalette.pageBg,
            borderBottomColor: activePalette.border,
          },
        ]}
      >
        <TouchableOpacity
          testID="reader-back-btn"
          onPress={() => router.back()}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.headerBtn}
        >
          <Feather name={isRTL ? 'arrow-right' : 'arrow-left'} size={20} color={activePalette.ink} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text
            style={[styles.bookTitle, { color: activePalette.ink }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {book.title}
          </Text>
          <View style={[styles.segmentBadge, { backgroundColor: `${pageCover}18` }]}>
            <Text style={[styles.segmentInfo, { color: pageCover }]}>
              Page {segmentIndex + 1} of {totalSegments}
              {isCompactHeader ? ` · ${timeStr}` : ''}
            </Text>
          </View>
        </View>
        <View style={[styles.headerRight, isCompactHeader && { gap: 4 }]}>
          <TouchableOpacity
            testID="reader-toc-btn"
            onPress={() => setShowTocModal(true)}
            accessibilityLabel="Table of contents"
            style={[
              styles.iconPillBtn,
              { backgroundColor: activePalette.calloutBg, borderColor: activePalette.border },
            ]}
          >
            <Feather name="list" size={14} color={activePalette.ink} />
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-bookmark-btn"
            onPress={handleToggleBookmark}
            accessibilityLabel="Bookmark this section"
            style={[
              styles.iconPillBtn,
              {
                backgroundColor: isBookmarked ? `${colors.honey}33` : activePalette.calloutBg,
                borderColor: isBookmarked ? pageHoney : activePalette.border,
              },
            ]}
          >
            <Feather
              name="bookmark"
              size={14}
              color={isBookmarked ? pageHoney : activePalette.ink}
            />
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-tts-btn"
            onPress={handleToggleTts}
            accessibilityLabel="Audio listen mode"
            style={[
              styles.iconPillBtn,
              {
                backgroundColor: showTtsBar ? `${pagePrimary}20` : activePalette.calloutBg,
                borderColor: showTtsBar ? pagePrimary : activePalette.border,
              },
            ]}
          >
            <Feather
              name="headphones"
              size={14}
              color={showTtsBar ? pagePrimary : activePalette.ink}
            />
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-read-aloud-btn"
            onPress={handleOpenReadAloud}
            accessibilityLabel={t('readAloud.title')}
            style={[
              styles.iconPillBtn,
              {
                backgroundColor: showReadAloud ? `${pagePrimary}20` : activePalette.calloutBg,
                borderColor: showReadAloud ? pagePrimary : activePalette.border,
              },
            ]}
          >
            <Feather
              name="mic"
              size={14}
              color={showReadAloud ? pagePrimary : activePalette.ink}
            />
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-typography-btn"
            onPress={() => {
              Haptics.selectionAsync();
              setShowTypographyBar((v) => !v);
            }}
            accessibilityLabel="Reader typography settings"
            style={[
              styles.typeToggleBtn,
              {
                backgroundColor: showTypographyBar ? `${pagePrimary}20` : activePalette.calloutBg,
                borderColor: showTypographyBar ? pagePrimary : activePalette.border,
              },
            ]}
          >
            <Text style={[styles.typeToggleText, { color: showTypographyBar ? pagePrimary : activePalette.ink }]}>
              Aa
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-coach-btn"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setCoachExcerpt(null);
              setShowCoachModal(true);
            }}
            accessibilityLabel="Ask Reading Coach"
            style={[
              styles.coachHeaderBtn,
              isCompactHeader && styles.coachHeaderBtnCompact,
              { backgroundColor: `${pagePrimary}18` },
            ]}
          >
            <OwlMascot size={16} />
            {!isCompactHeader && (
              <Text style={[styles.coachHeaderBtnText, { color: pagePrimary }]}>{t('tabs.coach')}</Text>
            )}
          </TouchableOpacity>
          {!isCompactHeader && (
            <View style={styles.headerTimerWrap}>
              <Text style={[styles.timer, { color: activePalette.mutedInk }]}>{timeStr}</Text>
            </View>
          )}
        </View>
      </View>

      {/* Audio Listen Mode Control Bar */}
      {showTtsBar && (
        <View
          testID="reader-tts-bar"
          style={[
            styles.ttsBar,
            { backgroundColor: activePalette.pageBg, borderBottomColor: activePalette.border },
          ]}
        >
          <TouchableOpacity
            onPress={() => setTtsPlaying(p => !p)}
            style={[styles.ttsControlBtn, { backgroundColor: colors.primary }]}
          >
            <Feather name={ttsPlaying ? 'pause' : 'play'} size={14} color="#FFF" />
            <Text style={styles.ttsControlText}>{ttsPlaying ? 'Pause' : 'Listen'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setTtsRateIdx(i => (i + 1) % TTS_RATES.length)}
            style={[styles.ttsSpeedBtn, { borderColor: activePalette.border, backgroundColor: activePalette.calloutBg }]}
          >
            <Text style={[styles.ttsSpeedText, { color: activePalette.ink }]}>
              {TTS_RATES[ttsRateIdx]}x
            </Text>
          </TouchableOpacity>
          <Text style={[styles.ttsProgressText, { color: activePalette.mutedInk }]} numberOfLines={1}>
            {t('reader.paragraphOf', {
              current: Math.min(ttsBlockIdx + 1, Math.max(1, ttsBlocks.length)),
              total: Math.max(1, ttsBlocks.length),
            })}
          </Text>
          <TouchableOpacity
            onPress={() => {
              stopSpeaking();
              setTtsPlaying(false);
              setShowTtsBar(false);
            }}
            style={styles.ttsStopBtn}
          >
            <Feather name="x" size={16} color={activePalette.mutedInk} />
          </TouchableOpacity>
        </View>
      )}

      {/* Typography & Book Page Controls Drawer */}
      {showTypographyBar && (
        <View
          style={[
            styles.typographyDrawer,
            {
              backgroundColor: activePalette.pageBg,
              borderBottomColor: activePalette.border,
            },
          ]}
        >
          {/* Row 1: Font size & Typeface */}
          <View style={styles.typographyRow}>
            <View style={styles.typographyGroup}>
              <TouchableOpacity
                onPress={() => {
                  const next = Math.max(0, fontSizeIdx - 1);
                  setFontSizeIdx(next);
                  persistReaderPrefs(next, useSerif, paperTheme, layoutMode);
                }}
                disabled={fontSizeIdx === 0}
                style={[styles.sizeBtn, { backgroundColor: activePalette.calloutBg, opacity: fontSizeIdx === 0 ? 0.45 : 1 }]}
              >
                <Text style={[styles.sizeBtnText, { color: activePalette.ink }]}>A-</Text>
              </TouchableOpacity>
              <Text style={[styles.sizeIndicator, { color: activePalette.mutedInk }]}>{fontSize}px</Text>
              <TouchableOpacity
                onPress={() => {
                  const next = Math.min(FONT_SIZES.length - 1, fontSizeIdx + 1);
                  setFontSizeIdx(next);
                  persistReaderPrefs(next, useSerif, paperTheme, layoutMode);
                }}
                disabled={fontSizeIdx === FONT_SIZES.length - 1}
                style={[styles.sizeBtn, { backgroundColor: activePalette.calloutBg, opacity: fontSizeIdx === FONT_SIZES.length - 1 ? 0.45 : 1 }]}
              >
                <Text style={[styles.sizeBtnText, { color: activePalette.ink }]}>A+</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.typographyGroup}>
              <TouchableOpacity
                onPress={() => {
                  setUseSerif(true);
                  persistReaderPrefs(fontSizeIdx, true, paperTheme, layoutMode);
                }}
                style={[
                  styles.fontPill,
                  {
                    backgroundColor: useSerif ? `${colors.primary}18` : activePalette.calloutBg,
                    borderColor: useSerif ? colors.primary : activePalette.border,
                  },
                ]}
              >
                <Text style={[styles.fontPillText, { fontFamily: 'Newsreader_600SemiBold', color: useSerif ? colors.primary : activePalette.ink }]}>
                  {t('reader.bookSerif')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setUseSerif(false);
                  persistReaderPrefs(fontSizeIdx, false, paperTheme, layoutMode);
                }}
                style={[
                  styles.fontPill,
                  {
                    backgroundColor: !useSerif ? `${colors.primary}18` : activePalette.calloutBg,
                    borderColor: !useSerif ? colors.primary : activePalette.border,
                  },
                ]}
              >
                <Text style={[styles.fontPillText, { fontFamily: 'Inter_600SemiBold', color: !useSerif ? colors.primary : activePalette.ink }]}>
                  {t('reader.cleanSans')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Row 2: Paper Theme & Paragraph Layout Style */}
          <View style={styles.typographyRow}>
            <View style={styles.typographyGroup}>
              {PAPER_THEMES.map((themeKey) => {
                const swatch = PAPER_PALETTES[themeKey];
                const isSelected = paperTheme === themeKey;
                return (
                  <TouchableOpacity
                    key={themeKey}
                    onPress={() => {
                      Haptics.selectionAsync();
                      hasExplicitPaperThemeRef.current = true;
                      setPaperTheme(themeKey);
                      persistReaderPrefs(fontSizeIdx, useSerif, themeKey, layoutMode);
                    }}
                    style={[
                      styles.paperThemePill,
                      {
                        backgroundColor: swatch.pageBg,
                        borderColor: isSelected ? colors.primary : swatch.border,
                        borderWidth: isSelected ? 2 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.paperSwatchDot,
                        { backgroundColor: swatch.ink },
                      ]}
                    />
                    <Text
                      style={[
                        styles.paperThemeText,
                        { color: swatch.ink },
                      ]}
                    >
                      {swatch.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.typographyGroup}>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync();
                  setLayoutMode('classic');
                  persistReaderPrefs(fontSizeIdx, useSerif, paperTheme, 'classic');
                }}
                style={[
                  styles.layoutModePill,
                  {
                    backgroundColor: layoutMode === 'classic' ? `${colors.primary}18` : activePalette.calloutBg,
                    borderColor: layoutMode === 'classic' ? colors.primary : activePalette.border,
                  },
                ]}
              >
                <Feather
                  name="book-open"
                  size={12}
                  color={layoutMode === 'classic' ? colors.primary : activePalette.ink}
                />
                <Text
                  style={[
                    styles.layoutModeText,
                    { color: layoutMode === 'classic' ? colors.primary : activePalette.ink },
                  ]}
                >
                  {t('reader.bookPage')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync();
                  setLayoutMode('separated');
                  persistReaderPrefs(fontSizeIdx, useSerif, paperTheme, 'separated');
                }}
                style={[
                  styles.layoutModePill,
                  {
                    backgroundColor: layoutMode === 'separated' ? `${colors.primary}18` : activePalette.calloutBg,
                    borderColor: layoutMode === 'separated' ? colors.primary : activePalette.border,
                  },
                ]}
              >
                <Feather
                  name="align-left"
                  size={12}
                  color={layoutMode === 'separated' ? colors.primary : activePalette.ink}
                />
                <Text
                  style={[
                    styles.layoutModeText,
                    { color: layoutMode === 'separated' ? colors.primary : activePalette.ink },
                  ]}
                >
                  {t('reader.cards')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {/* Progress bar */}
      <View style={[styles.progressTrack, { backgroundColor: activePalette.border }]}>
        <View
          style={[
            styles.progressFill,
            { backgroundColor: book.coverColor, width: `${progressFraction * 100}%` as any },
          ]}
        />
      </View>

      {/* Reading content: Original File Foreground (default for imported files) or Study View */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { paddingBottom: botPad + 120 }]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          const maxScroll = Math.max(1, contentSize.height - layoutMeasurement.height);
          const ratio = Math.max(0, Math.min(1, contentOffset.y / maxScroll));
          setScrollFraction(ratio);
        }}
      >
        {hasOriginalFile && (
          <View style={styles.originalSwitcherRow}>
            <View
              style={[
                styles.originalModePillGroup,
                { backgroundColor: activePalette.calloutBg, borderColor: activePalette.border },
              ]}
            >
              <TouchableOpacity
                testID="reader-mode-original"
                onPress={() => {
                  if (Platform.OS !== 'web') Haptics.selectionAsync();
                  setSimplifiedText(null);
                  setReaderViewMode('original');
                }}
                style={[
                  styles.originalModePill,
                  showingOriginalView && { backgroundColor: activePalette.pageBg },
                ]}
              >
                <Feather
                  name="file-text"
                  size={12}
                  color={showingOriginalView ? colors.primary : activePalette.mutedInk}
                />
                <Text
                  style={[
                    styles.originalModePillText,
                    { color: showingOriginalView ? colors.primary : activePalette.mutedInk },
                  ]}
                >
                  {t('reader.originalFile')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="reader-mode-study"
                onPress={() => {
                  if (Platform.OS !== 'web') Haptics.selectionAsync();
                  setReaderViewMode('study');
                }}
                style={[
                  styles.originalModePill,
                  !showingOriginalView && { backgroundColor: activePalette.pageBg },
                ]}
              >
                <Feather
                  name="book-open"
                  size={12}
                  color={!showingOriginalView ? colors.primary : activePalette.mutedInk}
                />
                <Text
                  style={[
                    styles.originalModePillText,
                    { color: !showingOriginalView ? colors.primary : activePalette.mutedInk },
                  ]}
                >
                  {t('reader.studyView')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {showingOriginalView && book.originalFormat ? (
          <OriginalDocumentView
            format={book.originalFormat}
            fileName={book.originalFileName || book.title}
            rawContent={segment.rawContent || displayedParagraphs.join('\n\n')}
            originalHtml={book.originalContent}
            originalFileUrl={book.originalFileUrl}
            segmentIndex={segmentIndex}
            totalSegments={totalSegments}
            fontSize={fontSize}
            lineHeight={lineHeight}
            paperTheme={paperTheme}
            coverColor={book.coverColor}
          />
        ) : (
          <BookPageView
            bookTitle={book.title}
            bookAuthor={book.author}
            coverColor={book.coverColor}
            segmentIndex={segmentIndex}
            totalSegments={totalSegments}
            paragraphs={displayedParagraphs}
            fontSize={fontSize}
            lineHeight={lineHeight}
            useSerif={useSerif}
            paperTheme={paperTheme}
            layoutMode={layoutMode}
            isSimplified={Boolean(simplifiedText)}
            onExitSimplified={() => {
              setSimplifiedText(null);
              if (hasOriginalFile) setReaderViewMode('original');
            }}
            highlights={highlights}
            activeTtsBlockId={activeTtsBlockId}
            onToggleHighlight={handleToggleHighlight}
            onDefineWord={(word, passage) => setWordInsight(lookupWordInsight(word, passage))}
            onSendToFlashcard={handleSendToFlashcard}
            onAskCoachBlock={(block) => {
              setCoachExcerpt(block.text);
              setShowCoachModal(true);
            }}
          />
        )}

        {/* End-of-section actions with balanced vertical rhythm */}
        {!showFinishCard && (
          <View style={styles.readerActions}>
            <View style={styles.secondaryActionRow}>
              {segmentIndex > 0 && (
                <TouchableOpacity
                  onPress={handlePreviousSection}
                  style={[
                    styles.prevPageBtn,
                    {
                      backgroundColor: activePalette.pageBg,
                      borderColor: activePalette.border,
                    },
                  ]}
                  activeOpacity={0.75}
                >
                  <Feather name="chevron-left" size={16} color={activePalette.ink} />
                  <Text style={[styles.prevPageBtnText, { color: activePalette.ink }]}>
                    {t('reader.previousPage')}
                  </Text>
                </TouchableOpacity>
              )}

              {!simplifiedText && (
                <TouchableOpacity
                  testID="reader-simplify-btn"
                  onPress={handleSimplify}
                  style={[
                    styles.simplifyBtn,
                    {
                      flex: 1,
                      borderColor: pageCover,
                      backgroundColor: activePalette.pageBg,
                    },
                  ]}
                  activeOpacity={0.7}
                  disabled={isSimplifying}
                >
                  <Feather name="zap" size={15} color={pageCover} />
                  <Text style={[styles.simplifyBtnText, { color: pageCover }]}>
                    {isSimplifying ? t('reader.simplifying') : t('reader.simplifySection')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setCoachExcerpt(null);
                setShowCoachModal(true);
              }}
              style={[
                styles.coachDiscussBtn,
                {
                  borderColor: pageCover,
                  backgroundColor: activePalette.pageBg,
                },
              ]}
              activeOpacity={0.8}
            >
              <OwlMascot size={20} variant="reading" />
              <Text style={[styles.coachDiscussBtnText, { color: pageCover }]}>
                {t('reader.discussWithCoach')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="reader-done-btn"
              onPress={showFinish}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={[book.coverColor, book.coverColor + 'CC']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.doneBtn}
              >
                <Feather name="check-circle" size={20} color={onCoverText} />
                <Text style={[styles.doneBtnText, { color: onCoverText }]}>{t('reader.finishedReadingPage')}</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Dimmed scrim behind Quick Check sheet */}
      {showFinishCard && (
        <Pressable
          onPress={hideFinish}
          accessibilityLabel="Dismiss quick check sheet"
          style={styles.sheetBackdrop}
        />
      )}

      {/* Quiz prompt card */}
      {showFinishCard && (
        <Animated.View
          style={[
            styles.quizCard,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              paddingBottom: botPad + 16,
              transform: [
                {
                  translateY: finishAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [200, 0],
                  }),
                },
              ],
              opacity: finishAnim,
            },
          ]}
        >
          <View style={styles.quizCardHandle} />
          <View style={[styles.quizIconCircle, { backgroundColor: `${cardCover}20` }]}>
            <Feather name="help-circle" size={26} color={cardCover} />
          </View>
          <Text style={[styles.quizCardTitle, { color: colors.foreground }]}>
            {t('reader.quickCheckTitle')}
          </Text>
          {isQuizReady && (
            <View
              testID="reader-quiz-ready-pill"
              style={[
                styles.quizReadyPill,
                { backgroundColor: `${colors.sage}22`, borderColor: `${colors.sageDeep}55` },
              ]}
            >
              <Feather name="zap" size={12} color={colors.sageDeep} />
              <Text style={[styles.quizReadyPillText, { color: colors.sageDeep }]}>
                {t('reader.quizReadyInstant')}
              </Text>
            </View>
          )}
          <Text style={[styles.quizCardSub, { color: colors.mutedForeground }]}>
            {t('reader.quickCheckSub')}
          </Text>
          <TouchableOpacity
            testID="reader-take-quiz-btn"
            onPress={handleTakeQuiz}
            style={[styles.quizBtn, { backgroundColor: book.coverColor }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.quizBtnText, { color: onCoverText }]}>{t('reader.takeQuiz')}</Text>
            <Feather name={isRTL ? 'arrow-left' : 'arrow-right'} size={18} color={onCoverText} />
          </TouchableOpacity>
          <TouchableOpacity testID="reader-skip-quiz-btn" onPress={handleSkipQuiz} style={styles.skipBtn}>
            <Text style={[styles.skipBtnText, { color: colors.mutedForeground }]}>
              {segmentIndex + 1 >= totalSegments ? t('reader.skipAndFinish') : t('reader.skipAndContinue')}
            </Text>
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* TOC & Bookmarks Drawer */}
      <ReaderTocModal
        visible={showTocModal}
        book={book}
        currentSegmentIndex={segmentIndex}
        onSelectSegment={async (idx) => {
          await updateBook(book.id, { currentSegmentIndex: idx });
        }}
        onRemoveBookmark={handleRemoveBookmark}
        onRemoveHighlight={handleRemoveHighlight}
        onSendHighlightToFlashcard={(hl) =>
          handleSendToFlashcard({ id: hl.blockId || hl.id, type: 'paragraph', text: hl.text })
        }
        onClose={() => setShowTocModal(false)}
      />

      {/* Tap-to-Define Word Insight Popover */}
      <WordInsightPopover
        insight={wordInsight}
        onClose={() => setWordInsight(null)}
        onSaveFlashcard={handleSaveWordFlashcard}
        onAskCoach={(insight) => {
          setWordInsight(null);
          setCoachExcerpt(`Word: "${insight.word}" — ${insight.contextSentence || insight.definition}`);
          setShowCoachModal(true);
        }}
      />

      {/* Read Aloud Practice Sheet (Lire Pro) */}
      <ReadAloudSheet
        visible={showReadAloud}
        onClose={() => setShowReadAloud(false)}
        bookId={book.id}
        bookTitle={book.title}
        bookAuthor={book.author}
        segmentIndex={segmentIndex}
        paragraphs={displayedParagraphs}
        palette={activePalette}
      />

      {/* Coach Chat Sheet Modal */}
      <Modal
        visible={showCoachModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowCoachModal(false)}
      >
        <CoachChatView
          isModal
          onClose={() => setShowCoachModal(false)}
          initialBookContext={{
            bookId: book.id,
            title: book.title,
            author: book.author,
            chapter: segmentIndex + 1,
            totalChapters: totalSegments,
            segmentText: (coachExcerpt || segment?.paragraphs?.join('\n\n') || '').slice(0, 1500),
          }}
        />
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  errorText: { fontSize: 17, fontFamily: 'Inter_500Medium', textAlign: 'center' },
  backLink: { fontSize: 15, fontFamily: 'Inter_500Medium' },
  primaryBtn: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12, marginTop: 8 },
  primaryBtnText: { color: '#FFF', fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  bookTitle: { fontSize: 15.5, fontFamily: 'Newsreader_700Bold', maxWidth: '100%', textAlign: 'center' },
  segmentBadge: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    marginTop: 4,
  },
  segmentInfo: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
  timer: { fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'right' },
  progressTrack: { height: 4, width: '100%' },
  progressFill: { height: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  content: { paddingHorizontal: 14, paddingTop: 18, gap: 0 },
  originalSwitcherRow: {
    width: '100%',
    maxWidth: 780,
    alignSelf: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 12,
  },
  originalModePillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  originalModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 9,
  },
  originalModePillText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  readerActions: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    gap: 12,
    marginTop: 4,
  },
  secondaryActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  prevPageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
  },
  prevPageBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  simplifyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
  },
  simplifyBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 16,
    paddingVertical: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 4,
  },
  doneBtnText: { color: '#FFF', fontSize: 16, fontFamily: 'Newsreader_700Bold' },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    zIndex: 10,
  },
  quizCard: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 11,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 24,
    paddingTop: 16,
    alignItems: 'center',
    gap: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 12,
  },
  quizCardHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5E5E5',
    marginBottom: 8,
  },
  quizIconCircle: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  quizCardTitle: { fontSize: 20, fontFamily: 'Newsreader_700Bold' },
  quizCardSub: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 20 },
  quizBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 32,
    paddingVertical: 14,
    borderRadius: 14,
    width: '100%',
    justifyContent: 'center',
    marginTop: 6,
  },
  quizBtnText: { color: '#FFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  skipBtn: { paddingVertical: 10 },
  skipBtnText: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  coachHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  coachHeaderBtnCompact: {
    paddingHorizontal: 8,
  },
  coachHeaderBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  coachDiscussBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 14,
  },
  coachDiscussBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  typeToggleBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  iconPillBtn: {
    width: 28,
    height: 28,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ttsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  ttsControlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  ttsControlText: {
    color: '#FFF',
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  ttsSpeedBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  ttsSpeedText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  ttsProgressText: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  ttsStopBtn: {
    padding: 4,
  },
  typeToggleText: {
    fontSize: 12.5,
    fontFamily: 'Newsreader_700Bold',
  },
  headerTimerWrap: {
    minWidth: 38,
    alignItems: 'flex-end',
  },
  typographyDrawer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  typographyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  typographyGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sizeBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  sizeBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  sizeIndicator: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
    minWidth: 34,
    textAlign: 'center',
  },
  fontPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  fontPillText: {
    fontSize: 12.5,
  },
  paperThemePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  paperSwatchDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  paperThemeText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  layoutModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
    layoutModeText: {
      fontSize: 12,
      fontFamily: 'Inter_600SemiBold',
    },
    quizReadyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      marginTop: -2,
    },
    quizReadyPillText: {
      fontSize: 11.5,
      fontFamily: 'Inter_600SemiBold',
    },
  });
