import { inTransaction, TRANSACTION_FIRST } from '../../workspace/transactions';
import { useState, type FormEvent } from 'react';
import { api, type Connection, type ConnectionInput, type Engine, type Environment, type SshAuthMethod, type SshInput, type SslMode } from '../../../shared/api';
import { DIALECTS } from '../../../shared/dialect';
import { errorMessage } from '../../../shared/hooks';

export type Section = 'database' | 'connection' | 'security' | 'review';

export interface Options {
  editing: Connection | null;
  /** Engine already chosen from a menu: the form opens past that step. */
  engine?: Engine;
  /** A new connection starting from this one's settings, without its secrets. */
  template?: Connection;
  onSaved: (c: Connection) => void;
}

/** Everything the connection dialog knows and does; the components only draw it. */
export function useConnectionForm({ editing, engine, template, onSaved }: Options) {
  const source = editing ?? template;
  const [form, setForm] = useState({
    name: editing?.name ?? (template ? `${template.name} copy`.slice(0, 64) : ''),
    engine: (source?.engine ?? engine ?? 'postgres') as Engine,
    host: source?.host ?? '',
    database: source?.database ?? '',
    username: source?.username ?? '',
    sslMode: (source?.sslMode ?? 'verify-full') as SslMode,
    readOnly: source?.readOnly ?? true,
    environment: (source?.environment ?? '') as Environment,
  });
  const [step, setStep] = useState(engine || template ? 1 : 0);
  /** Which tab of a saved connection is shown. */
  const [tab, setTab] = useState<Section>('connection');
  const [port, setPort] = useState(String(source?.port ?? DIALECTS[source?.engine ?? engine ?? 'postgres'].defaultPort));
  const [password, setPassword] = useState('');
  const [ssh, setSsh] = useState({
    enabled: !!source?.ssh,
    host: source?.ssh?.host ?? '',
    port: String(source?.ssh?.port ?? 22),
    username: source?.ssh?.username ?? '',
    authMethod: (source?.ssh?.authMethod ?? 'password') as SshAuthMethod,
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
  // A database file has no server, so no address, sign-in, TLS or tunnel.
  const isFile = form.engine === 'sqlite';
  const needPassword = !isFile && targetChanged && password === '';
  const incomplete = isFile ? !form.database : !form.host || !form.username || !portValid || needPassword || sshIncomplete;

  async function browse() {
    try {
      const path = await api.pickDatabaseFile();
      if (path) set('database', path);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  /** What is saved or tested; a file connection leaves the server fields empty. */
  const input = () =>
    isFile
      ? { ...form, name: form.name.trim(), host: '', port: 0, username: '', sslMode: 'disable' as const, ssh: null }
      : { ...form, name: form.name.trim(), host: form.host.trim(), port: portNum, ssh: sshInput() };

  function changeEngine(engine: Engine) {
    if (Number(port) === DIALECTS[form.engine].defaultPort) setPort(String(DIALECTS[engine].defaultPort));
    set('engine', engine);
  }

  // A file has nothing to secure, so it skips that step. A saved connection keeps its engine and is
  // edited in tabs instead of steps.
  const steps: Section[] = isFile ? ['database', 'connection', 'review'] : ['database', 'connection', 'security', 'review'];
  const section: Section = editing ? (isFile ? 'connection' : tab) : steps[Math.min(step, steps.length - 1)]!;

  /** What still has to be filled in on a section; null when it is complete. */
  function problem(part: Section): string | null {
    if (part === 'connection') {
      if (!form.name.trim()) return 'Enter a name for the connection.';
      if (isFile) return form.database ? null : 'Choose a database file.';
      if (!form.host.trim()) return 'Enter the host.';
      if (!portValid) return 'Port must be between 1 and 65535.';
      if (!form.username) return 'Enter the username.';
    }
    if (part === 'security' && ssh.enabled) {
      if (!ssh.host || !ssh.username) return 'Enter the SSH host and username.';
      if (!sshPortValid) return 'SSH port must be between 1 and 65535.';
      if (needSshSecret) return 'Enter the SSH password or private key.';
    }
    return null;
  }

  function goTo(next: number) {
    setError(null);
    setStep(next);
  }

  function openTab(next: string) {
    setError(null);
    setTab(next as Section);
  }

  async function test() {
    setBusy('test');
    setError(null);
    setTestOk(null);
    try {
      const useSaved = editing && (isFile ? form.database === editing.database && form.readOnly === editing.readOnly : password === '' && !targetChanged && sshSecret === '' && !needSshSecret);
      const res = useSaved
        ? await api.testSaved(editing.id)
        : await api.testUnsaved({ ...input(), password });
      setTestOk(`Connected: ${res.version}${useSaved ? ' (saved settings)' : ''}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!editing && section !== 'review') {
      const missing = problem(section);
      return missing ? setError(missing) : goTo(step + 1);
    }
    for (const part of ['connection', 'security'] as const) {
      const missing = isFile && part === 'security' ? null : problem(part);
      if (!missing) continue;
      // Shown where it can be fixed.
      if (editing) setTab(part);
      else setStep(steps.indexOf(part));
      return setError(missing);
    }
    // Changing the server or the tunnel sends the password elsewhere, so it is typed again.
    if (needPassword) {
      if (editing) setTab('connection');
      else setStep(steps.indexOf('connection'));
      return setError('Re-enter the password when changing host, port, username or SSH tunnel.');
    }
    if (editing && inTransaction(editing.id)) return setError(TRANSACTION_FIRST);
    setBusy('save');
    setError(null);
    try {
      const base = input();
      const saved = editing
        ? await api.updateConnection(editing.id, { ...base, ...(password !== '' && { password }) })
        : await api.createConnection({ ...base, password } satisfies ConnectionInput);
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  const changePort = (value: string) => {
    setPort(value.replace(/\D/g, ''));
    setTestOk(null);
  };
  const changePassword = (value: string) => {
    setPassword(value);
    setTestOk(null);
  };

  return {
    editing, form, set, port, portValid, changePort, changeEngine, password, changePassword, needPassword,
    ssh, setTunnel, sshPortValid, needSshSecret, loadKeyFile, browse, isFile, liftsReadOnly,
    step, steps, section, tab, openTab, goTo, incomplete, busy, error, setError, testOk, test, submit,
  };
}

export type ConnectionForm = ReturnType<typeof useConnectionForm>;
