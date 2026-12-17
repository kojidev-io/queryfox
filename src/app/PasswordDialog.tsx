import { Alert, Button, Input, Modal } from '@pradnyakuswara/ui';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../shared/api';

const FORM_ID = 'password-form';
const MIN_LENGTH = 12;

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const mismatch = confirm !== '' && confirm !== next;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !current || next.length < MIN_LENGTH || next !== confirm) return;
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) setError('Too many attempts. Wait a minute and try again.');
      // The server's text for a refused change is written for the user.
      else if (err instanceof ApiError && err.code === 'password_change_rejected') setError(err.message);
      else setError('Could not change the password. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Change password"
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          {!done && (
            <Button type="submit" form={FORM_ID} isLoading={busy} disabled={busy || !current || next.length < MIN_LENGTH || next !== confirm}>
              Change password
            </Button>
          )}
        </div>
      }
    >
      {done ? (
        <Alert variant="success" role="status">
          Password changed. Your other sessions have been signed out.
        </Alert>
      ) : (
        <form id={FORM_ID} className="form-grid" onSubmit={submit}>
          <Input label="Current password" type="password" autoComplete="current-password" autoFocus value={current} onValueChange={setCurrent} maxLength={256} required />
          <Input label="New password" type="password" autoComplete="new-password" value={next} onValueChange={setNext} maxLength={256} helperText={`At least ${MIN_LENGTH} characters.`} required />
          <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onValueChange={setConfirm} maxLength={256} error={mismatch ? 'The passwords do not match.' : undefined} required />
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
