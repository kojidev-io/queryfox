import type { AiProviderName } from '../../shared/api';

export interface Preset {
  id: string;
  label: string;
  provider: AiProviderName;
  baseUrl: string;
  /** Where to get what the service needs. */
  hint: string;
}

/** Well-known services. All but Claude speak the OpenAI format and differ only in their address. */
export const PRESETS: Preset[] = [
  { id: 'claude', label: 'Claude (Anthropic)', provider: 'anthropic', baseUrl: '', hint: 'Create a key at console.anthropic.com, under API keys.' },
  { id: 'openai', label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', hint: 'Create a key at platform.openai.com/api-keys.' },
  { id: 'gemini', label: 'Google Gemini', provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', hint: 'Create a key at aistudio.google.com/apikey.' },
  { id: 'openrouter', label: 'OpenRouter', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', hint: 'Create a key at openrouter.ai/keys.' },
  { id: 'ollama', label: 'Ollama (local, no key)', provider: 'openai', baseUrl: 'http://localhost:11434/v1', hint: 'Start Ollama and pull a model first. Nothing leaves this computer.' },
  { id: 'custom', label: 'Other (OpenAI-compatible)', provider: 'openai', baseUrl: '', hint: 'Any service that speaks the OpenAI format.' },
];

export function presetOf(provider: AiProviderName, baseUrl: string): string {
  const url = baseUrl.trim().replace(/\/+$/, '');
  return PRESETS.find((p) => p.provider === provider && p.baseUrl === url)?.id ?? 'custom';
}
