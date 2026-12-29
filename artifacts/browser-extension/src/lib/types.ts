export type PlanTier = 'free' | 'pro'

export interface ExtensionSettings {
  apiUrl: string
  appUrl: string
  guestId: string
  authToken: string
  userLabel: string
}

export interface McqQuizQuestion {
  type: 'recall' | 'vocabulary' | 'inference' | string
  prompt: string
  options: string[]
  correctIndex: number
  evidenceQuote?: string
  explanation?: string
  isOpenEnded?: false
}

export interface ReflectionQuizQuestion {
  type: 'reflection' | string
  prompt: string
  isOpenEnded: true
}

export type QuizQuestion = McqQuizQuestion | ReflectionQuizQuestion

export interface GenerateQuizRequest {
  segmentText: string
  bookTitle?: string
  author?: string
  language?: string
}

export interface GenerateQuizResponse {
  complexityIndex: number
  questions: QuizQuestion[]
}

export interface ReflectionRequest {
  answer: string
  questionPrompt: string
  segmentText: string
}

export interface ReflectionResponse {
  score: number
  feedback: string
}

export type SimplifyLevel = 'beginner' | 'intermediate' | 'concise'

export interface SimplifyRequest {
  segmentText: string
  targetLevel?: SimplifyLevel
}

export interface SimplifyResponse {
  text: string
}

export interface UpgradeRequiredPayload {
  code: 'UPGRADE_REQUIRED'
  feature: string
  tier: PlanTier
  limit: number | null
  used: number
  message: string
}

export interface EntitlementLimits {
  maxBooks?: number | null
  maxPdfPages?: number | null
  dailyQuizzes: number | null
  dailyCoachMessages?: number | null
  dailySimplifications?: number | null
  dailyExtracts?: number | null
  extensionMonthlySaves: number | null
}

export interface EntitlementUsage {
  date: string
  quizzesGenerated: number
  coachMessages?: number
  simplifications?: number
  extracts?: number
  extensionSavesMonth: number
}

export interface EntitlementSnapshot {
  userId: string
  tier: PlanTier
  status: string
  billingCycle: 'monthly' | 'annual' | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  limits: EntitlementLimits
  usage: EntitlementUsage
  features?: Record<string, boolean>
}

export interface SavedClip {
  id: string
  /** Server-side /api/clips/:id capability ID for instant full-text handoff to the ReadWell app. */
  handoffId?: string
  title: string
  author?: string
  url: string
  text: string
  textPreview: string
  wordCount: number
  savedAt: string
  source: 'url' | 'selection' | 'page'
  /** 'pdf' when the clip came from a PDF document. */
  kind?: 'article' | 'pdf'
  /** PDF only: pages read vs. total (Free plan caps pages). */
  pagesRead?: number
  totalPages?: number
  truncated?: boolean
}

export interface SaveArticleInput {
  url?: string
  title?: string
  author?: string
  text?: string
  mode: 'url' | 'selection' | 'page'
}

export interface SaveArticleResult {
  clip: SavedClip
  quotaPath: 'extract-url' | 'extension-save'
}

export interface PageCaptureData {
  url: string
  title: string
  author?: string
  language: string
  selectedText: string
  articleText: string
  isPdf?: boolean
  embeddedPdfUrl?: string
  wordCount?: number
}

export type RuntimeMessage =
  | { type: 'READWELL_QUIZ_GENERATE'; payload: GenerateQuizRequest }
  | { type: 'READWELL_QUIZ_REFLECTION'; payload: ReflectionRequest }
  | { type: 'READWELL_SIMPLIFY_TEXT'; payload: SimplifyRequest }
  | {
      type: 'READWELL_TRIGGER_SIMPLIFY'
      payload: { segmentText: string; bookTitle?: string; targetLevel?: SimplifyLevel }
      tabId?: number
    }
  | { type: 'READWELL_GET_ENTITLEMENTS' }
  | { type: 'READWELL_SAVE_ARTICLE'; payload: SaveArticleInput }
  | { type: 'READWELL_READ_CURRENT_TAB'; payload: SaveArticleInput; tabId?: number }
  | { type: 'READWELL_OPEN_CLIP'; payload: { clip: SavedClip } }
  | { type: 'READWELL_SYNC_SESSION'; payload: { authToken: string; userLabel?: string } }
  | { type: 'READWELL_GET_PAGE_CONTENT'; tabId?: number }
  | { type: 'READWELL_OPEN_APP_URL'; path?: string; url?: string; clip?: SavedClip }
  | { type: 'READWELL_TRIGGER_QUIZ'; payload: GenerateQuizRequest; tabId?: number }
  | {
      type: 'READWELL_SHOW_TOAST'
      payload: {
        message: string
        variant?: 'success' | 'info' | 'error'
        upgrade?: UpgradeRequiredPayload
        appUrl?: string
      }
    }

export interface RuntimeResult<T = unknown> {
  ok: boolean
  data?: T
  status?: number
  code?: string
  error?: string
  upgrade?: UpgradeRequiredPayload
}
