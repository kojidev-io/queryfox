import { Alert, Spinner } from '@kojidev-io/nirma-ui';
import { api, type Connection, type SavedQuery } from '../../shared/api';
import { useAsync } from '../../shared/hooks';
import { BookmarkIcon } from '../../shared/icons';

/** Saved statements of every connection, for the sidebar. Picking one opens it in a new editor. */
export function SavedPanel({ connections, onOpen }: { connections: Connection[]; onOpen: (c: Connection, sql: string, saved: SavedQuery) => void }) {
  const [state] = useAsync(
    () => Promise.all(connections.map(async (conn) => ({ conn, saved: await api.listSaved(conn.id) }))),
    [connections],
  );

  if (state.status === 'loading') {
    return (
      <div className="center-inline" role="status" aria-label="Loading saved queries">
        <Spinner />
      </div>
    );
  }
  if (state.status === 'error') return <Alert variant="danger">{state.message}</Alert>;
  const groups = state.data.filter((g) => g.saved.length > 0);
  if (groups.length === 0) return <p className="muted pad">No saved queries yet. Use “Save” in a SQL editor.</p>;

  return (
    <>
      {groups.map(({ conn, saved }) => (
        <section key={conn.id} aria-label={conn.name}>
          <h3 className="saved-group">{conn.name}</h3>
          {saved.map((q) => (
            <button key={q.id} type="button" className="saved-item" title={q.sql} onClick={() => onOpen(conn, q.sql, q)}>
              <BookmarkIcon width={14} height={14} />
              <span className="node-name">{q.name}</span>
            </button>
          ))}
        </section>
      ))}
    </>
  );
}
