import { Button, Input, Select } from '@kojidev-io/nirma-ui';
import type { Environment } from '../../../shared/api';
import { ReadOnlyField } from './ReadOnlyField';
import type { ConnectionForm } from './useConnectionForm';

/** Name and environment, then the file or the server to open. */
export function ConnectionFields({ model }: { model: ConnectionForm }) {
  const { editing, form, set, isFile, browse, port, portValid, changePort, password, changePassword, needPassword } = model;
  return (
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

      {isFile ? (
        <>
          <div className="file-row">
            <Input label="Database file" name="database-file" value={form.database} onValueChange={(v) => set('database', v)} maxLength={1024} placeholder="C:\data\app.db" required />
            <Button variant="outline" onClick={() => void browse()}>
              Browse…
            </Button>
          </div>

          {/* There is no security step for a file. */}
          <ReadOnlyField model={model} />
        </>
      ) : (
        <>
          <div className="host-port">
            <Input label="Host" name="host" value={form.host} onValueChange={(v) => set('host', v)} maxLength={253} placeholder="db.example.com" required />
            <Input
              label="Port"
              name="port"
              inputMode="numeric"
              value={port}
              onValueChange={changePort}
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
              onValueChange={changePassword}
              placeholder={editing ? 'Leave blank to keep' : undefined}
              helperText={editing && needPassword ? 'Required because the target changed.' : undefined}
              maxLength={512}
            />
          </div>
        </>
      )}
    </>
  );
}
