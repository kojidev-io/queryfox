//! Database error messages can quote row values ("Duplicate entry 'jane@…'").

use std::{collections::HashSet, sync::LazyLock};

use fancy_regex::{Captures, Regex};

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("fixed pattern")
}

static KEY: LazyLock<Regex> = LazyLock::new(|| regex(r"(Key \([^)]*\)=)\(.*?\)(?= |\.|$)"));
static ROW: LazyLock<Regex> = LazyLock::new(|| regex(r"(Failing row contains )\(.*\)"));
static DOUBLE: LazyLock<Regex> = LazyLock::new(|| regex(r#""([^"]*)""#));
// A quote inside the value ('O'Brien') does not end it: the closing one is followed by a separator.
static SINGLE: LazyLock<Regex> = LazyLock::new(|| regex(r"'(.*?)'(?=$|[\s,.;:)])"));

/// Words MySQL quotes to name a part of the statement, not a value.
const CLAUSES: [&str; 6] = ["field list", "where clause", "order clause", "on clause", "group statement", "having clause"];

/// Removes everything quoted unless it is an identifier of the schema or already appears in the SQL
/// being sent with it.
pub fn redact_error(message: &str, known: &HashSet<String>, sql: &str) -> String {
    let keep = |value: &str| {
        known.contains(&value.to_lowercase()) || CLAUSES.contains(&value) || (value.chars().count() > 1 && sql.contains(value))
    };
    let step = |re: &Regex, text: String, with: &dyn Fn(&Captures<str>) -> String| {
        // If a pattern cannot be applied, say nothing rather than send the message unchecked.
        re.try_replacen(&text, 0, |c: &Captures<str>| with(c))
            .map(|out| out.into_owned())
            .unwrap_or_else(|_| "(error message withheld)".to_owned())
    };
    let mut out = step(&KEY, message.to_owned(), &|c| format!("{}(?)", &c[1]));
    out = step(&ROW, out, &|c| format!("{}(?)", &c[1]));
    out = step(&DOUBLE, out, &|c| if keep(&c[1]) { c[0].to_owned() } else { "\"?\"".to_owned() });
    step(&SINGLE, out, &|c| if keep(&c[1]) { c[0].to_owned() } else { "'?'".to_owned() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_row_values_and_keeps_identifiers() {
        let known = HashSet::from(["users".to_owned()]);
        let out = redact_error(
            "duplicate key in \"users\". Key (email)=(jane@x.io) already exists, value 'O'Brien' rejected",
            &known,
            "insert into users values (1)",
        );
        assert!(out.contains("\"users\"") && !out.contains("jane") && !out.contains("Brien"), "{out}");
    }
}
