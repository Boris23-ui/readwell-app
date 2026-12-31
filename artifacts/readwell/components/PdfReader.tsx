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
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  FadeInUp,
  Layout
} from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { Book, Bookmark, Highlight } from '@/types';
import { isUpgradeRequiredError, resolveStorageUrl, simplifyText } from '@/utils/api';
import { type BookBlock, formatSegmentForBookReader, splitIntoParagraphs } from '@/utils/content';
import { lookupWordInsight, type WordInsightResult } from '@/utils/dictionary';
import { speakText, stopSpeaking } from '@/utils/tts';
import { showAlert, showToast } from '@/utils/alert';
import { calculateReadingMinutes, calculateSessionXp } from '@/utils/xp';
import { CoachChatView } from './CoachChatView';
import { OwlMascot } from './OwlMascot';
import { ReadAloudSheet } from './ReadAloudSheet';
import { ReaderTocModal } from './ReaderTocModal';
import { WordInsightPopover } from './WordInsightPopover';
import {
  BookPageView,
  BookLayoutMode,
  PAPER_PALETTES,
  PaperTheme,
} from './BookPageView';
import { PdfOriginalPageViewer } from './PdfOriginalPageViewer';

const DEFAULT_ASPECT = 0.7727; // A4 portrait width/height fallback
const READER_PREFS_KEY = '@readwell/reader-prefs';
const FONT_SIZES = [15, 17, 19, 22] as const;
const PAPER_THEMES: PaperTheme[] = ['paper', 'sepia', 'night'];
const TTS_RATES = [0.8, 1.0, 1.25, 1.5] as const;

// ─── Fullscreen pinch/pan zoom overlay ──────────────────────────────────────

function ZoomOverlay({
  uri,
  aspect,
  onClose,
}: {
  uri: string;
  aspect: number;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [zoomPct, setZoomPct] = useState(100);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const applyScale = (nextScale: number) => {
    const clamped = Math.max(1, Math.min(4, Math.round(nextScale * 100) / 100));
    scale.value = withTiming(clamped);
    savedScale.value = clamped;
    setZoomPct(Math.round(clamped * 100));
    if (clamped <= 1) {
      translateX.value = withTiming(0);
      translateY.value = withTiming(0);
      savedX.value = 0;
      savedY.value = 0;
    }
  };

  const pinch = Gesture.Pinch()
    .onUpdate(e => {
      scale.value = Math.max(1, Math.min(savedScale.value * e.scale, 4));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1) {
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedX.value = 0;
        savedY.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate(e => {
      translateX.value = savedX.value + e.translationX;
      translateY.value = savedY.value + e.translationY;
    })
    .onEnd(() => {
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1) {
        scale.value = withTiming(1);
        savedScale.value = 1;
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedX.value = 0;
        savedY.value = 0;
      } else {
        scale.value = withTiming(2.5);
        savedScale.value = 2.5;
      }
    });

  const composed = Gesture.Simultaneous(pinch, pan, doubleTap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const safeAspect = aspect > 0 ? aspect : DEFAULT_ASPECT;
  const imgW = Math.max(200, Math.min(width - 48, (height - 140) * safeAspect));
  const imgH = imgW / safeAspect;

  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.overlayRoot}>
        <View style={styles.overlayBg}>
          <GestureDetector gesture={composed}>
            <Reanimated.View style={[{ width, height, justifyContent: 'center', alignItems: 'center' }, animatedStyle]}>
              <Image
                source={{ uri }}
                style={{ width: imgW, height: imgH }}
                contentFit="contain"
              />
            </Reanimated.View>
          </GestureDetector>
          <TouchableOpacity
            onPress={onClose}
            style={[
              styles.overlayClose,
              {
                top: Platform.OS === 'web' ? 24 : Math.max(20, insets.top + 12),
                right: Platform.OS === 'web' ? 20 : Math.max(20, insets.right + 12),
              },
            ]}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Feather name="x" size={26} color="#FFF" />
          </TouchableOpacity>
          <View
            style={[
              styles.zoomControlsBar,
              { bottom: Platform.OS === 'web' ? 84 : Math.max(68, insets.bottom + 48) },
            ]}
          >
            <TouchableOpacity
              testID="pdf-zoom-out"
              onPress={() => applyScale(savedScale.value - 0.5)}
              style={styles.zoomControlBtn}
            >
              <Feather name="minus" size={16} color="#FFF" />
            </TouchableOpacity>
            <TouchableOpacity
              testID="pdf-zoom-reset"
              onPress={() => applyScale(1)}
              style={styles.zoomResetBtn}
            >
              <Text style={styles.zoomControlText}>{zoomPct}%</Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="pdf-zoom-in"
              onPress={() => applyScale(savedScale.value + 0.5)}
              style={styles.zoomControlBtn}
            >
              <Feather name="plus" size={16} color="#FFF" />
            </TouchableOpacity>
          </View>
          <View style={styles.overlayHint}>
            <Text style={styles.overlayHintText}>
              {Platform.OS === 'web'
                ? 'Use +/- controls or Esc to close'
                : 'Pinch or double-tap to zoom'}
            </Text>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// ─── PDF Reader Screen ───────────────────────────────────────────────────────

export default function PdfReader({ book }: { book: Book }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { updateBook, completeSession, profile, getTodayActivity } = useApp();
  const { addCard } = useCoach();
  const { hasFeature, openUpgradeModal, refreshEntitlements } = useEntitlements();
  const { effectiveRole, activeKidProfile, sendPresenceHeartbeat } = useFamily();
  const { t } = useLanguage();
  const { width } = useWindowDimensions();
  const isCompactHeader = width < 440;

  const [showFinishCard, setShowFinishCard] = useState(false);
  const [showCoachModal, setShowCoachModal] = useState(false);
  const [coachExcerpt, setCoachExcerpt] = useState<string | null>(null);
  const [showTypographyBar, setShowTypographyBar] = useState(false);
  const [showTocModal, setShowTocModal] = useState(false);
  const [wordInsight, setWordInsight] = useState<WordInsightResult | null>(null);
  const [fontSizeIdx, setFontSizeIdx] = useState(1);
  const [useSerif, setUseSerif] = useState(true);
  const [paperTheme, setPaperTheme] = useState<PaperTheme>('paper');
  const [layoutMode, setLayoutMode] = useState<BookLayoutMode>('classic');
  const [isSimplifying, setIsSimplifying] = useState(false);
  const [simplifiedText, setSimplifiedText] = useState<string | null>(null);
  const [showTtsBar, setShowTtsBar] = useState(false);
  const [showReadAloud, setShowReadAloud] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsBlockIdx, setTtsBlockIdx] = useState(0);
  const [ttsRateIdx, setTtsRateIdx] = useState(1);
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const [zoomPage, setZoomPage] = useState<{ uri: string; aspect: number } | null>(null);
  const [failedPages, setFailedPages] = useState<Set<number>>(new Set());
  const scrollRef = useRef<ScrollView>(null);
  const finishAnim = useRef(new Animated.Value(0)).current;
  const ttsPlayingRef = useRef(false);
  ttsPlayingRef.current = ttsPlaying;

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
          setPaperTheme(parsed.paperTheme);
        }
        if (parsed.layoutMode === 'classic' || parsed.layoutMode === 'separated') {
          setLayoutMode(parsed.layoutMode);
        }
      })
      .catch(() => {});
  }, []);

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
    ).catch(() => {});
  };

  const segmentIndex = Math.max(0, book.currentSegmentIndex || 0);
  const segments = Array.isArray(book.segments) ? book.segments : [];
  const segment = segments[segmentIndex];
  const totalSegments = segments.length;
  const allPages = Array.isArray(book.pages) ? book.pages : [];
  const totalPages = allPages.length;

  const sectionPages = segment
    ? allPages.filter(
        p =>
          p.pageNumber >= (segment.pageStart ?? 1) &&
          p.pageNumber <= (segment.pageEnd ?? totalPages),
      )
    : [];
  const lowConfidencePageCount = sectionPages.filter(page => page.lowConfidence === true).length;
  const sectionHasLowConfidencePages = lowConfidencePageCount > 0;
  const sectionHasOnlyLowConfidencePages =
    sectionHasLowConfidencePages && lowConfidencePageCount === sectionPages.length;

  const [visiblePage, setVisiblePage] = useState(segment?.pageStart ?? 1);
  const activePageRef = useRef(visiblePage);
  activePageRef.current = visiblePage;

  // Send live kid reading presence heartbeat immediately, on page change & every 20s
  useEffect(() => {
    if (effectiveRole !== 'kid' || !activeKidProfile || !book) return;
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
        currentPage: activePageRef.current,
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
  }, [effectiveRole, activeKidProfile?.id, book?.id, book?.title, visiblePage, sendPresenceHeartbeat]);

  // Clear reading status only when PdfReader unmounts
  useEffect(() => {
    if (effectiveRole !== 'kid' || !activeKidProfile || !book) return;
    return () => {
      sendPresenceHeartbeat({ isOnline: true, isReading: false }).catch(() => {});
    };
  }, [effectiveRole, activeKidProfile?.id, book?.id, sendPresenceHeartbeat]);

  const sectionParagraphs = useMemo(() => {
    const fromPages = sectionPages
      .map(p => p.text?.trim())
      .filter((t): t is string => Boolean(t && t.length > 0));
    if (fromPages.length > 0) return fromPages;
    return Array.isArray(segment?.paragraphs)
      ? segment.paragraphs.filter(p => p && p.trim().length > 0)
      : [];
  }, [sectionPages, segment?.paragraphs]);

  const hasReadableSectionText = useMemo(() => {
    const wordCount = sectionParagraphs.join(' ').trim().split(/\s+/).filter(Boolean).length;
    return wordCount >= 20;
  }, [sectionParagraphs]);

  const displayedParagraphs = useMemo(() => {
    if (simplifiedText) {
      const split = splitIntoParagraphs(simplifiedText);
      return split.length > 0 ? split : [simplifiedText];
    }
    return sectionParagraphs;
  }, [simplifiedText, sectionParagraphs]);

  const ttsBlocks = useMemo(
    () => formatSegmentForBookReader(displayedParagraphs).filter(b => b.type !== 'divider'),
    [displayedParagraphs],
  );

  const [viewMode, setViewMode] = useState<'original' | 'study'>('original');
  const activeViewMode: 'original' | 'study' = simplifiedText
    ? 'study'
    : hasReadableSectionText
    ? viewMode
    : 'original';

  // Reset the visible-page indicator & timer whenever the reader advances to a new section.
  useEffect(() => {
    stopSpeaking();
    setTtsPlaying(false);
    setTtsBlockIdx(0);
    setSimplifiedText(null);
    setVisiblePage(segment?.pageStart ?? 1);
    setShowFinishCard(false);
    finishAnim.setValue(0);
    elapsedRef.current = 0;
    setElapsed(0);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [segmentIndex, finishAnim]);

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

  // Warm the disk cache for the current section so a reader can continue
  // through a brief offline period after the pages have loaded once.
  useEffect(() => {
    // Skip prefetching rendered JPEG page images on web when PDF.js vector canvas is active.
    if (Platform.OS === 'web' && Boolean(book.originalFileUrl)) return;

    const sectionUris = sectionPages
      .map(page => resolveStorageUrl(page.imageUrl))
      .filter((uri): uri is string => Boolean(uri));
    if (sectionUris.length === 0) return;

    let cancelled = false;
    Promise.all(sectionUris.map(uri => Image.prefetch(uri, 'disk'))).catch(error => {
      if (!cancelled) {
        console.warn('PDF page prefetch skipped', error);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [book.id, segmentIndex]);

  // Pause the reading timer & stop TTS automatically whenever PdfReader loses focus (e.g. during Quiz)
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
        <TouchableOpacity
          onPress={() => router.replace('/(tabs)')}
        >
          <Text style={[styles.primaryBtnText, { color: colors.mutedForeground }]}>{t('summary.backToHome')}</Text>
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
      const next: Bookmark[] = [
        ...bookmarks,
        {
          id: `bm_${Date.now()}`,
          segmentIndex,
          pageNumber: visiblePage,
          label: `Pages ${segment.pageStart ?? visiblePage}–${segment.pageEnd ?? visiblePage}`,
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
        front: `Key takeaway from ${book.title} (Pages ${segment.pageStart ?? 1}–${segment.pageEnd ?? totalPages})`,
        back: prompt,
        bookTitle: book.title,
        chapter: segmentIndex + 1,
        cardType: 'quote',
      });
      showToast(t('reader.toastFlashcardSaved'), 'success');
    } catch {
      // handled by CoachContext / UpgradeModal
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

  const handleSimplify = async () => {
    const combinedText = sectionParagraphs.join('\n\n').slice(0, 12_000).trim();
    if (!combinedText) return;
    try {
      setIsSimplifying(true);
      const res = await simplifyText(combinedText, 'beginner');
      setSimplifiedText(res.text);
      refreshEntitlements().catch(() => {});
    } catch (err: any) {
      if (isUpgradeRequiredError(err)) return;
      console.error(err);
      await showAlert('Simplify Error', err?.message || 'Failed to simplify section.');
    } finally {
      setIsSimplifying(false);
    }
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

  const handleTakeQuiz = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    stopSpeaking();
    setTtsPlaying(false);
    const secondsRead = elapsedRef.current;
    const sectionWordCount = Array.isArray(segment?.paragraphs)
      ? segment.paragraphs.join(' ').split(/\s+/).filter(Boolean).length
      : 0;
    router.push({
      pathname: '/quiz/[bookId]',
      params: {
        bookId: book.id,
        segmentIndex: String(segmentIndex),
        secondsRead: String(secondsRead),
        wordCount: String(sectionWordCount || 200),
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
      elapsedRef.current = 0;
      setElapsed(0);
      setSimplifiedText(null);
      await updateBook(book.id, { currentSegmentIndex: nextIndex });
      setShowFinishCard(false);
      finishAnim.setValue(0);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  };

  const handlePreviousSection = async () => {
    if (segmentIndex <= 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const prevIndex = segmentIndex - 1;
    elapsedRef.current = 0;
    setElapsed(0);
    setSimplifiedText(null);
    setShowFinishCard(false);
    finishAnim.setValue(0);
    await updateBook(book.id, { currentSegmentIndex: prevIndex });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const clampedWidth = Platform.OS === 'web' ? Math.min(width, 1200) : width;
  const imgWidth = Math.min(clampedWidth - 24, 760);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (activeViewMode === 'study') return;
    // Estimate which page is at the top of the viewport within this section
    const y = e.nativeEvent.contentOffset.y;
    let acc = 0;
    for (const p of sectionPages) {
      const aspect = p.width && p.height ? p.width / p.height : DEFAULT_ASPECT;
      const h = imgWidth / aspect + 24; // + folio & gap
      if (y < acc + h / 2) {
        setVisiblePage(p.pageNumber);
        return;
      }
      acc += h;
    }
    if (sectionPages.length > 0) {
      setVisiblePage(sectionPages[sectionPages.length - 1].pageNumber);
    }
  };

  const onImageError = (pageNumber: number, error: any) => {
    console.error(`PDF page ${pageNumber} failed to load`, error);
    setFailedPages(prev => new Set(prev).add(pageNumber));
  };

  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

  const topPad = Platform.OS === 'web' ? 16 : insets.top;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;
  const progressFraction = totalPages > 0 ? visiblePage / totalPages : 0;
  const fontSize = FONT_SIZES[fontSizeIdx];
  const lineHeight = Math.round(fontSize * 1.72);
  const activePalette = PAPER_PALETTES[paperTheme] ?? PAPER_PALETTES.paper;
  const activeTtsBlockId = ttsPlaying && ttsBlocks[ttsBlockIdx] ? ttsBlocks[ttsBlockIdx].id : null;

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: activeViewMode === 'study' ? activePalette.canvasBg : colors.background },
      ]}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: topPad + 8,
            backgroundColor: activeViewMode === 'study' ? activePalette.pageBg : colors.background,
          },
        ]}
      >
        <TouchableOpacity testID="reader-back-btn" onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather
            name="arrow-left"
            size={20}
            color={activeViewMode === 'study' ? activePalette.ink : colors.foreground}
          />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text
            style={[
              styles.bookTitle,
              { color: activeViewMode === 'study' ? activePalette.ink : colors.foreground },
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {book.title}
          </Text>
          <Text
            style={[
              styles.segmentInfo,
              { color: activeViewMode === 'study' ? activePalette.mutedInk : colors.mutedForeground },
            ]}
          >
            Page {visiblePage} of {totalPages}
            {isCompactHeader ? ` · ${timeStr}` : ''}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          <TouchableOpacity
            testID="reader-toc-btn"
            onPress={() => setShowTocModal(true)}
            accessibilityLabel="Table of contents"
            style={[
              styles.iconPillBtn,
              {
                backgroundColor: activeViewMode === 'study' ? activePalette.calloutBg : colors.card,
                borderColor: activeViewMode === 'study' ? activePalette.border : colors.border,
              },
            ]}
          >
            <Feather name="list" size={14} color={activeViewMode === 'study' ? activePalette.ink : colors.foreground} />
          </TouchableOpacity>
          <TouchableOpacity
            testID="reader-bookmark-btn"
            onPress={handleToggleBookmark}
            accessibilityLabel="Bookmark this section"
            style={[
              styles.iconPillBtn,
              {
                backgroundColor: isBookmarked
                  ? `${colors.honey}33`
                  : activeViewMode === 'study'
                  ? activePalette.calloutBg
                  : colors.card,
                borderColor: isBookmarked
                  ? colors.honeyDeep
                  : activeViewMode === 'study'
                  ? activePalette.border
                  : colors.border,
              },
            ]}
          >
            <Feather
              name="bookmark"
              size={14}
              color={isBookmarked ? colors.honeyDeep : activeViewMode === 'study' ? activePalette.ink : colors.foreground}
            />
          </TouchableOpacity>
          {hasReadableSectionText && (
            <TouchableOpacity
              testID="reader-tts-btn"
              onPress={handleToggleTts}
              accessibilityLabel="Audio listen mode"
              style={[
                styles.iconPillBtn,
                {
                  backgroundColor: showTtsBar
                    ? `${colors.primary}20`
                    : activeViewMode === 'study'
                    ? activePalette.calloutBg
                    : colors.card,
                  borderColor: showTtsBar
                    ? colors.primary
                    : activeViewMode === 'study'
                    ? activePalette.border
                    : colors.border,
                },
              ]}
            >
              <Feather
                name="headphones"
                size={14}
                color={showTtsBar ? colors.primary : activeViewMode === 'study' ? activePalette.ink : colors.foreground}
              />
            </TouchableOpacity>
          )}
          {hasReadableSectionText && (
            <TouchableOpacity
              testID="reader-read-aloud-btn"
              onPress={() => {
                if (!hasFeature('readAloud')) {
                  openUpgradeModal({ feature: 'readAloud' });
                  return;
                }
                if (Platform.OS !== 'web') Haptics.selectionAsync();
                stopSpeaking();
                setTtsPlaying(false);
                setShowReadAloud(true);
              }}
              accessibilityLabel={t('readAloud.title')}
              style={[
                styles.iconPillBtn,
                {
                  backgroundColor: showReadAloud
                    ? `${colors.primary}20`
                    : activeViewMode === 'study'
                    ? activePalette.calloutBg
                    : colors.card,
                  borderColor: showReadAloud
                    ? colors.primary
                    : activeViewMode === 'study'
                    ? activePalette.border
                    : colors.border,
                },
              ]}
            >
              <Feather
                name="mic"
                size={14}
                color={showReadAloud ? colors.primary : activeViewMode === 'study' ? activePalette.ink : colors.foreground}
              />
            </TouchableOpacity>
          )}
          {activeViewMode === 'study' && (
            <TouchableOpacity
              testID="reader-typography-btn"
              onPress={() => {
                if (Platform.OS !== 'web') Haptics.selectionAsync();
                setShowTypographyBar((v) => !v);
              }}
              accessibilityLabel="Reader typography settings"
              style={[
                styles.typeToggleBtn,
                {
                  backgroundColor: showTypographyBar ? `${colors.primary}20` : activePalette.calloutBg,
                  borderColor: showTypographyBar ? colors.primary : activePalette.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.typeToggleText,
                  { color: showTypographyBar ? colors.primary : activePalette.ink },
                ]}
              >
                Aa
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            testID="reader-coach-btn"
            onPress={() => {
              if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setCoachExcerpt(null);
              setShowCoachModal(true);
            }}
            accessibilityLabel="Ask Reading Coach"
            style={[
              styles.coachHeaderBtn,
              isCompactHeader && { paddingHorizontal: 7 },
              { backgroundColor: `${colors.primary}18` },
            ]}
          >
            <OwlMascot size={16} />
            {!isCompactHeader && (
              <Text style={[styles.coachHeaderBtnText, { color: colors.primary }]}>{t('tabs.coach')}</Text>
            )}
          </TouchableOpacity>
          {!isCompactHeader && (
            <Text
              style={[
                styles.timer,
                { color: activeViewMode === 'study' ? activePalette.mutedInk : colors.mutedForeground },
              ]}
            >
              {timeStr}
            </Text>
          )}
        </View>
      </View>

      {/* Audio Listen Mode Bar (reads background text while viewing Original PDF or Study View) */}
      {showTtsBar && (
        <View
          testID="reader-tts-bar"
          style={[
            styles.ttsBar,
            {
              backgroundColor: activeViewMode === 'study' ? activePalette.pageBg : colors.card,
              borderBottomColor: activeViewMode === 'study' ? activePalette.border : colors.border,
            },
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
            style={[
              styles.ttsSpeedBtn,
              {
                borderColor: activeViewMode === 'study' ? activePalette.border : colors.border,
                backgroundColor: activeViewMode === 'study' ? activePalette.calloutBg : colors.muted,
              },
            ]}
          >
            <Text
              style={[
                styles.ttsSpeedText,
                { color: activeViewMode === 'study' ? activePalette.ink : colors.foreground },
              ]}
            >
              {TTS_RATES[ttsRateIdx]}x
            </Text>
          </TouchableOpacity>
          <Text
            style={[
              styles.ttsProgressText,
              { color: activeViewMode === 'study' ? activePalette.mutedInk : colors.mutedForeground },
            ]}
            numberOfLines={1}
          >
            Paragraph {Math.min(ttsBlockIdx + 1, Math.max(1, ttsBlocks.length))} of {Math.max(1, ttsBlocks.length)}
          </Text>
          <TouchableOpacity
            onPress={() => {
              stopSpeaking();
              setTtsPlaying(false);
              setShowTtsBar(false);
            }}
            style={{ padding: 4 }}
          >
            <Feather
              name="x"
              size={16}
              color={activeViewMode === 'study' ? activePalette.mutedInk : colors.mutedForeground}
            />
          </TouchableOpacity>
        </View>
      )}

      {/* Typography & Book Page Controls Drawer */}
      {activeViewMode === 'study' && showTypographyBar && (
        <View
          style={[
            styles.typographyDrawer,
            {
              backgroundColor: activePalette.pageBg,
              borderBottomColor: activePalette.border,
            },
          ]}
        >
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
                    <View style={[styles.paperSwatchDot, { backgroundColor: swatch.ink }]} />
                    <Text style={[styles.paperThemeText, { color: swatch.ink }]}>{swatch.label}</Text>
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
                <Feather name="book-open" size={12} color={layoutMode === 'classic' ? colors.primary : activePalette.ink} />
                <Text style={[styles.layoutModeText, { color: layoutMode === 'classic' ? colors.primary : activePalette.ink }]}>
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
                <Feather name="align-left" size={12} color={layoutMode === 'separated' ? colors.primary : activePalette.ink} />
                <Text style={[styles.layoutModeText, { color: layoutMode === 'separated' ? colors.primary : activePalette.ink }]}>
                  {t('reader.cards')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {/* Progress bar */}
      <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
        <View
          style={[
            styles.progressFill,
            { backgroundColor: book.coverColor, width: `${progressFraction * 100}%` as any },
          ]}
        />
      </View>

      {/* Pages */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { paddingBottom: botPad + 120 }]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
      >
        <View style={styles.topControlsRow}>
          <View style={[styles.segmentTag, { backgroundColor: `${book.coverColor}15`, borderColor: `${book.coverColor}30` }]}>
            <View style={[styles.segmentDot, { backgroundColor: book.coverColor }]} />
            <Text style={[styles.segmentTagText, { color: book.coverColor }]}>
              Section {segmentIndex + 1} of {totalSegments}  •  Pages {segment.pageStart}–{segment.pageEnd}
            </Text>
          </View>

          {hasReadableSectionText && (
            <View
              style={[
                styles.modeSwitcher,
                {
                  backgroundColor: activeViewMode === 'study' ? activePalette.calloutBg : colors.muted,
                  borderColor: activeViewMode === 'study' ? activePalette.border : colors.border,
                },
              ]}
            >
              <TouchableOpacity
                testID="reader-mode-original"
                onPress={() => {
                  if (Platform.OS !== 'web') Haptics.selectionAsync();
                  setSimplifiedText(null);
                  setViewMode('original');
                }}
                style={[
                  styles.modePill,
                  activeViewMode === 'original' && { backgroundColor: colors.card },
                ]}
              >
                <Feather
                  name="file-text"
                  size={12}
                  color={
                    activeViewMode === 'original'
                      ? colors.primary
                      : activeViewMode === 'study'
                      ? activePalette.mutedInk
                      : colors.mutedForeground
                  }
                />
                <Text
                  style={[
                    styles.modePillText,
                    {
                      color:
                        activeViewMode === 'original'
                          ? colors.primary
                          : activeViewMode === 'study'
                          ? activePalette.mutedInk
                          : colors.mutedForeground,
                    },
                  ]}
                >
                  {t('reader.originalPdf')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="reader-mode-study"
                onPress={() => {
                  if (Platform.OS !== 'web') Haptics.selectionAsync();
                  setViewMode('study');
                }}
                style={[
                  styles.modePill,
                  activeViewMode === 'study' && { backgroundColor: activePalette.pageBg },
                ]}
              >
                <Feather
                  name="book-open"
                  size={12}
                  color={activeViewMode === 'study' ? colors.primary : colors.mutedForeground}
                />
                <Text
                  style={[
                    styles.modePillText,
                    { color: activeViewMode === 'study' ? colors.primary : colors.mutedForeground },
                  ]}
                >
                  {t('reader.studyView')}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {book.ocrUsed && (
          <View style={styles.ocrBanner}>
            <Feather name="alert-triangle" size={13} color="#92400E" />
            <Text style={styles.ocrBannerText}>
              {t('reader.ocrBanner')}
            </Text>
          </View>
        )}

        {activeViewMode === 'study' ? (
          <BookPageView
            bookTitle={book.title}
            bookAuthor={book.author}
            coverColor={book.coverColor}
            segmentIndex={segmentIndex}
            totalSegments={totalSegments}
            paragraphs={displayedParagraphs}
            pageRangeLabel={`${segment.pageStart ?? 1}–${segment.pageEnd ?? totalPages}`}
            fontSize={fontSize}
            lineHeight={lineHeight}
            useSerif={useSerif}
            paperTheme={paperTheme}
            layoutMode={layoutMode}
            isSimplified={Boolean(simplifiedText)}
            onExitSimplified={() => {
              setSimplifiedText(null);
              setViewMode('original');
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
        ) : (
          <PdfOriginalPageViewer
            originalFileUrl={book.originalFileUrl}
            originalFileName={book.originalFileName || `${book.title}.pdf`}
            sectionPages={sectionPages}
            totalPages={totalPages}
            containerWidth={clampedWidth}
            failedPages={failedPages}
            onImageError={onImageError}
            onPressZoomImage={(payload) => setZoomPage(payload)}
            onSwitchToStudyView={hasReadableSectionText ? () => setViewMode('study') : undefined}
          />
        )}

        {!showFinishCard && (
          <Reanimated.View entering={FadeInUp.delay(200).springify()} style={styles.readerActions}>
            {segmentIndex > 0 && (
              <TouchableOpacity
                onPress={handlePreviousSection}
                style={[
                  styles.prevPageBtn,
                  {
                    backgroundColor: activeViewMode === 'study' ? activePalette.pageBg : colors.card,
                    borderColor: activeViewMode === 'study' ? activePalette.border : colors.border,
                  },
                ]}
                activeOpacity={0.75}
              >
                <Feather
                  name="chevron-left"
                  size={16}
                  color={activeViewMode === 'study' ? activePalette.ink : colors.foreground}
                />
                <Text
                  style={[
                    styles.prevPageBtnText,
                    { color: activeViewMode === 'study' ? activePalette.ink : colors.foreground },
                  ]}
                >
                  {t('reader.previousSection')}
                </Text>
              </TouchableOpacity>
            )}

            {hasReadableSectionText && !simplifiedText && (
              <TouchableOpacity
                testID="reader-simplify-btn"
                onPress={handleSimplify}
                disabled={isSimplifying}
                style={[
                  styles.coachDiscussBtn,
                  {
                    borderColor: book.coverColor,
                    backgroundColor: activeViewMode === 'study' ? activePalette.pageBg : colors.card,
                  },
                ]}
                activeOpacity={0.75}
              >
                <Feather name="zap" size={15} color={book.coverColor} />
                <Text style={[styles.coachDiscussBtnText, { color: book.coverColor }]}>
                  {isSimplifying ? t('reader.simplifying') : t('reader.simplifySection')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setCoachExcerpt(null);
                setShowCoachModal(true);
              }}
              style={[styles.coachDiscussBtn, { borderColor: book.coverColor, backgroundColor: `${book.coverColor}12` }]}
              activeOpacity={0.8}
            >
              <OwlMascot size={20} variant="reading" />
              <Text style={[styles.coachDiscussBtnText, { color: book.coverColor }]}>
                {t('reader.discussSectionCoach')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="reader-done-btn"
              onPress={showFinish}
              style={[styles.doneBtn, { backgroundColor: book.coverColor }]}
              activeOpacity={0.85}
            >
              <Feather name="check" size={18} color="#FFF" />
              <Text style={styles.doneBtnText}>{t('reader.finishedReadingShort')}</Text>
            </TouchableOpacity>
          </Reanimated.View>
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
                { translateY: finishAnim.interpolate({ inputRange: [0, 1], outputRange: [200, 0] }) },
              ],
              opacity: finishAnim,
            },
          ]}
        >
          <View style={styles.quizCardHandle} />
          <View style={[styles.quizIconCircle, { backgroundColor: `${book.coverColor}20` }]}>
            <Feather name="help-circle" size={26} color={book.coverColor} />
          </View>
          <Text style={[styles.quizCardTitle, { color: colors.foreground }]}>{t('reader.quickCheckTitle')}</Text>
          <Text style={[styles.quizCardSub, { color: colors.mutedForeground }]}>
            {t('reader.quickCheckSub')}
          </Text>
          {sectionHasLowConfidencePages && (
            <View style={styles.quizQualityWarning}>
              <Feather name="alert-triangle" size={16} color="#92400E" />
              <Text style={styles.quizQualityWarningText}>
                {t('reader.blurryScan')}
              </Text>
            </View>
          )}
          {sectionHasLowConfidencePages && (
            <TouchableOpacity
              onPress={handleSkipQuiz}
              style={styles.prominentSkipBtn}
              activeOpacity={0.85}
            >
              <Feather name="skip-forward" size={18} color="#92400E" />
              <Text style={styles.prominentSkipBtnText}>
                {segmentIndex + 1 >= totalSegments ? t('reader.skipAndFinish') : t('reader.skipAndContinue')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            testID="reader-take-quiz-btn"
            onPress={handleTakeQuiz}
            style={[
              styles.quizBtn,
              sectionHasLowConfidencePages
                ? { backgroundColor: colors.card, borderColor: book.coverColor, borderWidth: 1 }
                : { backgroundColor: book.coverColor },
            ]}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.quizBtnText,
                sectionHasLowConfidencePages && { color: book.coverColor },
              ]}
            >
              {t('reader.takeQuiz')}
            </Text>
            <Feather
              name="arrow-right"
              size={18}
              color={sectionHasLowConfidencePages ? book.coverColor : '#FFF'}
            />
          </TouchableOpacity>
          {!sectionHasLowConfidencePages && (
            <TouchableOpacity testID="reader-skip-quiz-btn" onPress={handleSkipQuiz} style={styles.skipBtn}>
              <Text style={[styles.skipBtnText, { color: colors.mutedForeground }]}>
                {segmentIndex + 1 >= totalSegments ? t('reader.skipAndFinish') : t('reader.skipAndContinue')}
              </Text>
            </TouchableOpacity>
          )}
        </Animated.View>
      )}

      {zoomPage && (
        <ZoomOverlay uri={zoomPage.uri} aspect={zoomPage.aspect} onClose={() => setZoomPage(null)} />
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
            chapter: visiblePage,
            totalChapters: totalSegments,
            segmentText: (() => {
              if (coachExcerpt) return coachExcerpt.slice(0, 1500);
              const currentPageText =
                sectionPages.find((p) => p.pageNumber === visiblePage)?.text?.trim() || '';
              const sectionText = segment?.paragraphs?.join('\n\n')?.trim() || '';
              const combined = currentPageText.length >= 60 ? currentPageText : sectionText;
              return combined ? combined.slice(0, 1500) : `Page ${visiblePage} of ${book.title}`;
            })(),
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
  primaryBtn: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12, marginTop: 8 },
  primaryBtnText: { color: '#FFF', fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 8,
  },
  headerCenter: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  bookTitle: { fontSize: 15, fontFamily: 'Newsreader_700Bold', maxWidth: '100%', textAlign: 'center' },
  segmentInfo: { fontSize: 12, fontFamily: 'Inter_400Regular', marginTop: 1 },
  timer: { fontSize: 13, fontFamily: 'Inter_500Medium', minWidth: 42, textAlign: 'right' },
  progressTrack: { height: 3, width: '100%' },
  progressFill: { height: 3 },
  content: { paddingHorizontal: 12, paddingTop: 16, gap: 12 },
  topControlsRow: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  segmentTag: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
    gap: 6,
  },
  segmentDot: { width: 7, height: 7, borderRadius: 3.5 },
  segmentTagText: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  modeSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 12,
    borderWidth: 1,
    gap: 3,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
  },
  modePillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  pageWrap: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
    position: 'relative',
  },
  readerActions: {
    gap: 12,
    marginTop: 8,
    marginHorizontal: 10,
  },
  coachDiscussBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
  },
  coachDiscussBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 16,
  },
  doneBtnText: { color: '#FFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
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
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 12,
  },
  quizCardHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: '#E5E5E5', marginBottom: 8 },
  quizIconCircle: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  quizCardTitle: { fontSize: 20, fontFamily: 'Newsreader_700Bold' },
  quizCardSub: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 20 },
  quizQualityWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.25)',
  },
  quizQualityWarningText: {
    flex: 1,
    color: '#92400E',
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
    lineHeight: 18,
  },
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
  prominentSkipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    justifyContent: 'center',
    backgroundColor: '#FEF3C7',
    borderColor: '#D97706',
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 14,
  },
  prominentSkipBtnText: { color: '#92400E', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  skipBtn: { paddingVertical: 10 },
  skipBtnText: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  overlayRoot: { flex: 1 },
  overlayBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', alignItems: 'center' },
  overlayClose: { position: 'absolute', top: 50, right: 20 },
  zoomControlsBar: {
    position: 'absolute',
    bottom: 84,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(31,28,24,0.85)',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  zoomControlBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomResetBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  zoomControlText: {
    color: '#FFF',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  overlayHint: { position: 'absolute', bottom: 44, alignSelf: 'center' },
  overlayHintText: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontFamily: 'Inter_400Regular' },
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
  ocrBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 4,
  },
  ocrBannerText: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    color: '#92400E',
    lineHeight: 17,
  },
  lowConfidenceBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(254, 243, 199, 0.92)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.25)',
  },
  lowConfidenceBadgeText: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    color: '#92400E',
  },
  imageErrorOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderRadius: 6,
    gap: 6,
  },
  imageErrorText: {
    fontSize: 13,
  },
  coachHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  coachHeaderBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  typeToggleBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  typeToggleText: {
    fontSize: 12.5,
    fontFamily: 'Newsreader_700Bold',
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
  prevPageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderWidth: 1,
  },
  prevPageBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
});
