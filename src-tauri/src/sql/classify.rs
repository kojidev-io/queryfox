//! What a statement may change.

use super::lexer::plain_skeleton;
use crate::store::Engine;

#[derive(Debug, Clone, PartialEq)]
pub struct Statement {
    /// First keyword in upper case ("" if none).
    pub keyword: String,
    /// Looks like it cannot change data. Anything unrecognised counts as NOT read-only.
    pub read_only: bool,
    /// DROP/TRUNCATE/ALTER/GRANT/REVOKE, or DELETE/UPDATE without WHERE.
    pub high_risk: bool,
}

fn has_executable_comment(sql: &str, engine: Engine) -> bool {
    engine == Engine::Mysql && (sql.contains("/*!") || sql.contains("/*M!"))
}

pub fn classify(sql: &str, engine: Engine) -> Statement {
    let run = classify_skeleton(&plain_skeleton(sql, engine, true, false));
    if !has_executable_comment(sql, engine) {
        return run;
    }
    // Whether an executable comment runs depends on the server, so both readings must be safe.
    let skip = classify_skeleton(&plain_skeleton(sql, engine, false, false));
    Statement {
        keyword: if run.read_only { skip.keyword } else { run.keyword },
        read_only: run.read_only && skip.read_only,
        high_risk: run.high_risk || skip.high_risk,
    }
}

fn classify_skeleton(sk: &str) -> Statement {
    let words: Vec<String> =
        sk.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).filter(|w| !w.is_empty()).map(str::to_ascii_uppercase).collect();
    let keyword: String = sk
        .trim_start_matches(|c: char| c.is_whitespace() || c == '(')
        .chars()
        .take_while(char::is_ascii_alphabetic)
        .collect::<String>()
        .to_ascii_uppercase();
    let has = |word: &str| words.iter().any(|w| w == word);
    // Words separated only by white space, so "for, update" does not count.
    let spaced = format!(" {} ", sk.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_uppercase());
    let phrase = |p: &str| {
        spaced.match_indices(p).any(|(i, _)| {
            let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
            !word(spaced[..i].chars().next_back()) && !word(spaced[i + p.len()..].chars().next())
        })
    };

    let mut read_only = ["SELECT", "SHOW", "DESCRIBE", "DESC", "VALUES", "TABLE", "EXPLAIN", "WITH"].contains(&keyword.as_str());
    if read_only {
        if keyword == "WITH" && ["INSERT", "UPDATE", "DELETE", "MERGE", "REPLACE"].iter().any(|w| has(w)) {
            read_only = false; // writable CTE
        }
        if keyword == "EXPLAIN" && (has("ANALYZE") || has("ANALYSE")) {
            read_only = false; // EXPLAIN ANALYZE executes the statement
        }
        if keyword == "SELECT" && has("INTO") {
            read_only = false; // SELECT INTO / INTO OUTFILE
        }
        if ["FOR UPDATE", "FOR NO KEY UPDATE", "FOR SHARE", "FOR KEY SHARE", "LOCK IN SHARE MODE"].iter().any(|p| phrase(p)) {
            read_only = false; // locking reads
        }
    }
    let high_risk = ["DROP", "TRUNCATE", "ALTER", "GRANT", "REVOKE"].contains(&keyword.as_str())
        || (matches!(keyword.as_str(), "DELETE" | "UPDATE") && !has("WHERE"));
    Statement { keyword, read_only, high_risk }
}

/// True when something other than white space, comments or more semicolons follows a semicolon.
pub fn has_second_statement(sql: &str, engine: Engine) -> bool {
    let readings: &[bool] = if has_executable_comment(sql, engine) { &[true, false] } else { &[true] };
    readings.iter().any(|&run| {
        let sk = plain_skeleton(sql, engine, run, false);
        sk.split_once(';').is_some_and(|(_, rest)| rest.chars().any(|c| !c.is_whitespace() && c != ';'))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use Engine::{Mysql as MY, Postgres as PG};

    fn read_only(sql: &str, engine: Engine) -> bool {
        classify(sql, engine).read_only
    }

    #[test]
    fn read_only_statements() {
        for sql in [
            "SELECT 1",
            "  select * from t where a = 1;",
            "(SELECT 1) UNION (SELECT 2)",
            "-- comment\nSELECT 1",
            "/* c */ SELECT 1",
            "WITH x AS (SELECT 1) SELECT * FROM x",
            "SHOW TABLES",
            "DESCRIBE t",
            "EXPLAIN SELECT 1",
            "VALUES (1),(2)",
            "SELECT 'DELETE FROM t'",
            "SELECT \"update\" FROM t",
            "SELECT 1 -- DROP TABLE t",
            "SELECT $$DELETE FROM x$$",
        ] {
            assert!(read_only(sql, PG), "{sql}");
        }
    }

    #[test]
    fn anything_that_can_write() {
        for sql in [
            "INSERT INTO t VALUES (1)",
            "UPDATE t SET a = 1",
            "DELETE FROM t",
            "DROP TABLE t",
            "TRUNCATE t",
            "CREATE TABLE x (a int)",
            "SET default_transaction_read_only = off",
            "BEGIN READ WRITE",
            "COMMIT",
            "CALL do_it()",
            "COPY t FROM PROGRAM 'x'",
            "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d",
            "EXPLAIN ANALYZE DELETE FROM t",
            "EXPLAIN (ANALYZE) SELECT 1",
            "SELECT * INTO newtable FROM t",
            "SELECT * FROM t FOR UPDATE",
            "",
            "   ",
            "/* only a comment */",
            "/* a /* nested */ DELETE FROM t */ DELETE FROM t",
            "/* SELECT 1 */ DELETE FROM t",
            "-- SELECT 1\nDELETE FROM t",
        ] {
            assert!(!read_only(sql, PG), "{sql}");
        }
    }

    #[test]
    fn mysql_rules() {
        assert!(!read_only("/*!50000 DELETE FROM t */", MY));
        assert_eq!(classify("/*! DROP TABLE t */", MY).keyword, "DROP");
        assert!(read_only("# hi\nSELECT 1", MY));
        assert!(read_only("SELECT 'it\\'s DELETE FROM t'", MY));
        assert!(!read_only("SELECT 1 INTO OUTFILE '/tmp/x'", MY));
        assert!(!read_only("SELECT * FROM t LOCK IN SHARE MODE", MY));
        assert!(!read_only("/* a /* b */ DELETE FROM t", MY));
        assert!(read_only("/* a /* b */ SELECT 1", MY));
    }

    #[test]
    fn postgres_quoting() {
        assert!(plain_skeleton("SELECT '\\' ; DELETE FROM t --'", PG, true, false).contains("DELETE"));
        assert!(!plain_skeleton("SELECT E'\\' ; DELETE FROM t --'", PG, true, false).contains("DELETE"));
        assert!(!plain_skeleton("SELECT $a$ DELETE FROM t $a$", PG, true, false).contains("DELETE"));
        assert!(plain_skeleton("SELECT a$b$ DELETE FROM t", PG, true, false).contains("DELETE"));
        assert!(read_only("SELECT 'abc", PG));
    }

    #[test]
    fn risk() {
        for (sql, high) in [
            ("DROP TABLE t", true),
            ("TRUNCATE t", true),
            ("ALTER TABLE t ADD c int", true),
            ("GRANT ALL ON t TO u", true),
            ("DELETE FROM t", true),
            ("UPDATE t SET a = 1", true),
            ("DELETE FROM t WHERE id = 1", false),
            ("UPDATE t SET a = 1 WHERE id = 1", false),
            ("DELETE FROM t -- WHERE x", true),
            ("INSERT INTO t VALUES (1)", false),
        ] {
            assert_eq!(classify(sql, PG).high_risk, high, "{sql}");
        }
    }

    #[test]
    fn second_statements_are_seen() {
        for sql in ["SELECT 1; DROP TABLE t", "SELECT 1;;DELETE FROM t", "COMMIT; DROP TABLE t"] {
            assert!(has_second_statement(sql, MY), "{sql}");
        }
        assert!(has_second_statement("SELECT 1 /*! ; DROP TABLE t */", MY));
        for sql in ["SELECT 1", "SELECT 1;", "SELECT 1; -- done", "SELECT ';DROP TABLE t'", "SELECT 1 /* ; x */;;  "] {
            assert!(!has_second_statement(sql, MY), "{sql}");
        }
    }
}
