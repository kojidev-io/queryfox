import { Radio, RadioGroup } from '@kojidev-io/nirma-ui';
import type { Engine } from '../../../shared/api';
import { DIALECTS, ENGINES } from '../../../shared/dialect';
import type { ConnectionForm } from './useConnectionForm';

const ENGINE_OPTIONS = ENGINES.map((value) => ({ value, ...DIALECTS[value] }));

/** Which database to connect to. */
export function EngineFields({ model: { form, changeEngine } }: { model: ConnectionForm }) {
  return (
    <RadioGroup
      aria-label="Database engine"
      name="engine"
      variant="card"
      orientation="horizontal"
      value={form.engine}
      onChange={(v) => changeEngine(v as Engine)}
    >
      {ENGINE_OPTIONS.map((e) => (
        <Radio key={e.value} value={e.value} label={e.label} description={e.defaultPort ? `Default port ${e.defaultPort}` : 'A database file'} />
      ))}
    </RadioGroup>
  );
}
