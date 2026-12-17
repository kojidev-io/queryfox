import { Alert, Button, Select, Spinner, Textarea } from '@pradnyakuswara/ui';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AiLanguage } from '../../shared/api';
import type { AiAssist } from './useAiAssist';
import { AiSettingsDialog } from './AiSettingsDialog';

interface Props {
  ai: AiAssist;
  /** The statement the editor would run now, for "Explain". */
  currentSql: () => string;
  /** Puts a suggestion in the editor. It is never run from here. */
  onInsert: (sql: string, replaces?: string) => void;
}

/** A column beside the editor: the answer scrolls, the question box stays at the bottom. */
export function AiPanel({ ai, currentSql, onInsert }: Props) {
  const [prompt, setPrompt] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, state } = ai;
  const busy = state.status === 'busy';

  function generate() {
    if (!busy && prompt.trim()) void ai.ask({ task: 'generate', prompt: prompt.trim() });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    generate();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      generate();
    }
  }

  function explain() {
    const sql = currentSql().trim();
    if (sql) void ai.ask({ task: 'explain', sql });
  }

  /** The question if there is one, otherwise the statement in the editor. */
  function preview() {
    const question = prompt.trim();
    if (question) return void ai.preview({ task: 'generate', prompt: question });
    const sql = currentSql().trim();
    if (sql) void ai.preview({ task: 'explain', sql });
  }

  return (
    <aside className="ai-panel" aria-label="AI assistant">
      <header className="ai-head">
        <h3 className="ai-title">AI assistant</h3>
        <div className="ai-language">
          <Select
            size="sm"
            aria-label="Answer language"
            value={ai.language}
            onValueChange={(v) => ai.setLanguage(v as AiLanguage)}
            options={[
              { value: 'id', label: 'Indonesia' },
              { value: 'en', label: 'English' },
            ]}
          />
        </div>
        <Button variant="ghost" size="sm" aria-label="Close AI assistant" title="Close" onClick={ai.toggle}>
          ✕
        </Button>
      </header>

      <div className="ai-body" aria-live="polite">
        {settings === null && (
          <div className="ai-empty">
            <p className="muted">No AI provider is set up yet.</p>
            <Button size="sm" onClick={() => setSettingsOpen(true)}>
              Set up AI
            </Button>
          </div>
        )}
        {settings !== null && state.status === 'idle' && (
          <p className="muted ai-empty">Describe the data you need, or explain the statement at the cursor in the editor.</p>
        )}
        {busy && (
          <div className="ai-busy" role="status">
            <Spinner size="sm" /> <span className="muted">Thinking…</span>
            <Button variant="ghost" size="sm" onClick={ai.cancel}>
              Cancel
            </Button>
          </div>
        )}
        {state.status === 'error' && (
          <Alert variant="danger" role="alert">
            {state.message}
          </Alert>
        )}
        {state.status === 'preview' && (
          <div className="ai-answer">
            <p className="muted ai-text">Nothing was sent yet. This is what would go to the provider:</p>
            <pre className="confirm-sql">{state.sent}</pre>
          </div>
        )}
        {state.status === 'done' && (
          <div className="ai-answer">
            {state.answer.text && <p className="ai-text">{state.answer.text}</p>}
            {state.answer.sql && (
              <div className="ai-suggestion">
                <div className="ai-answer-actions">
                  <Button size="sm" onClick={() => onInsert(state.answer.sql!, state.replaces)}>
                    {state.replaces ? 'Replace my statement' : 'Insert into editor'}
                  </Button>
                  <span className="muted">Check it before you run it.</span>
                </div>
                <pre className="confirm-sql">{state.answer.sql}</pre>
              </div>
            )}
            {state.answer.omitted > 0 && (
              <p className="muted">
                The schema is large: {state.answer.omitted.toLocaleString()} table(s) were left out. Name the tables you mean.
              </p>
            )}
            <details className="ai-sent">
              <summary>What was sent</summary>
              <pre className="confirm-sql">{state.answer.sent}</pre>
            </details>
          </div>
        )}
      </div>

      {settings !== null && (
        <form className="ai-ask" onSubmit={submit}>
          <Textarea
            aria-label="Describe the query you want"
            placeholder="e.g. 10 customers with the most orders"
            rows={3}
            resize="none"
            value={prompt}
            onValueChange={setPrompt}
            onKeyDown={onKeyDown}
            maxLength={4000}
            autoFocus
          />
          <div className="ai-ask-actions">
            <Button type="button" variant="outline" size="sm" onClick={explain} disabled={busy} title="Explain the statement at the cursor in the editor">
              Explain editor SQL
            </Button>
            <Button type="submit" size="sm" disabled={busy || !prompt.trim()}>
              Generate SQL
            </Button>
          </div>
          <div className="ai-privacy">
            <label title="Replaces text values, long numbers and emails with stand-ins, and puts them back in the answer">
              <input type="checkbox" checked={ai.mask} onChange={(e) => ai.setMask(e.target.checked)} /> Mask values
            </label>
            <Button type="button" variant="ghost" size="sm" onClick={preview} disabled={busy}>
              See what is sent
            </Button>
          </div>
          <div className="ai-meta">
            <span className="ai-model" title={settings?.model}>
              {settings?.model ?? ''}
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>
              Change
            </Button>
          </div>
        </form>
      )}

      {settingsOpen && <AiSettingsDialog onClose={() => setSettingsOpen(false)} onSaved={ai.setSettings} />}
    </aside>
  );
}
