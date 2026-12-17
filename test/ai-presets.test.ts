import { describe, expect, it } from 'vitest';
import { PRESETS, presetOf } from '../src/features/ai/presets';

describe('AI provider presets', () => {
  it('recognises what was saved', () => {
    expect(presetOf('anthropic', '')).toBe('claude');
    expect(presetOf('openai', 'https://generativelanguage.googleapis.com/v1beta/openai')).toBe('gemini');
    expect(presetOf('openai', 'http://localhost:11434/v1/')).toBe('ollama');
  });

  it('treats any other address as custom', () => {
    expect(presetOf('openai', 'https://llm.internal.example/v1')).toBe('custom');
    expect(presetOf('openai', '')).toBe('custom');
  });

  it('round-trips every preset', () => {
    for (const p of PRESETS) expect(presetOf(p.provider, p.baseUrl)).toBe(p.id);
  });
});
