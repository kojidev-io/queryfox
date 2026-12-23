//! Splitting SQL into code, comments and quoted text.

use crate::store::Engine;

pub(super) fn is_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$' || !c.is_ascii())
}

/// Reduces SQL to a "skeleton": comments become a space and the contents of strings and quoted names
/// are dropped, so keywords hidden in text cannot confuse the checks. `on_code` is told the position
/// of every character that is real code.
///
/// This is a safety net and a UX aid, NOT the security boundary: read-only connections are also
/// enforced by the database itself.
pub fn skeleton(
    sql: &str,
    engine: Engine,
    run_executable_comments: bool,
    keep_identifiers: bool,
    on_code: &mut dyn FnMut(usize),
) -> String {
    let mysql = engine == Engine::Mysql;
    let postgres = engine == Engine::Postgres;
    let sqlite = engine == Engine::Sqlite;
    let s: Vec<char> = sql.chars().collect();
    let n = s.len();
    let at = |i: usize| s.get(i).copied();
    let mut out = String::new();
    let mut i = 0;
    let mut in_executable = false;

    while i < n {
        let c = s[i];
        let d = at(i + 1);

        // Line comments. MySQL needs a space or control character after "--" (1--1 is arithmetic).
        let dashes = c == '-' && d == Some('-') && (!mysql || at(i + 2).is_none_or(|c| c <= ' '));
        if dashes || (mysql && c == '#') {
            while i < n && s[i] != '\n' {
                i += 1;
            }
            out.push(' ');
            continue;
        }

        if c == '/' && d == Some('*') {
            let bang = match (at(i + 2), at(i + 3)) {
                (Some('!'), _) => 3,
                (Some('M'), Some('!')) => 4,
                _ => 0,
            };
            if mysql && bang > 0 && run_executable_comments {
                // MySQL runs the content of /*! ... */ (MariaDB also /*M! ... */): read it as code.
                in_executable = true;
                i += bang;
                while at(i).is_some_and(|c| c.is_ascii_digit()) {
                    i += 1;
                }
                out.push(' ');
                continue;
            }
            let mut depth = 1;
            i += 2;
            while i < n && depth > 0 {
                if postgres && s[i] == '/' && at(i + 1) == Some('*') {
                    depth += 1;
                    i += 2;
                } else if s[i] == '*' && at(i + 1) == Some('/') {
                    depth -= 1;
                    i += 2;
                } else {
                    i += 1;
                }
            }
            out.push(' ');
            continue;
        }
        if in_executable && c == '*' && d == Some('/') {
            in_executable = false;
            i += 2;
            out.push(' ');
            continue;
        }

        // SQLite also quotes names in [brackets].
        if sqlite && c == '[' {
            while i < n && s[i] != ']' {
                i += 1;
            }
            i += 1;
            out.push_str("[]");
            continue;
        }

        if c == '\'' || c == '"' || ((mysql || sqlite) && c == '`') {
            // PostgreSQL only escapes with a backslash inside E'...'.
            let escapes = if mysql {
                c != '`'
            } else {
                postgres && c == '\'' && i > 0 && matches!(s[i - 1], 'E' | 'e') && !is_word(i.checked_sub(2).and_then(at))
            };
            let start = i;
            i += 1;
            while i < n {
                if escapes && s[i] == '\\' {
                    i += 2;
                    continue;
                }
                if s[i] == c {
                    if at(i + 1) == Some(c) {
                        i += 2; // doubled quote
                        continue;
                    }
                    break;
                }
                i += 1;
            }
            i += 1; // closing quote
            let identifier_quote = if mysql { '`' } else { '"' };
            if keep_identifiers && c == identifier_quote {
                out.extend(&s[start..i.min(n)]);
            } else {
                out.push(c);
                out.push(c);
            }
            continue;
        }

        // Dollar quoting: $$ ... $$ or $tag$ ... $tag$
        if postgres && c == '$' && !is_word(i.checked_sub(1).and_then(at)) {
            let mut j = i + 1;
            if at(j).is_some_and(|c| c.is_ascii_alphabetic() || c == '_') {
                while j < i + 70 && at(j).is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                    j += 1;
                }
            }
            if at(j) == Some('$') {
                let tag = &s[i..=j];
                let mut k = j + 1;
                while k + tag.len() <= n && s[k..k + tag.len()] != *tag {
                    k += 1;
                }
                i = if k + tag.len() <= n { k + tag.len() } else { n };
                out.push_str("$$");
                continue;
            }
        }

        on_code(i);
        out.push(c);
        i += 1;
    }
    out
}

pub(super) fn plain_skeleton(sql: &str, engine: Engine, run_executable: bool, keep_identifiers: bool) -> String {
    skeleton(sql, engine, run_executable, keep_identifiers, &mut |_| {})
}
