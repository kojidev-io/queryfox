import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import { pendingTabs } from '../features/workspace/pending';
import { openTransactions } from '../features/workspace/transactions';

/** Holds the window open while there are unsaved grid edits or an open transaction, until the user says to drop them. */
export function useCloseGuard() {
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    const unlisten = getCurrentWindow().onCloseRequested((event) => {
      if (pendingTabs().size === 0 && openTransactions().size === 0) return;
      event.preventDefault();
      setAsking(true);
    });
    return () => void unlisten.then((stop) => stop());
  }, []);

  return { asking, cancel: () => setAsking(false), confirm: () => void getCurrentWindow().destroy() };
}
