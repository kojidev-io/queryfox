import { Alert, Button, Spinner } from '@kojidev-io/nirma-ui';
import { useRef } from 'react';
import { api, type Connection } from '../../shared/api';
import { useAsync } from '../../shared/hooks';
import { exportFileName } from '../query/export';
import { useSaveText } from '../query/useSaveText';
import { SqlEditor, type SqlEditorHandle } from '../query/SqlEditor';

const noop = () => undefined;

export function DdlView({ connection, schema, table, onOpenInEditor }: { connection: Connection; schema: string; table: string; onOpenInEditor: (sql: string) => void }) {
  const handle = useRef<SqlEditorHandle | null>(null);
  const saveText = useSaveText();
  const [state] = useAsync(() => api.tableDdl(connection.id, schema, table), [connection.id, schema, table]);

  if (state.status === 'loading') {
    return (
      <div className="center-inline" role="status" aria-label="Loading DDL">
        <Spinner />
      </div>
    );
  }
  if (state.status === 'error') return <Alert variant="danger">{state.message}</Alert>;
  const ddl = state.data;
  if (!ddl) return <Alert variant="warning">No definition is visible to the database user.</Alert>;

  return (
    <div className="table-pane">
      <div className="data-toolbar">
        <Button variant="outline" size="sm" onClick={() => saveText(exportFileName(table, 'sql'), `${ddl}\n`)}>
          Save .sql
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onOpenInEditor(ddl)}>
          Open in editor
        </Button>
      </div>
      <div className="source-box">
        <SqlEditor value={ddl} engine={connection.engine} handle={handle} onChange={noop} onRun={noop} readOnly />
      </div>
    </div>
  );
}
