import type { Environment } from '../../shared/api';

const LABEL = { development: ['DEV', 'Development'], staging: ['STG', 'Staging'], production: ['PROD', 'Production'] } as const;

/** Coloured tag saying which environment a connection points at. Nothing when unlabelled. */
export function EnvBadge({ environment }: { environment: Environment }) {
  if (!environment) return null;
  const [short, full] = LABEL[environment];
  return (
    <span className={`env-badge is-${environment}`} title={full} aria-label={full}>
      {short}
    </span>
  );
}
