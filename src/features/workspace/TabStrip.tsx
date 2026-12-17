import { Button, DropdownMenu, Modal } from '@pradnyakuswara/ui';
import { useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { CloseIcon, DatabaseIcon, FunctionIcon, MoreIcon, PlusIcon, SidebarIcon, TableIcon, TerminalIcon, SchemaIcon } from '../../shared/icons';
import type { Connection } from '../../shared/api';
import { useHiddenTabs } from './useHiddenTabs';
import type { Tab } from './useTabs';

interface Props {
  tabs: Tab[];
  activeId: string | null;
  connectionName: (connectionId: string) => string;
  environment: (connectionId: string) => string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll: () => void;
  /** Whether the "close all" confirmation is showing; the command palette can ask for it too. */
  confirmCloseAll: boolean;
  onConfirmCloseAll: (open: boolean) => void;
  connections: Connection[];
  /** Connection the "+" button opens an editor on; without one it asks which. */
  newQueryTarget: Connection | undefined;
  onNewQuery: (c: Connection) => void;
  /** Set while the sidebar is hidden. */
  onShowSidebar: (() => void) | undefined;
}

export const tabDomId = (id: string) => `tab-${id}`;
export const panelDomId = (id: string) => `panel-${id}`;

/** From this many tabs the menu with "Close all" is offered even while everything still fits. */
const MANY_TABS = 5;

const fullName = (t: Tab) => (t.kind === 'table' ? `${t.schema}.${t.table}` : t.kind === 'routine' ? `${t.schema}.${t.title}` : t.title);
const shortName = (t: Tab) => (t.kind === 'table' ? t.table : t.kind === 'query' && t.schema !== undefined ? `${t.title} · ${t.schema}` : t.title);
const iconOf = (t: Tab) => (t.kind === 'table' ? TableIcon : t.kind === 'diagram' ? SchemaIcon : t.kind === 'routine' ? FunctionIcon : TerminalIcon);

export function TabStrip({ tabs, activeId, connectionName, environment, onActivate, onClose, onCloseAll, confirmCloseAll, onConfirmCloseAll, connections, newQueryTarget, onNewQuery, onShowSidebar }: Props) {
  const { strip, hidden } = useHiddenTabs(tabs.map((t) => t.id), activeId);
  // Fixed position: the strip scrolls, so anything drawn inside it would be clipped.
  const [tip, setTip] = useState<{ tab: Tab; left: number; top: number } | null>(null);
  const showTip = (tab: Tab) => (e: SyntheticEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ tab, left: Math.min(r.left, window.innerWidth - 280), top: r.bottom + 6 });
  };
  const hideTip = () => setTip(null);
  const tipConnection = tip && connections.find((c) => c.id === tip.tab.connectionId);

  function onKeyDown(e: KeyboardEvent, index: number) {
    const move = (to: number) => {
      const tab = tabs[(to + tabs.length) % tabs.length];
      if (tab) {
        onActivate(tab.id);
        document.getElementById(tabDomId(tab.id))?.focus();
      }
      e.preventDefault();
    };
    if (e.key === 'ArrowRight') move(index + 1);
    else if (e.key === 'ArrowLeft') move(index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(tabs.length - 1);
    else if (e.key === 'Delete') {
      onClose(tabs[index]!.id);
      e.preventDefault();
    }
  }

  /** Moves the strip by most of its width, without changing which tab is open. */
  const scrollTabs = (direction: -1 | 1) => strip.current?.scrollBy({ left: direction * strip.current.clientWidth * 0.8, behavior: 'smooth' });
  const overflowing = hidden.length > 0;

  return (
    <div className="tabstrip">
      {onShowSidebar && (
        <Button variant="ghost" size="sm" className="tabstrip-toggle" aria-label="Show sidebar" aria-expanded={false} title="Show sidebar (Ctrl+B)" onClick={onShowSidebar}>
          <SidebarIcon />
        </Button>
      )}
      {overflowing && (
        <Button variant="ghost" size="sm" className="tab-scroll" aria-label="Scroll tabs left" title="Scroll tabs left" disabled={!hidden.includes(tabs[0]!.id)} onClick={() => scrollTabs(-1)}>
          ‹
        </Button>
      )}
      <div className="tabs" role="tablist" aria-label="Open editors" ref={strip} onScroll={hideTip}>
        {tabs.map((t, i) => {
          const selected = t.id === activeId;
          const name = connectionName(t.connectionId);
          const label = fullName(t);
          const Icon = iconOf(t);
          return (
            <div key={t.id} className={`tab${selected ? ' is-active' : ''} env-${environment(t.connectionId) || 'none'}`}>
              <button
                type="button"
                role="tab"
                id={tabDomId(t.id)}
                aria-selected={selected}
                aria-controls={panelDomId(t.id)}
                tabIndex={selected ? 0 : -1}
                className="tab-main"
                aria-describedby={tip?.tab.id === t.id ? 'tab-tip' : undefined}
                onMouseEnter={showTip(t)}
                onMouseLeave={hideTip}
                onFocus={showTip(t)}
                onBlur={hideTip}
                onClick={() => {
                  hideTip();
                  onActivate(t.id);
                }}
                onKeyDown={(e) => onKeyDown(e, i)}
                onAuxClick={(e) => {
                  if (e.button === 1) onClose(t.id); // middle click closes, like browsers and IDEs
                }}
              >
                <Icon width={14} height={14} />
                <span className="tab-title">{shortName(t)}</span>
                <span className="tab-conn">{name}</span>
              </button>
              <button type="button" className="tab-close" aria-label={`Close ${label}`} tabIndex={selected ? 0 : -1} onClick={() => {
                hideTip();
                onClose(t.id);
              }}>
                <CloseIcon width={12} height={12} />
              </button>
            </div>
          );
        })}
      </div>
      {overflowing && (
        <Button variant="ghost" size="sm" className="tab-scroll" aria-label="Scroll tabs right" title="Scroll tabs right" disabled={!hidden.includes(tabs[tabs.length - 1]!.id)} onClick={() => scrollTabs(1)}>
          ›
        </Button>
      )}
      {newQueryTarget || connections.length === 0 ? (
        <Button variant="ghost" size="sm" className="tab-new" onClick={() => newQueryTarget && onNewQuery(newQueryTarget)} disabled={!newQueryTarget} aria-label="New SQL editor" title="New SQL editor">
          <PlusIcon />
        </Button>
      ) : (
        <DropdownMenu items={connections.map((c) => ({ label: c.name, icon: <DatabaseIcon />, onSelect: () => onNewQuery(c) }))}>
          <Button variant="ghost" size="sm" className="tab-new" aria-label="New SQL editor" title="New SQL editor">
            <PlusIcon />
          </Button>
        </DropdownMenu>
      )}
      {(hidden.length > 0 || tabs.length >= MANY_TABS) && (
        <DropdownMenu
          align="end"
          className="tab-overflow"
          items={[
            ...tabs
              .filter((t) => hidden.includes(t.id))
              .map((t) => {
                const Icon = iconOf(t);
                return {
                  icon: <Icon width={14} height={14} />,
                  label: (
                    <span className="tab-menu-item">
                      <span className="node-name">{fullName(t)}</span>
                      <span className="tab-menu-conn">{connectionName(t.connectionId)}</span>
                    </span>
                  ),
                  onSelect: () => onActivate(t.id),
                };
              }),
            ...(hidden.length > 0 ? [{ separator: true }] : []),
            { label: `Close all tabs (${tabs.length})`, icon: <CloseIcon width={14} height={14} />, danger: true, onSelect: () => onConfirmCloseAll(true) },
          ]}
        >
          <Button
            variant="ghost"
            size="sm"
            aria-label={hidden.length > 0 ? `${hidden.length} more tabs` : 'Tab actions'}
            title={hidden.length > 0 ? `${hidden.length} more tabs` : 'Tab actions'}
          >
            {hidden.length > 0 ? `+${hidden.length}` : <MoreIcon />}
          </Button>
        </DropdownMenu>
      )}

      {tip && (
        <div id="tab-tip" role="tooltip" className="tab-tip" style={{ left: tip.left, top: tip.top }}>
          <strong>{fullName(tip.tab)}</strong>
          <span>{connectionName(tip.tab.connectionId)}</span>
          {tip.tab.kind === 'query' && tip.tab.schema !== undefined && <span>Schema {tip.tab.schema} only</span>}
          {tipConnection && (
            <span>
              {tipConnection.host}:{tipConnection.port}
              {tipConnection.database && `/${tipConnection.database}`}
              {tipConnection.environment && ` · ${tipConnection.environment}`}
            </span>
          )}
        </div>
      )}

      <Modal
        open={confirmCloseAll}
        onClose={() => onConfirmCloseAll(false)}
        size="sm"
        title={`Close all ${tabs.length} tabs?`}
        description="Unsaved SQL text and grid edits in these tabs will be lost. Saved queries and history are kept."
        footer={
          <div className="dialog-actions">
            <span className="grow" />
            <Button variant="ghost" onClick={() => onConfirmCloseAll(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onConfirmCloseAll(false);
                hideTip();
                onCloseAll();
              }}
            >
              Close all
            </Button>
          </div>
        }
      />
    </div>
  );
}
