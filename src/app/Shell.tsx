import { Alert, Button, EmptyState } from '@kojidev-io/nirma-ui';
import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import { api, type Connection, type Engine } from '../shared/api';
import { ConnectionErrorDialog, type ConnectionFailure } from '../features/connections/ConnectionErrorDialog';
import { ConnectionDialog } from '../features/connections/dialog/ConnectionDialog';
import type { Selection } from '../features/connections/explorer/Explorer';
import { pendingTabs, usePendingTabs } from '../features/workspace/pending';
import { inTransaction, TRANSACTION_FIRST, useTransactions } from '../features/workspace/transactions';
import { TransactionBar } from './TransactionBar';
import { TabStrip } from '../features/workspace/TabStrip';
import { MAX_TABS, useTabs } from '../features/workspace/useTabs';
import { errorMessage, useAsync } from '../shared/hooks';
import { DatabaseIcon, PlusIcon, SearchIcon, TerminalIcon } from '../shared/icons';
import { applyTheme, type Theme } from './theme';
import { Commands } from './SidebarChrome';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { AiSettingsDialog } from '../features/ai/AiSettingsDialog';
import { clearTurns } from '../features/ai/chat-history';
import { forgetFavorites } from '../features/connections/favorites';
import { QueryLimitsDialog } from '../features/query/QueryLimitsDialog';
import { UpdatePrompt } from './UpdatePrompt';
import { useUpdate } from './useUpdate';
import { useSidebarOpen } from './useSidebarOpen';
import { useSidebarWidth } from './useSidebarWidth';
import { DiscardDialog } from './DiscardDialog';
import { useCloseGuard } from './useCloseGuard';
import { DeleteConnectionDialog } from './DeleteConnectionDialog';
import { Sidebar, type SidebarSection } from './Sidebar';
import { TabPanels } from './TabPanels';
import { useConnectedIds } from './useConnectedIds';

export function Shell() {
  const [list, reload] = useAsync(() => api.listConnections(), []);
  const workspace = useTabs(`local:tabs`);
  const sidebar = useSidebarWidth();
  const { connected, refreshStatus, onConnectionState } = useConnectedIds();
  const [sidebarOpen, toggleSidebar] = useSidebarOpen();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmCloseAll, setConfirmCloseAll] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const updater = useUpdate();
  const [sideTab, setSideTab] = useState<SidebarSection>('connections');
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<ConnectionFailure | null>(null);
  const reportFailure = useCallback((connection: Connection, message: string, retry: () => void) => setFailure({ connection, message, retry }), []);
  const [dialog, setDialog] = useState<{ editing: Connection | null; engine?: Engine; template?: Connection } | null>(null);
  const [toDelete, setToDelete] = useState<Connection | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [invalidated, setInvalidated] = useState<{ id: string; n: number } | null>(null);
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));

  const connections = useMemo(() => (list.status === 'ready' ? list.data : []), [list]);
  const byId = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const connectionName = useCallback((id: string) => byId.get(id)?.name ?? 'Deleted connection', [byId]);

  // ---- opening things ----
  const limitReached = () => setNotice(`You can have at most ${MAX_TABS} tabs open. Close one first.`);
  // These callbacks of useTabs never change, unlike `workspace` itself; the tree is memoised on them.
  const { openQuery: openQueryTab, openTable: openTableTab, openRoutine, openDiagram: openDiagramTab } = workspace;
  const openQuery = useCallback(
    (c: Connection, sql = '', saved?: { id: number; name: string }, schema?: string) => {
      setNotice(null);
      if (!openQueryTab(c.id, sql, saved, schema)) limitReached();
    },
    [openQueryTab],
  );
  const openSchemaQuery = useCallback((c: Connection, schema?: string) => openQuery(c, '', undefined, schema), [openQuery]);
  const openDiagram = useCallback(
    (c: Connection, schema: string) => {
      setNotice(null);
      if (!openDiagramTab(c.id, schema)) limitReached();
    },
    [openDiagramTab],
  );
  const openTable = useCallback(
    (s: Selection) => {
      setNotice(null);
      const opened = 'table' in s ? openTableTab(s.connectionId, s.schema, s.table) : openRoutine(s.connectionId, s.schema, s.routine);
      if (!opened) limitReached();
    },
    [openTableTab, openRoutine],
  );
  const onEdit = useCallback((c: Connection) => setDialog({ editing: c }), []);
  const onDuplicate = useCallback((c: Connection) => setDialog({ editing: null, template: c }), []);
  const openText = useCallback((c: Connection, sql: string) => openQuery(c, sql), [openQuery]);
  const onDelete = useCallback((c: Connection) => {
    setDeleteError(null);
    setToDelete(c);
  }, []);

  const activeTab = workspace.active;
  const activeConnection = activeTab ? byId.get(activeTab.connectionId) : undefined;
  // Memoised: the tree unfolds to the selection whenever it changes.
  const selection = useMemo<Selection | null>(() => {
    if (activeTab?.kind === 'table') return { connectionId: activeTab.connectionId, schema: activeTab.schema, table: activeTab.table };
    if (activeTab?.kind !== 'routine') return null;
    const routine = { name: activeTab.title, args: activeTab.args, kind: activeTab.routineKind };
    return { connectionId: activeTab.connectionId, schema: activeTab.schema, routine };
  }, [activeTab]);
  // "+ SQL" targets the connection of the active tab, or the only connection there is.
  const newQueryTarget = activeConnection ?? (connections.length === 1 ? connections[0] : undefined);

  // "+" keeps the schema of the editor it was pressed from.
  const activeSchema = activeTab?.kind === 'query' ? activeTab.schema : undefined;

  // ---- unsaved grid edits are never dropped without asking ----
  const unsaved = usePendingTabs();
  const [closing, setClosing] = useState<string | null>(null);
  const quit = useCloseGuard();
  const inTx = useTransactions();
  const { close, activate } = workspace;
  const requestClose = useCallback(
    (id: string) => {
      if (!pendingTabs().has(id)) return close(id);
      activate(id);
      setClosing(id);
    },
    [close, activate],
  );

  async function confirmDelete() {
    if (!toDelete) return;
    if (inTransaction(toDelete.id)) return setDeleteError(TRANSACTION_FIRST);
    try {
      await api.deleteConnection(toDelete.id);
      clearTurns(toDelete.id);
      forgetFavorites(toDelete.id);
      workspace.closeConnection(toDelete.id);
      onConnectionState(toDelete.id, false);
      setToDelete(null);
      reload();
    } catch {
      setDeleteError('Could not delete the connection. Please try again.');
    }
  }

  async function connectTo(c: Connection) {
    setNotice(null);
    try {
      await api.connect(c.id);
      onConnectionState(c.id, true);
    } catch (err) {
      reportFailure(c, errorMessage(err), () => void connectTo(c));
    }
  }

  async function disconnectFrom(c: Connection) {
    if (inTransaction(c.id)) return setNotice(TRANSACTION_FIRST);
    // The server may already have dropped it; the UI state is reset either way.
    onConnectionState(c.id, false);
    setInvalidated((p) => ({ id: c.id, n: (p?.n ?? 0) + 1 }));
    await api.disconnect(c.id).catch(() => undefined);
  }

  function showSection(section: SidebarSection) {
    setSideTab(section);
    if (!sidebarOpen) toggleSidebar();
  }

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  }

  return (
    <div className="shell">
      <TitleBar
        connections={connections}
        connected={connected}
        current={activeConnection}
        queryTarget={newQueryTarget}
        activeTabId={workspace.activeId}
        tabCount={workspace.tabs.length}
        theme={theme}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={toggleSidebar}
        onShowSection={showSection}
        onSearch={() => setPaletteOpen(true)}
        onNewConnection={(engine) => setDialog({ editing: null, engine })}
        onQuery={openQuery}
        onConnect={(c) => void connectTo(c)}
        onDisconnect={(c) => void disconnectFrom(c)}
        onEdit={onEdit}
        onCloseTab={requestClose}
        onCloseAllTabs={() => setConfirmCloseAll(true)}
        onToggleTheme={toggleTheme}
        onAiSettings={() => setAiSettingsOpen(true)}
        onQueryLimits={() => setLimitsOpen(true)}
        onCheckUpdate={updater.checkNow}
      />
      <Commands
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        connections={connections}
        connected={connected}
        tabs={workspace.tabs}
        activeId={workspace.activeId}
        theme={theme}
        sidebarOpen={sidebarOpen}
        onActivateTab={workspace.activate}
        onCloseTab={requestClose}
        onCloseAllTabs={() => setConfirmCloseAll(true)}
        onShowSection={showSection}
        onConnect={(c) => void connectTo(c)}
        onDisconnect={(c) => void disconnectFrom(c)}
        onEdit={onEdit}
        onDelete={onDelete}
        onOpenTable={(connectionId, schema, table) => openTable({ connectionId, schema, table })}
        onAiSettings={() => setAiSettingsOpen(true)}
        onQueryLimits={() => setLimitsOpen(true)}
        onToggleSidebar={toggleSidebar}
        onCheckUpdate={updater.checkNow}
        onToggleTheme={toggleTheme}
        onNewConnection={() => setDialog({ editing: null })}
        onQuery={openQuery}
      />

      <div className={`body${sidebarOpen ? '' : ' is-collapsed'}`} style={{ '--sidebar-width': `${sidebar.width}px` } as CSSProperties}>
        <Sidebar
          open={sidebarOpen}
          section={sideTab}
          onSectionChange={setSideTab}
          list={list}
          reload={reload}
          connections={connections}
          sidebar={sidebar}
          onNewConnection={() => setDialog({ editing: null })}
          onOpenSaved={openQuery}
          explorer={{
            selection,
            onSelect: openTable,
            onEdit,
            onDelete,
            onQuery: openSchemaQuery,
            onQueryText: openText,
            onDuplicate,
            onDiagram: openDiagram,
            onError: reportFailure,
            connected,
            onConnectionState,
            invalidated,
          }}
        />

        <main className="main">
          <TabStrip
            tabs={workspace.tabs}
            activeId={workspace.activeId}
            connectionName={connectionName}
            environment={(id) => byId.get(id)?.environment ?? ''}
            onActivate={workspace.activate}
            onClose={requestClose}
            onCloseAll={workspace.closeAll}
            confirmCloseAll={confirmCloseAll}
            onConfirmCloseAll={setConfirmCloseAll}
            connections={connections}
            newQueryTarget={newQueryTarget}
            onNewQuery={(c) => openSchemaQuery(c, c.id === activeConnection?.id ? activeSchema : undefined)}
          />
          <TransactionBar connections={connections} />
          {notice && (
            <div className="pad">
              <Alert variant="warning">{notice}</Alert>
            </div>
          )}

          {list.status === 'ready' && (
            <TabPanels
              workspace={workspace}
              byId={byId}
              connected={connected}
              onConnectionState={onConnectionState}
              refreshStatus={refreshStatus}
              openQuery={openQuery}
              openTable={openTable}
              onNavigate={() => setNotice(null)}
              onLimit={limitReached}
              onError={reportFailure}
            />
          )}

          {workspace.tabs.length === 0 && (
            <EmptyState
              icon={<DatabaseIcon width={28} height={28} />}
              title={connections.length === 0 ? 'Add your first connection' : 'Open a table or a SQL editor'}
              description={
                connections.length === 0
                  ? "PostgreSQL, MySQL, MariaDB and SQLite are supported. Passwords are kept in your system's credential store and new connections are read-only by default."
                  : 'Expanding a connection connects to it. Pick a table to inspect it, or use the terminal icon to write SQL.'
              }
              action={
                list.status === 'ready' ? (
                  <div className="empty-actions">
                    {newQueryTarget && (
                      <Button leftIcon={<TerminalIcon />} onClick={() => openQuery(newQueryTarget)}>
                        New query
                      </Button>
                    )}
                    <Button variant={newQueryTarget ? 'outline' : 'primary'} leftIcon={<PlusIcon />} onClick={() => setDialog({ editing: null })}>
                      New connection
                    </Button>
                    <Button variant="ghost" leftIcon={<SearchIcon />} onClick={() => setPaletteOpen(true)}>
                      Search (Ctrl K)
                    </Button>
                  </div>
                ) : undefined
              }
            />
          )}
        </main>
      </div>

      <DiscardDialog
        open={closing !== null && unsaved.has(closing)}
        title="Close this tab?"
        confirm="Discard and close"
        onCancel={() => setClosing(null)}
        onConfirm={() => {
          if (closing) close(closing);
          setClosing(null);
        }}
      />
      <DiscardDialog open={quit.asking} title="Quit with unsaved changes?" confirm="Discard and quit" description={inTx.size > 0 ? 'An open transaction will be rolled back, and unsaved grid edits will be lost.' : undefined} onCancel={quit.cancel} onConfirm={quit.confirm} />

      <StatusBar tab={activeTab} connection={activeConnection} connectedCount={connected.size} />

      {aiSettingsOpen && <AiSettingsDialog onClose={() => setAiSettingsOpen(false)} />}
      {limitsOpen && <QueryLimitsDialog onClose={() => setLimitsOpen(false)} />}
      {updater.update && <UpdatePrompt update={updater.update} onClose={updater.dismiss} />}

      {dialog && (
        <ConnectionDialog
          editing={dialog.editing}
          engine={dialog.engine}
          template={dialog.template}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            onConnectionState(saved.id, false); // the server closes the live connection when it is edited
            setInvalidated((p) => ({ id: saved.id, n: (p?.n ?? 0) + 1 }));
            reload();
          }}
        />
      )}

      {failure && <ConnectionErrorDialog failure={failure} onClose={() => setFailure(null)} onEdit={onEdit} />}
      <DeleteConnectionDialog connection={toDelete} error={deleteError} onCancel={() => setToDelete(null)} onConfirm={confirmDelete} />
    </div>
  );
}
