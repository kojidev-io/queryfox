import type { AiProviderName } from '../../shared/api';

export interface Preset {
  id: string;
  label: string;
  provider: AiProviderName;
  baseUrl: string;
}

/** Well-known services. All but Claude speak the OpenAI format and differ only in their address. */
export const PRESETS: Preset[] = [
  { id: 'claude', label: 'Claude (Anthropic)', provider: 'anthropic', baseUrl: '' },
  { id: 'openai', label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1' },
  { id: 'gemini', label: 'Google Gemini', provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'openrouter', label: 'OpenRouter', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
  { id: 'ollama', label: 'Ollama (local, no key)', provider: 'openai', baseUrl: 'http://localhost:11434/v1' },
  { id: 'custom', label: 'Other (OpenAI-compatible)', provider: 'openai', baseUrl: '' },
];

export function presetOf(provider: AiProviderName, baseUrl: string): string {
  const url = baseUrl.trim().replace(/\/+$/, '');
  return PRESETS.find((p) => p.provider === provider && p.baseUrl === url)?.id ?? 'custom';
}
