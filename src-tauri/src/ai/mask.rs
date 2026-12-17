//! Swaps values for stand-ins before text leaves for an AI provider, and back again in the answer.

use std::{collections::HashSet, sync::LazyLock};

use fancy_regex::{Captures, Regex};

use crate::{error::AppError, store::Engine};

/// Number stand-ins start here: unlikely in real SQL, and a real one this long is masked itself.
const NUMBER_BASE: usize = 900_000;
/// Shorter numbers (LIMIT 10, status = 2) say little about anyone and help the model.
const MIN_DIGITS: usize = 4;

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("fixed pattern")
}

/// Literals that are part of how a statement works, not data.
static HARMLESS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?i)^(|%|_|([0-9]{1,3} )?(year|quarter|month|week|day|hour|minute|second)s?|(YYYY|MM|DD|HH24|HH|MI|SS|%[YmdHisMyb]|[-:/ .T])+)$",
    )
});

// An unterminated quote or comment runs to the end: half-typed SQL must not leak its values.
const COMMENT: &str = r"--[^\n]*|/\*[\s\S]*?(?:\*/|$)";
const NUMBER: &str = r"0x[0-9a-fA-F]+|[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?";
const WORD: &str = r"[A-Za-z_\x{80}-\x{10FFFF}][A-Za-z0-9_$\x{80}-\x{10FFFF}]*|\$[0-9]+";

// Standard strings: a backslash is an ordinary character. "x" is an identifier.
static POSTGRES: LazyLock<Regex> = LazyLock::new(|| {
    regex(&format!(
        r#"(?<comment>{COMMENT})|(?<dollar>\$(?<tag>[A-Za-z_]*)\$[\s\S]*?(?:\$\k<tag>\$|$))|(?<escaped>[eE]'(?:''|\\[\s\S]|[^'\\])*(?:'|$))|(?<string>'(?:''|[^'])*(?:'|$))|(?<identifier>"(?:""|[^"])*"?)|(?<word>{WORD})|(?<number>{NUMBER})"#
    ))
});

// Backslash escapes, "x" is a string, # starts a comment.
static MYSQL: LazyLock<Regex> = LazyLock::new(|| {
    regex(&format!(
        r#"(?<comment>{COMMENT}|#[^\n]*)|(?<string>'(?:''|\\[\s\S]|[^'\\])*(?:'|$)|"(?:""|\\[\s\S]|[^"\\])*(?:"|$))|(?<identifier>`(?:``|[^`])*`?)|(?<word>{WORD})|(?<number>{NUMBER})"#
    ))
});

static EMAIL: LazyLock<Regex> = LazyLock::new(|| regex(r"[\p{L}\p{N}][\p{L}\p{N}._%+'-]*@[\p{L}\p{N}.-]+\.\p{L}{2,}"));
static QUOTED: LazyLock<Regex> = LazyLock::new(|| regex(r#"(?<![\p{L}\p{N}])(['"])([^'"\n]+)\1(?![\p{L}\p{N}])"#));
static LONG_NUMBER: LazyLock<Regex> = LazyLock::new(|| regex(r"(?<![A-Za-z0-9_])\+?[0-9][0-9 .-]*[0-9](?![A-Za-z0-9_])"));
static STAND_IN: LazyLock<Regex> = LazyLock::new(|| regex(r"^masked_[0-9]+$"));
static RESTORE_WORD: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)\bmasked_([0-9]+)"));
static RESTORE_NUMBER: LazyLock<Regex> = LazyLock::new(|| regex(r"(?<![0-9])9[0-9]{5}(?![0-9])"));

/// Failing closed: text that could not be checked is never sent.
fn replace(re: &Regex, text: &str, with: impl FnMut(&Captures<str>) -> String) -> Result<String, AppError> {
    re.try_replacen(text, 0, with)
        .map(|out| out.into_owned())
        .map_err(|_| AppError::invalid("Could not mask this text. Shorten it, or turn off value masking."))
}

fn id(list: &mut Vec<String>, value: &str) -> usize {
    list.iter().position(|v| v == value).unwrap_or_else(|| {
        list.push(value.to_owned());
        list.len() - 1
    })
}

fn word(originals: &mut Vec<String>, value: &str) -> String {
    format!("masked_{}", id(originals, value) + 1)
}

fn number(numbers: &mut Vec<String>, value: &str) -> String {
    (NUMBER_BASE + id(numbers, value) + 1).to_string()
}

fn harmless(value: &str) -> bool {
    HARMLESS.is_match(value).unwrap_or(false)
}

/// One instance per request, so the same value gets the same stand-in everywhere.
pub struct Masker<'a> {
    engine: Engine,
    known: &'a HashSet<String>,
    originals: Vec<String>,
    numbers: Vec<String>,
}

impl<'a> Masker<'a> {
    pub fn new(engine: Engine, known: &'a HashSet<String>) -> Self {
        Self { engine, known, originals: Vec::new(), numbers: Vec::new() }
    }

    pub fn sql(&mut self, text: &str) -> Result<String, AppError> {
        let re = if self.engine == Engine::Postgres { &*POSTGRES } else { &*MYSQL };
        let Self { originals, numbers, .. } = self;
        replace(re, text, |caps| {
            let token = &caps[0];
            // A quoted literal keeps its quotes; only what is between them is swapped.
            let mut literal = |open: &str, close: &str| {
                let closed = token.len() >= open.len() + close.len() && token.ends_with(close);
                let inner = &token[open.len()..token.len() - if closed { close.len() } else { 0 }];
                if harmless(inner) {
                    token.to_owned()
                } else {
                    format!("{open}{}{}", word(originals, inner), if closed { close } else { "" })
                }
            };
            if caps.name("comment").is_some() {
                return if token.starts_with("/*") {
                    literal("/*", "*/")
                } else {
                    literal(if token.starts_with('#') { "#" } else { "--" }, "")
                };
            }
            // Group "dollar" exists only for PostgreSQL.
            if token.starts_with('$') && token[1..].contains('$') {
                let tag = &token[..token[1..].find('$').unwrap_or(0) + 2];
                return literal(tag, tag);
            }
            if caps.name("string").is_some() {
                return literal(&token[..1], &token[..1]);
            }
            if (token.starts_with("e'") || token.starts_with("E'")) && caps.name("word").is_none() {
                return literal(&token[..2], "'");
            }
            if caps.name("number").is_some() && token.chars().filter(char::is_ascii_digit).count() >= MIN_DIGITS {
                return number(numbers, token);
            }
            token.to_owned()
        })
    }

    /// Free text (a question, an error message): emails, quoted values and long numbers.
    pub fn prose(&mut self, text: &str) -> Result<String, AppError> {
        // Values already seen in the SQL, wherever the text repeats them.
        let mut out = text.to_owned();
        for (i, value) in self.originals.iter().enumerate() {
            if value.chars().count() >= 3 {
                out = out.replace(value.as_str(), &format!("masked_{}", i + 1));
            }
        }
        let Self { originals, numbers, known, .. } = self;
        // Stand-ins can end up inside SQL, so quotes are doubled here.
        out = replace(&EMAIL, &out, |c| word(originals, &c[0].replace('\'', "''")))?;
        out = replace(&QUOTED, &out, |c| {
            let (quote, value) = (&c[1], &c[2]);
            if STAND_IN.is_match(value).unwrap_or(false) || known.contains(&value.to_lowercase()) || harmless(value) {
                c[0].to_owned()
            } else {
                format!("{quote}{}{quote}", word(originals, &value.replace('\'', "''")))
            }
        })?;
        replace(&LONG_NUMBER, &out, |c| {
            let run = &c[0];
            if run.chars().filter(char::is_ascii_digit).count() >= 6 { number(numbers, run) } else { run.to_owned() }
        })
    }

    pub fn restore(&self, text: &str) -> Result<String, AppError> {
        let out = replace(&RESTORE_WORD, text, |c| {
            let n: usize = c[1].parse().unwrap_or_default();
            n.checked_sub(1).and_then(|i| self.originals.get(i)).cloned().unwrap_or_else(|| c[0].to_owned())
        })?;
        replace(&RESTORE_NUMBER, &out, |c| {
            let n: usize = c[0].parse().unwrap_or_default();
            n.checked_sub(NUMBER_BASE + 1).and_then(|i| self.numbers.get(i)).cloned().unwrap_or_else(|| c[0].to_owned())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_values_and_brings_them_back() {
        let known = HashSet::from(["users".to_owned()]);
        let mut masker = Masker::new(Engine::Postgres, &known);
        let sql = "SELECT * FROM users WHERE email = 'jane@x.io' AND id = 12345 AND n = 7 -- ask Budi\n\
                   AND d > now() - interval '7 days' AND note = $q$secret$q$ AND e = E'a\\'b'";
        let out = masker.sql(sql).unwrap();
        for hidden in ["jane", "12345", "Budi", "secret", "a\\'b"] {
            assert!(!out.contains(hidden), "{hidden} in {out}");
        }
        assert!(out.contains("n = 7") && out.contains("interval '7 days'") && out.contains("$q$masked_"));
        assert_eq!(masker.restore(&out).unwrap(), sql);
        assert_eq!(masker.prose("why is jane@x.io missing?").unwrap(), "why is masked_1 missing?");
    }

    #[test]
    fn masks_questions_but_keeps_table_names() {
        let known = HashSet::from(["users".to_owned()]);
        let mut masker = Masker::new(Engine::Mysql, &known);
        let out = masker.prose("rows of 'users' named \"Siti\" with phone 0812 3456 789").unwrap();
        assert!(out.contains("'users'") && !out.contains("Siti") && !out.contains("3456"), "{out}");
        assert!(!masker.sql("select \"Siti\", `col` # Andi").unwrap().contains("Andi"));
    }

    #[test]
    fn long_and_unfinished_literals_do_not_leak() {
        let known = HashSet::new();
        for engine in [Engine::Postgres, Engine::Mysql] {
            let mut masker = Masker::new(engine, &known);
            let long = format!("select '{}'", "ab''".repeat(12_000));
            assert!(!masker.sql(&long).unwrap().contains("ab"));
            assert!(!masker.sql("select 'half typed").unwrap().contains("half"));
        }
    }
}
