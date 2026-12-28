import { FileUpload, Input, Select, Textarea } from '@kojidev-io/nirma-ui';
import type { SshAuthMethod } from '../../../shared/api';
import type { ConnectionForm } from './useConnectionForm';

/** The tunnel's address and sign-in. */
export function SshFields({ model: { ssh, setTunnel, sshPortValid, needSshSecret, loadKeyFile, setError } }: { model: ConnectionForm }) {
  return (
    <>
      <div className="host-port">
        <Input label="SSH host" name="ssh-host" value={ssh.host} onValueChange={(v) => setTunnel('host', v)} maxLength={253} placeholder="bastion.example.com" required />
        <Input
          label="SSH port"
          name="ssh-port"
          inputMode="numeric"
          value={ssh.port}
          onValueChange={(v) => setTunnel('port', v.replace(/\D/g, ''))}
          error={ssh.port !== '' && !sshPortValid ? '1–65535' : undefined}
          required
        />
      </div>
      <div className="two">
        <Input label="SSH username" name="ssh-username" autoComplete="off" value={ssh.username} onValueChange={(v) => setTunnel('username', v)} maxLength={128} required />
        <Select
          label="SSH authentication"
          name="ssh-auth"
          value={ssh.authMethod}
          onValueChange={(v) => setTunnel('authMethod', v as SshAuthMethod)}
          options={[
            { value: 'password', label: 'Password' },
            { value: 'key', label: 'Private key' },
          ]}
        />
      </div>
      {ssh.authMethod === 'password' ? (
        <Input
          label="SSH password"
          name="ssh-password"
          type="password"
          autoComplete="new-password"
          value={ssh.password}
          onValueChange={(v) => setTunnel('password', v)}
          placeholder={needSshSecret ? undefined : 'Leave blank to keep'}
          maxLength={512}
        />
      ) : (
        <>
          <FileUpload
            label="Private key file"
            title="Drop a key file here or click to choose"
            description="For example id_ed25519 or id_rsa (not the .pub file), up to 16 KB"
            maxSize={16384}
            onFilesChange={(files) => (files[0] ? void loadKeyFile(files[0]) : setTunnel('privateKey', ''))}
            onReject={() => setError('That file is too large to be a private key.')}
          />
          <Textarea
            label="Or paste the private key"
            name="ssh-key"
            className="mono"
            rows={4}
            spellCheck={false}
            value={ssh.privateKey}
            onChange={(e) => setTunnel('privateKey', e.target.value)}
            placeholder={needSshSecret ? '-----BEGIN OPENSSH PRIVATE KEY-----' : 'Leave blank to keep'}
            maxLength={16384}
          />
          <Input
            label="Passphrase (optional)"
            name="ssh-passphrase"
            type="password"
            autoComplete="new-password"
            value={ssh.passphrase}
            onValueChange={(v) => setTunnel('passphrase', v)}
            maxLength={512}
          />
        </>
      )}
    </>
  );
}
