import { Button } from '@kojidev-io/nirma-ui';
import type { Connection } from '../../../shared/api';
import { DIALECTS } from '../../../shared/dialect';
import { CloseIcon } from '../../../shared/icons';
import { EnvBadge } from '../EnvBadge';
import { toggleFavorite, type Favorite } from '../favorites';
import type { Selection } from './types';

interface Props {
  favorites: Favorite[];
  connections: Connection[];
  onSelect: (s: Selection) => void;
  onQuery: (c: Connection) => void;
}

/** Pinned connections and tables, above the tree. */
export function Favorites({ favorites, connections, onSelect, onQuery }: Props) {
  // A pin of a connection that no longer exists is not shown.
  const pinned = favorites.flatMap((f) => {
    const conn = connections.find((c) => c.id === f.connectionId);
    return conn ? [{ ...f, conn }] : [];
  });
  if (pinned.length === 0) return null;
  return (
    <section className="favorites" aria-label="Favorites">
      <h3 className="side-title">Favorites</h3>
      <ul>
        {pinned.map(({ conn, schema, table }) => (
          <li key={`${conn.id}/${schema}/${table}`}>
            <button
              type="button"
              className="favorite"
              title={table ? `${conn.name} · ${schema}.${table}` : `${conn.name}\nNew SQL query`}
              onClick={() => (table ? onSelect({ connectionId: conn.id, schema: schema!, table }) : onQuery(conn))}
            >
              <span className={`engine-tile is-${conn.engine}`}>{DIALECTS[conn.engine].badge}</span>
              <span className="node-name">{table ?? conn.name}</span>
              {table && <span className="node-meta node-on">{conn.name}</span>}
              <EnvBadge environment={conn.environment} />
            </button>
            <Button variant="ghost" size="sm" aria-label={`Remove ${table ?? conn.name} from favorites`} title="Remove from favorites" onClick={() => toggleFavorite({ connectionId: conn.id, schema, table })}>
              <CloseIcon />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
