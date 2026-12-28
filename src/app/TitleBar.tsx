import { Button, DropdownMenu, Kbd, Menubar, Modal, type DropdownMenuItem } from '@kojidev-io/nirma-ui';
import { isTauri } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState, type ReactNode } from 'react';
import { EnvBadge } from '../features/connections/EnvBadge';
import type { Connection, Engine } from '../shared/api';
import { DIALECTS, ENGINES } from '../shared/dialect';
import {
  BookmarkIcon, CloseIcon, DatabaseIcon, EditIcon, GearIcon, MoonIcon, PlugIcon, PlusIcon, SearchIcon, SidebarIcon,
  SlidersIcon, SparkIcon, SunIcon, TerminalIcon, UnplugIcon,
} from '../shared/icons';
import logoUrl from '../shared/logo.svg';
import { APP_NAME } from './brand';
import type { Theme } from './theme';
import { zoomBy } from './zoom';

interface Props {
  connections: Connection[];
  connected: ReadonlySet<string>;
  /** The connection of the active tab. */
  current: Connection | undefined;
  /** Where "New query" goes; undefined when it is not clear which connection is meant. */
  queryTarget: Connection | undefined;
  activeTabId: string | null;
  tabCount: number;
  theme: Theme;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onShowSection: (section: 'connections' | 'queries') => void;
  onSearch: () => void;
  onNewConnection: (engine?: Engine) => void;
  onQuery: (c: Connection) => void;
  onConnect: (c: Connection) => void;
  onDisconnect: (c: Connection) => void;
  onEdit: (c: Connection) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onToggleTheme: () => void;
  onAiSettings: () => void;
  onQueryLimits: () => void;
  onCheckUpdate: () => void;
}

const item = (text: string, shortcut?: string): ReactNode => (
  <span className="menu-item">
    <span>{text}</span>
    {shortcut && <Kbd>{shortcut}</Kbd>}
  </span>
);

/** The window's own title bar: menus and shortcuts to everything, plus the window buttons. */
export function TitleBar(props: Props) {
  const { connections, connected, current, queryTarget, activeTabId, tabCount, theme, sidebarOpen } = props;
  const [about, setAbout] = useState(false);

  const newSource: DropdownMenuItem[] = ENGINES.map((engine) => ({ label: DIALECTS[engine].label, icon: <DatabaseIcon />, onSelect: () => props.onNewConnection(engine) }));
  const queryItems: DropdownMenuItem =
    queryTarget || connections.length === 0
      ? { label: item('New query console'), icon: <TerminalIcon />, disabled: !queryTarget, onSelect: () => queryTarget && props.onQuery(queryTarget) }
      : { label: item('New query console'), icon: <TerminalIcon />, children: connections.map((c) => ({ label: c.name, icon: <DatabaseIcon />, onSelect: () => props.onQuery(c) })) };
  const newItems: DropdownMenuItem[] = [queryItems, { label: item('Data source'), icon: <DatabaseIcon />, children: newSource }];

  const themeItem: DropdownMenuItem = {
    label: item(theme === 'dark' ? 'Light theme' : 'Dark theme'),
    icon: theme === 'dark' ? <SunIcon /> : <MoonIcon />,
    onSelect: props.onToggleTheme,
  };
  // The browser used in development has its own zoom.
  const zoomItems: DropdownMenuItem[] = isTauri()
    ? [
        { label: item('Zoom in', 'Ctrl +'), onSelect: () => zoomBy(1) },
        { label: item('Zoom out', 'Ctrl -'), onSelect: () => zoomBy(-1) },
        { label: item('Reset zoom', 'Ctrl 0'), onSelect: () => zoomBy(0) },
        { separator: true },
      ]
    : [];
  const settings: DropdownMenuItem[] = [
    { label: item('Query limits…'), icon: <SlidersIcon />, onSelect: props.onQueryLimits },
    { label: item('AI settings…'), icon: <SparkIcon />, onSelect: props.onAiSettings },
    { separator: true },
    themeItem,
    ...(zoomItems.length > 0 ? [{ separator: true }, ...zoomItems.slice(0, -1)] : []),
  ];

  const menus = [
    {
      label: 'File',
      items: [
        ...newItems,
        { separator: true },
        { label: item('Close tab'), icon: <CloseIcon />, disabled: !activeTabId, onSelect: () => activeTabId && props.onCloseTab(activeTabId) },
        { label: item('Close all tabs…'), disabled: tabCount === 0, onSelect: props.onCloseAllTabs },
        ...(isTauri() ? [{ separator: true }, { label: item('Exit'), onSelect: () => void getCurrentWindow().close() }] : []),
      ],
    },
    {
      label: 'View',
      items: [
        { label: item('Command palette', 'Ctrl K'), icon: <SearchIcon />, onSelect: props.onSearch },
        { label: item(sidebarOpen ? 'Hide sidebar' : 'Show sidebar', 'Ctrl B'), icon: <SidebarIcon />, onSelect: props.onToggleSidebar },
        { label: item('Connections'), icon: <DatabaseIcon />, onSelect: () => props.onShowSection('connections') },
        { label: item('Saved queries'), icon: <BookmarkIcon />, onSelect: () => props.onShowSection('queries') },
        { separator: true },
        ...zoomItems,
        themeItem,
      ],
    },
    {
      label: 'Help',
      items: [
        { label: item('Check for updates'), icon: <SparkIcon />, onSelect: props.onCheckUpdate },
        { label: item(`About ${APP_NAME}`), onSelect: () => setAbout(true) },
      ],
    },
  ];

  const switcher: DropdownMenuItem[] = [
    ...connections.map((c) => {
      const live = connected.has(c.id);
      return {
        label: (
          <span className="menu-item">
            <span>{c.name}</span>
            <span className="menu-note">{live ? 'connected' : DIALECTS[c.engine].label}</span>
          </span>
        ),
        icon: <DatabaseIcon />,
        children: [
          { label: 'New query console', icon: <TerminalIcon />, onSelect: () => props.onQuery(c) },
          { label: live ? 'Disconnect' : 'Connect', icon: live ? <UnplugIcon /> : <PlugIcon />, onSelect: () => (live ? props.onDisconnect(c) : props.onConnect(c)) },
          { label: 'Edit…', icon: <EditIcon />, onSelect: () => props.onEdit(c) },
        ],
      };
    }),
    ...(connections.length > 0 ? [{ separator: true }] : []),
    { label: 'New connection…', icon: <PlusIcon />, onSelect: () => props.onNewConnection() },
  ];

  return (
    <header className="titlebar" data-tauri-drag-region>
      <img className="titlebar-logo" src={logoUrl} alt={APP_NAME} />
      <DropdownMenu items={switcher}>
        <Button variant="ghost" size="sm" className="titlebar-switcher">
          <span className="titlebar-switcher-name">{current?.name ?? APP_NAME}</span>
          {current && <EnvBadge environment={current.environment} />}
          <span aria-hidden="true">⌄</span>
        </Button>
      </DropdownMenu>
      <Menubar className="titlebar-menus" menus={menus} />
      <span className="titlebar-drag" data-tauri-drag-region />
      <button type="button" className="titlebar-search" aria-label="Search commands" onClick={props.onSearch}>
        <SearchIcon />
        <span>Search or run a command</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <span className="titlebar-drag" data-tauri-drag-region />
      <DropdownMenu align="end" items={newItems}>
        <Button variant="ghost" size="sm" aria-label="New" title="New">
          <PlusIcon />
        </Button>
      </DropdownMenu>
      <Button variant="ghost" size="sm" aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} aria-expanded={sidebarOpen} title="Toggle sidebar (Ctrl+B)" onClick={props.onToggleSidebar}>
        <SidebarIcon />
      </Button>
      <DropdownMenu align="end" items={settings}>
        <Button variant="ghost" size="sm" aria-label="Settings" title="Settings">
          <GearIcon />
        </Button>
      </DropdownMenu>
      {isTauri() && <WindowButtons />}
      {about && <About onClose={() => setAbout(false)} />}
    </header>
  );
}

export function WindowButtons() {
  return (
    <div className="window-buttons">
      <button type="button" aria-label="Minimize" onClick={() => void getCurrentWindow().minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5.5h10" stroke="currentColor" />
        </svg>
      </button>
      <button type="button" aria-label="Maximize or restore" onClick={() => void getCurrentWindow().toggleMaximize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M.5.5h9v9h-9z" stroke="currentColor" fill="none" />
        </svg>
      </button>
      <button type="button" className="is-close" aria-label="Close" onClick={() => void getCurrentWindow().close()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="m0 0 10 10M10 0 0 10" stroke="currentColor" />
        </svg>
      </button>
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  const [version, setVersion] = useState('');
  useEffect(() => {
    if (isTauri()) void getVersion().then(setVersion);
  }, []);
  return (
    <Modal open onClose={onClose} size="sm" title={`About ${APP_NAME}`}>
      <p>
        {APP_NAME} {version}
      </p>
      <p className="muted">A desktop client for PostgreSQL, MySQL, MariaDB and SQLite.</p>
    </Modal>
  );
}
