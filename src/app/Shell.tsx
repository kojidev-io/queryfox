import { Alert, Button, EmptyState, Modal, Spinner, Tabs, TabsList, TabsTrigger } from '@pradnyakuswara/ui';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, type Connection, type Engine } from '../shared/api';
import { ConnectionDialog } from '../features/connections/ConnectionDialog';
import { Disconnected } from '../features/connections/Disconnected';
import { Explorer, type Selection } from '../features/connections/Explorer';
import { SavedPanel } from '../features/query/SavedPanel';
import { selectAllSql } from '../features/query/sql';
import { TableView } from '../features/table/TableView';
import { TabStrip, panelDomId, tabDomId } from '../features/workspace/TabStrip';
import { MAX_TABS, useTabs } from '../features/workspace/useTabs';
import { errorMessage, useAsync } from '../shared/hooks';
import { DatabaseIcon, PlusIcon, SearchIcon, TerminalIcon } from '../shared/icons';
import { applyTheme, type Theme } from './theme';
import { Commands } from './SidebarChrome';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { AiSettingsDialog } from '../features/ai/AiSettingsDialog';
import { QueryLimitsDialog } from '../features/query/QueryLimitsDialog';
import { UpdatePrompt } from './UpdatePrompt';
import { useUpdate } from './useUpdate';
import { useSidebarOpen } from './useSidebarOpen';
import { SIDEBAR_MAX, SIDEBAR_MIN, useSidebarWidth } from './useSidebarWidth';

// CodeMirror is large and only needed once a query tab is open, so it loads on demand.
const DiagramView = lazy(() => import('../features/diagram/DiagramView').then((m) => ({ default: m.DiagramView })));
const RoutineView = lazy(() => import('../features/routine/RoutineView').then((m) => ({ default: m.RoutineView })));
const QueryView = lazy(() => import('../features/query/QueryView').then((m) => ({ default: m.QueryView })));

const STATUS_REFRESH_MS = 20_000;

export function Shell() {
  const [list, reload] = useAsync(() => api.listConnections(), []);
  const workspace = useTabs(`local:tabs`);
  // Tabs that have had a live connection. A restored tab waits for one before it loads anything.
  const loadedTabs = useRef(new Set<string>());
  const sidebar = useSidebarWidth();
  const [sidebarOpen, toggleSidebar] = useSidebarOpen();
  const [connected, setConnected] = useState<ReadonlySet<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmCloseAll, setConfirmCloseAll] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const updater = useUpdate();
  const [sideTab, setSideTab] = useState<'connections' | 'queries'>('connections');
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ editing: Connection | null; engine?: Engine } | null>(null);
  const [toDelete, setToDelete] = useState<Connection | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [invalidated, setInvalidated] = useState<{ id: string; n: number } | null>(null);
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));

  const connections = useMemo(() => (list.status === 'ready' ? list.data : []), [list]);
  const byId = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const connectionName = useCallback((id: string) => byId.get(id)?.name ?? 'Deleted connection', [byId]);

  // ---- which connections are live: the server is the source of truth (idle sessions get closed there) ----
  const refreshStatus = useCallback(() => {
    api.connectedIds().then((ids) => setConnected(new Set(ids)), () => undefined);
  }, []);
  useEffect(() => {
    refreshStatus();
    const timer = setInterval(refreshStatus, STATUS_REFRESH_MS);
    window.addEventListener('focus', refreshStatus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refreshStatus);
    };
  }, [refreshStatus]);
  const onConnectionState = useCallback((id: string, isConnected: boolean) => {
    setConnected((prev) => {
      if (prev.has(id) === isConnected) return prev;
      const next = new Set(prev);
      if (isConnected) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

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

  async function confirmDelete() {
    if (!toDelete) return;
    try {
      await api.deleteConnection(toDelete.id);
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
      setNotice(`${c.name}: ${errorMessage(err)}`);
    }
  }

  async function disconnectFrom(c: Connection) {
    // The server may already have dropped it; the UI state is reset either way.
    onConnectionState(c.id, false);
    setInvalidated((p) => ({ id: c.id, n: (p?.n ?? 0) + 1 }));
    await api.disconnect(c.id).catch(() => undefined);
  }

  function showSection(section: 'connections' | 'queries') {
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
        onCloseTab={workspace.close}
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
        onCloseTab={workspace.close}
        onCloseAllTabs={() => setConfirmCloseAll(true)}
        onShowSection={showSection}
        onConnect={(c) => void connectTo(c)}
        onDisconnect={(c) => void disconnectFrom(c)}
        onEdit={onEdit}
        onDelete={onDelete}
        onAiSettings={() => setAiSettingsOpen(true)}
        onQueryLimits={() => setLimitsOpen(true)}
        onToggleSidebar={toggleSidebar}
        onCheckUpdate={updater.checkNow}
        onToggleTheme={toggleTheme}
        onNewConnection={() => setDialog({ editing: null })}
        onQuery={openQuery}
      />

      <div className={`body${sidebarOpen ? '' : ' is-collapsed'}`} style={{ '--sidebar-width': `${sidebar.width}px` } as CSSProperties}>
        <aside className="sidebar" aria-label="Sidebar" hidden={!sidebarOpen}>
          <Tabs className="side-tabs" variant="pill" value={sideTab} onValueChange={(v) => setSideTab(v === 'queries' ? 'queries' : 'connections')}>
            <TabsList aria-label="Sidebar sections">
              <TabsTrigger value="connections">Connections</TabsTrigger>
              <TabsTrigger value="queries">Queries</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="side-head">
            <span className="side-title">{sideTab === 'connections' ? 'Connections' : 'Saved queries'}</span>
            {sideTab === 'connections' && (
              <span className="side-head-actions">
                <span className="node-meta">{connections.length}</span>
                <Button variant="ghost" size="sm" aria-label="New connection" title="New connection" onClick={() => setDialog({ editing: null })}>
                  <PlusIcon />
                </Button>
              </span>
            )}
          </div>
          {sideTab === 'queries' && (
            <div className="side-body">
              <SavedPanel connections={connections} onOpen={openQuery} />
            </div>
          )}
          <div className="side-body" hidden={sideTab !== 'connections'}>
            {list.status === 'loading' && (
              <div className="center-inline" role="status" aria-label="Loading connections">
                <Spinner />
              </div>
            )}
            {list.status === 'error' && (
              <Alert variant="danger">
                {list.message}{' '}
                <Button variant="ghost" size="sm" onClick={reload}>
                  Retry
                </Button>
              </Alert>
            )}
            {list.status === 'ready' && connections.length === 0 && <p className="muted pad">No connections yet.</p>}
            {list.status === 'ready' && connections.length > 0 && (
              <Explorer
                storageKey={`local:tree`}
                connections={connections}
                selection={selection}
                onSelect={openTable}
                onEdit={onEdit}
                onDelete={onDelete}
                onQuery={openSchemaQuery}
                onDiagram={openDiagram}
                connected={connected}
                onConnectionState={onConnectionState}
                invalidated={invalidated}
              />
            )}
          </div>
          <div
            className="side-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuenow={sidebar.width}
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            tabIndex={0}
            {...sidebar.separator}
          />
        </aside>

        <main className="main">
          <TabStrip
            tabs={workspace.tabs}
            activeId={workspace.activeId}
            connectionName={connectionName}
            environment={(id) => byId.get(id)?.environment ?? ''}
            onActivate={workspace.activate}
            onClose={workspace.close}
            onCloseAll={workspace.closeAll}
            confirmCloseAll={confirmCloseAll}
            onConfirmCloseAll={setConfirmCloseAll}
            connections={connections}
            newQueryTarget={newQueryTarget}
            onNewQuery={(c) => openSchemaQuery(c, c.id === activeConnection?.id ? activeSchema : undefined)}
          />
          {notice && (
            <div className="pad">
              <Alert variant="warning">{notice}</Alert>
            </div>
          )}

          {/* Every open tab stays mounted (hidden when inactive) so editors keep their text, undo history and results. */}
          {list.status === 'ready' && workspace.tabs.map((tab) => {
            if (connected.has(tab.connectionId)) loadedTabs.current.add(tab.id);
            const conn = byId.get(tab.connectionId);
            return (
              <div
                key={tab.id}
                role="tabpanel"
                id={panelDomId(tab.id)}
                aria-labelledby={tabDomId(tab.id)}
                className="tab-panel"
                hidden={tab.id !== workspace.activeId}
              >
                {!conn ? (
                  <Alert variant="warning">This connection no longer exists.</Alert>
                ) : (
                  <>
                    {!connected.has(conn.id) && <Disconnected connection={conn} onConnected={() => onConnectionState(conn.id, true)} />}
                    {/* Kept mounted but hidden while disconnected, so SQL text and unsaved grid edits are not lost. */}
                    <div className="tab-body" hidden={!connected.has(conn.id)}>
                      {!loadedTabs.current.has(tab.id) ? null : tab.kind === 'query' ? (
                        <Suspense
                          fallback={
                            <div className="center-inline" role="status" aria-label="Loading editor">
                              <Spinner />
                            </div>
                          }
                        >
                          <QueryView
                            connection={conn}
                            schema={tab.schema}
                            sql={tab.sql}
                            onSqlChange={(sql) => workspace.setSql(tab.id, sql)}
                            onActivity={refreshStatus}
                            onSaved={(saved) => workspace.markSaved(tab.id, saved)}
                            onOpenSaved={(saved) => openQuery(conn, saved.sql, saved, tab.schema)}
                          />
                        </Suspense>
                      ) : tab.kind === 'diagram' ? (
                        <Suspense
                          fallback={
                            <div className="center-inline" role="status" aria-label="Loading diagram">
                              <Spinner />
                            </div>
                          }
                        >
                          <DiagramView
                            connection={conn}
                            schema={tab.schema}
                            onOpenTable={(table) => openTable({ connectionId: conn.id, schema: tab.schema, table })}
                          />
                        </Suspense>
                      ) : tab.kind === 'routine' ? (
                        <Suspense
                          fallback={
                            <div className="center-inline" role="status" aria-label="Loading source">
                              <Spinner />
                            </div>
                          }
                        >
                          <RoutineView
                            connection={conn}
                            schema={tab.schema}
                            name={tab.title}
                            args={tab.args}
                            kind={tab.routineKind}
                            onOpenInEditor={(sql) => openQuery(conn, sql)}
                          />
                        </Suspense>
                      ) : (
                        <TableView
                          jump={tab.jump}
                          onFollow={(schema, table, filters) => {
                            setNotice(null);
                            if (!workspace.openTable(tab.connectionId, schema, table, filters)) limitReached();
                          }}
                          selection={{ connectionId: tab.connectionId, schema: tab.schema, table: tab.table }}
                          connection={conn}
                          onOpenInEditor={(sql) => openQuery(conn, sql ?? selectAllSql(conn.engine, tab.schema, tab.table))}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}

          {workspace.tabs.length === 0 && (
            <EmptyState
              icon={<DatabaseIcon width={28} height={28} />}
              title={connections.length === 0 ? 'Add your first connection' : 'Open a table or a SQL editor'}
              description={
                connections.length === 0
                  ? "PostgreSQL and MySQL are supported. Passwords are kept in your system's credential store and new connections are read-only by default."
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

      <StatusBar tab={activeTab} connection={activeConnection} connectedCount={connected.size} />

      {aiSettingsOpen && <AiSettingsDialog onClose={() => setAiSettingsOpen(false)} />}
      {limitsOpen && <QueryLimitsDialog onClose={() => setLimitsOpen(false)} />}
      {updater.update && <UpdatePrompt update={updater.update} onClose={updater.dismiss} />}

      {dialog && (
        <ConnectionDialog
          editing={dialog.editing}
          engine={dialog.engine}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            onConnectionState(saved.id, false); // the server closes the live connection when it is edited
            setInvalidated((p) => ({ id: saved.id, n: (p?.n ?? 0) + 1 }));
            reload();
          }}
        />
      )}

      <Modal
        open={toDelete !== null}
        onClose={() => setToDelete(null)}
        size="sm"
        title="Delete connection?"
        description={toDelete ? `“${toDelete.name}” and its stored credentials will be removed. Its open tabs will be closed.` : undefined}
        footer={
          <div className="dialog-actions">
            <span className="grow" />
            <Button variant="ghost" onClick={() => setToDelete(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete}>
              Delete
            </Button>
          </div>
        }
      >
        {deleteError && <Alert variant="danger">{deleteError}</Alert>}
      </Modal>
    </div>
  );
}
