//! The ":name" parameters of a statement. All positions are in characters.

use std::collections::{HashMap, HashSet};

use super::lexer::{is_word, skeleton};
use crate::store::Engine;

pub const MAX_PARAMETERS: usize = 50;

#[derive(Debug)]
pub struct Bound {
    pub sql: String,
    spans: Vec<Span>,
}

#[derive(Debug)]
struct Span {
    start: usize,
    end: usize,
    from: usize,
    to: usize,
}

impl Bound {
    /// Maps a 1-based error position in `sql` back to the text the user wrote.
    pub fn original_position(&self, position: usize) -> usize {
        let offset = position.saturating_sub(1);
        let mut shift: isize = 0;
        for s in &self.spans {
            if offset < s.start {
                break;
            }
            if offset < s.end {
                return s.from + 1;
            }
            shift = s.to as isize - s.end as isize;
        }
        (offset as isize + shift) as usize + 1
    }
}

#[derive(Debug)]
pub enum BindError {
    Missing(Vec<String>),
    TooMany,
}

/// ":name" written in code, never inside strings, quoted names or comments. A colon that follows a
/// name, ")" or "]" is left alone ("::type" casts, array slices, labels).
fn find_parameters(s: &[char], sql: &str, engine: Engine) -> Vec<(usize, String)> {
    let mut found = Vec::new();
    // Executable comments are read as comments: what a server skips must not receive values.
    skeleton(sql, engine, false, false, &mut |at| {
        if s[at] != ':' || !s.get(at + 1).is_some_and(|c| c.is_ascii_alphabetic() || *c == '_') {
            return;
        }
        let name: String = s[at + 1..].iter().take(64).take_while(|c| c.is_ascii_alphanumeric() || **c == '_').collect();
        let before = at.checked_sub(1).map(|i| s[i]);
        if before.is_some_and(|c| is_word(Some(c)) || matches!(c, ':' | ']' | ')')) {
            return;
        }
        if before == Some('[') {
            let head: String = s[..at - 1].iter().collect::<String>().trim_end().to_ascii_uppercase();
            if !head.strip_suffix("ARRAY").is_some_and(|h| !is_word(h.chars().next_back())) {
                return;
            }
        }
        found.push((at, name));
    });
    found
}

/// The literal that stands for one value. Neither form can be escaped from.
pub fn literal(value: Option<&str>, engine: Engine, before: &str) -> String {
    let Some(value) = value else { return "NULL".into() };
    match engine {
        // An untyped literal: the server infers the type from where it stands.
        Engine::Postgres if value.contains('\\') => format!("E'{}'", value.replace('\\', "\\\\").replace('\'', "''")),
        // SQLite, like standard SQL, has no backslash escapes.
        Engine::Postgres | Engine::Sqlite => format!("'{}'", value.replace('\'', "''")),
        Engine::Mysql => {
            // LIMIT and OFFSET reject quoted numbers.
            let number = !value.is_empty() && value.len() <= 18 && value.bytes().all(|b| b.is_ascii_digit());
            if number && after_limit(before) {
                return value.into();
            }
            format!("'{}'", value.replace('\\', "\\\\").replace('\'', "''"))
        }
    }
}

/// Does the text end in "LIMIT ", "OFFSET " or "LIMIT n, "?
fn after_limit(before: &str) -> bool {
    let mut head = before.trim_end();
    if head.len() == before.len() && !head.ends_with(',') {
        return false;
    }
    if let Some(rest) = head.strip_suffix(',') {
        head = rest.trim_end().trim_end_matches(|c: char| c.is_ascii_digit()).trim_end();
    }
    let upper = head.to_ascii_uppercase();
    ["LIMIT", "OFFSET"].iter().any(|k| upper.strip_suffix(k).is_some_and(|h| !is_word(h.chars().next_back())))
}

pub fn bind(sql: &str, engine: Engine, given: &HashMap<String, Option<String>>) -> Result<Bound, BindError> {
    let s: Vec<char> = sql.chars().collect();
    let found = find_parameters(&s, sql, engine);
    let mut seen = HashSet::new();
    let names: Vec<String> = found.iter().filter(|(_, n)| seen.insert(n.clone())).map(|(_, n)| n.clone()).collect();
    if names.len() > MAX_PARAMETERS || found.len() > 500 {
        return Err(BindError::TooMany);
    }
    if names.iter().any(|n| !given.contains_key(n)) {
        return Err(BindError::Missing(names));
    }
    let mut out = String::new();
    let mut length = 0;
    let mut copied = 0;
    let mut spans = Vec::new();
    for (at, name) in found {
        out.extend(&s[copied..at]);
        length += at - copied;
        let text = literal(given[&name].as_deref(), engine, &out);
        let start = length;
        length += text.chars().count();
        out.push_str(&text);
        copied = at + 1 + name.len();
        spans.push(Span { start, end: length, from: at, to: copied });
    }
    out.extend(&s[copied..]);
    Ok(Bound { sql: out, spans })
}

#[cfg(test)]
mod tests {
    use super::*;
    use Engine::{Mysql as MY, Postgres as PG};

    fn values(pairs: &[(&str, Option<&str>)]) -> HashMap<String, Option<String>> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.map(str::to_owned))).collect()
    }

    fn bound(sql: &str, engine: Engine, pairs: &[(&str, Option<&str>)]) -> String {
        bind(sql, engine, &values(pairs)).unwrap().sql
    }

    fn missing(sql: &str, engine: Engine) -> Vec<String> {
        match bind(sql, engine, &HashMap::new()) {
            Err(BindError::Missing(names)) => names,
            _ => Vec::new(),
        }
    }

    #[test]
    fn parameters_become_literals_that_cannot_be_left() {
        assert_eq!(bound("SELECT :id, :n, :id", PG, &[("id", Some("o'k")), ("n", None)]), "SELECT 'o''k', NULL, 'o''k'");
        assert_eq!(bound("SELECT :v", PG, &[("v", Some("a\\' OR 1"))]), "SELECT E'a\\\\'' OR 1'");
        assert_eq!(bound("SELECT '?', :v", MY, &[("v", Some("x\\' OR 1=1 -- "))]), "SELECT '?', 'x\\\\'' OR 1=1 -- '");
        assert_eq!(bound("SELECT 1 LIMIT :n OFFSET :m", MY, &[("n", Some("5")), ("m", Some("10"))]), "SELECT 1 LIMIT 5 OFFSET 10");
        assert_eq!(bound("SELECT 1 LIMIT 2, :n", MY, &[("n", Some("5"))]), "SELECT 1 LIMIT 2, 5");
        assert_eq!(bound("SELECT 1 LIMIT :n", MY, &[("n", Some("1; DROP TABLE t"))]), "SELECT 1 LIMIT '1; DROP TABLE t'");
    }

    #[test]
    fn colons_that_are_not_parameters() {
        assert!(missing("SELECT ':a', \":b\", 1::int, x[1:n], x[lo:hi] -- :c\n/* :d */ $$ :e $$", PG).is_empty());
        assert!(missing("SELECT `:a`, @x := 1 # :b\n/*! :c */", MY).is_empty());
        assert_eq!(missing("SELECT ARRAY[:a, :b], (:c)", PG), ["a", "b", "c"]);
        assert_eq!(missing("SELECT ARRAY [:a]", PG), ["a"]);
        let many = (0..51).map(|i| format!(":p{i}")).collect::<Vec<_>>().join(",");
        assert!(matches!(bind(&format!("SELECT {many}"), PG, &HashMap::new()), Err(BindError::TooMany)));
    }

    #[test]
    fn error_positions_map_back() {
        let sql = "SELECT :a, oops, :a";
        let out = bind(sql, PG, &values(&[("a", Some("12345"))])).unwrap();
        assert_eq!(out.original_position(out.sql.find("oops").unwrap() + 1), sql.find("oops").unwrap() + 1);
        assert_eq!(out.original_position(out.sql.rfind("'12345'").unwrap() + 1), sql.rfind(":a").unwrap() + 1);
    }
}
