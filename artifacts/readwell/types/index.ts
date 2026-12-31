import { z } from 'zod';

export type AccountRole = 'individual' | 'parent' | 'kid';

export interface UserProfile {
  uid?: string;
  name: string;
  displayName?: string;
  accountRole?: AccountRole;
  familyId?: string;
  kidId?: string;
  parentName?: string;
  ageGroup: 'teen' | 'adult';
  readingLevel: 'beginner' | 'intermediate' | 'advanced';
  interests: string[];
  dailyGoalMinutes: number;
  xp: number;
  totalXp?: number;
  xpDomains: Record<string, number>;
  level: number;
  comprehensionScore: number;
  comprehensionTrend?: 'up' | 'down' | 'flat';
  streakCurrent: number;
  streakBest: number;
  lastReadDate: string | null;
  streakFreezeCount?: number;
  lastStreakFreezeEarnedAt?: string | null;
  lastStreakFreezeUsedDate?: string | null;
  badges: BadgeKey[];
  onboardingComplete: boolean;
  totalMinutesRead: number;
  totalBooksFinished: number;
  email?: string;
  preferredLanguage?: string;
  createdAt: string;
}

export const UserProfileSchema = z.object({
  uid: z.string().optional(),
  name: z.string(),
  displayName: z.string().optional(),
  accountRole: z.enum(['individual', 'parent', 'kid']).optional(),
  familyId: z.string().optional(),
  kidId: z.string().optional(),
  parentName: z.string().optional(),
  ageGroup: z.enum(['teen', 'adult']),
  readingLevel: z.enum(['beginner', 'intermediate', 'advanced']),
  interests: z.array(z.string()),
  dailyGoalMinutes: z.number(),
  xp: z.number(),
  totalXp: z.number().optional(),
  xpDomains: z.record(z.number()).default({ general: 0, fiction: 0, technical: 0, science: 0 }),
  level: z.number(),
  comprehensionScore: z.number().default(0).catch(0),
  comprehensionTrend: z.enum(['up', 'down', 'flat']).optional(),
  streakCurrent: z.number(),
  streakBest: z.number(),
  lastReadDate: z.string().nullable(),
  streakFreezeCount: z.number().optional(),
  lastStreakFreezeEarnedAt: z.string().nullable().optional(),
  lastStreakFreezeUsedDate: z.string().nullable().optional(),
  badges: z.array(z.string()),
  onboardingComplete: z.boolean(),
  totalMinutesRead: z.number(),
  totalBooksFinished: z.number(),
  preferredLanguage: z.string().optional(),
  createdAt: z.string(),
}).passthrough();

export type BadgeKey =
  | 'first-book'
  | 'streak-7'
  | 'streak-30'
  | 'perfect-quiz'
  | 'night-owl'
  | 'early-bird'
  | 'comeback'
  | 'bookworm';

export interface BadgeInfo {
  name: string;
  description: string;
  icon: string;
  color: string;
}

export const BADGE_INFO: Record<BadgeKey, BadgeInfo> = {
  'first-book': { name: 'First Chapter', description: 'Finished your first book', icon: 'book', color: '#E07B39' },
  'streak-7': { name: '7-Day Flame', description: '7 days reading in a row', icon: 'zap', color: '#EF4444' },
  'streak-30': { name: 'Month Strong', description: '30 days reading in a row', icon: 'award', color: '#F59E0B' },
  'perfect-quiz': { name: 'Perfect Score', description: 'Scored 5/5 on a quiz', icon: 'star', color: '#8B5CF6' },
  'night-owl': { name: 'Night Owl', description: 'Read after 10pm', icon: 'moon', color: '#6366F1' },
  'early-bird': { name: 'Early Bird', description: 'Read before 7am', icon: 'sun', color: '#F59E0B' },
  'comeback': { name: 'Comeback', description: 'Returned after 7+ days away', icon: 'refresh-cw', color: '#22C55E' },
  'bookworm': { name: 'Bookworm', description: 'Read 100+ minutes total', icon: 'bookmark', color: '#3B82F6' },
};

export type BookSourceType = 'text' | 'pdf';
export type OriginalFileFormat = 'pdf' | 'html' | 'markdown' | 'text' | 'image';

export interface PdfPage {
  pageNumber: number;
  imageUrl: string; // normalized "/objects/..." path, served via API base
  width: number;
  height: number;
  text: string;
  /** True when the page had too few recoverable words for reliable quiz generation. */
  lowConfidence?: boolean;
}

export interface Bookmark {
  id: string;
  segmentIndex: number;
  pageNumber?: number;
  label: string;
  createdAt: string;
}

export interface Highlight {
  id: string;
  segmentIndex: number;
  blockId?: string;
  text: string;
  note?: string;
  color?: string;
  createdAt: string;
  flashcardId?: string;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  content: string;
  segments: Segment[];
  status: 'in_progress' | 'finished';
  createdAt: string;
  wordCount: number;
  currentSegmentIndex: number;
  coverColor: string;
  complexityIndex?: number;
  // Distinguishes the page-image PDF reader from the reflowed text reader.
  sourceType?: BookSourceType;
  // Present only for sourceType === 'pdf'.
  pages?: PdfPage[];
  // True when at least one page was processed via OCR (scanned document).
  // null means inference was attempted but no page text was available; the
  // migration skips such books on future launches to avoid re-running on blank pages.
  ocrUsed?: boolean | null;
  // Preserves the visual integrity of the original imported file in the foreground
  // while `segments` and `content` power quizzes, Coach, and analytics in the background.
  originalFileUrl?: string;
  originalFileName?: string;
  originalMimeType?: string;
  originalFormat?: OriginalFileFormat;
  originalContent?: string;
  bookmarks?: Bookmark[];
  highlights?: Highlight[];
}

export interface Segment {
  index: number;
  paragraphs: string[];
  /** Exact verbatim slice of the original file for this section (Markdown/TXT). */
  rawContent?: string;
  quiz?: Quiz;
  // For PDF books: the inclusive 1-based page range this section covers.
  pageStart?: number;
  pageEnd?: number;
}

export interface Quiz {
  questions: Question[];
  complexityIndex?: number;
}

export interface Question {
  type: 'recall' | 'vocabulary' | 'inference' | 'reflection';
  prompt: string;
  options?: string[];
  correctIndex?: number;
  evidenceQuote?: string;
  explanation?: string;
  isOpenEnded: boolean;
}

export const BookSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  content: z.string(),
  segments: z.array(z.any()), // skipping deep validation for simplicity on segments
  status: z.enum(['in_progress', 'finished']),
  createdAt: z.string(),
  wordCount: z.number(),
  currentSegmentIndex: z.number(),
  coverColor: z.string(),
  complexityIndex: z.number().optional(),
  sourceType: z.enum(['text', 'pdf']).optional(),
  pages: z.array(z.any()).optional(),
  ocrUsed: z.boolean().nullable().optional(),
  originalFileUrl: z.string().optional(),
  originalFileName: z.string().optional(),
  originalMimeType: z.string().optional(),
  originalFormat: z.enum(['pdf', 'html', 'markdown', 'text', 'image']).optional(),
  originalContent: z.string().optional(),
  bookmarks: z.array(z.any()).optional(),
  highlights: z.array(z.any()).optional(),
}).passthrough();

export interface ReadingSession {
  id: string;
  bookId: string;
  startedAt: string;
  secondsRead: number;
  segmentsCompleted: number;
  comprehensionScore: number;
  xpEarned: number;
}

export interface DailyActivity {
  date: string;
  minutesRead: number;
  xpEarned: number;
  goalMet: boolean;
}

export interface Message {
  id: string;
  senderId: string;
  receiverId: string;
  participants: string[]; // [senderId, receiverId] for easy querying
  text: string;
  createdAt: string; // ISO date string
  expiresAt: string; // ISO date string (24 hours after createdAt)
  read: boolean;
}

// ── ReadWell Coach Agent Types ───────────────────────────────────────────────

export interface EvolutionRecord {
  version: number;
  timestamp: string;
  observation: string;
  adjustmentMade: string;
  expectedImpact: string;
  actualImpact?: string;
}

export interface StrategyDoc {
  version: number;
  lastUpdated: string;
  tone: string;
  difficultyLevel: number;
  preferredQuestionStyle: string;
  effectiveTactics: string[];
  ineffectiveTactics: string[];
  sessionPace: string;
  evolutionHistory: EvolutionRecord[];
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  bookTitle: string;
  chapter: number;
  cardType: 'vocabulary' | 'concept' | 'theme' | 'quote';
  createdAt: string;
  nextReview: string;
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
}

export interface EngagementSignal {
  timestamp: string;
  signalType: 'response_length' | 'confusion' | 'enthusiasm' | 'disengagement' | 'breakthrough';
  value: string;
  context?: string;
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  strategyVersion?: number;
  agentName?: string;
  intent?: string;
  bookContext?: {
    bookId?: string;
    title?: string;
    author?: string;
    chapter?: number;
    totalChapters?: number;
    segmentText?: string;
  };
}

export interface CoachDigest {
  digest: string;
  strategyVersion: number;
  streak: {
    currentStreak: number;
    longestStreak: number;
    lastReadDate: string;
    totalSessions: number;
    totalMinutes: number;
  };
  daysAway?: number;
}

export interface ReadingPlanItem {
  day: number;
  date: string;
  chapters: string;
  milestone: boolean;
}

export interface ReadingPlan {
  bookTitle: string;
  totalChapters: number;
  targetDays: number;
  chaptersPerDay: number;
  estimatedMinutesPerSession: number;
  feasible: boolean;
  schedule: ReadingPlanItem[];
}

// ── Billing & Entitlement Types ──────────────────────────────────────────────

export type PlanTier = 'free' | 'pro';
export type BillingCycle = 'monthly' | 'annual';

export type EntitlementFeatureKey =
  | 'ttsListen'
  | 'readAloud'
  | 'sm2Flashcards'
  | 'notesExport'
  | 'streakFreeze'
  | 'priorityAi'
  | 'unlimitedBooks';

export type EntitlementQuotaKey =
  | 'maxBooks'
  | 'maxPdfPages'
  | 'dailyQuizzes'
  | 'dailyCoachMessages'
  | 'dailySimplifications'
  | 'dailyExtracts'
  | 'extensionMonthlySaves';

export interface PlanLimits {
  maxBooks: number | null;
  maxPdfPages: number;
  dailyQuizzes: number | null;
  dailyCoachMessages: number | null;
  dailySimplifications: number | null;
  dailyExtracts: number | null;
  extensionMonthlySaves: number | null;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  monthlyPrice: number;
  annualPrice: number;
  annualMonthlyEquivalent?: number;
  savingsPercent?: number;
  limits: PlanLimits;
}

export interface BillingPlansResponse {
  provider: 'paypal';
  environment: 'sandbox' | 'live';
  paypalConfigured: boolean;
  currency: string;
  plans: PlanDefinition[];
}

export interface EntitlementUsage {
  date: string;
  quizzesGenerated: number;
  coachMessages: number;
  simplifications: number;
  extracts: number;
  extensionSavesMonth: number;
}

export interface EntitlementFeatures {
  ttsListen: boolean;
  readAloud: boolean;
  sm2Flashcards: boolean;
  notesExport: boolean;
  streakFreeze: boolean;
  priorityAi: boolean;
  unlimitedBooks: boolean;
}

export interface EntitlementSnapshot {
  userId: string;
  tier: PlanTier;
  status: string;
  billingCycle: BillingCycle | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  limits: PlanLimits;
  usage: EntitlementUsage;
  features: EntitlementFeatures;
}

export interface UpgradePromptContext {
  visible: boolean;
  feature?: string;
  limit?: number | null;
  used?: number | null;
  message?: string;
}

// ── Family Mode Types ────────────────────────────────────────────────────────

export interface FamilyGroup {
  id: string;
  parentUserId: string;
  parentName: string;
  inviteCode: string;
  tokenBalance: number;
  createdAt: string;
  updatedAt: string;
}

export interface KidProfile {
  id: string;
  familyId: string;
  parentUserId: string;
  kidUserId?: string | null;
  name: string;
  avatarColor: string;
  ageBand: string;
  readingLevel: string;
  inviteCode: string;
  tokenBalance: number;
  rewardStars: number;
  isOnline: boolean;
  isReading: boolean;
  currentBookId?: string | null;
  currentBookTitle?: string | null;
  currentPage?: number | null;
  lastSeenAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyTokenPack {
  id: string;
  name: string;
  tokens: number;
  priceUsd: number;
  badge?: string;
  description: string;
}

export interface FamilyTokenTransaction {
  id: string;
  familyId: string;
  parentUserId: string;
  kidId?: string | null;
  delta: number;
  txType: 'purchase' | 'allocate_to_kid' | 'book_unlock' | 'quiz_spend' | 'reward_bonus';
  description: string;
  paypalOrderId?: string | null;
  createdAt: string;
}

export interface SharedBookAssignment {
  id: string;
  familyId: string;
  parentUserId: string;
  kidId: string;
  bookId: string;
  bookSnapshot: Partial<Book> & { id: string; title: string };
  tokensAllocated: number;
  rewardGoal?: string | null;
  rewardStars: number;
  progressPct: number;
  lastQuizScore?: number | null;
  completedAt?: string | null;
  rewardClaimed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyMessage {
  id: string;
  familyId: string;
  kidId: string;
  senderRole: 'parent' | 'kid';
  senderName: string;
  messageType: 'text' | 'reward' | 'book_share' | 'quiz_update';
  body: string;
  metadata?: Record<string, any>;
  readByParent: boolean;
  readByKid: boolean;
  createdAt: string;
}

export interface FamilyReward {
  id: string;
  familyId: string;
  kidId: string;
  parentUserId: string;
  title: string;
  stars: number;
  bonusTokens: number;
  bookTitle?: string | null;
  quizScore?: number | null;
  createdAt: string;
}

export interface PendingParentSetup {
  role: 'parent';
  parentName?: string;
  inviteCode: string;
  kids: Array<{ name: string; ageBand?: string; readingLevel?: string }>;
  createdAt: string;
}

export interface FamilyStateSnapshot {
  family: FamilyGroup | null;
  kids: KidProfile[];
  sharedBooks: SharedBookAssignment[];
  messages: FamilyMessage[];
  rewards: FamilyReward[];
  transactions: FamilyTokenTransaction[];
  tokenPacks: FamilyTokenPack[];
  unreadByParent: number;
  unreadByKid: number;
  viewerRole: AccountRole;
  activeKidId?: string | null;
}
