import { useEffect, useState } from 'react';
import { api, type Connection } from '../../shared/api';
import { DIALECTS } from '../../shared/dialect';
import type { Completion } from './SqlEditor';

/** Table and column names for autocomplete. Best effort: without them the editor still offers keywords. */
export function useCompletion(connection: Connection, scope?: string): Completion | undefined {
  const [completion, setCompletion] = useState<Completion>();
  const { id, engine, database } = connection;
  useEffect(() => {
    let stale = false;
    api.completionMetadata(id, scope).then(
      ({ columns, foreignKeys }) => {
        const schema: Record<string, Record<string, string[]>> = Object.create(null);
        for (const c of columns) ((schema[c.schema] ??= Object.create(null) as Record<string, string[]>)[c.table] ??= []).push(c.column);
        const defaultSchema = scope ?? DIALECTS[engine].defaultSchema(database);
        const tables = Object.entries(schema).flatMap(([name, t]) => Object.keys(t).map((table) => ({ schema: name, table })));
        if (!stale) setCompletion({ schema, defaultSchema, joins: { tables, foreignKeys, defaultSchema } });
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [id, engine, database, scope]);
  return completion;
}
