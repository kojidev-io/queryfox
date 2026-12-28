import { Alert, Badge, Button, Spinner } from '@kojidev-io/nirma-ui';
import { memo } from 'react';
import type { Connection, QueryResult } from '../../shared/api';
import { SparkIcon } from '../../shared/icons';
import { exportFileName, toCsv, toJson } from './export';
import { parsePlan, PlanView } from './PlanView';
import { ResultGrid } from './ResultGrid';
import { lineColumn } from './sql';
import { toSqlInsert } from './sql-export';
import type { Run } from './useQueryRun';
import { useSaveText } from './useSaveText';

interface Props {
  run: Run;
  elapsed: number;
  connection: Connection;
  onFix: (sql: string, error: string) => void;
  onJumpTo: (position: number) => void;
}

/** What came out of the last run. */
export function ResultPanel({ run, elapsed, connection, onFix, onJumpTo }: Props) {
  return (
    <div className="result-panel" aria-live="polite">
      {run.status === 'idle' && <p className="muted pad">Run a query to see results. Ctrl/Cmd+Enter runs the statement at the cursor, or the selected text.</p>}
      {run.status === 'running' && (
        <div className="center-inline" role="status">
          <Spinner /> <span className="muted">Running… {(elapsed / 1000).toFixed(1)}s</span>
        </div>
      )}
      {run.status === 'cancelled' && <Alert variant="warning">Query cancelled. The statement was stopped on the server.</Alert>}
      {run.status === 'error' && (
        <Alert variant={run.kind === 'timeout' ? 'warning' : 'danger'} title={run.kind === 'timeout' ? 'Time limit reached' : 'Query failed'}>
          <pre className="error-text">{run.message}</pre>
          {run.kind !== 'timeout' && (
            <Button variant="outline" size="sm" leftIcon={<SparkIcon />} onClick={() => onFix(run.sql, run.message.slice(0, 2000))}>
              Fix with AI
            </Button>
          )}
          {run.position !== undefined && (
            <Button variant="ghost" size="sm" onClick={() => onJumpTo(run.position!)}>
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
      <ResultGrid result={result} engine={connection.engine} />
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
