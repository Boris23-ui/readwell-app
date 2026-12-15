import contentStyles from '../content.css?inline'
import { getBillingUpgradeUrl, getUpgradeCopy } from '../lib/apiClient.ts'
import type {
  GenerateQuizResponse,
  McqQuizQuestion,
  QuizQuestion,
  ReflectionResponse,
  UpgradeRequiredPayload,
} from '../lib/types.ts'

export const HOST_ELEMENT_ID = 'readwell-extension-host'

function hasChromeRuntime(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id)
  } catch {
    return false
  }
}

export interface OverlayCallbacks {
  onQuizTooltipClick: () => void
  onSaveTooltipClick: () => void
  onSimplifyTooltipClick?: () => void
  onEvaluateReflection: (
    answer: string,
    questionPrompt: string,
    segmentText: string,
  ) => Promise<ReflectionResponse>
  onOpenUrl?: (url: string) => boolean | void
}

type DrawerPhase =
  | { kind: 'closed' }
  | { kind: 'loading'; bookTitle: string; mode?: 'quiz' | 'simplify' }
  | {
      kind: 'simplified'
      bookTitle: string
      originalText: string
      simplifiedText: string
      targetLevel: string
      appUrl: string
    }
  | {
      kind: 'error'
      bookTitle: string
      message: string
      upgrade?: UpgradeRequiredPayload
      appUrl: string
      canSaveInstead?: boolean
    }
  | {
      kind: 'question'
      bookTitle: string
      segmentText: string
      appUrl: string
      quiz: GenerateQuizResponse
      index: number
      selectedChoice: number | null
      correctCount: number
      reflectionAnswer: string
      reflectionSubmitting: boolean
      reflectionResult: ReflectionResponse | null
    }
  | {
      kind: 'summary'
      bookTitle: string
      appUrl: string
      correctCount: number
      mcqTotal: number
      reflectionResult: ReflectionResponse | null
      hasReflection: boolean
    }

export interface ReadWellOverlayController {
  host: HTMLElement
  shadowRoot: ShadowRoot
  isHostTarget: (target: EventTarget | null) => boolean
  showTooltip: (x: number, y: number) => void
  hideTooltip: () => void
  showToast: (opts: {
    message: string
    variant?: 'success' | 'info' | 'error'
    upgrade?: UpgradeRequiredPayload
    appUrl: string
  }) => void
  hideToast: () => void
  showLoading: (bookTitle: string, mode?: 'quiz' | 'simplify') => void
  showSimplified: (opts: {
    bookTitle: string
    originalText: string
    simplifiedText: string
    targetLevel?: string
    appUrl: string
  }) => void
  showError: (opts: {
    bookTitle?: string
    message: string
    upgrade?: UpgradeRequiredPayload
    appUrl: string
    canSaveInstead?: boolean
  }) => void
  showQuiz: (opts: {
    quiz: GenerateQuizResponse
    bookTitle: string
    segmentText: string
    appUrl: string
  }) => void
  closeDrawer: () => void
  isDrawerOpen: () => boolean
  destroy: () => void
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function createReadWellOverlay(
  callbacks: OverlayCallbacks,
): ReadWellOverlayController {
  const existing = document.getElementById(HOST_ELEMENT_ID)
  if (existing) {
    existing.remove()
  }

  const host = document.createElement('div')
  host.id = HOST_ELEMENT_ID
  const shadow = host.attachShadow({ mode: 'open' })

  const styleEl = document.createElement('style')
  styleEl.textContent = contentStyles
  shadow.appendChild(styleEl)

  // Selection tooltip
  const tooltip = el('div', 'rw-tooltip')
  tooltip.setAttribute('role', 'toolbar')
  tooltip.setAttribute('aria-label', 'ReadWell selection actions')

  const quizBtn = el('button', 'rw-btn rw-btn-terracotta', 'Quiz Me')
  quizBtn.type = 'button'
  quizBtn.dataset.action = 'quiz'
  quizBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    callbacks.onQuizTooltipClick()
  })

  const saveBtn = el('button', 'rw-btn rw-btn-honey', 'Save Clip')
  saveBtn.type = 'button'
  saveBtn.dataset.action = 'save'
  saveBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    callbacks.onSaveTooltipClick()
  })

  tooltip.appendChild(quizBtn)
  if (callbacks.onSimplifyTooltipClick) {
    const simplifyBtn = el('button', 'rw-btn rw-btn-felt', 'Simplify')
    simplifyBtn.type = 'button'
    simplifyBtn.dataset.action = 'simplify'
    simplifyBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      callbacks.onSimplifyTooltipClick?.()
    })
    tooltip.appendChild(simplifyBtn)
  }
  tooltip.appendChild(saveBtn)
  shadow.appendChild(tooltip)

  // Toast
  const toastEl = el('div', 'rw-toast')
  toastEl.setAttribute('role', 'status')
  toastEl.setAttribute('aria-live', 'polite')
  shadow.appendChild(toastEl)

  // Drawer
  const drawerEl = el('aside', 'rw-drawer')
  drawerEl.setAttribute('role', 'dialog')
  drawerEl.setAttribute('aria-modal', 'true')
  drawerEl.setAttribute('aria-label', 'ReadWell Comprehension Check')
  shadow.appendChild(drawerEl)

  const mountTarget = document.body || document.documentElement
  mountTarget.appendChild(host)

  let phase: DrawerPhase = { kind: 'closed' }
  let toastTimer: ReturnType<typeof setTimeout> | null = null

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && phase.kind !== 'closed') {
      closeDrawer()
    }
  }
  document.addEventListener('keydown', onKeyDown)

  function hideTooltip(): void {
    tooltip.classList.remove('rw-visible')
  }

  function showTooltip(x: number, y: number): void {
    const viewportW = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024
    const viewportH = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768
    const clampedX = Math.max(12, Math.min(x - 40, viewportW - 220))
    const clampedY = Math.max(12, Math.min(y - 48, viewportH - 56))
    tooltip.style.left = `${clampedX}px`
    tooltip.style.top = `${clampedY}px`
    tooltip.classList.add('rw-visible')
  }

  function hideToast(): void {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    toastEl.classList.remove('rw-visible')
    toastEl.replaceChildren()
  }

  function buildUpgradeLink(appUrl: string, label = 'Upgrade to ReadWell Pro'): HTMLAnchorElement {
    const href = getBillingUpgradeUrl(appUrl)
    const link = el('a', 'rw-btn rw-btn-honey', label)
    link.href = href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.dataset.testid = 'rw-upgrade-link'
    link.addEventListener('click', (e) => {
      const handled = callbacks.onOpenUrl?.(href)
      if (handled === true || (handled === undefined && hasChromeRuntime())) {
        e.preventDefault()
      }
    })
    return link
  }

  function showToast(opts: {
    message: string
    variant?: 'success' | 'info' | 'error'
    upgrade?: UpgradeRequiredPayload
    appUrl: string
  }): void {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    const variant = opts.variant || 'info'
    toastEl.className = `rw-toast rw-visible rw-toast-${variant}`
    toastEl.replaceChildren()

    const row = el('div', 'rw-toast-row')
    const msg = el('p', 'rw-toast-msg', opts.message)
    const closeBtn = el('button', 'rw-icon-close', '×')
    closeBtn.type = 'button'
    closeBtn.setAttribute('aria-label', 'Dismiss notice')
    closeBtn.addEventListener('click', hideToast)

    row.appendChild(msg)
    row.appendChild(closeBtn)
    toastEl.appendChild(row)

    if (opts.upgrade) {
      toastEl.appendChild(buildUpgradeLink(opts.appUrl))
    } else {
      toastTimer = setTimeout(hideToast, 6000)
    }
  }

  function closeDrawer(): void {
    phase = { kind: 'closed' }
    renderDrawer()
  }

  function renderDrawerHeader(subtitle: string): HTMLElement {
    const header = el('div', 'rw-drawer-header')
    const brandGroup = el('div', 'rw-brand-group')
    const badge = el('span', 'rw-brand-badge', 'R')
    const titles = el('div')
    titles.appendChild(el('h2', 'rw-brand-title', 'ReadWell Check'))
    titles.appendChild(el('p', 'rw-brand-sub', subtitle))
    brandGroup.appendChild(badge)
    brandGroup.appendChild(titles)

    const closeBtn = el('button', 'rw-icon-close', '×')
    closeBtn.type = 'button'
    closeBtn.setAttribute('aria-label', 'Close ReadWell drawer')
    closeBtn.dataset.action = 'close-drawer'
    closeBtn.addEventListener('click', closeDrawer)

    header.appendChild(brandGroup)
    header.appendChild(closeBtn)
    return header
  }

  function renderMcqQuestion(
    state: Extract<DrawerPhase, { kind: 'question' }>,
    question: McqQuizQuestion,
    totalQuestions: number,
  ): HTMLElement {
    const card = el('div', 'rw-card')
    const progressRow = el('div', 'rw-progress-row')
    progressRow.appendChild(el('span', 'rw-pill', question.type || 'Comprehension'))
    progressRow.appendChild(
      el('span', 'rw-step-text', `Question ${state.index + 1} of ${totalQuestions}`),
    )
    card.appendChild(progressRow)
    card.appendChild(el('h3', 'rw-question-prompt', question.prompt))

    const optionsWrap = el('div', 'rw-options')
    const letters = ['A', 'B', 'C', 'D']
    const answered = state.selectedChoice !== null

    question.options.forEach((optText, optIndex) => {
      const btn = el('button', 'rw-option-btn')
      btn.type = 'button'
      btn.disabled = answered
      btn.dataset.optionIndex = String(optIndex)

      if (answered) {
        if (optIndex === question.correctIndex) {
          btn.classList.add('rw-option-correct')
        } else if (optIndex === state.selectedChoice) {
          btn.classList.add('rw-option-wrong')
        }
      }

      btn.appendChild(el('span', 'rw-option-letter', letters[optIndex] || String(optIndex + 1)))
      btn.appendChild(el('span', undefined, optText))
      btn.addEventListener('click', () => {
        if (phase.kind !== 'question' || phase.selectedChoice !== null) return
        const isCorrect = optIndex === question.correctIndex
        phase = {
          ...phase,
          selectedChoice: optIndex,
          correctCount: phase.correctCount + (isCorrect ? 1 : 0),
        }
        renderDrawer()
      })
      optionsWrap.appendChild(btn)
    })

    card.appendChild(optionsWrap)

    if (answered) {
      const isCorrect = state.selectedChoice === question.correctIndex
      const feedbackBox = el('div', 'rw-feedback-box')
      feedbackBox.appendChild(
        el(
          'p',
          `rw-feedback-heading ${isCorrect ? 'rw-ok' : 'rw-bad'}`,
          isCorrect ? 'Spot on — well read.' : 'Not quite — review the passage evidence.',
        ),
      )

      if (question.explanation) {
        feedbackBox.appendChild(el('p', 'rw-feedback-copy', question.explanation))
      }

      if (question.evidenceQuote && question.evidenceQuote.trim().length > 0) {
        const quote = el(
          'blockquote',
          'rw-evidence-quote',
          `“${question.evidenceQuote.trim()}”`,
        )
        feedbackBox.appendChild(quote)
      }

      const actionsRow = el('div', 'rw-actions-row')
      const isLast = state.index + 1 >= totalQuestions
      const nextBtn = el(
        'button',
        'rw-btn rw-btn-terracotta',
        isLast ? 'Finish Check' : 'Next Question →',
      )
      nextBtn.type = 'button'
      nextBtn.dataset.action = 'next-question'
      nextBtn.addEventListener('click', () => {
        if (phase.kind !== 'question') return
        if (phase.index + 1 >= phase.quiz.questions.length) {
          const mcqTotal = phase.quiz.questions.filter((q) => !q.isOpenEnded).length
          phase = {
            kind: 'summary',
            bookTitle: phase.bookTitle,
            appUrl: phase.appUrl,
            correctCount: phase.correctCount,
            mcqTotal,
            reflectionResult: phase.reflectionResult,
            hasReflection: phase.quiz.questions.some((q) => q.isOpenEnded),
          }
        } else {
          phase = {
            ...phase,
            index: phase.index + 1,
            selectedChoice: null,
          }
        }
        renderDrawer()
      })
      actionsRow.appendChild(el('span', 'rw-step-text', `${state.correctCount} correct so far`))
      actionsRow.appendChild(nextBtn)
      feedbackBox.appendChild(actionsRow)
      card.appendChild(feedbackBox)
    }

    return card
  }

  function renderReflectionQuestion(
    state: Extract<DrawerPhase, { kind: 'question' }>,
    question: QuizQuestion,
    totalQuestions: number,
  ): HTMLElement {
    const card = el('div', 'rw-card')
    const progressRow = el('div', 'rw-progress-row')
    progressRow.appendChild(el('span', 'rw-pill rw-pill-sage', 'Reflection'))
    progressRow.appendChild(
      el('span', 'rw-step-text', `Question ${state.index + 1} of ${totalQuestions}`),
    )
    card.appendChild(progressRow)
    card.appendChild(el('h3', 'rw-question-prompt', question.prompt))

    const textarea = el('textarea', 'rw-textarea')
    textarea.placeholder = 'Write 1–3 sentences connecting the main idea in your own words…'
    textarea.value = state.reflectionAnswer
    textarea.disabled = state.reflectionSubmitting || state.reflectionResult !== null
    textarea.addEventListener('input', () => {
      if (phase.kind === 'question') {
        phase.reflectionAnswer = textarea.value
      }
    })
    card.appendChild(textarea)

    if (state.reflectionResult) {
      const feedbackBox = el('div', 'rw-feedback-box')
      feedbackBox.appendChild(
        el(
          'p',
          'rw-feedback-heading rw-ok',
          `Reflection score: ${state.reflectionResult.score} / 3`,
        ),
      )
      feedbackBox.appendChild(el('p', 'rw-feedback-copy', state.reflectionResult.feedback))
      const actionsRow = el('div', 'rw-actions-row')
      const doneBtn = el('button', 'rw-btn rw-btn-terracotta', 'View Summary →')
      doneBtn.type = 'button'
      doneBtn.dataset.action = 'finish-quiz'
      doneBtn.addEventListener('click', () => {
        if (phase.kind !== 'question') return
        const mcqTotal = phase.quiz.questions.filter((q) => !q.isOpenEnded).length
        phase = {
          kind: 'summary',
          bookTitle: phase.bookTitle,
          appUrl: phase.appUrl,
          correctCount: phase.correctCount,
          mcqTotal,
          reflectionResult: phase.reflectionResult,
          hasReflection: true,
        }
        renderDrawer()
      })
      actionsRow.appendChild(el('span'))
      actionsRow.appendChild(doneBtn)
      feedbackBox.appendChild(actionsRow)
      card.appendChild(feedbackBox)
      return card
    }

    const actionsRow = el('div', 'rw-actions-row')
    const skipBtn = el('button', 'rw-btn rw-btn-felt', 'Skip Reflection')
    skipBtn.type = 'button'
    skipBtn.disabled = state.reflectionSubmitting
    skipBtn.addEventListener('click', () => {
      if (phase.kind !== 'question') return
      const mcqTotal = phase.quiz.questions.filter((q) => !q.isOpenEnded).length
      phase = {
        kind: 'summary',
        bookTitle: phase.bookTitle,
        appUrl: phase.appUrl,
        correctCount: phase.correctCount,
        mcqTotal,
        reflectionResult: null,
        hasReflection: true,
      }
      renderDrawer()
    })

    const submitBtn = el(
      'button',
      'rw-btn rw-btn-terracotta',
      state.reflectionSubmitting ? 'Reviewing…' : 'Submit Reflection',
    )
    submitBtn.type = 'button'
    submitBtn.dataset.action = 'submit-reflection'
    submitBtn.disabled = state.reflectionSubmitting
    submitBtn.addEventListener('click', async () => {
      if (phase.kind !== 'question') return
      const answer = textarea.value.trim()
      if (!answer) {
        const mcqTotal = phase.quiz.questions.filter((q) => !q.isOpenEnded).length
        phase = {
          kind: 'summary',
          bookTitle: phase.bookTitle,
          appUrl: phase.appUrl,
          correctCount: phase.correctCount,
          mcqTotal,
          reflectionResult: {
            score: 1,
            feedback: 'Saved your reading check. Try jotting a sentence next time to deepen recall.',
          },
          hasReflection: true,
        }
        renderDrawer()
        return
      }

      const activeSegment = phase.segmentText
      phase = { ...phase, reflectionAnswer: answer, reflectionSubmitting: true }
      renderDrawer()

      let result: ReflectionResponse
      try {
        result = await callbacks.onEvaluateReflection(answer, question.prompt, activeSegment)
      } catch {
        result = {
          score: 2,
          feedback:
            'Thoughtful reflection recorded locally. Reconnect to the ReadWell API for detailed AI feedback.',
        }
      }

      if (phase.kind === 'question') {
        phase = {
          ...phase,
          reflectionSubmitting: false,
          reflectionResult: result,
        }
        renderDrawer()
      }
    })

    actionsRow.appendChild(skipBtn)
    actionsRow.appendChild(submitBtn)
    card.appendChild(actionsRow)
    return card
  }

  function renderDrawer(): void {
    drawerEl.replaceChildren()
    if (phase.kind === 'closed') {
      drawerEl.classList.remove('rw-visible')
      return
    }

    drawerEl.classList.add('rw-visible')
    drawerEl.appendChild(renderDrawerHeader(phase.bookTitle || 'Active Web Passage'))

    const body = el('div', 'rw-drawer-body')

    if (phase.kind === 'loading') {
      const card = el('div', 'rw-felt-card')
      const row = el('div')
      row.appendChild(el('span', 'rw-loading-dot'))
      const isSimplify = phase.mode === 'simplify'
      row.appendChild(
        el(
          'strong',
          undefined,
          isSimplify
            ? 'Simplifying your highlighted passage…'
            : 'Crafting your 5-question comprehension check…',
        ),
      )
      card.appendChild(row)
      card.appendChild(
        el(
          'p',
          'rw-feedback-copy',
          isSimplify
            ? 'Rewriting dense language into clear, plain prose while keeping the original meaning.'
            : 'Checking key ideas, vocabulary, and evidence from your highlighted passage.',
        ),
      )
      body.appendChild(card)
    } else if (phase.kind === 'simplified') {
      const current = phase
      const card = el('div', 'rw-card')
      const topRow = el('div', 'rw-progress-row')
      topRow.appendChild(
        el('span', 'rw-pill rw-pill-sage', `Simplified · ${current.targetLevel}`),
      )
      card.appendChild(topRow)

      for (const para of current.simplifiedText.split(/\n{2,}/)) {
        const clean = para.trim()
        if (!clean) continue
        const p = el('p', 'rw-feedback-copy', clean)
        p.style.marginBottom = '10px'
        card.appendChild(p)
      }

      const quote = el(
        'blockquote',
        'rw-evidence-quote',
        `Original: "${current.originalText.slice(0, 220)}${current.originalText.length > 220 ? '…' : ''}"`,
      )
      card.appendChild(quote)

      const actions = el('div', 'rw-actions-row')
      const quizAction = el('button', 'rw-btn rw-btn-terracotta', 'Quiz Me on This')
      quizAction.type = 'button'
      quizAction.addEventListener('click', () => {
        callbacks.onQuizTooltipClick()
      })
      const copyBtn = el('button', 'rw-btn rw-btn-felt', 'Copy')
      copyBtn.type = 'button'
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard?.writeText(current.simplifiedText).then(() => {
          copyBtn.textContent = 'Copied!'
          setTimeout(() => {
            copyBtn.textContent = 'Copy'
          }, 1500)
        })
      })
      actions.appendChild(quizAction)
      actions.appendChild(copyBtn)
      card.appendChild(actions)
      body.appendChild(card)
    } else if (phase.kind === 'error') {
      if (phase.upgrade) {
        const upgradeCopy = getUpgradeCopy(phase.upgrade)
        const upgradeCard = el('div', 'rw-upgrade-card')
        upgradeCard.appendChild(el('h3', 'rw-upgrade-title', upgradeCopy.heading))
        if (upgradeCopy.limitDescription) {
          upgradeCard.appendChild(el('p', 'rw-upgrade-desc', upgradeCopy.limitDescription))
        }
        upgradeCard.appendChild(el('p', 'rw-upgrade-desc', phase.upgrade.message))
        const actions = el('div', 'rw-actions-row')
        actions.appendChild(buildUpgradeLink(phase.appUrl))
        const closeBtn = el('button', 'rw-btn rw-btn-felt', 'Close')
        closeBtn.type = 'button'
        closeBtn.addEventListener('click', closeDrawer)
        actions.appendChild(closeBtn)
        upgradeCard.appendChild(actions)
        body.appendChild(upgradeCard)
      } else {
        const card = el('div', 'rw-felt-card')
        card.appendChild(el('h3', 'rw-upgrade-title', 'Could not start quiz'))
        card.appendChild(el('p', 'rw-feedback-copy', phase.message))
        const actions = el('div', 'rw-actions-row')
        if (phase.canSaveInstead) {
          const saveInsteadBtn = el('button', 'rw-btn rw-btn-honey', 'Save Clip Instead')
          saveInsteadBtn.type = 'button'
          saveInsteadBtn.addEventListener('click', () => {
            closeDrawer()
            callbacks.onSaveTooltipClick()
          })
          actions.appendChild(saveInsteadBtn)
        }
        const closeBtn = el('button', 'rw-btn rw-btn-felt', 'Close')
        closeBtn.type = 'button'
        closeBtn.addEventListener('click', closeDrawer)
        actions.appendChild(closeBtn)
        card.appendChild(actions)
        body.appendChild(card)
      }
    } else if (phase.kind === 'question') {
      const currentQ = phase.quiz.questions[phase.index]
      if (!currentQ) {
        const mcqTotal = phase.quiz.questions.filter((q) => !q.isOpenEnded).length
        phase = {
          kind: 'summary',
          bookTitle: phase.bookTitle,
          appUrl: phase.appUrl,
          correctCount: phase.correctCount,
          mcqTotal,
          reflectionResult: phase.reflectionResult,
          hasReflection: phase.quiz.questions.some((q) => q.isOpenEnded),
        }
        renderDrawer()
        return
      }
      if (currentQ.isOpenEnded) {
        body.appendChild(
          renderReflectionQuestion(phase, currentQ, phase.quiz.questions.length),
        )
      } else {
        body.appendChild(
          renderMcqQuestion(phase, currentQ as McqQuizQuestion, phase.quiz.questions.length),
        )
      }
    } else if (phase.kind === 'summary') {
      const card = el('div', 'rw-felt-card')
      card.appendChild(el('span', 'rw-pill rw-pill-sage', 'Check Complete'))
      card.appendChild(
        el(
          'h3',
          'rw-question-prompt',
          `You scored ${phase.correctCount} out of ${phase.mcqTotal} on comprehension.`,
        ),
      )
      if (phase.hasReflection && phase.reflectionResult) {
        card.appendChild(
          el(
            'p',
            'rw-feedback-copy',
            `Reflection (${phase.reflectionResult.score}/3): ${phase.reflectionResult.feedback}`,
          ),
        )
      }
      const actions = el('div', 'rw-actions-row')
      const savePassageBtn = el('button', 'rw-btn rw-btn-honey', 'Save Passage')
      savePassageBtn.type = 'button'
      savePassageBtn.addEventListener('click', () => {
        callbacks.onSaveTooltipClick()
      })
      const doneBtn = el('button', 'rw-btn rw-btn-terracotta', 'Done')
      doneBtn.type = 'button'
      doneBtn.addEventListener('click', closeDrawer)
      actions.appendChild(savePassageBtn)
      actions.appendChild(doneBtn)
      card.appendChild(actions)
      body.appendChild(card)
    }

    drawerEl.appendChild(body)
  }

  return {
    host,
    shadowRoot: shadow,
    isHostTarget: (target: EventTarget | null) =>
      target instanceof Node && (target === host || host.contains(target)),
    showTooltip,
    hideTooltip,
    showToast,
    hideToast,
    showLoading: (bookTitle: string, mode: 'quiz' | 'simplify' = 'quiz') => {
      phase = { kind: 'loading', bookTitle, mode }
      renderDrawer()
    },
    showSimplified: (opts) => {
      phase = {
        kind: 'simplified',
        bookTitle: opts.bookTitle,
        originalText: opts.originalText,
        simplifiedText: opts.simplifiedText,
        targetLevel: opts.targetLevel || 'beginner',
        appUrl: opts.appUrl,
      }
      renderDrawer()
    },
    showError: (opts) => {
      phase = {
        kind: 'error',
        bookTitle: opts.bookTitle || 'ReadWell Check',
        message: opts.message,
        upgrade: opts.upgrade,
        appUrl: opts.appUrl,
        canSaveInstead: opts.canSaveInstead,
      }
      renderDrawer()
    },
    showQuiz: (opts) => {
      phase = {
        kind: 'question',
        bookTitle: opts.bookTitle,
        segmentText: opts.segmentText,
        appUrl: opts.appUrl,
        quiz: opts.quiz,
        index: 0,
        selectedChoice: null,
        correctCount: 0,
        reflectionAnswer: '',
        reflectionSubmitting: false,
        reflectionResult: null,
      }
      renderDrawer()
    },
    closeDrawer,
    isDrawerOpen: () => phase.kind !== 'closed',
    destroy: () => {
      document.removeEventListener('keydown', onKeyDown)
      hideToast()
      host.remove()
    },
  }
}
