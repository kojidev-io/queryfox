import { Alert, Button, Input, Modal, Spinner } from '@pradnyakuswara/ui';
import qrcode from 'qrcode-generator';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../shared/api';
import { errorMessage, useAsync } from '../shared/hooks';

const FORM_ID = 'two-factor-form';

type Step = { name: 'start' } | { name: 'scan'; secret: string; uri: string } | { name: 'codes'; codes: string[] } | { name: 'off' };

export function TwoFactorDialog({ onClose }: { onClose: () => void }) {
  const [status] = useAsync(() => api.twoFactorStatus(), []);
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const enabled = status.status === 'ready' && status.data.enabled;
  const finished = step.name === 'codes' || step.name === 'off';
  const ready = step.name === 'scan' ? code.trim() !== '' : password !== '' && (!enabled || code.trim() !== '');
  const action = enabled ? 'Turn off' : step.name === 'scan' ? 'Confirm' : 'Continue';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      if (enabled) {
        await api.disableTwoFactor(password, code);
        setStep({ name: 'off' });
      } else if (step.name === 'scan') {
        setStep({ name: 'codes', codes: await api.enableTwoFactor(code) });
      } else {
        setStep({ name: 'scan', ...(await api.setupTwoFactor(password)) });
      }
      setCode('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) setError('Too many attempts. Wait a minute and try again.');
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Two-factor authentication"
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            {finished ? 'Close' : 'Cancel'}
          </Button>
          {!finished && status.status === 'ready' && (
            <Button type="submit" form={FORM_ID} variant={enabled ? 'danger' : undefined} isLoading={busy} disabled={busy || !ready}>
              {action}
            </Button>
          )}
        </div>
      }
    >
      {status.status === 'loading' && (
        <div className="center-inline" role="status">
          <Spinner />
        </div>
      )}
      {status.status === 'error' && <Alert variant="danger">{status.message}</Alert>}
      {step.name === 'off' && (
        <Alert variant="success" role="status">
          Two-factor authentication is off.
        </Alert>
      )}
      {step.name === 'codes' && (
        <div className="form-grid">
          <Alert variant="success" role="status">
            Two-factor authentication is on. Save these recovery codes now: they are shown only once, and each works once if you lose your phone.
          </Alert>
          <pre className="confirm-sql recovery-codes">{step.codes.join('\n')}</pre>
          <Button variant="outline" size="sm" onClick={() => void navigator.clipboard?.writeText(step.codes.join('\n'))}>
            Copy codes
          </Button>
        </div>
      )}
      {status.status === 'ready' && !finished && (
        <form id={FORM_ID} className="form-grid" onSubmit={(e) => void submit(e)}>
          {step.name === 'start' && (
            <>
              <p className="muted">
                {enabled
                  ? `On. ${status.data.recoveryCodesLeft} recovery code(s) left. To turn it off, enter your password and a code.`
                  : 'Signing in will also ask for a code from an authenticator app (Aegis, 2FAS, Google Authenticator, Bitwarden, …).'}
              </p>
              <Input label="Current password" type="password" autoComplete="current-password" autoFocus value={password} onValueChange={setPassword} maxLength={256} required />
            </>
          )}
          {step.name === 'scan' && (
            <>
              <p className="muted">Scan this with your authenticator app, then enter the 6-digit code it shows.</p>
              <QrCode text={step.uri} />
              <p className="muted">
                Cannot scan? Enter this key by hand: <code>{step.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
              </p>
            </>
          )}
          {(step.name === 'scan' || enabled) && (
            <Input label="Code" inputMode="numeric" autoComplete="one-time-code" autoFocus={step.name === 'scan'} value={code} onValueChange={setCode} maxLength={20} required />
          )}
          {error && (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          )}
        </form>
      )}
    </Modal>
  );
}

/** Drawn here in the browser: the secret is never sent to a QR code service. */
function QrCode({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  }
  return (
    <svg className="qr-code" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label="QR code for your authenticator app">
      {/* Always dark on white: scanners need that, in either theme. */}
      <rect x="-4" y="-4" width={size + 8} height={size + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
