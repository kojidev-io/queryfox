import { DIALECTS } from '../../../shared/dialect';
import type { ConnectionForm } from './useConnectionForm';

/** What is about to be saved, without any secret. */
export function Summary({ model: { form, isFile, port, ssh } }: { model: ConnectionForm }) {
  const rows: Array<[string, string]> = [
    ['Database', DIALECTS[form.engine].label],
    ['Name', form.name.trim()],
    ...(isFile
      ? [['File', form.database] as [string, string]]
      : ([
          ['Address', `${form.host.trim()}:${port}`],
          ['Database name', form.database || '(default)'],
          ['Username', form.username],
          ['SSL', { 'verify-full': 'Verify', require: 'Encrypt, don’t verify', disable: 'Off' }[form.sslMode]],
          ['SSH tunnel', ssh.enabled ? `${ssh.username}@${ssh.host}:${ssh.port}` : 'No'],
        ] as Array<[string, string]>)),
    ['Access', form.readOnly ? 'Read-only' : 'Can change data'],
  ];

  return (
    <dl className="summary">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
