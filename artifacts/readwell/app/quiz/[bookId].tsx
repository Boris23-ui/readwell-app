import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useAuth } from '@/context/AuthContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { buildBookFromSnapshot, useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { VoiceDictationButton } from '@/components/VoiceDictationButton';
import { APP_ART } from '@/constants/appArt';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import {
  containsRTLScript,
  ensureReadableAccent,
} from '@/utils/colorContrast';
import { generateQuiz, evaluateReflection } from '@/utils/api';
import { Question, Quiz } from '@/types';
import { calculateReadingMinutes, calculateSessionXp } from '@/utils/xp';
import { isTextQualityTooLow } from '@/utils/content';
import { addMissedQuestion } from '@/utils/reviewQueue';

type QuizGenerationError = Error & { code?: string };

const RETRYABLE_QUIZ_ERROR_CODES = new Set([
  'QUIZ_RATE_LIMITED',
  'GEMINI_RATE_LIMITED',
  'GEMINI_TIMEOUT',
  'GEMINI_INVALID_RESPONSE',
  'GEMINI_UNAVAILABLE',
  'QUIZ_GENERATION_FAILED',
  'NETWORK_ERROR',
]);

function getQuizErrorMessage(
  code: string | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  switch (code) {
    case 'UPGRADE_REQUIRED':
      return t('quiz.errUpgrade');
    case 'NETWORK_ERROR':
      return t('quiz.errNetwork');
    case 'TEXT_TOO_LONG':
      return t('quiz.errTooLong');
    case 'QUIZ_RATE_LIMITED':
    case 'GEMINI_RATE_LIMITED':
      return t('quiz.errRateLimited');
    case 'GEMINI_TIMEOUT':
      return t('quiz.errTimeout');
    case 'GEMINI_AUTH_ERROR':
    case 'GEMINI_NOT_CONFIGURED':
      return t('quiz.errNotConfigured');
    case 'GEMINI_MODEL_UNAVAILABLE':
      return t('quiz.errModelUnavailable');
    case 'GEMINI_INVALID_RESPONSE':
      return t('quiz.errInvalidResponse');
    case 'GEMINI_UNAVAILABLE':
      return t('quiz.errUnavailable');
    case 'QUIZ_GENERATION_FAILED':
      return t('quiz.errGenerationFailed');
    case 'LOCAL_AI_UNAVAILABLE':
      return t('quiz.errLocalUnavailable');
    default:
      return t('quiz.errDefault');
  }
}

export default function QuizScreen() {
  const params = useLocalSearchParams<{
    bookId: string;
    segmentIndex: string;
    secondsRead: string;
    wordCount: string;
  }>();
  const { bookId, segmentIndex: segIdxStr, secondsRead: secondsStr, wordCount: wordCountStr } = params;
  const segmentIndex = parseInt(segIdxStr ?? '0', 10);
  const secondsRead = parseInt(secondsStr ?? '0', 10);
  const wordCount = parseInt(wordCountStr ?? '0', 10);

  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { openUpgradeModal, refreshEntitlements } = useEntitlements();
  const { effectiveRole, activeKidProfile, sharedBooks, reportReadingProgress } = useFamily();
  const { t, isRTL } = useLanguage();
  const { isDark, culturalTheme } = useThemeMode();
  const currentUserId = user?.uid || 'guest_user';
  const { getBookById, addBook, profile, cacheSegmentQuiz, updateBook, getTodayActivity } = useApp();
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

  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [quizAiSource, setQuizAiSource] = useState<'local' | 'cloud' | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadErrorCode, setLoadErrorCode] = useState<string>();
  const [retryNonce, setRetryNonce] = useState(0);
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<(number | string | null)[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [freeText, setFreeText] = useState('');
  const [reflectionFeedback, setReflectionFeedback] = useState('');
  const [slideAnim] = useState(new Animated.Value(0));
  const loadedQuizKeyRef = useRef<string | null>(null);

  const segment = book?.segments[segmentIndex];
  const segmentText = segment?.paragraphs.join('\n\n') ?? '';

  useEffect(() => {
    if (!book) return;
    const targetSegment = book.segments[segmentIndex];
    if (!targetSegment) return;

    const loadKey = `${book.id}:${segmentIndex}:${retryNonce}`;
    if (loadedQuizKeyRef.current === loadKey) return;

    // Check if quiz is already cached
    if (
      targetSegment.quiz &&
      Array.isArray(targetSegment.quiz.questions) &&
      targetSegment.quiz.questions.length > 0
    ) {
      loadedQuizKeyRef.current = loadKey;
      setQuiz(targetSegment.quiz);
      setQuizAiSource(null);
      setAnswers(new Array(targetSegment.quiz.questions.length).fill(null));
      setLoading(false);
      return;
    }

    // Generate quiz
    const text = targetSegment.paragraphs.join('\n\n');

    // Guard against garbled OCR text before hitting the API
    if (isTextQualityTooLow(text)) {
      loadedQuizKeyRef.current = loadKey;
      setLoadError('Text quality too low to generate a useful quiz for this section. The scanned text may be too garbled or short.');
      setLoadErrorCode('TEXT_TOO_SHORT');
      setLoading(false);
      return;
    }

    let cancelled = false;

    // Pass ML inputs: comprehensionScore, secondsRead, wordCount, complexity
    const comprehensionScore = profile.comprehensionScore ?? 0;
    const complexity = book.complexityIndex || 1.0;

    generateQuiz(text, profile.readingLevel ?? 'intermediate', comprehensionScore, secondsRead, wordCount, complexity)
      .then(data => {
        if (cancelled) return;
        const q: Quiz = {
          questions: data.questions,
          complexityIndex: data.complexityIndex,
        };
        loadedQuizKeyRef.current = loadKey;
        setQuiz(q);
        setQuizAiSource(data.aiSource ?? 'cloud');
        setAnswers(new Array(data.questions.length).fill(null));
        setLoading(false);
        refreshEntitlements().catch(() => {});
        cacheSegmentQuiz(book.id, segmentIndex, q).catch(console.warn);
        if (typeof data.complexityIndex === 'number' && Number.isFinite(data.complexityIndex)) {
          updateBook(book.id, { complexityIndex: data.complexityIndex }).catch(console.warn);
        }
      })
      .catch(err => {
        if (cancelled) return;
        console.error('Quiz generation error:', err);
        const error = err as QuizGenerationError;
        if (error?.code === 'TEXT_TOO_SHORT') {
          setLoadError('Text quality too low to generate a useful quiz for this section. The scanned text may be too garbled or short.');
        } else {
          setLoadError(getQuizErrorMessage(error?.code, t));
        }
        setLoadErrorCode(error?.code);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [book, segmentIndex, bookId, profile.readingLevel, retryNonce]);

  const questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
  const totalQ = questions.length;
  const safeCurrentQ = totalQ > 0 ? Math.min(currentQ, totalQ - 1) : 0;
  const question = totalQ > 0 ? questions[safeCurrentQ] : undefined;
  const currentAnswer = answers[safeCurrentQ] ?? null;
  const isLast = totalQ > 0 && safeCurrentQ === totalQ - 1;
  const isCorrect = Boolean(question && !question.isOpenEnded && currentAnswer === question.correctIndex);
  const canReveal = Boolean(
    question && (question.isOpenEnded ? freeText.trim().length > 0 : currentAnswer !== null),
  );

  const handleSelectOption = (idx: number) => {
    if (revealed || !question) return;
    const newAnswers = [...answers];
    newAnswers[safeCurrentQ] = idx;
    setAnswers(newAnswers);
  };

  const handleReveal = () => {
    if (!question) return;
    if (question.isOpenEnded) {
      if (!freeText.trim()) return;
      const newAnswers = [...answers];
      newAnswers[safeCurrentQ] = freeText;
      setAnswers(newAnswers);

      setReflectionFeedback('Evaluating your reflection...');
      evaluateReflection(freeText, question.prompt, segmentText)
        .then(res => setReflectionFeedback(res.feedback))
        .catch(() => setReflectionFeedback('Reflection recorded. There\'s no wrong answer here — it\'s about engaging with the text.'));
    }
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setRevealed(true);
  };

  const handleNext = () => {
    if (!book || !quiz || !question) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

    if (isLast) {
      // Calculate score
      let score = 0;
      questions.forEach((q, i) => {
        if (!q.isOpenEnded) {
          if (answers[i] === q.correctIndex) {
            score++;
          } else if (typeof answers[i] === 'number') {
            // Queue missed questions for spaced repetition review
            addMissedQuestion(book.id, book.title, q, answers[i] as number, currentUserId).catch(console.warn);
          }
        }
      });

      const minutesRead = calculateReadingMinutes(secondsRead);
      const todayMinutes = getTodayActivity()?.minutesRead ?? 0;
      const willMeetGoal =
        todayMinutes < profile.dailyGoalMinutes &&
        todayMinutes + minutesRead >= profile.dailyGoalMinutes;
      const isBookFinished = segmentIndex + 1 >= book.segments.length;
      const mcqCount = questions.filter((q) => !q.isOpenEnded).length;
      const xpEarned = calculateSessionXp(
        minutesRead,
        score,
        mcqCount,
        willMeetGoal,
        isBookFinished,
      );

      // Report quiz completion to parent's Family Chat & Dashboard (fire-and-forget)
      if (effectiveRole === 'kid' && activeKidProfile) {
        const scorePct = mcqCount > 0 ? Math.round((score / mcqCount) * 100) : 100;
        const totalSegs = Math.max(1, book.segments.length);
        const progressPct = isBookFinished
          ? 100
          : Math.min(99, Math.round(((segmentIndex + 1) / totalSegs) * 100));
        const matchingSharedBook =
          sharedBooks.find(
            (sb) =>
              sb.kidId === activeKidProfile.id &&
              (sb.bookId === book.id || sb.bookSnapshot?.id === book.id),
          ) ||
          sharedBooks.find(
            (sb) => sb.bookId === book.id || sb.bookSnapshot?.id === book.id,
          );
        if (matchingSharedBook) {
          reportReadingProgress(matchingSharedBook.id, {
            progressPct,
            quizScore: scorePct,
            completed: isBookFinished,
            kidId: activeKidProfile.id,
          }).catch(() => {});
        }
      }

      const breakdown = questions
        .map((q, i) => `${q.type}:${q.isOpenEnded ? 1 : answers[i] === q.correctIndex ? 1 : 0}`)
        .join(',');

      router.replace({
        pathname: '/session-summary/[bookId]',
        params: {
          bookId: book.id,
          segmentIndex: String(segmentIndex),
          score: String(score),
          total: String(totalQ),
          xpEarned: String(xpEarned),
          secondsRead: String(secondsRead),
          complexityIndex: String(quiz.complexityIndex || 1.0),
          breakdown,
        },
      });
      return;
    }

    // Animate to next question
    const useNative = Platform.OS !== 'web';
    Animated.sequence([
      Animated.timing(slideAnim, { toValue: -1, duration: 150, useNativeDriver: useNative }),
      Animated.timing(slideAnim, { toValue: 1, duration: 0, useNativeDriver: useNative }),
      Animated.timing(slideAnim, { toValue: 0, duration: 200, useNativeDriver: useNative }),
    ]).start();

    setCurrentQ(q => q + 1);
    setRevealed(false);
    setFreeText('');
    setReflectionFeedback('');
  };

  // Must stay above all early returns so React hook order never changes between loading and loaded renders.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (!book || !quiz || !question || loading || Boolean(loadError)) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (!revealed && !question.isOpenEnded && Array.isArray(question.options)) {
        const key = e.key.toLowerCase();
        const optionMap: Record<string, number> = {
          '1': 0, '2': 1, '3': 2, '4': 3,
          a: 0, b: 1, c: 2, d: 3,
        };
        if (key in optionMap && optionMap[key] < question.options.length) {
          e.preventDefault();
          handleSelectOption(optionMap[key]);
          return;
        }
      }

      if (e.key === 'Enter') {
        if (!revealed && canReveal) {
          e.preventDefault();
          handleReveal();
        } else if (revealed) {
          e.preventDefault();
          handleNext();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!book) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorTxt, { color: colors.foreground }]}>{t('quiz.bookNotFound')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={[styles.link, { color: colors.primary }]}>{t('quiz.goBack')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <AmbientArtBackdrop
          source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
          opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'utility')}
          height={360}
        />
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 18,
            backgroundColor: '#FFFDF8',
            borderWidth: 1,
            borderColor: colors.border,
            overflow: 'hidden',
            marginBottom: 4,
          }}
        >
          <Image source={APP_ART.quiz} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
        </View>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={[styles.loadingText, { color: colors.foreground }]}>
          {t('quiz.buildingQuiz')}
        </Text>
        <Text style={[styles.loadingSub, { color: colors.mutedForeground }]}>
          {t('quiz.readingPassageSub')}
        </Text>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.cancelLoadingBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          activeOpacity={0.8}
        >
          <Text style={[styles.link, { color: colors.mutedForeground }]}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const handleContinueReading = () => {
    const minutesRead = calculateReadingMinutes(secondsRead);
    const todayMinutes = getTodayActivity()?.minutesRead ?? 0;
    const willMeetGoal =
      todayMinutes < profile.dailyGoalMinutes &&
      todayMinutes + minutesRead >= profile.dailyGoalMinutes;
    const isBookFinished = segmentIndex + 1 >= book.segments.length;
    const xpEarned = calculateSessionXp(minutesRead, 0, 0, willMeetGoal, isBookFinished);
    router.replace({
      pathname: '/session-summary/[bookId]',
      params: {
        bookId: book.id,
        segmentIndex: String(segmentIndex),
        score: '0',
        total: '0',
        xpEarned: String(xpEarned),
        secondsRead: String(secondsRead),
        complexityIndex: String(book.complexityIndex || 1.0),
        skipped: 'true',
      },
    });
  };

  if (loadError || !quiz || !question) {
    const isQualityError = loadError.startsWith('Text quality too low');
    const isRetryableError =
      !isQualityError &&
      RETRYABLE_QUIZ_ERROR_CODES.has(loadErrorCode ?? '');
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Feather
          name={isQualityError ? 'alert-triangle' : 'alert-circle'}
          size={32}
          color={isQualityError ? colors.mutedForeground : colors.destructive}
        />
        <Text style={[styles.errorTxt, { color: colors.foreground }]}>
          {loadError || t('quiz.failedToLoad')}
        </Text>
        {loadErrorCode === 'LOCAL_AI_UNAVAILABLE' && (
          <TouchableOpacity
            testID="quiz-configure-local-ai-btn"
            onPress={() => router.push('/(tabs)/profile?openLocalAi=1' as any)}
            style={[styles.retryBtn, { backgroundColor: colors.sageDeep }]}
          >
            <Text style={styles.retryBtnText}>{t('quiz.configureLocalAi')}</Text>
          </TouchableOpacity>
        )}
        {loadErrorCode === 'UPGRADE_REQUIRED' && (
          <>
            <TouchableOpacity
              testID="quiz-upgrade-btn"
              onPress={() => openUpgradeModal({ feature: 'dailyQuizzes' })}
              style={[styles.retryBtn, { backgroundColor: colors.honey }]}
            >
              <Text style={[styles.retryBtnText, { color: '#1F1C18' }]}>
                {t('profile.upgradeToPro')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="quiz-try-local-ai-btn"
              onPress={() => router.push('/(tabs)/profile?openLocalAi=1' as any)}
              style={[styles.retryBtn, { backgroundColor: `${colors.sageDeep}22`, borderWidth: 1, borderColor: colors.sageDeep }]}
            >
              <Text style={[styles.retryBtnText, { color: colors.sageDeep }]}>
                {t('quiz.tryLocalAiFree')}
              </Text>
            </TouchableOpacity>
          </>
        )}
        {isRetryableError && (
          <TouchableOpacity
            onPress={() => {
              loadedQuizKeyRef.current = null;
              setQuiz(null);
              setLoadError('');
              setLoadErrorCode(undefined);
              setLoading(true);
              setRetryNonce((value) => value + 1);
            }}
            style={[styles.retryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.retryBtnText}>{t('quiz.retryQuiz')}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={handleContinueReading}
          style={[
            styles.retryBtn,
            { backgroundColor: isRetryableError ? colors.muted : colors.primary },
          ]}
        >
          <Text
            style={[
              styles.retryBtnText,
              isRetryableError && { color: colors.foreground },
            ]}
          >
            {t('quiz.continueReading')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={[styles.link, { color: colors.mutedForeground }]}>{t('quiz.goBack')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 8;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom + 12;
  const quizAccentOnBg = ensureReadableAccent(book.coverColor || colors.primary, colors.background, 4.5);
  const quizAccentOnCard = ensureReadableAccent(book.coverColor || colors.primary, colors.card, 4.5);
  const promptIsRTL = isRTL || containsRTLScript(question.prompt);
  const promptDirStyle = {
    writingDirection: promptIsRTL ? ('rtl' as const) : ('ltr' as const),
    textAlign: promptIsRTL ? ('right' as const) : ('left' as const),
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'utility')}
        height={360}
      />
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name="x" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <View style={{ alignItems: 'center', flex: 1, paddingHorizontal: 12 }}>
          <Text style={[styles.headerTitle, { color: colors.foreground }]} numberOfLines={1}>
            {t('quiz.comprehensionCheck')}
          </Text>
          <Text style={[styles.headerSubMono, { color: colors.mutedForeground }]} numberOfLines={1}>
            {t('quiz.sectionMeta', { num: segmentIndex + 1, title: book.title })}
          </Text>
          {quizAiSource === 'local' && (
            <View
              testID="quiz-local-ai-badge"
              style={[styles.localAiPill, { backgroundColor: `${colors.sageDeep}18`, borderColor: `${colors.sageDeep}55` }]}
            >
              <Feather name="cpu" size={10} color={colors.sageDeep} />
              <Text style={[styles.localAiPillText, { color: colors.sageDeep }]}>
                {t('quiz.localAiZeroCredits')}
              </Text>
            </View>
          )}
        </View>
        <Text style={[styles.qNum, { color: colors.mutedForeground }]}>
          {safeCurrentQ + 1}/{totalQ}
        </Text>
      </View>

      {/* Progress dots */}
      <View style={styles.dots}>
        {questions.map((_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              {
                backgroundColor:
                  i < safeCurrentQ
                    ? colors.sageDeep
                    : i === safeCurrentQ
                      ? quizAccentOnBg
                      : colors.muted,
              },
            ]}
          />
        ))}
      </View>

      <ScrollView
        style={{ flex: 1, backgroundColor: 'transparent' }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: botPad + 20 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ marginBottom: 14 }}>
          <EditorialRoleBar
            sectionLabel={effectiveRole === 'kid' ? 'QUEST CHECK' : 'READING CHECK'}
            themePickerTestID="quiz-theme-picker-btn"
          />
        </View>
        <Animated.View style={{ transform: [{ translateX: slideAnim as any }] }}>
          {/* Question type tag */}
          <View
            style={[
              styles.typeTag,
              promptIsRTL && { alignSelf: 'flex-end' },
              { backgroundColor: `${quizAccentOnBg}1C` },
            ]}
          >
            <Text testID="quiz-type-tag-text" style={[styles.typeTagText, { color: quizAccentOnBg }]}>
              {question.type === 'recall'
                ? t('quiz.recall')
                : question.type === 'vocabulary'
                  ? t('quiz.vocabulary')
                  : question.type === 'inference'
                    ? t('quiz.inference')
                    : t('quiz.reflect')}
            </Text>
          </View>

          {/* Question */}
          <Text style={[styles.questionText, promptDirStyle, { color: colors.foreground }]}>
            {question.prompt}
          </Text>

          {/* MCQ options */}
          {!question.isOpenEnded && question.options && (
            <View style={styles.options}>
              {question.options.map((option, i) => {
                let bg = colors.card;
                let border = colors.border;
                let textColor = colors.foreground;
                const optIsRTL = isRTL || containsRTLScript(option);

                if (revealed) {
                  if (i === question.correctIndex) {
                    bg = `${colors.sage}30`;
                    border = colors.sageDeep;
                    textColor = colors.sageDeep;
                  } else if (i === currentAnswer && i !== question.correctIndex) {
                    bg = `${colors.destructive}15`;
                    border = colors.destructive;
                    textColor = colors.destructive;
                  }
                } else if (currentAnswer === i) {
                  bg = `${quizAccentOnCard}1A`;
                  border = quizAccentOnCard;
                }

                return (
                  <TouchableOpacity
                    key={i}
                    testID={`quiz-option-${i}`}
                    onPress={() => handleSelectOption(i)}
                    style={[
                      styles.option,
                      optIsRTL && { flexDirection: 'row-reverse' },
                      { backgroundColor: bg, borderColor: border },
                    ]}
                    activeOpacity={revealed ? 1 : 0.75}
                  >
                    <View style={[styles.optionLetter, { backgroundColor: `${border}30` }]}>
                      <Text style={[styles.optionLetterText, { color: textColor }]}>
                        {String.fromCharCode(65 + i)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.optionText,
                        {
                          color: textColor,
                          writingDirection: optIsRTL ? 'rtl' : 'ltr',
                          textAlign: optIsRTL ? 'right' : 'left',
                        },
                      ]}
                    >
                      {option}
                    </Text>
                    {revealed && i === question.correctIndex && (
                      <Feather name="check" size={16} color={colors.sageDeep} />
                    )}
                    {revealed && i === currentAnswer && i !== question.correctIndex && (
                      <Feather name="x" size={16} color={colors.destructive} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Free text input */}
          {question.isOpenEnded && (
            <View style={{ gap: 10 }}>
              <TextInput
                style={[
                  styles.freeText,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    color: colors.foreground,
                    writingDirection: isRTL || containsRTLScript(freeText) ? 'rtl' : 'ltr',
                    textAlign: isRTL || containsRTLScript(freeText) ? 'right' : 'left',
                  },
                ]}
                placeholder={t('quiz.reflectionPlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                value={freeText}
                onChangeText={setFreeText}
                multiline
                textAlignVertical="top"
                editable={!revealed}
              />
              {!revealed && (
                <VoiceDictationButton
                  testID="quiz-reflection-mic-btn"
                  variant="pill"
                  value={freeText}
                  onChangeText={setFreeText}
                  context={{
                    title: book.title,
                    description: book.author,
                    caption: question.prompt,
                  }}
                />
              )}
            </View>
          )}

          {/* Explanation and Evidence */}
          {revealed && !question.isOpenEnded && (
            <View style={{ gap: 12, marginTop: 16 }}>
              <View
                style={[
                  styles.feedbackBanner,
                  {
                    backgroundColor: isCorrect ? `${colors.sage}22` : `${colors.honey}26`,
                    borderColor: isCorrect ? `${colors.sageDeep}44` : `${colors.honeyDeep}44`,
                  },
                ]}
              >
                <Feather
                  name={isCorrect ? 'check-circle' : 'compass'}
                  size={16}
                  color={isCorrect ? colors.sageDeep : colors.honeyDeep}
                />
                <Text
                  style={[
                    styles.feedbackBannerText,
                    { color: isCorrect ? colors.sageDeep : colors.honeyDeep },
                  ]}
                >
                  {isCorrect
                    ? t('quiz.greatCatch')
                    : t('quiz.lookBackTogether')}
                </Text>
              </View>
              {question.explanation && (
                <View
                  style={[
                    styles.evidenceBox,
                    (isRTL || containsRTLScript(question.explanation)) && { flexDirection: 'row-reverse' },
                    { backgroundColor: `${colors.sage}15`, borderColor: `${colors.sageDeep}40` },
                  ]}
                >
                  <Feather name="info" size={14} color={colors.sageDeep} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontFamily: 'Inter_600SemiBold',
                        color: colors.sageDeep,
                        textTransform: 'uppercase',
                        letterSpacing: 0.5,
                        textAlign: isRTL || containsRTLScript(question.explanation) ? 'right' : 'left',
                      }}
                    >
                      {t('quiz.why')}
                    </Text>
                    <Text
                      style={[
                        styles.evidenceText,
                        {
                          color: colors.foreground,
                          fontStyle: 'normal',
                          writingDirection: isRTL || containsRTLScript(question.explanation) ? 'rtl' : 'ltr',
                          textAlign: isRTL || containsRTLScript(question.explanation) ? 'right' : 'left',
                        },
                      ]}
                    >
                      {question.explanation}
                    </Text>
                  </View>
                </View>
              )}
              {question.evidenceQuote && (
                <View
                  style={[
                    styles.evidenceBox,
                    (isRTL || containsRTLScript(question.evidenceQuote)) && { flexDirection: 'row-reverse' },
                    { backgroundColor: `${quizAccentOnBg}14`, borderColor: `${quizAccentOnBg}42` },
                  ]}
                >
                  <Feather name="book-open" size={14} color={quizAccentOnBg} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      testID="quiz-evidence-label"
                      style={{
                        fontSize: 13,
                        fontFamily: 'Inter_600SemiBold',
                        color: quizAccentOnBg,
                        textTransform: 'uppercase',
                        letterSpacing: 0.5,
                        textAlign: isRTL || containsRTLScript(question.evidenceQuote) ? 'right' : 'left',
                      }}
                    >
                      {t('quiz.whereTextSaid')}
                    </Text>
                    <Text
                      style={[
                        styles.evidenceText,
                        {
                          color: colors.foreground,
                          writingDirection: isRTL || containsRTLScript(question.evidenceQuote) ? 'rtl' : 'ltr',
                          textAlign: isRTL || containsRTLScript(question.evidenceQuote) ? 'right' : 'left',
                        },
                      ]}
                    >
                      "{question.evidenceQuote}"
                    </Text>
                  </View>
                </View>
              )}
            </View>
          )}

          {/* Open-ended accepted confirmation */}
          {revealed && question.isOpenEnded && (
            <View style={[styles.evidenceBox, { backgroundColor: `${colors.sage}15`, borderColor: `${colors.sageDeep}40` }]}>
              {reflectionFeedback === 'Evaluating your reflection...' ? (
                <ActivityIndicator size="small" color={colors.sageDeep} />
              ) : (
                <Feather name="check-circle" size={14} color={colors.sageDeep} />
              )}
              <Text style={[styles.evidenceText, { color: colors.foreground }]}>
                {reflectionFeedback}
              </Text>
            </View>
          )}
        </Animated.View>
      </ScrollView>

      {/* Bottom action */}
      <View
        style={[
          styles.footer,
          {
            paddingBottom: botPad,
            borderTopColor: colors.border,
            backgroundColor: `${colors.background}EA`,
          },
        ]}
      >
        {!revealed ? (
          <TouchableOpacity
            testID="quiz-submit-btn"
            onPress={handleReveal}
            disabled={!canReveal}
            style={[styles.footerBtn, { backgroundColor: canReveal ? colors.honey : colors.muted }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.footerBtnText, { color: canReveal ? '#1F1C18' : colors.mutedForeground }]}>
              {question.isOpenEnded ? t('quiz.submitReflection') : t('quiz.checkAnswer')}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            testID="quiz-next-btn"
            onPress={handleNext}
            style={[styles.footerBtn, { backgroundColor: colors.honey }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.footerBtnText, { color: '#1F1C18' }]}>
              {isLast ? t('quiz.seeResults') : t('quiz.nextQuestion')}
            </Text>
            <Feather name={isRTL ? 'arrow-left' : 'arrow-right'} size={18} color="#1F1C18" />
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
  errorTxt: { fontSize: 16, fontFamily: 'Inter_500Medium', textAlign: 'center' },
  link: { fontSize: 15, fontFamily: 'Inter_500Medium' },
  loadingText: { fontSize: 16, fontFamily: 'Inter_600SemiBold', marginTop: 12, textAlign: 'center' },
  loadingSub: { fontSize: 13.5, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  cancelLoadingBtn: {
    marginTop: 16,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  retryBtn: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12 },
  retryBtnText: { color: '#FFF', fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  headerTitle: { fontSize: 16, fontFamily: 'Newsreader_700Bold', letterSpacing: -0.2 },
  headerSubMono: { fontSize: 10, fontFamily: 'Inter_700Bold', letterSpacing: 0.9, marginTop: 2 },
  localAiPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
  },
  localAiPillText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.4,
  },
  qNum: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  dots: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  dot: { flex: 1, height: 5, borderRadius: 2.5 },
  scrollContent: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: 20, gap: 16 },
  typeTag: { alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8, marginBottom: 8 },
  typeTagText: { fontSize: 12, fontFamily: 'Inter_600SemiBold', textTransform: 'uppercase', letterSpacing: 0.5 },
  questionText: { fontSize: 20, fontFamily: 'Newsreader_700Bold', lineHeight: 30, marginBottom: 16 },
  options: { gap: 10 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 14,
    gap: 12,
  },
  optionLetter: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  optionLetterText: { fontSize: 13, fontFamily: 'Newsreader_700Bold' },
  optionText: { flex: 1, fontSize: 15, fontFamily: 'Inter_400Regular', lineHeight: 21 },
  freeText: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    minHeight: 120,
    lineHeight: 22,
  },
  evidenceBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
    marginTop: 4,
  },
  evidenceText: { flex: 1, fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 20, fontStyle: 'italic' },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  feedbackBannerText: {
    flex: 1,
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  footer: { padding: 16, borderTopWidth: 1, alignItems: 'center' },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    maxWidth: 680,
    borderRadius: 14,
    paddingVertical: 16,
  },
  footerBtnText: { color: '#FFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
});
