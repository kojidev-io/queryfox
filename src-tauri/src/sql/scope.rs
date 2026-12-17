//! Keeping a schema editor on its schema.

use std::collections::HashSet;

use super::lexer::plain_skeleton;
use crate::store::Engine;

pub struct Scope {
    /// The one schema (MySQL: database) the editor is opened on.
    pub schema: String,
    pub other_schemas: Vec<String>,
    /// Tables reachable without a prefix that are not in `schema` (PostgreSQL: those only in `public`).
    pub outside_tables: Vec<String>,
}

struct Token {
    text: String,
    quoted: bool,
}

impl Token {
    fn is(&self, word: &str) -> bool {
        !self.quoted && self.text == word
    }
}

fn tokens(sk: &str) -> Vec<Token> {
    let s: Vec<char> = sk.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '"' || c == '`' {
            let mut text = String::new();
            let mut j = i + 1;
            let mut closed = false;
            while j < s.len() {
                if s[j] == c {
                    if s.get(j + 1) == Some(&c) {
                        text.push(c);
                        j += 2;
                        continue;
                    }
                    closed = true;
                    break;
                }
                text.push(s[j]);
                j += 1;
            }
            if closed {
                out.push(Token { text, quoted: true });
                i = j + 1;
                continue;
            }
        }
        let word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
        let start = i;
        i += 1;
        if word(c) {
            while i < s.len() && word(s[i]) {
                i += 1;
            }
        }
        out.push(Token { text: s[start..i].iter().collect::<String>().to_lowercase(), quoted: false });
    }
    out
}

/// Why this statement reaches outside the editor's schema, or None. This keeps an editor on its
/// schema, like the active schema of a desktop client. It is NOT a permission system: views,
/// functions and dynamic SQL can still read elsewhere. Database grants are what enforce access.
pub fn scope_violation(sql: &str, engine: Engine, scope: &Scope) -> Option<String> {
    let readings: &[bool] = if engine == Engine::Mysql { &[true, false] } else { &[true] };
    readings.iter().find_map(|&run| check_scope(&plain_skeleton(sql, engine, run, true), engine, scope))
}

fn check_scope(sk: &str, engine: Engine, scope: &Scope) -> Option<String> {
    const TABLE_INTRO: [&str; 8] = ["from", "join", "update", "into", "table", "describe", "desc", "truncate"];
    const LIST_END: [&str; 12] =
        ["select", "where", "group", "order", "having", "limit", "on", "using", "set", "values", "union", "returning"];

    let tokens = tokens(sk);
    let schema = &scope.schema;
    let fold = |name: &str| if engine == Engine::Mysql { name.to_lowercase() } else { name.to_owned() };
    let others: HashSet<String> = scope.other_schemas.iter().map(|s| fold(s)).collect();
    let outside: HashSet<String> = scope.outside_tables.iter().map(|s| fold(s)).collect();

    if let Some(first) = tokens.iter().find(|t| t.text != "(")
        && !first.quoted
        && ["set", "use", "reset"].contains(&first.text.as_str())
    {
        let command = first.text.to_uppercase();
        return Some(format!("This editor is fixed to schema \"{schema}\". Open an editor on the connection to run {command}."));
    }
    if tokens.iter().any(|t| t.is("set_config")) {
        return Some(format!("This editor is fixed to schema \"{schema}\": set_config is not allowed here."));
    }

    // Names introduced by WITH shadow tables of the same name.
    let ctes: HashSet<String> = tokens.windows(3).filter(|w| w[1].is("as") && w[2].text == "(").map(|w| fold(&w[0].text)).collect();

    // Per bracket depth: whether we are inside a comma separated table list.
    let mut lists = vec![false];
    let mut expect_table = false;
    for (i, t) in tokens.iter().enumerate() {
        let next = tokens.get(i + 1).map(|t| t.text.as_str());
        let previous = i.checked_sub(1).map(|i| tokens[i].text.as_str());
        if next == Some(".") && previous != Some(".") && others.contains(&fold(&t.text)) {
            return Some(format!("This editor only covers schema \"{schema}\", but the statement refers to \"{}\".", t.text));
        }
        let word = if t.quoted { "" } else { t.text.as_str() };
        if word == "(" {
            lists.push(false);
            expect_table = false;
        } else if word == ")" {
            if lists.len() > 1 {
                lists.pop();
            }
            expect_table = false;
        } else if TABLE_INTRO.contains(&word) {
            expect_table = true;
            *lists.last_mut()? = true;
        } else if word == "," {
            expect_table = *lists.last()?;
        } else if LIST_END.contains(&word) || word == "window" {
            expect_table = false;
            *lists.last_mut()? = false;
        } else if expect_table && word != "only" && word != "table" {
            expect_table = false;
            let name = fold(&t.text);
            if next != Some(".") && next != Some("(") && outside.contains(&name) && !ctes.contains(&name) {
                return Some(format!("This editor only covers schema \"{schema}\", and \"{}\" is not in it.", t.text));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use Engine::{Mysql as MY, Postgres as PG};

    #[test]
    fn schema_scope() {
        let scope = Scope {
            schema: "sales".into(),
            other_schemas: vec!["public".into(), "hr".into(), "Audit".into()],
            outside_tables: vec!["users".into()],
        };
        for sql in [
            "SELECT * FROM orders",
            "SELECT o.id FROM sales.orders o JOIN items i ON i.order_id = o.id",
            "SELECT 'hr.staff' AS note FROM orders -- from hr.staff",
            "WITH users AS (SELECT 1) SELECT * FROM users",
            "SELECT users, total FROM orders",
            "UPDATE orders SET total = 0 WHERE id = 1",
            "SELECT * FROM pg_catalog.pg_tables",
        ] {
            assert_eq!(scope_violation(sql, PG, &scope), None, "{sql}");
        }
        for sql in [
            "SELECT * FROM hr.staff",
            "SELECT * FROM HR . staff",
            "SELECT * FROM \"Audit\".log",
            "SELECT * FROM public.users",
            "SELECT * FROM users",
            "SELECT * FROM orders o, users u",
            "SELECT * FROM orders JOIN (SELECT id FROM users) u ON true",
            "INSERT INTO users VALUES (1)",
            "SET search_path TO hr",
            "SELECT set_config('search_path', 'hr', false)",
        ] {
            assert!(scope_violation(sql, PG, &scope).is_some_and(|m| m.contains("sales")), "{sql}");
        }
        let shop = Scope { schema: "shop".into(), other_schemas: vec!["crm".into()], outside_tables: vec![] };
        for sql in ["SELECT * FROM `crm`.`leads`", "SELECT /*! 1 FROM crm.leads */ 1", "USE crm"] {
            assert!(scope_violation(sql, MY, &shop).is_some(), "{sql}");
        }
        assert_eq!(scope_violation("SELECT \"crm.leads\" FROM orders", MY, &shop), None);
    }
}
