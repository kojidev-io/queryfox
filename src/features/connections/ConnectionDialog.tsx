import { Alert, Button, Checkbox, FileUpload, Input, Modal, Radio, RadioGroup, Select, Stepper, Textarea } from '@pradnyakuswara/ui';
import { useState, type FormEvent } from 'react';
import { api, type Connection, type ConnectionInput, type Engine, type Environment, type SshAuthMethod, type SshInput, type SslMode } from '../../shared/api';
import { DIALECTS, ENGINES } from '../../shared/dialect';
import { errorMessage, useAsync } from '../../shared/hooks';

const ENGINE_OPTIONS = ENGINES.map((value) => ({ value, ...DIALECTS[value] }));
const STEPS = [{ title: 'Database' }, { title: 'Connection details' }];
const FORM_ID = 'connection-form';

interface Props {
  editing: Connection | null;
  /** Engine already chosen from a menu: the form opens past that step. */
  engine?: Engine;
  onClose: () => void;
  onSaved: (c: Connection) => void;
}

export function ConnectionDialog({ editing, engine, onClose, onSaved }: Props) {
  const [form, setForm] = useState({
    name: editing?.name ?? '',
    engine: (editing?.engine ?? engine ?? 'postgres') as Engine,
    host: editing?.host ?? '',
    database: editing?.database ?? '',
    username: editing?.username ?? '',
    sslMode: (editing?.sslMode ?? 'verify-full') as SslMode,
    readOnly: editing?.readOnly ?? true,
    environment: (editing?.environment ?? '') as Environment,
  });
  // A saved connection keeps its engine, so editing only shows the details.
  const [step, setStep] = useState(editing || engine ? 1 : 0);
  const [port, setPort] = useState(String(editing?.port ?? DIALECTS[engine ?? 'postgres'].defaultPort));
  const [password, setPassword] = useState('');
  const [ssh, setSsh] = useState({
    enabled: !!editing?.ssh,
    host: editing?.ssh?.host ?? '',
    port: String(editing?.ssh?.port ?? 22),
    username: editing?.ssh?.username ?? '',
    authMethod: (editing?.ssh?.authMethod ?? 'password') as SshAuthMethod,
    password: '',
    privateKey: '',
    passphrase: '',
  });
  const liftsReadOnly = !!editing?.readOnly && !form.readOnly;
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testOk, setTestOk] = useState<string | null>(null);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setTestOk(null);
  };

  const portNum = Number(port);
  const portValid = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
  const setTunnel = <K extends keyof typeof ssh>(k: K, v: (typeof ssh)[K]) => {
    setSsh((s) => ({ ...s, [k]: v }));
    setTestOk(null);
  };
  const sshPortNum = Number(ssh.port);
  const sshPortValid = Number.isInteger(sshPortNum) && sshPortNum >= 1 && sshPortNum <= 65535;
  const sshSecret = ssh.authMethod === 'password' ? ssh.password : ssh.privateKey;
  const sshTargetChanged =
    !!editing &&
    (ssh.enabled !== !!editing.ssh ||
      (ssh.enabled &&
        (ssh.host.trim().toLowerCase() !== editing.ssh?.host.toLowerCase() ||
          sshPortNum !== editing.ssh.port ||
          ssh.username !== editing.ssh.username)));
  // The stored SSH secret can be kept only while it still goes to the same place in the same way.
  const needSshSecret = ssh.enabled && sshSecret === '' && (!editing || sshTargetChanged || ssh.authMethod !== editing.ssh?.authMethod);

  function sshInput(): SshInput | null {
    if (!ssh.enabled) return null;
    const { host, username, authMethod, password, privateKey, passphrase } = ssh;
    return {
      host: host.trim(),
      port: sshPortNum,
      username,
      authMethod,
      ...(authMethod === 'password' ? password && { password } : privateKey && { privateKey, passphrase }),
    };
  }

  async function loadKeyFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 16_384) return setError('That file is too large to be a private key.');
    setTunnel('privateKey', await file.text());
  }

  const targetChanged =
    !!editing &&
    (sshTargetChanged ||
      form.host.trim().toLowerCase() !== editing.host.toLowerCase() ||
      portNum !== editing.port ||
      form.username !== editing.username);
  const sshIncomplete = ssh.enabled && (!ssh.host || !ssh.username || !sshPortValid || needSshSecret);
  const needPassword = targetChanged && password === '';

  function changeEngine(engine: Engine) {
    if (Number(port) === DIALECTS[form.engine].defaultPort) setPort(String(DIALECTS[engine].defaultPort));
    set('engine', engine);
  }

  function goTo(next: number) {
    setError(null);
    setStep(next);
  }

  async function test() {
    setBusy('test');
    setError(null);
    setTestOk(null);
    try {
      const useSaved = editing && password === '' && !targetChanged && sshSecret === '' && !needSshSecret;
      const res = useSaved
        ? await api.testSaved(editing.id)
        : await api.testUnsaved({ ...form, host: form.host.trim(), port: portNum, password, ssh: sshInput() });
      setTestOk(`Connected: ${res.version}${useSaved ? ' (saved settings)' : ''}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step === 0) return goTo(1);
    if (!portValid) return setError('Port must be between 1 and 65535.');
    if (needPassword) return setError('Re-enter the password when changing host, port, username or SSH tunnel.');
    if (ssh.enabled && !sshPortValid) return setError('SSH port must be between 1 and 65535.');
    if (needSshSecret) return setError('Enter the SSH password or private key.');
    setBusy('save');
    setError(null);
    try {
      const base = { ...form, name: form.name.trim(), host: form.host.trim(), port: portNum, ssh: sshInput() };
      const saved = editing
        ? await api.updateConnection(editing.id, { ...base, ...(password !== '' && { password }) })
        : await api.createConnection({ ...base, password } satisfies ConnectionInput);
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  const cancel = (
    <Button variant="ghost" onClick={onClose} disabled={busy === 'save'}>
      Cancel
    </Button>
  );

  // Keys stop React from reusing the "Next" DOM button as another action between steps.
  const footer =
    step === 0 ? (
      <div className="dialog-actions">
        <span className="grow" />
        {cancel}
        <Button key="next" type="submit" form={FORM_ID}>
          Next
        </Button>
      </div>
    ) : (
      <div className="dialog-actions">
        <Button
          variant="outline"
          onClick={test}
          isLoading={busy === 'test'}
          disabled={busy !== null || !form.host || !form.username || !portValid || needPassword || sshIncomplete}
        >
          Test
        </Button>
        <span className="grow" />
        {cancel}
        {!editing && (
          <Button key="back" variant="outline" onClick={() => goTo(0)} disabled={busy !== null}>
            Back
          </Button>
        )}
        <Button key="save" type="submit" form={FORM_ID} isLoading={busy === 'save'} disabled={busy !== null}>
          Save
        </Button>
      </div>
    );

  return (
    <Modal open onClose={onClose} size="lg" title={editing ? `Edit ${DIALECTS[editing.engine].label} connection` : 'New connection'} footer={footer}>
      <form id={FORM_ID} className="form-grid" onSubmit={submit}>
        {/* The engine is fixed once a connection exists, so there is nothing to step through when editing. */}
        {!editing && <Stepper steps={STEPS} currentStep={step} onStepClick={busy === null ? goTo : undefined} />}

        {step === 0 ? (
          <RadioGroup
            aria-label="Database engine"
            name="engine"
            variant="card"
            orientation="horizontal"
            value={form.engine}
            onChange={(v) => changeEngine(v as Engine)}
          >
            {ENGINE_OPTIONS.map((e) => (
              <Radio key={e.value} value={e.value} label={e.label} description={`Default port ${e.defaultPort}`} />
            ))}
          </RadioGroup>
        ) : (
          <>
            <div className="two">
              <Input label="Name" name="connection-name" autoFocus value={form.name} onValueChange={(v) => set('name', v)} maxLength={64} required />

              <Select
                label="Environment"
                name="environment"
                value={form.environment || 'none'}
                onValueChange={(v) => set('environment', (v === 'none' ? '' : v) as Environment)}
                options={[
                  { value: 'none', label: 'No label' },
                  { value: 'development', label: 'Development' },
                  { value: 'staging', label: 'Staging' },
                  { value: 'production', label: 'Production' },
                ]}
              />
            </div>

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
              description="Host and port below are then as seen from the SSH server."
              checked={ssh.enabled}
              onCheckedChange={(v) => setTunnel('enabled', v)}
            />

            {ssh.enabled && (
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
            )}

            <div className="host-port">
              <Input label="Host" name="host" value={form.host} onValueChange={(v) => set('host', v)} maxLength={253} placeholder="db.example.com" required />
              <Input
                label="Port"
                name="port"
                inputMode="numeric"
                value={port}
                onValueChange={(v) => {
                  setPort(v.replace(/\D/g, ''));
                  setTestOk(null);
                }}
                error={port !== '' && !portValid ? '1–65535' : undefined}
                required
              />
            </div>

            <Input label="Database (optional)" name="database" value={form.database} onValueChange={(v) => set('database', v)} maxLength={128} />

            <div className="two">
              <Input label="Username" name="username" autoComplete="off" value={form.username} onValueChange={(v) => set('username', v)} maxLength={128} required />
              <Input
                label="Password"
                name="db-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onValueChange={(v) => {
                  setPassword(v);
                  setTestOk(null);
                }}
                placeholder={editing ? 'Leave blank to keep' : undefined}
                helperText={editing && needPassword ? 'Required because the target changed.' : undefined}
                maxLength={512}
              />
            </div>

            <Checkbox
              name="read-only"
              label="Read-only session"
              description="Enforced by the database itself. Recommended."
              checked={form.readOnly}
              onCheckedChange={(v) => set('readOnly', v)}
            />

            {liftsReadOnly && <Alert variant="warning">This connection will be able to change data.</Alert>}

            {error && (
              <Alert variant="danger" role="alert">
                {error}
              </Alert>
            )}
            {testOk && (
              <Alert variant="success" role="status">
                {testOk}
              </Alert>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
