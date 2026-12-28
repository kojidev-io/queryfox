import { Alert, Button, Modal } from '@kojidev-io/nirma-ui';
import { relaunch } from '@tauri-apps/plugin-process';
import type { Update } from '@tauri-apps/plugin-updater';
import { useState } from 'react';
import { errorMessage } from '../shared/hooks';
import { APP_NAME } from './brand';

/** Nothing is downloaded or installed until the user agrees. */
export function UpdatePrompt({ update, onClose }: { update: Update; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function install() {
    setBusy(true);
    setError(null);
    try {
      await update.downloadAndInstall(); // the signature is checked before installing
      await relaunch(); // on Windows the installer has already closed the app
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      size="sm"
      title="Update available"
      description={`${APP_NAME} ${update.version} is ready; you have ${update.currentVersion}. The app restarts to install it, so apply or copy unsaved changes first.`}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Later
          </Button>
          <Button onClick={() => void install()} isLoading={busy} disabled={busy}>
            Install and restart
          </Button>
        </div>
      }
    >
      {error && (
        <Alert variant="danger" role="alert">
          {error}
        </Alert>
      )}
    </Modal>
  );
}
