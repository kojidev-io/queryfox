import { useEffect, useState } from 'react';
import { ApiError } from './api';

export type Async<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    // Server-provided messages are already safe, user-facing text (e.g. "Authentication failed...").
    if (err.status === 429) return 'Too many requests. Please wait a moment.';
    if (err.status === 502 || err.status === 403 || err.code === 'credentials_unreadable') return err.message;
    if (err.code === 'name_taken') return 'A connection with this name already exists.';
    if (err.code === 'limit_reached') return err.message;
    // The database's answer to the user's own condition or statement, and transaction refusals.
    if (err.code === 'query_error' || err.code === 'transaction_open' || err.code === 'transaction_lost') return err.message;
    if (err.code === 'ssh_secret_required') return 'Enter the SSH password or private key.';
    if (err.code === 'password_required_when_target_changes') return 'Re-enter the password when changing host, port, username or engine.';
  }
  return 'Something went wrong. Please try again.';
}

/** Loads data when `deps` change; ignores results from outdated requests. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): [Async<T>, () => void] {
  const [state, setState] = useState<Async<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    load().then(
      (data) => live && setState({ status: 'ready', data }),
      (err) => live && setState({ status: 'error', message: errorMessage(err) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [state, () => setTick((t) => t + 1)];
}
