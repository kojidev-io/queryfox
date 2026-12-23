//! SQL for browsing a table and saving grid edits. Names are checked against the table's real columns
//! and quoted. For PostgreSQL values become escaped literals; for MySQL they are bound parameters.

mod browse;
mod changes;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::{
    db::{quote_mysql, quote_pg},
    error::AppError,
    sql::literal,
    store::Engine,
};

pub use browse::{Browse, plan_browse, plan_count};
pub use changes::plan_changes;

#[derive(Debug)]
pub struct Column {
    pub name: String,
    pub kind: String,
    pub primary_key: bool,
}

/// One statement and, for MySQL, the values of its "?" markers.
#[derive(Debug, PartialEq)]
pub struct Planned {
    pub sql: String,
    pub params: Vec<String>,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Op {
    Eq,
    Ne,
    Lt,
    Lte,
    Gt,
    Gte,
    Contains,
    Starts,
    IsNull,
    NotNull,
}

#[derive(Deserialize)]
pub struct Filter {
    pub column: String,
    pub op: Op,
    #[serde(default)]
    pub value: String,
}

pub type Record = BTreeMap<String, Value>;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Change {
    Insert { values: Record },
    Update { key: Record, set: Record },
    Delete { key: Record },
}

fn refuse(message: impl Into<String>) -> AppError {
    let message = message.into();
    AppError::new(400, "query_error", message).with("kind", "failed".into())
}

struct Builder<'a> {
    engine: Engine,
    columns: &'a [Column],
    params: Vec<String>,
}

impl<'a> Builder<'a> {
    fn quote(&self, name: &str) -> Result<String, AppError> {
        if name.is_empty() || name.contains('\0') {
            return Err(refuse("Invalid identifier."));
        }
        Ok(match self.engine {
            Engine::Postgres | Engine::Sqlite => quote_pg(name),
            Engine::Mysql => quote_mysql(name),
        })
    }

    fn column(&self, name: &str) -> Result<(&'a Column, String), AppError> {
        let column = self.columns.iter().find(|c| c.name == name).ok_or_else(|| refuse(format!("Unknown column “{name}”.")))?;
        Ok((column, self.quote(name)?))
    }

    fn table(&self, schema: &str, table: &str) -> Result<String, AppError> {
        Ok(format!("{}.{}", self.quote(schema)?, self.quote(table)?))
    }

    fn text(&mut self, value: &str) -> String {
        match self.engine {
            Engine::Postgres => literal(Some(value), Engine::Postgres, ""),
            Engine::Mysql | Engine::Sqlite => {
                self.params.push(value.to_owned());
                "?".into()
            }
        }
    }

    fn value(&mut self, column: &Column, value: &Value) -> Result<String, AppError> {
        let mysql = self.engine == Engine::Mysql;
        // PostgreSQL takes everything as an untyped literal; the others take numbers as numbers.
        let inline = self.engine != Engine::Postgres;
        Ok(match value {
            Value::Null => "NULL".into(),
            Value::Bool(b) if inline => u8::from(*b).to_string(),
            Value::Bool(b) => self.text(if *b { "true" } else { "false" }),
            Value::Number(n) if inline => n.to_string(),
            Value::Number(n) => self.text(&n.to_string()),
            // MySQL compares a number column with text as floating point, which can match the wrong
            // row for large keys. A well-formed number therefore goes in as a number.
            Value::String(s) if mysql && is_numeric_type(&column.kind) && is_number(s) => s.clone(),
            Value::String(s) => self.text(s),
            _ => return Err(refuse("Unsupported value.")),
        })
    }
}

fn is_numeric_type(kind: &str) -> bool {
    let base = kind.split(['(', ' ']).next().unwrap_or_default();
    ["tinyint", "smallint", "mediumint", "int", "bigint", "decimal", "numeric"].contains(&base)
}

fn is_number(s: &str) -> bool {
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    let unsigned = s.strip_prefix('-').unwrap_or(s);
    match unsigned.split_once('.') {
        Some((whole, fraction)) => digits(whole) && digits(fraction),
        None => digits(unsigned),
    }
}
