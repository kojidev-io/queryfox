/** Stands where a password was. Unquoted on purpose: running it is a syntax error, never a new password. */
export const HIDDEN = '<hidden>';

// Comments, quoted text (PostgreSQL's $tag$ too), also when not closed yet.
const PARTS = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|\\[\s\S]|[^'\\])*(?:'|$)|"(?:""|\\[\s\S]|[^"\\])*(?:"|$)|\$([A-Za-z_]\w*)?\$[\s\S]*?(?:\$\1\$|$)/g;

const SECRET_WORD = String.raw`(?:password|passwd|pwd|secret|token|api_?key)`;
/** What stands right before a secret: "PASSWORD '", "password_hash = '", "IDENTIFIED BY '", ... */
const BEFORE_SECRET = [
  new RegExp(String.raw`${SECRET_WORD}\w*["\`]?\s*(?::=|=|\(|\s)\s*[en]?$`, 'i'),
  /\bidentified\s+(?:with\s+\S+\s+)?(?:by|as)\s+(?:password\s+)?$/i,
  /\bset\s+password\b[^;=]*=\s*(?:password\s*\(\s*)?$/i,
];
/** Connection strings carry it inside the quotes. */
const INSIDE = [/\b(?:password|pwd)\s*=\s*[^\s;'"$]/i, /:\/\/[^\s/:@'"]+:[^\s/@'"]+@/];
/** Values cannot be matched to columns here, so all of them go. */
const INSERTS_SECRET = new RegExp(String.raw`\b(?:insert|replace)\b[^;(]*\([^)]*${SECRET_WORD}[^)]*\)\s*values`, 'i');

/** `sql` with the passwords in it blanked, for whatever is written to disk. */
export function hideSecrets(sql: string): string {
  const allValues = INSERTS_SECRET.test(sql);
  return sql.replace(PARTS, (part: string, tag: string | undefined, at: number) => {
    if (part.startsWith('--') || part.startsWith('/*')) {
      if (!new RegExp(`${SECRET_WORD}|://`, 'i').test(part)) return part;
      return part.startsWith('--') ? `-- ${HIDDEN}` : `/* ${HIDDEN} */`;
    }
    // A function body is SQL itself: look inside it instead of dropping it.
    if (part.startsWith('$')) {
      const mark = `$${tag ?? ''}$`;
      const closed = part.length >= mark.length * 2 && part.endsWith(mark);
      if (BEFORE_SECRET.some((r) => r.test(sql.slice(Math.max(0, at - 160), at)))) return HIDDEN;
      const body = part.slice(mark.length, closed ? -mark.length : undefined);
      return mark + hideSecrets(body) + (closed ? mark : '');
    }
    const before = sql.slice(Math.max(0, at - 160), at);
    const isValue = part.startsWith("'") || /(?:=|\bby|\bas|\bpassword)\s*$/i.test(before);
    if (allValues && isValue) return HIDDEN;
    return BEFORE_SECRET.some((r) => r.test(before)) || INSIDE.some((r) => r.test(part)) ? HIDDEN : part;
  });
}
