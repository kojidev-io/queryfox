import { Alert, Button, Spinner } from '@kojidev-io/nirma-ui';
import { useRef, useState } from 'react';
import { api, type Connection, type RoutineInfo } from '../../shared/api';
import { useAsync } from '../../shared/hooks';
import { RefreshIcon, TerminalIcon } from '../../shared/icons';
import { SqlEditor, type SqlEditorHandle } from '../query/SqlEditor';

interface Props {
  connection: Connection;
  schema: string;
  name: string;
  args: string;
  kind: RoutineInfo['kind'];
  onOpenInEditor: (sql: string) => void;
}

const noop = () => undefined;

/** Source of one function or procedure, read-only. Changes are made from a SQL editor. */
export function RoutineView({ connection, schema, name, args, kind, onOpenInEditor }: Props) {
  const [version, setVersion] = useState(0);
  const handle = useRef<SqlEditorHandle | null>(null);
  const [state] = useAsync(() => api.routineDefinition(connection.id, schema, name, kind, args), [connection.id, schema, name, kind, args, version]);
  const definition = state.status === 'ready' ? state.data : null;

  return (
    <section className="table-view">
      <header className="view-head">
        <h2 className="view-title">
          <span className="muted">
            {connection.name} / {schema} /{' '}
          </span>
          {name}
          {(kind === 'function' || kind === 'procedure') && `(${args})`}
        </h2>
        <div className="query-actions">
          <Button variant="outline" size="sm" leftIcon={<TerminalIcon />} disabled={!definition} onClick={() => definition && onOpenInEditor(definition)}>
            Open in editor
          </Button>
          <Button variant="outline" size="sm" leftIcon={<RefreshIcon />} onClick={() => setVersion((v) => v + 1)}>
            Refresh
          </Button>
        </div>
      </header>

      {state.status === 'loading' && (
        <div className="center-inline" role="status" aria-label="Loading">
          <Spinner />
        </div>
      )}
      {state.status === 'error' && <Alert variant="danger">{state.message}</Alert>}
      {state.status === 'ready' && !definition && (
        <Alert variant="warning">The source of this {kind} is not visible to the database user.</Alert>
      )}
      {definition && (
        <div className="source-box">
          <SqlEditor value={definition} engine={connection.engine} handle={handle} onChange={noop} onRun={noop} readOnly />
        </div>
      )}
    </section>
  );
}
