import { Alert, Button, Input } from '@pradnyakuswara/ui';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, ApiError, type User } from '../../shared/api';
import { APP_NAME } from '../../app/brand';
import logoUrl from '../../shared/logo.svg';
import { applyTheme, initialTheme, type Theme } from '../../app/theme';
import { MoonIcon, SunIcon } from '../../shared/icons';

export function Login({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  /** Set once the server asks for the second factor. */
  const [codeStep, setCodeStep] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [theme, setTheme] = useState<Theme>(initialTheme);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSuccess(await api.login(username.trim(), password, codeStep ? code.trim() : undefined));
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.code === 'totp_required') return setCodeStep(true);
      setCode('');
      if (!codeStep) setPassword('');
      if (err instanceof ApiError && err.status === 429) setError('Too many attempts. Wait a minute and try again.');
      else if (err instanceof ApiError && err.status === 401) setError(codeStep ? 'Wrong code, or the account is temporarily locked.' : 'Invalid credentials, or the account is temporarily locked.');
      else setError('Could not sign in. Please try again.');
    }
  }

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  }

  const checkCapsLock = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState('CapsLock'));

  return (
    <main className="auth-page">
      <Button
        variant="ghost"
        size="sm"
        className="auth-theme"
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        onClick={toggleTheme}
      >
        {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      </Button>

      <div className="auth-column">
        <header className="auth-brand">
          <img className="auth-logo" src={logoUrl} alt="" />
          <h1 className="title">{APP_NAME}</h1>
          <p className="muted">Your databases, in your browser.</p>
        </header>

        <form className="panel auth-card" onSubmit={submit} aria-label="Sign in">
          {codeStep ? (
            <>
              <Input
                label="Authentication code"
                name="code"
                size="lg"
                autoComplete="one-time-code"
                autoFocus
                value={code}
                onValueChange={setCode}
                helperText="The 6-digit code of your authenticator app, or a recovery code."
                maxLength={20}
                required
              />
              <Button type="button" variant="ghost" size="sm" onClick={() => { setCodeStep(false); setCode(''); setPassword(''); setError(null); }}>
                Back
              </Button>
            </>
          ) : (
          <>
          <Input
            label="Username"
            name="username"
            size="lg"
            autoComplete="username"
            autoFocus
            value={username}
            onValueChange={setUsername}
            maxLength={64}
            required
          />
          <div className="auth-password">
            <Input
              label="Password"
              name="password"
              size="lg"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onValueChange={setPassword}
              onKeyDown={checkCapsLock}
              onKeyUp={checkCapsLock}
              helperText={capsLock ? 'Caps Lock is on' : undefined}
              maxLength={256}
              required
            />
            <label className="auth-show">
              <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
              Show password
            </label>
          </div>
          </>
          )}
          {error && (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          )}
          <Button type="submit" size="lg" fullWidth isLoading={busy} disabled={busy || !username || !password || (codeStep && !code.trim())}>
            Sign in
          </Button>
        </form>
      </div>
    </main>
  );
}
