import { Alert, Checkbox, Select } from '@kojidev-io/nirma-ui';
import type { SslMode } from '../../../shared/api';
import { ReadOnlyField } from './ReadOnlyField';
import { SshFields } from './SshFields';
import type { ConnectionForm } from './useConnectionForm';

/** Encryption, the SSH tunnel and what the session may do. */
export function SecurityFields({ model }: { model: ConnectionForm }) {
  const { form, set, ssh, setTunnel } = model;
  return (
    <>
      <Select
        label="SSL"
        name="ssl-mode"
        value={form.sslMode}
        onValueChange={(v) => set('sslMode', v as SslMode)}
        options={[
          { value: 'verify-full', label: 'Verify (recommended)' },
          { value: 'require', label: 'Encrypt, don’t verify' },
          { value: 'disable', label: 'Off' },
        ]}
      />
      {form.sslMode === 'disable' && (
        <Alert variant="warning">Traffic is not encrypted. Use only on a local or fully trusted network.</Alert>
      )}
      {form.sslMode === 'require' && (
        <Alert variant="warning">Encrypted, but the server identity is not checked, so a man-in-the-middle is possible.</Alert>
      )}

      <Checkbox
        name="ssh-enabled"
        label="Connect through SSH tunnel"
        description="The database host and port are then as seen from the SSH server."
        checked={ssh.enabled}
        onCheckedChange={(v) => setTunnel('enabled', v)}
      />

      {ssh.enabled && <SshFields model={model} />}

      <ReadOnlyField model={model} />
    </>
  );
}
