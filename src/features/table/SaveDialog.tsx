import { Alert, Button, Modal } from '@kojidev-io/nirma-ui';
import { useMemo, useState } from 'react';
import { api, ApiError, type BrowseResult, type CellValue, type Connection, type RowChange } from '../../shared/api';
import type { Edits, Inserts } from './grid-types';

/** Confirms the pending changes and writes them in one transaction. */
export function SaveDialog(props: {
  connection: Connection;
  schema: string;
  table: string;
  data: BrowseResult;
  edits: Edits;
  deleted: Set<number>;
  inserts: Inserts;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { connection, schema, table, data, edits, deleted, inserts } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = useMemo<RowChange[]>(() => {
    const key = (i: number) => Object.fromEntries(data.primaryKey.map((k) => [k, data.rows[i]![data.columns.indexOf(k)] as CellValue]));
    const out: RowChange[] = [];
    for (const [i, set] of Object.entries(edits)) if (!deleted.has(Number(i))) out.push({ op: 'update', key: key(Number(i)), set });
    for (const i of deleted) out.push({ op: 'delete', key: key(i) });
    for (const values of inserts) out.push({ op: 'insert', values });
    return out;
  }, [data, edits, deleted, inserts]);

  const count = (op: RowChange['op']) => changes.filter((c) => c.op === op).length;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.applyChanges(connection.id, { schema, table, changes });
      props.onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the changes.');
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : props.onClose}
      size="sm"
      title={`Apply ${changes.length} change${changes.length === 1 ? '' : 's'}?`}
      description={`They are written to “${connection.name}” in one transaction: all of them, or none. This cannot be undone from here.`}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={props.onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void save()} isLoading={busy}>
            Apply
          </Button>
        </div>
      }
    >
      {error && <Alert variant="danger">{error}</Alert>}
      <p className="muted">
        {count('update')} update(s) · {count('insert')} insert(s) · {count('delete')} delete(s) in {schema}.{table}
      </p>
      {count('delete') > 0 && <Alert variant="warning">Deleted rows are removed permanently.</Alert>}
    </Modal>
  );
}
