import { useRef, useState } from 'react';
import { type Connection, type SavedQuery } from '../../shared/api';
import { addressOf, fileName, DIALECTS } from '../../shared/dialect';
import { AiPanel } from '../ai/AiPanel';
import { useAiAssist } from '../ai/useAiAssist';
import { EnvBadge } from '../connections/EnvBadge';
import { ConfirmRunDialog } from './ConfirmRunDialog';
import { HistoryDialog } from './HistoryDialog';
import { ParamsDialog } from './ParamsDialog';
import { QueryToolbar } from './QueryToolbar';
import { ResultPanel } from './ResultPanel';
import { SavedQueriesDialog, SaveQueryDialog } from './SavedQueries';
import { SqlEditor, type SqlEditorHandle } from './SqlEditor';
import { useToast } from '@kojidev-io/nirma-ui';
import { api } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';
import { setInTransaction, useTransactions } from '../workspace/transactions';
import { findTable } from './table-at';
import { useCompletion } from './useCompletion';
import { useEditorHeight } from './useEditorHeight';
import { useQueryRun, type Params } from './useQueryRun';

interface Props {
  connection: Connection;
  /** Set when the editor is opened on one schema; otherwise it covers the whole connection. */
  schema?: string;
  /** The draft lives in the parent so it survives switching connections/tables. */
  sql: string;
  onSqlChange: (sql: string) => void;
  /** Called after every execution attempt (the database connection may have been opened). */
  onActivity: () => void;
  /** The text was saved under a name. */
  onSaved: (saved: SavedQuery) => void;
  /** A saved query was picked; it gets its own tab. */
  onOpenSaved: (saved: SavedQuery) => void;
  /** A table name was Ctrl+clicked in the editor. */
  onOpenTable: (schema: string, table: string) => void;
}

export function QueryView({ connection, schema, sql, onSqlChange, onActivity, onSaved, onOpenSaved, onOpenTable }: Props) {
  const { toast } = useToast();
  const inTx = useTransactions().has(connection.id);
  const begin = () =>
    void api.transaction(connection.id, 'begin').then(
      () => {
        setInTransaction(connection.id, true);
        onActivity();
      },
      (err) => toast({ variant: 'danger', title: 'Could not begin a transaction', description: errorMessage(err) }),
    );
  const { run, running, elapsed, execute, cancel, pending, setPending, asking, setAsking } = useQueryRun(connection, schema, onActivity);
  const [historyOpen, setHistoryOpen] = useState(false);
  const lastParams = useRef<Params>({});
  const [savedOpen, setSavedOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const editor = useRef<SqlEditorHandle | null>(null);
  const completion = useCompletion(connection, schema);
  const split = useEditorHeight();
  const ai = useAiAssist(connection.id, schema);

  const runNow = () => void execute(editor.current?.textToRun() ?? sql);

  /** Asks for the plan only: without ANALYZE the statement itself is never executed. */
  function explainNow() {
    const text = (editor.current?.textToRun() ?? sql).trim();
    if (!text) return;
    const prefix = DIALECTS[connection.engine].explainPrefix;
    void execute(/^explain\b/i.test(text) ? text : `${prefix} ${text}`, false, true);
  }

  return (
    <section className="query-view">
      <header className="view-head">
        <h2 className="view-title" title={addressOf(connection)}>
          <span className="status-dot is-on" aria-hidden="true" />
          {connection.name}
          <span className="muted">/ {schema !== undefined ? `schema ${schema}` : connection.engine === 'sqlite' ? fileName(connection.database) : connection.database}</span>
          <EnvBadge environment={connection.environment} />
        </h2>
        <QueryToolbar
          readOnly={connection.readOnly}
          inTransaction={inTx}
          onBegin={begin}
          hasSql={!!sql.trim()}
          running={running}
          aiOpen={ai.open}
          onFormat={() => editor.current?.format()}
          onExplain={explainNow}
          onToggleAi={ai.toggle}
          onSavedQueries={() => setSavedOpen(true)}
          onHistory={() => setHistoryOpen(true)}
          onSave={() => setSaveOpen(true)}
          onRun={runNow}
          onCancel={cancel}
        />
      </header>

      <div className="query-body">
        <div className="query-work">
          <div className="editor-box" style={{ height: split.height }}>
            <SqlEditor value={sql} onChange={onSqlChange} onRun={(t) => void execute(t)} engine={connection.engine} handle={editor} completion={completion} onOpenTable={(name) => {
              const found = completion && findTable(name, completion.joins.tables, completion.defaultSchema);
              if (found) onOpenTable(found.schema, found.table);
              return !!found;
            }} />
          </div>
          <div className="split-handle" role="separator" aria-orientation="horizontal" aria-label="Resize editor" tabIndex={0} {...split.separator} />
          <ResultPanel
            run={run}
            elapsed={elapsed}
            connection={connection}
            onFix={(failed, error) => void ai.ask({ task: 'fix', sql: failed, error })}
            onJumpTo={(position) => editor.current?.jumpTo(position)}
          />
        </div>
        {ai.open && (
          <AiPanel
            ai={ai}
            currentSql={() => editor.current?.textToRun() ?? sql}
            onApply={(suggestion, mode, target) => editor.current?.apply(suggestion, mode, target)}
          />
        )}
      </div>

      <SaveQueryDialog connection={connection} sql={sql} open={saveOpen} onClose={() => setSaveOpen(false)} onSaved={onSaved} />
      <SavedQueriesDialog connection={connection} open={savedOpen} onClose={() => setSavedOpen(false)} onUse={onOpenSaved} />
      <HistoryDialog connection={connection} open={historyOpen} onClose={() => setHistoryOpen(false)} onUse={onSqlChange} />

      {asking && (
        <ParamsDialog
          names={asking.names}
          initial={lastParams.current}
          onClose={() => setAsking(null)}
          onRun={(values) => {
            const { sql: text, explain } = asking;
            setAsking(null);
            lastParams.current = { ...lastParams.current, ...values };
            void execute(text, false, explain, values);
          }}
        />
      )}
      <ConfirmRunDialog
        inTransaction={inTx}
        pending={pending}
        connection={connection}
        onCancel={() => setPending(null)}
        onRun={(p, hold) => {
          setPending(null);
          const go = () => void execute(p.sql, true, false, p.params);
          if (!hold) return go();
          // Nothing runs unless the transaction really opened.
          void api.transaction(connection.id, 'begin').then(
            () => {
              setInTransaction(connection.id, true);
              go();
            },
            (err) => toast({ variant: 'danger', title: 'Not run: could not begin a transaction', description: errorMessage(err) }),
          );
        }}
      />
    </section>
  );
}
