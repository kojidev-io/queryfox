/**
 * The editor text after taking a suggested statement: it replaces the statement it fixes when that is
 * still there, and is otherwise appended. Nothing else the user typed is ever removed.
 */
export function applySql(doc: string, suggestion: string, replaces?: string): string {
  // A function replacement keeps "$" sequences in the SQL literal.
  if (replaces && doc.includes(replaces)) return doc.replace(replaces, () => suggestion);
  const before = doc.trimEnd();
  return before ? `${before}\n\n${suggestion}` : suggestion;
}
