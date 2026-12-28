import { Button, EmptyState } from '@kojidev-io/nirma-ui';
import { isTauri } from '@tauri-apps/api/core';
import { Component, type ReactNode } from 'react';
import { clearSession } from '../shared/session-state';
import { WindowButtons } from './TitleBar';

/** Shows a way out instead of a blank window when rendering crashes. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="crash" role="alert">
        {/* The window has no system title bar, so it must stay movable and closable here too. */}
        <header className="titlebar crash-bar" data-tauri-drag-region>
          <span className="titlebar-drag" data-tauri-drag-region />
          {isTauri() && <WindowButtons />}
        </header>
        <EmptyState
          title="Something went wrong"
          description={`Reload keeps your open tabs and SQL text. If it fails again, reset the tabs: unsaved SQL text is lost, saved queries and connections are kept. (${this.state.error.message})`}
          action={
            <div className="empty-actions">
              <Button onClick={() => window.location.reload()}>Reload</Button>
              <Button
                variant="outline"
                onClick={() => {
                  clearSession();
                  window.location.reload();
                }}
              >
                Reset tabs and reload
              </Button>
            </div>
          }
        />
      </main>
    );
  }
}
