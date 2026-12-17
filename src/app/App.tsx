import { Spinner } from '@pradnyakuswara/ui';
import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthenticatedHandler, type User } from '../shared/api';
import { Login } from '../features/auth/Login';
import { clearSession } from '../shared/session-state';
import { Shell } from './Shell';

type State = { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: User };

export function App() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const signedOut = useCallback(() => setState({ status: 'anonymous' }), []);

  useEffect(() => {
    setUnauthenticatedHandler(signedOut);
    api
      .me()
      .then((user) => setState({ status: 'authenticated', user }))
      .catch(() => setState({ status: 'anonymous' }));
    return () => setUnauthenticatedHandler(null);
  }, [signedOut]);

  if (state.status === 'loading') {
    return (
      <div className="center" role="status" aria-label="Loading">
        <Spinner size="lg" />
      </div>
    );
  }
  if (state.status === 'anonymous') return <Login onSuccess={(user) => setState({ status: 'authenticated', user })} />;
  return (
    <Shell
      user={state.user}
      onLogout={async () => {
        await api.logout().catch(() => undefined);
        clearSession();
        signedOut();
      }}
    />
  );
}
