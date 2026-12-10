import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  detectLocalAiCapabilities,
  getLocalAiConfig,
  isAllowedLocalEndpoint,
  loadLocalAiConfig,
  parseAndValidateLocalQuiz,
  prepareLocalAiModel,
  resetLocalAiConfigForTest,
  saveLocalAiConfig,
  setNativeLocalAiBridgeForTest,
  tryLocalCoachChat,
  tryLocalQuiz,
  tryLocalReflection,
  tryLocalSimplify,
} from './localAi';

const VALID_LOCAL_QUIZ_JSON = JSON.stringify({
  complexityIndex: 2.6,
  questions: [
    {
      type: 'recall',
      prompt: 'Where did the lighthouse stand?',
      options: ['On a narrow granite headland', 'Inside a forest', 'Beside a desert', 'Under a bridge'],
      correctIndex: 0,
      evidenceQuote: 'The lighthouse stood on a narrow granite headland',
      explanation: 'The opening line places the lighthouse on a granite headland.',
      isOpenEnded: false,
    },
    {
      type: 'recall',
      prompt: 'What did the keeper wind each evening?',
      options: ['A wooden pulley', 'The brass clockwork', 'A steel winch', 'A silver bell'],
      correctIndex: 1,
      evidenceQuote: 'to wind the brass clockwork',
      explanation: 'The keeper wound the brass clockwork every evening.',
      isOpenEnded: false,
    },
    {
      type: 'vocabulary',
      prompt: 'What does "narrow" mean in this passage?',
      options: ['Of small width', 'Very loud', 'Brightly painted', 'Extremely old'],
      correctIndex: 0,
      evidenceQuote: 'a narrow granite headland',
      explanation: 'Here narrow describes the slim shape of the headland.',
      isOpenEnded: false,
    },
    {
      type: 'inference',
      prompt: 'Why did the keeper climb the stairs daily?',
      options: [
        'To paint the walls',
        'To keep the lamp reliable for ships at night',
        'To count passing birds',
        'To lock the front gate',
      ],
      correctIndex: 1,
      evidenceQuote: 'ensuring distant ships could read the harbor reef in darkness.',
      explanation: 'His evening routine kept ships safe near the reef.',
      isOpenEnded: false,
    },
    {
      type: 'reflection',
      prompt: 'Which daily routine in your life keeps important things reliable?',
      isOpenEnded: true,
    },
  ],
});

describe('utils/localAi', () => {
  const originalFetch = globalThis.fetch;
  const g = globalThis as Record<string, any>;
  let originalLanguageModel: any;

  beforeEach(() => {
    vi.clearAllMocks();
    resetLocalAiConfigForTest();
    setNativeLocalAiBridgeForTest(undefined);
    originalLanguageModel = g.LanguageModel;
    delete g.LanguageModel;
    delete g.ai;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setNativeLocalAiBridgeForTest(undefined);
    if (originalLanguageModel !== undefined) g.LanguageModel = originalLanguageModel;
    else delete g.LanguageModel;
    delete g.ai;
  });

  describe('isAllowedLocalEndpoint', () => {
    it('allows loopback and private LAN HTTP(S) URLs', () => {
      expect(isAllowedLocalEndpoint('http://localhost:11434/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://127.0.0.1:1234/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://[::1]:11434/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://192.168.1.42:11434/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://10.0.2.2:11434/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://172.20.10.2:11434/v1')).toBe(true);
      expect(isAllowedLocalEndpoint('http://macstudio.local:1234/v1')).toBe(true);
    });

    it('rejects external public hosts, bad schemes, and malformed URLs', () => {
      expect(isAllowedLocalEndpoint('https://api.openai.com/v1')).toBe(false);
      expect(isAllowedLocalEndpoint('http://8.8.8.8:11434/v1')).toBe(false);
      expect(isAllowedLocalEndpoint('http://172.32.0.1:11434/v1')).toBe(false);
      expect(isAllowedLocalEndpoint('file:///C:/Windows/System32')).toBe(false);
      expect(isAllowedLocalEndpoint('not-a-url')).toBe(false);
    });
  });

  describe('parseAndValidateLocalQuiz', () => {
    it('accepts valid 5-question quiz JSON (including markdown code fences)', () => {
      const parsed = parseAndValidateLocalQuiz('```json\n' + VALID_LOCAL_QUIZ_JSON + '\n```');
      expect(parsed).not.toBeNull();
      expect(parsed?.questions).toHaveLength(5);
      expect(parsed?.complexityIndex).toBe(2.6);
      expect(parsed?.questions[4].isOpenEnded).toBe(true);
    });

    it('returns null when structure, question order, options, or correctIndex is invalid', () => {
      expect(parseAndValidateLocalQuiz('not json')).toBeNull();
      expect(parseAndValidateLocalQuiz(JSON.stringify({ questions: [] }))).toBeNull();

      const badOrder = JSON.parse(VALID_LOCAL_QUIZ_JSON);
      badOrder.questions[2].type = 'recall';
      expect(parseAndValidateLocalQuiz(JSON.stringify(badOrder))).toBeNull();

      const badIndex = JSON.parse(VALID_LOCAL_QUIZ_JSON);
      badIndex.questions[0].correctIndex = 9;
      expect(parseAndValidateLocalQuiz(JSON.stringify(badIndex))).toBeNull();

      const dupOpts = JSON.parse(VALID_LOCAL_QUIZ_JSON);
      dupOpts.questions[0].options = ['Same', 'Same', 'C', 'D'];
      expect(parseAndValidateLocalQuiz(JSON.stringify(dupOpts))).toBeNull();
    });
  });

  describe('detectLocalAiCapabilities', () => {
    it('detects ready browser Gemini Nano and reachable local OpenAI server models', async () => {
      g.LanguageModel = {
        availability: vi.fn().mockResolvedValue('available'),
      };
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: [{ id: 'llama3.2:3b' }, { id: 'qwen2.5:3b' }] }),
      }) as any;

      const caps = await detectLocalAiCapabilities({ endpointUrl: 'http://localhost:11434/v1' });
      expect(caps.browserNanoStatus).toBe('ready');
      expect(caps.localServerReachable).toBe(true);
      expect(caps.localServerModels).toEqual(['llama3.2:3b', 'qwen2.5:3b']);
      expect(caps.recommendedBackend).toBe('browser-nano');
    });
  });

  describe('local inference via browser Prompt API and local server', () => {
    it('runs quiz, simplify, reflection, and coach locally via mocked LanguageModel', async () => {
      await saveLocalAiConfig({ enabled: true, provider: 'browser-nano' });
      expect(getLocalAiConfig().enabled).toBe(true);

      const destroySpy = vi.fn();
      const promptSpy = vi
        .fn()
        .mockResolvedValueOnce(VALID_LOCAL_QUIZ_JSON)
        .mockResolvedValueOnce(JSON.stringify({ text: 'Simple lighthouse story.' }))
        .mockResolvedValueOnce(JSON.stringify({ score: 3, feedback: 'Great local insight!' }))
        .mockResolvedValueOnce('What drew you to that clockwork detail?');

      g.LanguageModel = {
        availability: vi.fn().mockResolvedValue('available'),
        create: vi.fn().mockResolvedValue({
          prompt: promptSpy,
          destroy: destroySpy,
        }),
      };

      const passage =
        'The lighthouse stood on a narrow granite headland where storms tested every stone against rising tides.';

      const quiz = await tryLocalQuiz(passage, 'intermediate');
      expect(quiz?.aiSource).toBe('local');
      expect(quiz?.localBackend).toBe('browser-nano');
      expect(quiz?.questions).toHaveLength(5);

      const simplified = await tryLocalSimplify(passage, 'beginner');
      expect(simplified).toEqual({
        text: 'Simple lighthouse story.',
        aiSource: 'local',
        localBackend: 'browser-nano',
      });

      const reflection = await tryLocalReflection('Routines help', 'Why?', passage);
      expect(reflection).toEqual({
        score: 3,
        feedback: 'Great local insight!',
        aiSource: 'local',
        localBackend: 'browser-nano',
      });

      const coach = await tryLocalCoachChat({
        message: 'Why clockwork?',
        bookContext: { title: 'Lighthouse', segmentText: passage },
      });
      expect(coach?.aiSource).toBe('local');
      expect(coach?.localBackend).toBe('browser-nano');
      expect(coach?.reply).toContain('clockwork');
      expect(destroySpy).toHaveBeenCalledTimes(4);
    });

    it('runs quiz and chat via mocked local OpenAI-compatible server (Ollama / LM Studio)', async () => {
      await saveLocalAiConfig({
        enabled: true,
        provider: 'local-server',
        endpointUrl: 'http://localhost:11434/v1',
        modelName: '',
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: [{ id: 'gemma3:4b' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: VALID_LOCAL_QUIZ_JSON } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: [{ id: 'gemma3:4b' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'How do you connect that with steady habits?' } }],
          }),
        });
      globalThis.fetch = fetchMock as any;

      const passage =
        'The lighthouse stood on a narrow granite headland where storms tested every stone against rising tides.';
      const quiz = await tryLocalQuiz(passage, 'intermediate');
      expect(quiz?.aiSource).toBe('local');
      expect(quiz?.localBackend).toBe('local-server');
      expect(quiz?.questions).toHaveLength(5);

      const coach = await tryLocalCoachChat({ message: 'Thoughts?' });
      expect(coach?.localBackend).toBe('local-server');
      expect(coach?.reply).toContain('steady habits');
      expect(fetchMock.mock.calls[1][0]).toBe('http://localhost:11434/v1/chat/completions');
    });
  });

  describe('native on-device AI module (Apple Foundation Models & Android AICore Gemini Nano)', () => {
    it('detects Apple Foundation Models capability, accelerator, and runs quiz locally', async () => {
      const generateText = vi.fn().mockResolvedValue(VALID_LOCAL_QUIZ_JSON);
      setNativeLocalAiBridgeForTest({
        getCapabilities: vi.fn().mockResolvedValue({
          available: true,
          status: 'ready',
          engine: 'apple-foundation-models',
          accelerator: 'Apple Neural Engine · Apple A18 Pro GPU',
        }),
        generateText,
      });
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline')) as any;

      const caps = await detectLocalAiCapabilities({ endpointUrl: 'http://localhost:11434/v1' });
      expect(caps.nativeBridgeAvailable).toBe(true);
      expect(caps.nativeDeviceStatus).toBe('ready');
      expect(caps.nativeEngine).toBe('apple-foundation-models');
      expect(caps.hardwareAccelerator).toBe('Apple Neural Engine · Apple A18 Pro GPU');
      expect(caps.recommendedBackend).toBe('native-device');
      expect(caps.summary).toContain('Apple Foundation Models');

      await saveLocalAiConfig({ enabled: true, provider: 'auto' });
      const passage =
        'The lighthouse stood on a narrow granite headland where storms tested every stone against rising tides.';
      const quiz = await tryLocalQuiz(passage, 'intermediate');
      expect(quiz?.aiSource).toBe('local');
      expect(quiz?.localBackend).toBe('native-device');
      expect(quiz?.questions).toHaveLength(5);
      expect(generateText).toHaveBeenCalledTimes(1);
    });

    it('surfaces downloadable Android AICore Gemini Nano and lets prepareLocalAiModel trigger download', async () => {
      const prepareModel = vi.fn().mockResolvedValue({
        available: true,
        status: 'ready',
        engine: 'android-aicore-gemini-nano',
        accelerator: 'Android AICore NPU/GPU',
      });
      setNativeLocalAiBridgeForTest({
        getCapabilities: vi.fn().mockResolvedValue({
          available: false,
          status: 'downloadable',
          engine: 'android-aicore-gemini-nano',
          accelerator: 'Android AICore NPU/GPU',
          reason: 'Gemini Nano is supported and ready to download via AICore.',
        }),
        prepareModel,
        generateText: vi.fn().mockResolvedValue(null),
      });
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline')) as any;

      const caps = await detectLocalAiCapabilities();
      expect(caps.nativeBridgeAvailable).toBe(false);
      expect(caps.nativeDeviceStatus).toBe('downloadable');
      expect(caps.recommendedBackend).toBe('native-device');

      const prep = await prepareLocalAiModel();
      expect(prepareModel).toHaveBeenCalledTimes(1);
      expect(prep.ok).toBe(true);
      expect(prep.status).toBe('ready');
    });

    it('reports disabled Apple Intelligence cleanly without falsely marking nativeBridgeAvailable ready', async () => {
      setNativeLocalAiBridgeForTest({
        getCapabilities: vi.fn().mockResolvedValue({
          available: false,
          status: 'disabled',
          engine: 'apple-foundation-models',
          accelerator: 'Apple A17 Pro GPU',
          reason: 'Enable Apple Intelligence in iOS Settings to run on-device AI.',
        }),
        generateText: vi.fn().mockResolvedValue(null),
      });
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline')) as any;

      const caps = await detectLocalAiCapabilities();
      expect(caps.nativeBridgeAvailable).toBe(false);
      expect(caps.nativeDeviceStatus).toBe('disabled');
      expect(caps.recommendedBackend).toBeNull();
      expect(caps.summary).toContain('Apple Intelligence');
    });

    it('auto-enables local-first AI on startup when native on-device AI is ready and no preference was saved', async () => {
      setNativeLocalAiBridgeForTest({
        getCapabilities: vi.fn().mockResolvedValue({
          available: true,
          status: 'ready',
          engine: 'android-aicore-gemini-nano',
          accelerator: 'Android AICore NPU/GPU',
        }),
        generateText: vi.fn(),
      });

      const cfg = await loadLocalAiConfig();
      expect(cfg.enabled).toBe(true);
      expect(cfg.provider).toBe('auto');
      expect(cfg.fallbackToCloud).toBe(true);
    });

    it('respects an explicit user opt-out even when native on-device AI is ready', async () => {
      setNativeLocalAiBridgeForTest({
        getCapabilities: vi.fn().mockResolvedValue({
          available: true,
          status: 'ready',
          engine: 'apple-foundation-models',
          accelerator: 'Apple Neural Engine',
        }),
        generateText: vi.fn(),
      });

      await saveLocalAiConfig({ enabled: false });
      const cfg = await loadLocalAiConfig();
      expect(cfg.enabled).toBe(false);
    });
  });
});
