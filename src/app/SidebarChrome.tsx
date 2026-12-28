import { CommandPalette, type CommandItem } from '@kojidev-io/nirma-ui';
import { useEffect, useState } from 'react';
import type { Tab } from '../features/workspace/useTabs';
import { api, type Connection, type SavedQuery } from '../shared/api';
import {
  BookmarkIcon, CloseIcon, DatabaseIcon, EditIcon, FunctionIcon, MoonIcon, PlugIcon, PlusIcon,
  SidebarIcon, SlidersIcon, SparkIcon, SunIcon, TableIcon, TerminalIcon, TrashIcon, UnplugIcon,
} from '../shared/icons';
import { fileName, DIALECTS } from '../shared/dialect';
import type { Theme } from './theme';

const engineName = (c: Connection) => DIALECTS[c.engine].label;
const themeLabel = (theme: Theme) => (theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

interface PaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connections: Connection[];
  connected: ReadonlySet<string>;
  tabs: Tab[];
  activeId: string | null;
  theme: Theme;
  sidebarOpen: boolean;
  onActivateTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onShowSection: (section: 'connections' | 'queries') => void;
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
  onNewConnection: () => void;
  onQuery: (c: Connection, sql?: string, saved?: SavedQuery) => void;
  onConnect: (c: Connection) => void;
  onDisconnect: (c: Connection) => void;
  onEdit: (c: Connection) => void;
  onDelete: (c: Connection) => void;
  onOpenTable: (connectionId: string, schema: string, table: string) => void;
  onAiSettings: () => void;
  onQueryLimits: () => void;
  onCheckUpdate: () => void;
}

/** Saved statements of every connection, fetched each time the palette opens. */
function useSavedQueries(open: boolean, connections: Connection[]) {
  const [saved, setSaved] = useState<Array<{ conn: Connection; query: SavedQuery }>>([]);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    // A connection whose list cannot be read is left out; the rest of the palette still works.
    void Promise.all(
      connections.map((conn) => api.listSaved(conn.id).then((list) => list.map((query) => ({ conn, query })), () => [])),
    ).then((groups) => {
      if (!stale) setSaved(groups.flat());
    });
    return () => {
      stale = true;
    };
  }, [open, connections]);
  return saved;
}

const MAX_TABLES = 2000;

interface TableEntry {
  conn: Connection;
  schema: string;
  table: string;
  columns: string[];
}

/** Tables of the connections that are already open: searching must not connect anywhere by itself. */
function useTables(open: boolean, connections: Connection[], connected: ReadonlySet<string>) {
  const [tables, setTables] = useState<TableEntry[]>([]);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void Promise.all(
      connections
        .filter((c) => connected.has(c.id))
        .map((conn) =>
          api.completionMetadata(conn.id).then(
            ({ columns }) => {
              const found = new Map<string, TableEntry>();
              for (const c of columns) {
                const key = JSON.stringify([c.schema, c.table]);
                let entry = found.get(key);
                if (!entry) found.set(key, (entry = { conn, schema: c.schema, table: c.table, columns: [] }));
                entry.columns.push(c.column);
              }
              return [...found.values()].slice(0, MAX_TABLES);
            },
            () => [],
          ),
        ),
    ).then((groups) => {
      if (!stale) setTables(groups.flat());
    });
    return () => {
      stale = true;
    };
  }, [open, connections, connected]);
  return tables;
}

/** Lives outside the sidebar so Ctrl+K keeps working while the sidebar is hidden. */
export function Commands(props: PaletteProps) {
  const { open, onOpenChange, connections, connected, tabs, activeId, theme, sidebarOpen } = props;
  const saved = useSavedQueries(open, connections);
  const tables = useTables(open, connections, connected);
  const byId = new Map(connections.map((c) => [c.id, c]));
  const active = tabs.find((tab) => tab.id === activeId);

  const commands: CommandItem[] = [
    ...tabs.map((tab) => ({
      id: `tab-${tab.id}`,
      group: 'Open tabs',
      label: tab.kind === 'query' ? tab.title : `${tab.schema}.${tab.kind === 'table' ? tab.table : tab.title}`,
      description: byId.get(tab.connectionId)?.name ?? 'Deleted connection',
      icon: tab.kind === 'table' ? <TableIcon /> : tab.kind === 'routine' ? <FunctionIcon /> : <TerminalIcon />,
      keywords: ['tab', 'switch'],
      onSelect: () => props.onActivateTab(tab.id),
    })),
    ...tables.map((t) => ({
      id: `table-${JSON.stringify([t.conn.id, t.schema, t.table])}`,
      group: 'Tables',
      label: `${t.schema}.${t.table}`,
      description: t.conn.name,
      icon: <TableIcon />,
      keywords: t.columns,
      onSelect: () => props.onOpenTable(t.conn.id, t.schema, t.table),
    })),
    ...connections.map((c) => ({
      id: `query-${c.id}`,
      group: 'New SQL query',
      label: c.name,
      description: `${engineName(c)} · ${c.engine === 'sqlite' ? fileName(c.database) : c.host}`,
      icon: <TerminalIcon />,
      keywords: ['sql', 'query', c.database],
      onSelect: () => props.onQuery(c),
    })),
    ...saved.map(({ conn, query }) => ({
      id: `saved-${query.id}`,
      group: 'Saved queries',
      label: query.name,
      description: conn.name,
      icon: <BookmarkIcon />,
      keywords: ['saved', conn.name],
      onSelect: () => props.onQuery(conn, query.sql, query),
    })),
    ...connections.flatMap((c) => {
      const live = connected.has(c.id);
      return [
        {
          id: `live-${c.id}`,
          group: 'Connections',
          label: `${live ? 'Disconnect' : 'Connect'} ${c.name}`,
          icon: live ? <UnplugIcon /> : <PlugIcon />,
          onSelect: () => (live ? props.onDisconnect(c) : props.onConnect(c)),
        },
        { id: `edit-${c.id}`, group: 'Connections', label: `Edit ${c.name}`, icon: <EditIcon />, onSelect: () => props.onEdit(c) },
        { id: `delete-${c.id}`, group: 'Connections', label: `Delete ${c.name}…`, icon: <TrashIcon />, onSelect: () => props.onDelete(c) },
      ];
    }),
    { id: 'new-connection', group: 'Actions', label: 'New connection', icon: <PlusIcon />, onSelect: props.onNewConnection },
    ...(active ? [{ id: 'close-tab', group: 'Actions', label: 'Close current tab', icon: <CloseIcon />, onSelect: () => props.onCloseTab(active.id) }] : []),
    ...(tabs.length > 0 ? [{ id: 'close-all', group: 'Actions', label: `Close all tabs (${tabs.length})…`, icon: <CloseIcon />, onSelect: props.onCloseAllTabs }] : []),
    { id: 'show-connections', group: 'View', label: 'Show connections', icon: <DatabaseIcon />, onSelect: () => props.onShowSection('connections') },
    { id: 'show-saved', group: 'View', label: 'Show saved queries', icon: <BookmarkIcon />, onSelect: () => props.onShowSection('queries') },
    { id: 'sidebar', group: 'View', label: sidebarOpen ? 'Hide sidebar' : 'Show sidebar', icon: <SidebarIcon />, shortcut: ['Ctrl', 'B'], onSelect: props.onToggleSidebar },
    { id: 'theme', group: 'View', label: themeLabel(theme), icon: theme === 'dark' ? <SunIcon /> : <MoonIcon />, onSelect: props.onToggleTheme },
    { id: 'update', group: 'Actions', label: 'Check for updates', icon: <SparkIcon />, keywords: ['version', 'upgrade'], onSelect: props.onCheckUpdate },
    { id: 'limits', group: 'Actions', label: 'Query limits', icon: <SlidersIcon />, keywords: ['timeout', 'rows', 'settings'], onSelect: props.onQueryLimits },
    { id: 'ai', group: 'Actions', label: 'AI settings', icon: <SparkIcon />, keywords: ['api key', 'model', 'claude', 'openai'], onSelect: props.onAiSettings },
  ];

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      items={commands}
      hotkey="k"
      closeOnSelect
      placeholder="Search tables, columns, tabs, queries and actions…"
      emptyText="Nothing found."
    />
  );
}
