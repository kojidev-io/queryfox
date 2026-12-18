import { Alert, Badge, Button, Kbd, Modal, Spinner } from '@pradnyakuswara/ui';
import { memo, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Connection, type QueryResult, type SavedQuery } from '../../shared/api';
import { BookmarkIcon, HistoryIcon, PlayIcon, SparkIcon, StopIcon } from '../../shared/icons';
import { DIALECTS } from '../../shared/dialect';
import { EnvBadge } from '../connections/EnvBadge';
import { AiPanel } from '../ai/AiPanel';
import { applySql } from '../ai/apply-sql';
import { useAiAssist } from '../ai/useAiAssist';
import { useEditorHeight } from './useEditorHeight';
import { exportFileName, toCsv, toJson } from './export';
import { useSaveText } from './useSaveText';
import { HistoryDialog } from './HistoryDialog';
import { SavedQueriesDialog, SaveQueryDialog } from './SavedQueries';
import { ParamsDialog } from './ParamsDialog';
import { ResultGrid } from './ResultGrid';
import { lineColumn } from './sql';
import { useCompletion } from './useCompletion';
import { parsePlan, PlanView } from './PlanView';
import { toSqlInsert } from './sql-export';
import { SqlEditor, type SqlEditorHandle } from './SqlEditor';

type Run =
  | { status: 'idle' }
  | { status: 'running'; startedAt: number }
  | { status: 'done'; result: QueryResult; explain: boolean }
  | { status: 'cancelled' }
  | { status: 'error'; message: string; kind?: string; position?: number; sql: string };

interface Pending {
  sql: string;
  command: string;
  risk: 'normal' | 'high';
  params: Params | undefined;
}

type Params = Record<string, string | null>;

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
}

export function QueryView({ connection, schema, sql, onSqlChange, onActivity, onSaved, onOpenSaved }: Props) {
  const [run, setRun] = useState<Run>({ status: 'idle' });
  const [pending, setPending] = useState<Pending | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [asking, setAsking] = useState<{ sql: string; names: string[]; explain: boolean } | null>(null);
  const lastParams = useRef<Params>({});
  const [savedOpen, setSavedOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const editor = useRef<SqlEditorHandle | null>(null);
  const abort = useRef<AbortController | null>(null);
  const completion = useCompletion(connection, schema);
  const split = useEditorHeight();
  const ai = useAiAssist(connection.id, schema);

  // Leaving the view cancels whatever is still running on the server.
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (run.status !== 'running') return;
    const t = setInterval(() => setElapsed(Date.now() - run.startedAt), 100);
    return () => clearInterval(t);
  }, [run]);

  async function execute(text: string, confirmed = false, explain = false, params?: Params) {
    if (!text.trim() || run.status === 'running') return;
    const ac = new AbortController();
    abort.current = ac;
    setElapsed(0);
    setRun({ status: 'running', startedAt: Date.now() });
    try {
      const result = await api.runQuery(connection.id, { sql: text, confirmed, schema, params }, ac.signal);
      setRun({ status: 'done', result, explain });
    } catch (err) {
      if (ac.signal.aborted) return setRun({ status: 'cancelled' });
      if (err instanceof ApiError && err.code === 'parameters_required') {
        setRun({ status: 'idle' });
        return setAsking({ sql: text, names: err.details.names as string[], explain });
      }
      if (err instanceof ApiError && err.code === 'confirmation_required') {
        setRun({ status: 'idle' });
        return setPending({
          sql: text,
          command: String(err.details.command ?? 'This'),
          risk: err.details.risk === 'high' ? 'high' : 'normal',
          params,
        });
      }
      if (err instanceof ApiError && err.code === 'query_error') {
        const position = typeof err.details.position === 'number' ? err.details.position : undefined;
        return setRun({ status: 'error', message: err.message, kind: String(err.details.kind ?? ''), position, sql: text });
      }
      setRun({ status: 'error', message: err instanceof ApiError ? err.message : 'Could not run the query.', sql: text });
    } finally {
      if (abort.current === ac) abort.current = null;
      onActivity();
    }
  }

  const running = run.status === 'running';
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
        <h2 className="view-title" title={`${connection.host}:${connection.port}`}>
          <span className="status-dot is-on" aria-hidden="true" />
          {connection.name}
          <span className="muted">/ {schema === undefined ? connection.database : `schema ${schema}`}</span>
          <EnvBadge environment={connection.environment} />
        </h2>
        <div className="query-actions">
          <Badge size="sm" variant={connection.readOnly ? 'success' : 'warning'}>
            {connection.readOnly ? 'Read-only' : 'Writable'}
          </Badge>
          <Button variant="ghost" size="sm" onClick={() => editor.current?.format()} disabled={!sql.trim()} title="Format SQL (Ctrl/Cmd+Shift+F)">
            Format
          </Button>
          <Button variant="ghost" size="sm" onClick={explainNow} disabled={!sql.trim() || running} title="Show the query plan without running the statement">
            Explain
          </Button>
          <Button variant="ghost" size="sm" leftIcon={<SparkIcon />} aria-expanded={ai.open} onClick={ai.toggle} title="Write, explain or fix SQL with AI">
            AI
          </Button>
          <Button variant="ghost" size="sm" aria-label="Saved queries" title="Saved queries" onClick={() => setSavedOpen(true)}>
            <BookmarkIcon />
          </Button>
          <Button variant="ghost" size="sm" aria-label="History" title="History" onClick={() => setHistoryOpen(true)}>
            <HistoryIcon />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSaveOpen(true)} disabled={!sql.trim()}>
            Save
          </Button>
          {running ? (
            <Button variant="danger" size="sm" leftIcon={<StopIcon />} onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          ) : (
            <Button size="sm" leftIcon={<PlayIcon />} onClick={runNow} disabled={!sql.trim()} title="Run (Ctrl/Cmd+Enter)">
              Run <Kbd>Ctrl ↵</Kbd>
            </Button>
          )}
        </div>
      </header>

      <div className="query-body">
        <div className="query-work">
          <div className="editor-box" style={{ height: split.height }}>
            <SqlEditor value={sql} onChange={onSqlChange} onRun={(t) => void execute(t)} engine={connection.engine} handle={editor} completion={completion} />
          </div>
          <div className="split-handle" role="separator" aria-orientation="horizontal" aria-label="Resize editor" tabIndex={0} {...split.separator} />

          <div className="result-panel" aria-live="polite">
            {run.status === 'idle' && <p className="muted pad">Run a query to see results. Ctrl/Cmd+Enter runs the statement at the cursor, or the selected text.</p>}
            {running && (
              <div className="center-inline" role="status">
                <Spinner /> <span className="muted">Running… {(elapsed / 1000).toFixed(1)}s</span>
              </div>
            )}
            {run.status === 'cancelled' && <Alert variant="warning">Query cancelled. The statement was stopped on the server.</Alert>}
            {run.status === 'error' && (
              <Alert variant={run.kind === 'timeout' ? 'warning' : 'danger'} title={run.kind === 'timeout' ? 'Time limit reached' : 'Query failed'}>
                <pre className="error-text">{run.message}</pre>
                {run.kind !== 'timeout' && (
                  <Button variant="outline" size="sm" leftIcon={<SparkIcon />} onClick={() => void ai.ask({ task: 'fix', sql: run.sql, error: run.message.slice(0, 2000) })}>
                    Fix with AI
                  </Button>
                )}
                {run.position !== undefined && (
                  <Button variant="ghost" size="sm" onClick={() => editor.current?.jumpTo(run.position!)}>
                    {(() => {
                      const { line, column } = lineColumn(run.sql, run.position!);
                      return `Go to line ${line}, column ${column}`;
                    })()}
                  </Button>
                )}
              </Alert>
            )}
            {run.status === 'done' && (run.explain ? <Plan result={run.result} /> : <Done result={run.result} connection={connection} />)}
          </div>
        </div>
        {ai.open && (
          <AiPanel
            ai={ai}
            currentSql={() => editor.current?.textToRun() ?? sql}
            onInsert={(suggestion, replaces) => onSqlChange(applySql(sql, suggestion, replaces))}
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

      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        size="sm"
        title={`Run this ${pending?.command ?? ''} statement?`}
        description={`It can change data on “${connection.name}”. This cannot be undone from here.`}
        footer={
          <div className="dialog-actions">
            <span className="grow" />
            <Button variant="ghost" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const p = pending;
                setPending(null);
                if (p) void execute(p.sql, true, false, p.params);
              }}
            >
              Run {pending?.command}
            </Button>
          </div>
        }
      >
        {pending?.risk === 'high' && (
          <Alert variant="danger">This statement is destructive or has no WHERE clause, so it may affect every row.</Alert>
        )}
        {pending && <pre className="confirm-sql">{pending.sql.length > 600 ? `${pending.sql.slice(0, 600)}…` : pending.sql}</pre>}
      </Modal>
    </section>
  );
}

function Plan({ result }: { result: QueryResult }) {
  const tree = parsePlan(result.rows[0]?.[0]);
  return (
    <>
      <p className="status-line">Estimated plan · the statement was not run</p>
      {/* MySQL already prints a readable tree, as one text value. */}
      {tree ? <PlanView plan={tree} /> : <pre className="confirm-sql plan-text">{result.rows.map((r) => r.join(' ')).join('\n')}</pre>}
    </>
  );
}

// Memoised: typing in the editor must not re-render the result grid.
const Done = memo(function Done({ result, connection }: { result: QueryResult; connection: Connection }) {
  const { name } = connection;
  const saveText = useSaveText();
  if (result.columns.length === 0) {
    return (
      <p className="status-line">
        <Badge variant="success">{result.command}</Badge>{' '}
        {result.affectedRows !== null ? `${result.affectedRows.toLocaleString()} row(s) affected` : 'Statement executed'} · {result.durationMs} ms
      </p>
    );
  }
  return (
    <>
      <ResultGrid result={result} />
      <div className="status-line">
        {result.rows.length.toLocaleString()} row{result.rows.length === 1 ? '' : 's'} · {result.durationMs} ms
        {result.truncated && (
          <>
            {' '}
            <Badge variant="warning">Limited</Badge>{' '}
            <span className="muted">More rows exist. Add a WHERE/LIMIT to narrow the query.</span>
          </>
        )}
        {result.rows.length > 0 && (
          <span className="status-actions">
            <Button variant="ghost" size="sm" onClick={() => saveText(exportFileName(name, 'csv'), toCsv(result))}>
              Export CSV
            </Button>
            <Button variant="ghost" size="sm" onClick={() => saveText(exportFileName(name, 'json'), toJson(result))}>
              Export JSON
            </Button>
            <Button
              variant="ghost"
              size="sm"
              title="INSERT statements. Change the table name exported_rows before running them."
              onClick={() => saveText(exportFileName(name, 'sql'), toSqlInsert(connection.engine, ['exported_rows'], result.columns, result.rows))}
            >
              Export SQL
            </Button>
          </span>
        )}
      </div>
    </>
  );
});
