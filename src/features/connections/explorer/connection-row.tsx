import { Button, ContextMenu } from '@kojidev-io/nirma-ui';
import type { Connection } from '../../../shared/api';
import { addressOf } from '../../../shared/dialect';
import { EditIcon, LockIcon, MoreIcon, PlugIcon, RefreshIcon, TerminalIcon, TrashIcon, UnplugIcon } from '../../../shared/icons';
import { connectionString } from '../connection-string';
import { EnvBadge } from '../EnvBadge';
import { isFavorite, toggleFavorite, type Favorite } from '../favorites';
import type { TreeActions } from './actions';
import { fromPortal, isolate, openMenu } from './row-events';

/** The label of a connection row, with its menu and buttons. */
export function connectionLabel(conn: Connection, live: boolean, favorites: Favorite[], actions: TreeActions) {
  const { refresh, connect, disconnect, copy, onEdit, onDelete, onDuplicate, onQuery } = actions;
  return (
      <span onClick={fromPortal} onKeyDown={fromPortal}>
        <ContextMenu
          items={[
            { label: 'New SQL query', icon: <TerminalIcon />, onSelect: () => onQuery(conn) },
            live
              ? { label: 'Disconnect', icon: <UnplugIcon />, onSelect: () => disconnect(conn) }
              : { label: 'Connect', icon: <PlugIcon />, onSelect: () => connect(conn) },
            { label: 'Refresh', icon: <RefreshIcon />, onSelect: () => refresh(conn.id) },
            { separator: true },
            { label: isFavorite(favorites, { connectionId: conn.id }) ? 'Remove from favorites' : 'Add to favorites', onSelect: () => toggleFavorite({ connectionId: conn.id }) },
            { label: conn.engine === 'sqlite' ? 'Copy file path' : 'Copy address', onSelect: () => copy(addressOf(conn), 'Address') },
            ...(conn.engine === 'sqlite' ? [] : [{ label: 'Copy connection string', onSelect: () => copy(connectionString(conn), 'Connection string') }]),
            { label: 'Duplicate…', onSelect: () => onDuplicate(conn) },
            { separator: true },
            { label: 'Edit', icon: <EditIcon />, onSelect: () => onEdit(conn) },
            { label: 'Delete', icon: <TrashIcon />, danger: true, onSelect: () => onDelete(conn) },
          ]}
        >
          <span className="node-row">
            <span className="node-name conn-name" title={`${conn.name}\n${addressOf(conn)}`}>{conn.name}</span>
            <EnvBadge environment={conn.environment} />
            {conn.readOnly && <span className="node-lock" role="img" aria-label="Read-only" title="Read-only"><LockIcon /></span>}
            <span className={`status-dot conn-dot${live ? ' is-on' : ''}`} aria-hidden="true" />
            <span className="node-actions">
              <Button variant="ghost" size="sm" aria-label={`New query on ${conn.name}`} title="SQL editor" {...isolate}
                onClick={(e) => { e.stopPropagation(); onQuery(conn); }}>
                <TerminalIcon />
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Actions for ${conn.name}`} aria-haspopup="menu" title="More actions"
                onKeyDown={isolate.onKeyDown} onClick={openMenu}>
                <MoreIcon />
              </Button>
            </span>
          </span>
        </ContextMenu>
      </span>
  );
}
