import { describe, it, expect } from 'vitest';
import {
  aiGateway,
  DEFAULT_GEMINI_MODELS,
  getCandidateModelsForRequest,
  isModelFailoverError,
  resolveModelConfig,
} from './aiGateway';

describe('AIGateway', () => {
  it('should be defined', () => {
    expect(aiGateway).toBeDefined();
  });

  it('should maintain cache stats correctly', () => {
    const stats = aiGateway.getCacheStats();
    expect(stats).toHaveProperty('cacheSize');
  });

  it('exposes non-secret text-only model config via getModelConfig', () => {
    const models = aiGateway.getModelConfig();
    expect(typeof models.textOnly).toBe('boolean');
    expect(typeof models.quiz).toBe('string');
    expect(typeof models.coach).toBe('string');
    expect(typeof models.lite).toBe('string');
  });

  it('treats timeouts, gateway errors, 404s, and rate limits as failover-eligible', () => {
    const abortErr = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    expect(isModelFailoverError(abortErr)).toBe(true);
    expect(isModelFailoverError(new Error('Retryable HTTP Error: Gateway Timeout'))).toBe(true);
    expect(isModelFailoverError(new Error('Retryable HTTP Error: Service Unavailable'))).toBe(true);
    expect(isModelFailoverError(new Error('Non-retryable exception Not Found sending request'))).toBe(true);
    expect(isModelFailoverError({ status: 429, message: 'Too Many Requests' })).toBe(true);
    expect(isModelFailoverError({ status: 401, message: 'Invalid API key' })).toBe(false);
  });

  it('rejects image/ocr requests with 422 in text-only mode when no fallback is supplied', async () => {
    await expect(
      aiGateway.generate({
        purpose: 'ocr',
        priority: 'standard',
        prompt: 'Extract text from image',
        systemInstruction: 'OCR',
        maxOutputTokens: 100,
        image: { mimeType: 'image/png', data: 'abc' },
      }),
    ).rejects.toMatchObject({
      name: 'AIGatewayError',
      reason: 'api_error',
      status: 422,
    });
  });

  describe('resolveModelConfig', () => {
    it('resolves free-tier text-only defaults when env vars are unset', () => {
      const cfg = resolveModelConfig({});
      expect(cfg.textOnly).toBe(true);
      expect(cfg.quiz).toBe(DEFAULT_GEMINI_MODELS.quiz);
      expect(cfg.coach).toBe(DEFAULT_GEMINI_MODELS.coach);
      expect(cfg.lite).toBe(DEFAULT_GEMINI_MODELS.lite);
      expect(cfg.fallbackChain).toEqual([...DEFAULT_GEMINI_MODELS.fallbackChain]);
    });

    it('honors GEMINI_TEXT_ONLY=false, custom model overrides, and CSV fallback chain', () => {
      const cfg = resolveModelConfig({
        GEMINI_TEXT_ONLY: 'false',
        GEMINI_MODEL: ' gemini-3-flash-preview ',
        GEMINI_AGENT_MODEL: 'gemini-3.5-flash-lite',
        GEMINI_LITE_MODEL: 'gemini-flash-lite-latest',
        GEMINI_FALLBACK_MODELS: 'gemini-flash-lite-latest, gemini-3.1-flash-lite , ',
      });

      expect(cfg).toEqual({
        textOnly: false,
        quiz: 'gemini-3-flash-preview',
        coach: 'gemini-3.5-flash-lite',
        lite: 'gemini-flash-lite-latest',
        fallbackChain: ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite'],
      });
    });
  });

  describe('getCandidateModelsForRequest', () => {
    const cfg = resolveModelConfig({});

    it('routes quiz, coach, simplify, reflection, and comprehension to gemini-3.1-pro-preview primary with Flash-Lite failover', () => {
      for (const purpose of ['quiz', 'coach', 'simplify', 'reflection', 'comprehension'] as const) {
        const list = getCandidateModelsForRequest({ purpose }, cfg);
        expect(list[0]).toBe('gemini-3.1-pro-preview');
        expect(list[1]).toBe('gemini-flash-lite-latest');
        expect(list).toContain('gemini-3.5-flash-lite');
        expect(list).toContain('gemini-3.1-flash-lite');
      }
    });

    it('puts explicit req.model override first and deduplicates fallbacks', () => {
      const candidates = getCandidateModelsForRequest(
        { purpose: 'quiz', model: 'gemini-3.1-flash-lite' },
        cfg,
      );
      expect(candidates[0]).toBe('gemini-3.1-flash-lite');
      expect(new Set(candidates).size).toBe(candidates.length);
    });

    it('excludes image/TTS and deprecated/503 models from default chains', () => {
      const excludedModels = [
        'gemini-3-flash-preview',
        'gemini-pro-latest',
        'gemini-2.5-pro',
        'gemini-3.5-flash',
        'gemini-3.6-flash',
        'gemini-3.7-flash',
        'gemini-flash-latest',
        'gemini-2.5-flash',
        'gemini-2.5-flash-image',
        'gemini-2.5-flash-preview-tts',
        'gemma-4-26b-a4b-it',
        'gemma-4-31b-it',
      ];
      const defaultCfg = resolveModelConfig({});
      for (const purpose of ['quiz', 'coach', 'simplify', 'reflection', 'comprehension'] as const) {
        const list = getCandidateModelsForRequest({ purpose }, defaultCfg);
        for (const excluded of excludedModels) {
          expect(list).not.toContain(excluded);
        }
      }
    });
  });
});
