import { Alert, Button, Select, Textarea } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AiLanguage } from '../../shared/api';
import type { AiAssist } from './useAiAssist';
import { AiSettingsDialog } from './AiSettingsDialog';
import { AnswerText } from './AnswerText';
import { GearIcon } from '../../shared/icons';
import { usePanelWidth } from './usePanelWidth';

interface Props {
  ai: AiAssist;
  /** The statement the editor would run now, for "Explain". */
  currentSql: () => string;
  /** Puts a suggestion in the editor. It is never run from here. */
  onApply: (sql: string, mode: 'add' | 'replace', target?: string) => void;
}

/** A column beside the editor: the chat scrolls, the question box stays at the bottom. */
export function AiPanel({ ai, currentSql, onApply }: Props) {
  const panel = usePanelWidth();
  /** What was last done with a suggestion, to say so under it. */
  const [used, setUsed] = useState<{ id: string; note: string }>();
  const [clearing, setClearing] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [prompt, setPrompt] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, state } = ai;
  const busy = state.status === 'busy';

  // The newest message stays in view.
  useEffect(() => {
    const el = body.current;
    el?.scrollTo({ top: el.scrollHeight });
  }, [ai.turns, state]);

  function generate() {
    if (busy || !prompt.trim()) return;
    void ai.ask({ task: 'generate', prompt: prompt.trim() });
    setPrompt('');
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

  function apply(id: string, sql: string, mode: 'add' | 'replace', target?: string) {
    onApply(sql, mode, target);
    setUsed({ id, note: 'In the editor and selected: Ctrl/Cmd+Enter runs it, Ctrl/Cmd+Z undoes it.' });
  }

  function copy(id: string, sql: string) {
    navigator.clipboard.writeText(sql).then(
      () => setUsed({ id, note: 'Copied.' }),
      () => setUsed({ id, note: 'Could not copy. Select the text instead.' }),
    );
  }

  return (
    <aside className="ai-panel" aria-label="AI assistant" style={{ width: panel.width }}>
      <div className="ai-resize" role="separator" aria-orientation="vertical" aria-label="Resize AI assistant" tabIndex={0} {...panel.separator} />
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
        {ai.turns.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => (clearing ? (ai.clear(), setClearing(false)) : setClearing(true))} onBlur={() => setClearing(false)} title="Delete this connection's chat">
            {clearing ? 'Sure?' : 'Clear'}
          </Button>
        )}
        <Button variant="ghost" size="sm" aria-label="AI settings" title="AI settings" onClick={() => setSettingsOpen(true)}>
          <GearIcon />
        </Button>
        <Button variant="ghost" size="sm" aria-label="Close AI assistant" title="Close" onClick={ai.toggle}>
          ✕
        </Button>
      </header>

      <div className="ai-body" role="log" ref={body}>
        {settings === null && (
          <div className="ai-empty">
            <p className="muted">No AI provider is set up yet.</p>
            <Button size="sm" onClick={() => setSettingsOpen(true)}>
              Set up AI
            </Button>
          </div>
        )}
        {settings !== null && state.status === 'idle' && ai.turns.length === 0 && (
          <p className="muted ai-empty">Describe the data you need, or explain the statement at the cursor in the editor.</p>
        )}
        {ai.turns.map((turn) => {
          const sql = turn.sql;
          const sent = ai.sentFor(turn.id);
          return (
            <div className="ai-turn" key={turn.id}>
              <p className="ai-bubble is-user">{turn.question}</p>
              <div className="ai-bubble is-ai">
                {turn.text && <AnswerText text={turn.text} />}
                {sql && (
                  <div className="ai-suggestion">
                    <pre className="confirm-sql">{sql}</pre>
                    <div className="ai-answer-actions">
                      <Button size="sm" onClick={() => apply(turn.id, sql, turn.replaces ? 'replace' : 'add', turn.replaces)}>
                        {turn.replaces ? 'Replace my statement' : 'Add to editor'}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => apply(turn.id, sql, turn.replaces ? 'add' : 'replace')} title={turn.replaces ? 'Keep my statement and add this below' : 'Replace the selection or the statement at the cursor'}>
                        {turn.replaces ? 'Add below' : 'Replace statement'}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => copy(turn.id, sql)}>
                        Copy
                      </Button>
                    </div>
                    <p className="muted ai-note" role="status">
                      {used?.id === turn.id ? used.note : 'Check it before you run it.'}
                    </p>
                  </div>
                )}
                {turn.omitted > 0 && (
                  <p className="muted ai-note">The schema is large: {turn.omitted.toLocaleString()} table(s) were left out. Name the tables you mean.</p>
                )}
                {sent && (
                  <details className="ai-sent">
                    <summary>What was sent</summary>
                    <pre className="confirm-sql">{sent}</pre>
                  </details>
                )}
              </div>
            </div>
          );
        })}
        {state.status === 'busy' && (
          <div className="ai-turn">
            {state.question && <p className="ai-bubble is-user">{state.question}</p>}
            <div className="ai-bubble is-ai ai-busy" role="status">
              <span className="ai-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="muted">Thinking…</span>
              <Button variant="ghost" size="sm" onClick={ai.cancel}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        {state.status === 'error' && (
          <div className="ai-turn">
            {state.request?.task === 'generate' && <p className="ai-bubble is-user">{state.request.prompt}</p>}
            <Alert variant="danger" role="alert">
              {state.message}
            </Alert>
            {state.request && (
              <Button variant="outline" size="sm" onClick={() => void ai.ask(state.request!)}>
                Try again
              </Button>
            )}
          </div>
        )}
        {state.status === 'preview' && (
          <div className="ai-turn">
            <p className="muted ai-note">Nothing was sent yet. This is what would go to the provider:</p>
            <pre className="confirm-sql">{state.sent}</pre>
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
          </div>
        </form>
      )}

      {settingsOpen && <AiSettingsDialog onClose={() => setSettingsOpen(false)} onSaved={ai.setSettings} />}
    </aside>
  );
}
