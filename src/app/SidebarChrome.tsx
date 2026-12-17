import { Avatar, Button, CommandPalette, DropdownMenu, Kbd, type CommandItem } from '@pradnyakuswara/ui';
import { useEffect, useState } from 'react';
import type { Tab } from '../features/workspace/useTabs';
import { api, type Connection, type SavedQuery, type User } from '../shared/api';
import {
  BookmarkIcon, CloseIcon, DatabaseIcon, EditIcon, FunctionIcon, LockIcon, LogoutIcon, MoonIcon, PlugIcon, PlusIcon,
  SearchIcon, SidebarIcon, SparkIcon, SunIcon, TableIcon, TerminalIcon, TrashIcon, UnplugIcon,
} from '../shared/icons';
import logoUrl from '../shared/logo.svg';
import { APP_NAME } from './brand';
import { DIALECTS } from '../shared/dialect';
import type { Theme } from './theme';

const engineName = (c: Connection) => DIALECTS[c.engine].label;
const themeLabel = (theme: Theme) => (theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

export function SidebarHeader({ onToggleSidebar, onSearch }: { onToggleSidebar: () => void; onSearch: () => void }) {
  return (
    <>
      <div className="brand-row">
        <img className="logo-mark" src={logoUrl} alt="" />
        <span className="title">{APP_NAME}</span>
        <span className="grow" />
        <Button variant="ghost" size="sm" aria-label="Hide sidebar" aria-expanded title="Hide sidebar (Ctrl+B)" onClick={onToggleSidebar}>
          <SidebarIcon />
        </Button>
      </div>
      <button type="button" className="nav-search" aria-label="Search commands" onClick={onSearch}>
        <SearchIcon />
        <span>Quick search</span>
        <Kbd>Ctrl K</Kbd>
      </button>
    </>
  );
}

export function SidebarFooter({ user, theme, onToggleTheme, onAiSettings, onChangePassword, onTwoFactor, onLogout }: { user: User; theme: Theme; onToggleTheme: () => void; onAiSettings: () => void; onChangePassword: () => void; onTwoFactor: () => void; onLogout: () => void }) {
  return (
    <div className="side-foot">
      <DropdownMenu
        items={[
          { label: `${user.username} (${user.role})`, disabled: true },
          { separator: true },
          { label: 'AI settings', icon: <SparkIcon />, onSelect: onAiSettings },
          { label: 'Change password', icon: <LockIcon />, onSelect: onChangePassword },
          { label: 'Two-factor authentication', icon: <LockIcon />, onSelect: onTwoFactor },
          { label: 'Sign out', icon: <LogoutIcon />, onSelect: onLogout },
        ]}
      >
        <button type="button" className="nav-user" aria-label={`Account: ${user.username}`}>
          <Avatar size="sm" name={user.username} />
          <span className="node-name">{user.username}</span>
        </button>
      </DropdownMenu>
      <span className="grow" />
      <Button variant="ghost" size="sm" aria-label={themeLabel(theme)} title={themeLabel(theme)} onClick={onToggleTheme}>
        {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      </Button>
    </div>
  );
}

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
  onAiSettings: () => void;
  onChangePassword: () => void;
  onTwoFactor: () => void;
  onLogout: () => void;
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

/** Lives outside the sidebar so Ctrl+K keeps working while the sidebar is hidden. */
export function Commands(props: PaletteProps) {
  const { open, onOpenChange, connections, connected, tabs, activeId, theme, sidebarOpen } = props;
  const saved = useSavedQueries(open, connections);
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
    ...connections.map((c) => ({
      id: `query-${c.id}`,
      group: 'New SQL query',
      label: c.name,
      description: `${engineName(c)} · ${c.host}`,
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
    { id: 'ai', group: 'Account', label: 'AI settings', icon: <SparkIcon />, keywords: ['api key', 'model', 'claude', 'openai'], onSelect: props.onAiSettings },
    { id: 'password', group: 'Account', label: 'Change password', icon: <LockIcon />, onSelect: props.onChangePassword },
    { id: '2fa', group: 'Account', label: 'Two-factor authentication', icon: <LockIcon />, keywords: ['2fa', 'totp', 'authenticator'], onSelect: props.onTwoFactor },
    { id: 'logout', group: 'Account', label: 'Sign out', icon: <LogoutIcon />, onSelect: props.onLogout },
  ];

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      items={commands}
      hotkey="k"
      closeOnSelect
      placeholder="Search tabs, queries, connections and actions…"
      emptyText="Nothing found."
    />
  );
}
