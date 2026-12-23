import { useCallback, useEffect, useState } from 'react';
import { api } from '../shared/api';

const STATUS_REFRESH_MS = 20_000;

/** Which connections are live. The server is the source of truth, since idle sessions get closed there. */
export function useConnectedIds() {
  const [connected, setConnected] = useState<ReadonlySet<string>>(new Set());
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

  return { connected, refreshStatus, onConnectionState };
}
