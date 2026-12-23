import type { Engine, RoutineInfo } from './api/types';

/**
 * What the web app needs to know per engine. The server's counterpart is drivers/dialect.ts.
 * The editor's highlighting and formatter names live in SqlEditor, so that CodeMirror stays out
 * of the first load.
 */
export interface Dialect {
  label: string;
  /** Two letters for the icon in the tree. */
  badge: string;
  defaultPort: number;
  quoteIdent(name: string): string;
  /** A string literal for exported SQL. */
  stringLiteral(value: string): string;
  /** Put in front of a statement to get its plan without running it. */
  explainPrefix: string;
  /** The schema whose tables need no prefix when none is chosen. */
  defaultSchema(database: string): string | undefined;
  hasMaterializedViews: boolean;
  /** Which other object folders a schema has. */
  routineKinds: ReadonlyArray<RoutineInfo['kind']>;
}

const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

export const DIALECTS: Record<Engine, Dialect> = {
  postgres: {
    label: 'PostgreSQL',
    badge: 'PG',
    defaultPort: 5432,
    quoteIdent: (name) => `"${name.replaceAll('"', '""')}"`,
    stringLiteral: quoted,
    explainPrefix: 'EXPLAIN (FORMAT JSON)',
    defaultSchema: () => 'public',
    hasMaterializedViews: true,
    routineKinds: ['index', 'function', 'procedure', 'sequence', 'trigger', 'datatype'],
  },
  mysql: {
    label: 'MySQL / MariaDB',
    badge: 'MY',
    defaultPort: 3306,
    quoteIdent: (name) => `\`${name.replaceAll('`', '``')}\``,
    // Backslash is an escape inside MySQL strings.
    stringLiteral: (value) => quoted(value.replaceAll('\\', '\\\\')),
    explainPrefix: 'EXPLAIN FORMAT=TREE',
    defaultSchema: (database) => database || undefined,
    hasMaterializedViews: false,
    routineKinds: ['index', 'function', 'procedure', 'trigger', 'event'],
  },
  sqlite: {
    label: 'SQLite',
    badge: 'SL',
    // A file, not a server.
    defaultPort: 0,
    quoteIdent: (name) => `"${name.replaceAll('"', '""')}"`,
    stringLiteral: quoted,
    explainPrefix: 'EXPLAIN QUERY PLAN',
    defaultSchema: () => 'main',
    hasMaterializedViews: false,
    routineKinds: ['index', 'trigger'],
  },
};

/** The last part of a path, on any system. */
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Where a connection leads: the server's address, or the database file. */
export const addressOf = (c: { engine: Engine; host: string; port: number; database: string }) => (c.engine === 'sqlite' ? c.database : `${c.host}:${c.port}`);

export const ENGINES = Object.keys(DIALECTS) as Engine[];
