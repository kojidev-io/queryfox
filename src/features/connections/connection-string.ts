import type { Connection } from '../../shared/api';

/** The connection as a URL other tools understand. It never holds a password: the UI has none. */
export function connectionString(c: Pick<Connection, 'engine' | 'host' | 'port' | 'database' | 'username' | 'sslMode'>): string {
  if (c.engine === 'sqlite') return c.database;
  const host = c.host.includes(':') ? `[${c.host}]` : c.host;
  const base = `${encodeURIComponent(c.username)}@${host}:${c.port}/${encodeURIComponent(c.database)}`;
  if (c.engine === 'mysql') return `mysql://${base}`;
  return `postgresql://${base}?sslmode=${c.sslMode}`;
}
