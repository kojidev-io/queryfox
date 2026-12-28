import { Alert, Badge, Button, Modal, Spinner } from '@kojidev-io/nirma-ui';
import { api, type Connection, type HistoryEntry } from '../../shared/api';
import { useAsync } from '../../shared/hooks';
import { TrashIcon } from '../../shared/icons';

interface Props {
  connection: Connection;
  open: boolean;
  onClose: () => void;
  /** Puts a past statement back into the editor. */
  onUse: (sql: string) => void;
}

const STATUS_VARIANT = { ok: 'success', error: 'danger', cancelled: 'warning' } as const;

export function HistoryDialog({ connection, open, onClose, onUse }: Props) {
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Query history" description={`Recent statements run on “${connection.name}”.`}>
      {open && <HistoryList connection={connection} onClose={onClose} onUse={onUse} />}
    </Modal>
  );
}

function HistoryList({ connection, onClose, onUse }: Omit<Props, 'open'>) {
  // Mounted only while the dialog is open, so it reloads every time it is opened.
  const [state, reload] = useAsync(() => api.listHistory(connection.id), [connection.id]);

  async function remove(entry: HistoryEntry) {
    await api.deleteHistoryEntry(connection.id, entry.id).catch(() => undefined);
    reload();
  }
  async function clear() {
    await api.clearHistory(connection.id).catch(() => undefined);
    reload();
  }

  if (state.status === 'loading') {
    return (
      <div className="center-inline" role="status">
        <Spinner />
      </div>
    );
  }
  if (state.status === 'error') return <Alert variant="danger">{state.message}</Alert>;
  if (state.data.length === 0) return <p className="muted">Nothing here yet. Statements you run will show up here.</p>;

  return (
    <>
      <ul className="history-list">
        {state.data.map((e) => (
          <li key={e.id} className="history-item">
            <button
              type="button"
              className="history-use"
              onClick={() => {
                onUse(e.sql);
                onClose();
              }}
            >
              <code className="history-sql">{e.sql}</code>
              <span className="history-meta">
                <Badge variant={STATUS_VARIANT[e.status]}>{e.status === 'ok' ? e.command : e.status}</Badge>
                <span>{new Date(e.at).toLocaleString()}</span>
                <span>{e.durationMs} ms</span>
                {e.rowCount !== null && <span>{e.rowCount.toLocaleString()} row(s)</span>}
              </span>
            </button>
            <Button variant="ghost" size="sm" aria-label="Delete this entry" onClick={() => void remove(e)}>
              <TrashIcon />
            </Button>
          </li>
        ))}
      </ul>
      <p>
        <Button variant="ghost" size="sm" onClick={() => void clear()}>
          Clear history
        </Button>
      </p>
    </>
  );
}
