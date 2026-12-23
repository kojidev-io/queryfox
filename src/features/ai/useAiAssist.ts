import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type AiLanguage, type AiRequest, type AiSettings } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';
import { addTurn, clearTurns, getTurns, subscribeTurns } from './chat-history';

type State =
  | { status: 'idle' }
  | { status: 'busy'; question?: string }
  | { status: 'preview'; sent: string }
  | { status: 'error'; message: string; request?: AiRequest };

const LANGUAGE_KEY = 'queryfox:ai-language';
const MASK_KEY = 'queryfox:ai-mask';

/** The last choice, otherwise the browser's own language when it is one we offer. */
function initialLanguage(): AiLanguage {
  const stored = localStorage.getItem(LANGUAGE_KEY);
  if (stored === 'en' || stored === 'id') return stored;
  return navigator.language.startsWith('id') ? 'id' : 'en';
}

const questionOf = (request: AiRequest) => (request.task === 'generate' ? request.prompt : request.task === 'explain' ? 'Explain this statement' : 'Fix this statement');

/** The AI panel of one query tab: whether it is open, the chat of its connection, and what is in progress. */
export function useAiAssist(connectionId: string, schema?: string) {
  const [open, setOpen] = useState(false);
  /** undefined while unknown, null when the user has not set AI up. */
  const [settings, setSettings] = useState<AiSettings | null | undefined>(undefined);
  const [state, setState] = useState<State>({ status: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const turns = useSyncExternalStore(subscribeTurns, () => getTurns(connectionId));
  /** What went to the provider, per turn of this session only: it holds the schema and is large. */
  const sent = useRef(new Map<string, string>());
  const [language, setLanguageState] = useState(initialLanguage);

  function setLanguage(next: AiLanguage) {
    localStorage.setItem(LANGUAGE_KEY, next);
    setLanguageState(next);
  }

  // Off only when the user turned it off.
  const [mask, setMaskState] = useState(() => localStorage.getItem(MASK_KEY) !== 'off');

  function setMask(next: boolean) {
    localStorage.setItem(MASK_KEY, next ? 'on' : 'off');
    setMaskState(next);
  }

  async function preview(request: AiRequest) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setState({ status: 'busy' });
    try {
      const sent = await api.previewAi(connectionId, { ...request, language, mask, schema });
      if (!ac.signal.aborted) setState({ status: 'preview', sent });
    } catch (err) {
      if (!ac.signal.aborted) setState({ status: 'error', message: errorMessage(err) });
    }
  }

  useEffect(() => () => abort.current?.abort(), []);

  // Read again on every opening: it can be changed from the account menu meanwhile.
  useEffect(() => {
    if (open) api.getAiSettings().then(setSettings, () => setSettings(undefined));
  }, [open]);

  async function ask(request: AiRequest) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setOpen(true);
    setState({ status: 'busy', question: questionOf(request) });
    try {
      const answer = await api.askAi(connectionId, { ...request, language, mask, schema }, ac.signal);
      if (ac.signal.aborted) return;
      const id = crypto.randomUUID();
      sent.current.set(id, answer.sent);
      addTurn(connectionId, { id, question: questionOf(request), text: answer.text, sql: answer.sql, omitted: answer.omitted, replaces: request.task === 'fix' ? request.sql : undefined });
      setState({ status: 'idle' });
    } catch (err) {
      if (!ac.signal.aborted) setState({ status: 'error', message: errorMessage(err), request });
    }
  }

  function cancel() {
    abort.current?.abort();
    setState({ status: 'idle' });
  }

  return { open, toggle: () => setOpen((v) => !v), settings, setSettings, language, setLanguage, mask, setMask, state, ask, preview, cancel, turns, sentFor: (id: string) => sent.current.get(id), clear: () => (cancel(), clearTurns(connectionId)) };
}

export type AiAssist = ReturnType<typeof useAiAssist>;
