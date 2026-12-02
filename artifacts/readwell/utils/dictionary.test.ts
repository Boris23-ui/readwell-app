import { describe, expect, it } from 'vitest';
import { extractContextSentence, lookupWordInsight } from './dictionary';

describe('utils/dictionary', () => {
  it('looks up exact and inflected vocabulary words locally without network calls', () => {
    const exact = lookupWordInsight('retrieval', 'Active retrieval builds durable memory.');
    expect(exact.source).toBe('glossary');
    expect(exact.partOfSpeech).toBe('noun');
    expect(exact.contextSentence).toBe('Active retrieval builds durable memory.');

    const inflected = lookupWordInsight('accumulated', 'Knowledge accumulated over years compounds.');
    expect(inflected.source).toBe('glossary');
    expect(inflected.normalized).toBe('accumulate');
  });

  it('falls back gracefully to contextual explanation for rare/proper nouns', () => {
    const fallback = lookupWordInsight('Vael', 'In Vael, no stone alley kept the same neighbors.');
    expect(fallback.source).toBe('contextual');
    expect(fallback.definition).toContain('In Vael');
    expect(extractContextSentence('First sentence. Second sentence mentions cadence.', 'cadence')).toBe(
      'Second sentence mentions cadence.',
    );
  });
});
