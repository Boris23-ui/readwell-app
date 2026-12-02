import { afterEach, describe, expect, it, vi } from 'vitest'
import { initReadWellContentScript } from '../content.ts'
import { HOST_ELEMENT_ID, createReadWellOverlay } from './drawer.ts'
import type { GenerateQuizResponse } from '../lib/types.ts'

const SAMPLE_QUIZ: GenerateQuizResponse = {
  complexityIndex: 5,
  questions: [
    {
      type: 'recall',
      prompt: 'What helps readers form lasting mental models?',
      options: [
        'Skimming every paragraph rapidly',
        'Connecting new ideas to prior knowledge',
        'Reading without pausing',
        'Ignoring unfamiliar terms',
      ],
      correctIndex: 1,
      evidenceQuote: 'Deep reading builds lasting mental models by connecting unfamiliar ideas.',
      explanation: 'Active connections integrate new concepts into existing memory.',
      isOpenEnded: false,
    },
    {
      type: 'recall',
      prompt: 'When do these connections strengthen?',
      options: ['Across thoughtful pauses', 'Only after memorizing dates', 'Never', 'Before opening a book'],
      correctIndex: 0,
      explanation: 'Thoughtful pauses give working memory time to consolidate ideas.',
      isOpenEnded: false,
    },
    {
      type: 'vocabulary',
      prompt: 'What does "lasting" mean in this passage?',
      options: ['Temporary', 'Durable', 'Accidental', 'Fragmented'],
      correctIndex: 1,
      evidenceQuote: 'lasting mental models',
      explanation: 'Lasting means enduring over time.',
      isOpenEnded: false,
    },
    {
      type: 'inference',
      prompt: 'Why might hurried reading reduce comprehension?',
      options: [
        'It skips pauses needed for synthesis',
        'It uses too many bookmarks',
        'It enlarges the font',
        'It prints fewer pages',
      ],
      correctIndex: 0,
      explanation: 'Without pauses, ideas remain disconnected.',
      isOpenEnded: false,
    },
    {
      type: 'reflection',
      prompt: 'How could you apply thoughtful pauses in your next reading session?',
      isOpenEnded: true,
    },
  ],
}

describe('Shadow-DOM Inline Quiz Drawer & Content Guards', () => {
  afterEach(() => {
    document.getElementById(HOST_ELEMENT_ID)?.remove()
    vi.restoreAllMocks()
  })

  it('renders loading, all 5 questions with instant feedback, optional evidenceQuote, reflection, and closes on Escape', async () => {
    const evalReflection = vi.fn(async () => ({
      score: 3,
      feedback: 'Great personal reading plan.',
    }))

    const overlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: evalReflection,
    })

    const host = document.getElementById(HOST_ELEMENT_ID)
    expect(host).not.toBeNull()
    expect(host?.shadowRoot).not.toBeNull()

    overlay.showLoading('Slow Reading')
    expect(overlay.isDrawerOpen()).toBe(true)
    expect(overlay.shadowRoot.textContent).toContain(
      'Crafting your 5-question comprehension check',
    )

    overlay.showQuiz({
      quiz: SAMPLE_QUIZ,
      bookTitle: 'Slow Reading',
      segmentText: 'Deep reading builds lasting mental models by connecting unfamiliar ideas.',
      appUrl: 'http://localhost:8081',
    })

    // Q1 with evidenceQuote
    expect(overlay.shadowRoot.textContent).toContain('Question 1 of 5')
    const q1Choice = overlay.shadowRoot.querySelector('[data-option-index="1"]') as HTMLButtonElement
    q1Choice.click()
    expect(overlay.shadowRoot.textContent).toContain('Spot on — well read.')
    expect(overlay.shadowRoot.textContent).toContain('Deep reading builds lasting mental models')

    // Advance to Q2 (evidenceQuote is undefined -> no blockquote rendered)
    ;(overlay.shadowRoot.querySelector('[data-action="next-question"]') as HTMLButtonElement).click()
    expect(overlay.shadowRoot.textContent).toContain('Question 2 of 5')
    ;(overlay.shadowRoot.querySelector('[data-option-index="2"]') as HTMLButtonElement).click()
    expect(overlay.shadowRoot.textContent).toContain('Not quite — review the passage evidence.')
    expect(overlay.shadowRoot.querySelector('.rw-evidence-quote')).toBeNull()

    // Q3 & Q4
    ;(overlay.shadowRoot.querySelector('[data-action="next-question"]') as HTMLButtonElement).click()
    ;(overlay.shadowRoot.querySelector('[data-option-index="1"]') as HTMLButtonElement).click()
    ;(overlay.shadowRoot.querySelector('[data-action="next-question"]') as HTMLButtonElement).click()
    ;(overlay.shadowRoot.querySelector('[data-option-index="0"]') as HTMLButtonElement).click()
    ;(overlay.shadowRoot.querySelector('[data-action="next-question"]') as HTMLButtonElement).click()

    // Q5 reflection
    expect(overlay.shadowRoot.textContent).toContain('Question 5 of 5')
    const textarea = overlay.shadowRoot.querySelector('textarea') as HTMLTextAreaElement
    textarea.value = 'I will pause at each section break to summarize the argument.'
    ;(overlay.shadowRoot.querySelector('[data-action="submit-reflection"]') as HTMLButtonElement).click()

    await vi.waitFor(() => {
      expect(overlay.shadowRoot.textContent).toContain('Reflection score: 3 / 3')
    })
    expect(evalReflection).toHaveBeenCalledTimes(1)

    ;(overlay.shadowRoot.querySelector('[data-action="finish-quiz"]') as HTMLButtonElement).click()
    expect(overlay.shadowRoot.textContent).toContain('You scored 3 out of 4 on comprehension.')

    // Escape closes drawer
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(overlay.isDrawerOpen()).toBe(false)

    overlay.destroy()
  })

  it('renders inline 402 UPGRADE_REQUIRED card linking to ${appUrl}/billing?plan=pro', () => {
    const overlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: vi.fn(),
    })

    overlay.showError({
      bookTitle: 'Slow Reading',
      message: 'Daily free limit reached. Upgrade to ReadWell Pro for unlimited access.',
      appUrl: 'http://localhost:8081',
      upgrade: {
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyQuizzes',
        tier: 'free',
        limit: 5,
        used: 5,
        message: 'Daily free limit reached. Upgrade to ReadWell Pro for unlimited access.',
      },
    })

    const link = overlay.shadowRoot.querySelector('[data-testid="rw-upgrade-link"]') as HTMLAnchorElement
    expect(link).not.toBeNull()
    expect(link.href).toBe('http://localhost:8081/billing?plan=pro')
    expect(overlay.shadowRoot.textContent).toContain('5 of 5')

    overlay.destroy()
  })

  it('guards <50 char selections inline without calling /api/quiz/generate or window.alert', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})

    const controller = initReadWellContentScript()
    await controller.runQuizForText('Short text under fifty chars.')

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(alertSpy).not.toHaveBeenCalled()
    expect(controller.overlay.shadowRoot.textContent).toContain('Select at least 50 characters')

    controller.destroy()
  })

  it('renders accurate 402 copy for dailyExtracts and unknown features in the drawer', () => {
    const overlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: vi.fn(),
    })

    overlay.showError({
      bookTitle: 'Web Article',
      message: 'Daily extract limit reached.',
      appUrl: 'http://localhost:8081',
      upgrade: {
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyExtracts',
        tier: 'free',
        limit: 3,
        used: 3,
        message: 'Daily extract limit reached.',
      },
    })

    expect(overlay.shadowRoot.textContent).toContain('Daily Free Extract Limit Reached')
    expect(overlay.shadowRoot.textContent).toContain('3 of 3 free daily article extracts')
    expect(overlay.shadowRoot.textContent).not.toContain('Quiz Limit')

    overlay.showError({
      bookTitle: 'Web Article',
      message: 'Plan limit reached.',
      appUrl: 'http://localhost:8081',
      upgrade: {
        code: 'UPGRADE_REQUIRED',
        feature: 'customQuota',
        tier: 'free',
        limit: 2,
        used: 2,
        message: 'Plan limit reached.',
      },
    })

    expect(overlay.shadowRoot.textContent).toContain('Free Plan Limit Reached')
    expect(overlay.shadowRoot.textContent).toContain('2 of 2 toward your free plan limit')
    expect(overlay.shadowRoot.textContent).not.toContain('daily quizzes')

    overlay.destroy()
  })

  it('calls e.preventDefault() on upgrade link in extension mode and preserves native navigation in standalone mode', () => {
    const openUrlExt = vi.fn(() => true)
    const extOverlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: vi.fn(),
      onOpenUrl: openUrlExt,
    })

    extOverlay.showToast({
      message: 'Limit reached',
      variant: 'error',
      appUrl: 'http://localhost:8081',
      upgrade: {
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyExtracts',
        tier: 'free',
        limit: 3,
        used: 3,
        message: 'Daily extract limit reached.',
      },
    })

    const extLink = extOverlay.shadowRoot.querySelector('[data-testid="rw-upgrade-link"]') as HTMLAnchorElement
    const extClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    extLink.dispatchEvent(extClick)
    expect(extClick.defaultPrevented).toBe(true)
    expect(openUrlExt).toHaveBeenCalledWith('http://localhost:8081/billing?plan=pro')
    extOverlay.destroy()

    const openUrlStandalone = vi.fn(() => false)
    const standaloneOverlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: vi.fn(),
      onOpenUrl: openUrlStandalone,
    })

    standaloneOverlay.showToast({
      message: 'Limit reached',
      variant: 'error',
      appUrl: 'http://localhost:8081',
      upgrade: {
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyExtracts',
        tier: 'free',
        limit: 3,
        used: 3,
        message: 'Daily extract limit reached.',
      },
    })

    const standaloneLink = standaloneOverlay.shadowRoot.querySelector(
      '[data-testid="rw-upgrade-link"]',
    ) as HTMLAnchorElement
    const standaloneClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    standaloneLink.dispatchEvent(standaloneClick)
    expect(standaloneClick.defaultPrevented).toBe(false)
    standaloneOverlay.destroy()
  })

  it('guards malformed READWELL_TRIGGER_QUIZ / READWELL_SHOW_TOAST payloads and non-string runQuizForText input without throwing', async () => {
    const listeners: Array<(msg: unknown, sender: unknown, sendResponse: (res?: unknown) => void) => boolean | void> = []
    ;(globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: 'readwell-content-test',
        onMessage: {
          addListener: vi.fn((fn) => {
            listeners.push(fn)
          }),
          removeListener: vi.fn(),
        },
        sendMessage: vi.fn(),
      },
    }

    const controller = initReadWellContentScript()
    expect(listeners).toHaveLength(1)
    const onMessage = listeners[0]!

    const responses: unknown[] = []
    const sendResponse = (res?: unknown) => {
      responses.push(res)
    }

    expect(() => onMessage({ type: 'READWELL_TRIGGER_QUIZ' }, {}, sendResponse)).not.toThrow()
    expect(() => onMessage({ type: 'READWELL_TRIGGER_QUIZ', payload: null }, {}, sendResponse)).not.toThrow()
    expect(() =>
      onMessage({ type: 'READWELL_TRIGGER_QUIZ', payload: { segmentText: 42 } }, {}, sendResponse),
    ).not.toThrow()
    expect(() => onMessage({ type: 'READWELL_SHOW_TOAST' }, {}, sendResponse)).not.toThrow()
    expect(() =>
      onMessage({ type: 'READWELL_SHOW_TOAST', payload: { message: null } }, {}, sendResponse),
    ).not.toThrow()

    expect(responses).toHaveLength(5)
    for (const res of responses) {
      expect(res).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    }

    await expect(controller.runQuizForText(undefined as unknown as string)).resolves.toBeUndefined()
    expect(controller.overlay.shadowRoot.textContent).toContain('Select at least 50 characters')

    controller.destroy()
    delete (globalThis as { chrome?: unknown }).chrome
  })
})
