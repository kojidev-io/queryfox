import { snippetCompletion, type CompletionSource } from '@codemirror/autocomplete';

/** Short words that expand to a statement, with Tab moving between the blanks. */
export const TEMPLATES: Array<[string, string]> = [
  ['sel', 'SELECT * FROM ${table};'],
  ['selw', 'SELECT * FROM ${table} WHERE ${condition};'],
  ['selc', 'SELECT COUNT(*) FROM ${table};'],
  ['ins', 'INSERT INTO ${table} (${columns}) VALUES (${values});'],
  ['upd', 'UPDATE ${table} SET ${column} = ${value} WHERE ${condition};'],
  ['del', 'DELETE FROM ${table} WHERE ${condition};'],
  ['joi', 'JOIN ${table} ON ${condition}'],
  ['cte', 'WITH ${name} AS (\n\tSELECT ${columns} FROM ${table}\n)\nSELECT * FROM ${name};'],
];

const options = TEMPLATES.map(([label, body]) =>
  snippetCompletion(body, { label, detail: 'template', type: 'keyword', info: body.replace(/\$\{(\w+)\}/g, '$1'), boost: 50 }),
);

export const templates: CompletionSource = (context) => {
  const word = context.matchBefore(/\w+/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return { from: word.from, options, validFor: /^\w*$/ };
};
