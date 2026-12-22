//! SQL for browsing a table and saving grid edits. Names are checked against the table's real columns
//! and quoted. For PostgreSQL values become escaped literals; for MySQL they are bound parameters.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::{
    db::{quote_mysql, quote_pg},
    error::AppError,
    sql::literal,
    store::Engine,
};

pub const MAX_CHANGES: usize = 200;
const MAX_FILTERS: usize = 10;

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
            Engine::Postgres => quote_pg(name),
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
            Engine::Mysql => {
                self.params.push(value.to_owned());
                "?".into()
            }
        }
    }

    fn value(&mut self, column: &Column, value: &Value) -> Result<String, AppError> {
        let mysql = self.engine == Engine::Mysql;
        Ok(match value {
            Value::Null => "NULL".into(),
            Value::Bool(b) if mysql => u8::from(*b).to_string(),
            Value::Bool(b) => self.text(if *b { "true" } else { "false" }),
            Value::Number(n) if mysql => n.to_string(),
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

pub struct Browse<'a> {
    pub filters: &'a [Filter],
    pub sort: Option<&'a str>,
    pub descending: bool,
    pub limit: usize,
    pub offset: usize,
}

/// The WHERE clause of the grid's filters, with a leading space; empty without filters.
fn where_clause(b: &mut Builder, filters: &[Filter]) -> Result<String, AppError> {
    if filters.len() > MAX_FILTERS {
        return Err(refuse("Too many filters."));
    }
    let engine = b.engine;
    let mut conditions = Vec::new();
    for filter in filters {
        let (column, name) = b.column(&filter.column)?;
        let compare = match filter.op {
            Op::IsNull => {
                conditions.push(format!("{name} IS NULL"));
                continue;
            }
            Op::NotNull => {
                conditions.push(format!("{name} IS NOT NULL"));
                continue;
            }
            Op::Contains | Op::Starts => {
                let escaped = filter.value.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
                let start = if filter.op == Op::Contains { "%" } else { "" };
                let pattern = b.text(&format!("{start}{escaped}%"));
                conditions.push(match engine {
                    Engine::Postgres => format!("CAST({name} AS text) ILIKE {pattern}"),
                    Engine::Mysql => format!("CAST({name} AS CHAR) LIKE {pattern}"),
                });
                continue;
            }
            Op::Eq => "=",
            Op::Ne => "<>",
            Op::Lt => "<",
            Op::Lte => "<=",
            Op::Gt => ">",
            Op::Gte => ">=",
        };
        let value = b.value(column, &Value::String(filter.value.clone()))?;
        conditions.push(format!("{name} {compare} {value}"));
    }
    Ok(if conditions.is_empty() { String::new() } else { format!(" WHERE {}", conditions.join(" AND ")) })
}

/// How many rows of a table pass the filters.
pub fn plan_count(engine: Engine, schema: &str, table: &str, columns: &[Column], filters: &[Filter]) -> Result<Planned, AppError> {
    let mut b = Builder { engine, columns, params: Vec::new() };
    let mut sql = format!("SELECT COUNT(*) FROM {}", b.table(schema, table)?);
    sql.push_str(&where_clause(&mut b, filters)?);
    Ok(Planned { sql, params: b.params })
}

/// One page of a table, plus one extra row to know whether there are more. The primary key is always
/// the last sort key so pages stay stable.
pub fn plan_browse(engine: Engine, schema: &str, table: &str, columns: &[Column], request: &Browse) -> Result<Planned, AppError> {
    let mut b = Builder { engine, columns, params: Vec::new() };
    let mut sql = format!("SELECT * FROM {}", b.table(schema, table)?);
    sql.push_str(&where_clause(&mut b, request.filters)?);

    let mut order = Vec::new();
    if let Some(sort) = request.sort {
        order.push(format!("{} {}", b.column(sort)?.1, if request.descending { "DESC" } else { "ASC" }));
    }
    for key in columns.iter().filter(|c| c.primary_key && Some(c.name.as_str()) != request.sort) {
        order.push(b.quote(&key.name)?);
    }
    if !order.is_empty() {
        sql.push_str(&format!(" ORDER BY {}", order.join(", ")));
    }
    sql.push_str(&format!(" LIMIT {} OFFSET {}", request.limit + 1, request.offset));
    Ok(Planned { sql, params: b.params })
}

/// Grid edits as statements. Updates and deletes address a row by its full primary key, and each
/// statement must touch exactly one row.
pub fn plan_changes(engine: Engine, schema: &str, table: &str, columns: &[Column], changes: &[Change]) -> Result<Vec<Planned>, AppError> {
    if changes.is_empty() || changes.len() > MAX_CHANGES {
        return Err(refuse(format!("Save between 1 and {MAX_CHANGES} changes at a time.")));
    }
    let primary: Vec<&Column> = columns.iter().filter(|c| c.primary_key).collect();
    let mut out = Vec::new();
    for change in changes {
        let mut b = Builder { engine, columns, params: Vec::new() };
        let target = b.table(schema, table)?;
        let key_condition = |b: &mut Builder, key: &Record| -> Result<String, AppError> {
            if primary.is_empty() {
                return Err(refuse("This table has no primary key, so its rows cannot be edited safely."));
            }
            if key.len() != primary.len() || !primary.iter().all(|c| key.contains_key(&c.name)) {
                return Err(refuse("A row must be identified by exactly its primary key."));
            }
            let mut parts = Vec::new();
            for column in &primary {
                let value = &key[&column.name];
                if value.is_null() {
                    return Err(refuse("A primary key value cannot be NULL."));
                }
                parts.push(format!("{} = {}", b.quote(&column.name)?, b.value(column, value)?));
            }
            Ok(parts.join(" AND "))
        };
        let sql = match change {
            Change::Insert { values } if values.is_empty() => match engine {
                Engine::Postgres => format!("INSERT INTO {target} DEFAULT VALUES"),
                Engine::Mysql => format!("INSERT INTO {target} () VALUES ()"),
            },
            Change::Insert { values } => {
                let (mut names, mut marks) = (Vec::new(), Vec::new());
                for (name, value) in values {
                    let (column, quoted) = b.column(name)?;
                    names.push(quoted);
                    marks.push(b.value(column, value)?);
                }
                format!("INSERT INTO {target} ({}) VALUES ({})", names.join(", "), marks.join(", "))
            }
            Change::Update { key, set } => {
                if set.is_empty() {
                    return Err(refuse("Nothing to update."));
                }
                let mut assignments = Vec::new();
                for (name, value) in set {
                    let (column, quoted) = b.column(name)?;
                    assignments.push(format!("{quoted} = {}", b.value(column, value)?));
                }
                let condition = key_condition(&mut b, key)?;
                format!("UPDATE {target} SET {} WHERE {condition}", assignments.join(", "))
            }
            Change::Delete { key } => {
                let condition = key_condition(&mut b, key)?;
                format!("DELETE FROM {target} WHERE {condition}")
            }
        };
        out.push(Planned { sql, params: b.params });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use Engine::{Mysql as MY, Postgres as PG};

    fn columns(spec: &[(&str, &str, bool)]) -> Vec<Column> {
        spec.iter().map(|(n, k, p)| Column { name: n.to_string(), kind: k.to_string(), primary_key: *p }).collect()
    }

    fn usual() -> Vec<Column> {
        columns(&[("id", "bigint", true), ("name", "varchar(20)", false), ("note", "text", false)])
    }

    fn changes(value: serde_json::Value) -> Vec<Change> {
        serde_json::from_value(value).unwrap()
    }

    fn browse<'a>(filters: &'a [Filter], sort: Option<&'a str>) -> Browse<'a> {
        Browse { filters, sort, descending: true, limit: 100, offset: 0 }
    }

    #[test]
    fn filter_values_cannot_leave_their_place() {
        let filters = [Filter { column: "name".into(), op: Op::Eq, value: "x'; DROP TABLE t; --".into() }];
        let pg = plan_browse(PG, "s", "t", &usual(), &browse(&filters, None)).unwrap();
        assert_eq!(pg.sql, r#"SELECT * FROM "s"."t" WHERE "name" = 'x''; DROP TABLE t; --' ORDER BY "id" LIMIT 101 OFFSET 0"#);
        let my = plan_browse(MY, "s", "t", &usual(), &browse(&filters, None)).unwrap();
        assert!(!my.sql.contains("DROP"));
        assert_eq!(my.params, ["x'; DROP TABLE t; --"]);
    }

    #[test]
    fn escapes_like_wildcards_and_sorts_by_the_key_last() {
        let filters = [Filter { column: "name".into(), op: Op::Contains, value: "50%_".into() }];
        let out = plan_browse(MY, "s", "t", &usual(), &browse(&filters, Some("name"))).unwrap();
        assert_eq!(out.params, ["%50\\%\\_%"]);
        assert!(out.sql.contains("ORDER BY `name` DESC, `id` LIMIT"));
        assert!(plan_browse(PG, "s", "t", &usual(), &browse(&[], Some("nope"))).is_err());
    }

    #[test]
    fn counts_with_the_same_filters_as_the_page() {
        let filters = [Filter { column: "name".into(), op: Op::Eq, value: "a".into() }];
        let pg = plan_count(PG, "s", "t", &usual(), &filters).unwrap();
        assert_eq!(pg.sql, r#"SELECT COUNT(*) FROM "s"."t" WHERE "name" = 'a'"#);
        let my = plan_count(MY, "s", "t", &usual(), &[]).unwrap();
        assert_eq!(my.sql, "SELECT COUNT(*) FROM `s`.`t`");
    }

    #[test]
    fn large_mysql_keys_stay_numbers() {
        let out = plan_changes(MY, "s", "t", &usual(), &changes(json!([{ "op": "delete", "key": { "id": "9007199254740993" } }]))).unwrap();
        assert_eq!(out[0].sql, "DELETE FROM `s`.`t` WHERE `id` = 9007199254740993");
        let odd = plan_changes(MY, "s", "t", &usual(), &changes(json!([{ "op": "delete", "key": { "id": "1 OR 1=1" } }]))).unwrap();
        assert_eq!(odd[0].sql, "DELETE FROM `s`.`t` WHERE `id` = ?");
    }

    #[test]
    fn builds_updates_and_inserts() {
        let out = plan_changes(
            PG,
            "s",
            "t",
            &usual(),
            &changes(json!([
                { "op": "update", "key": { "id": 7 }, "set": { "name": "Budi", "note": null } },
                { "op": "insert", "values": {} },
            ])),
        )
        .unwrap();
        assert_eq!(out[0].sql, r#"UPDATE "s"."t" SET "name" = 'Budi', "note" = NULL WHERE "id" = '7'"#);
        assert_eq!(out[1].sql, r#"INSERT INTO "s"."t" DEFAULT VALUES"#);
    }

    #[test]
    fn rejects_unsafe_changes() {
        for change in [
            json!({ "op": "update", "key": { "id": 1 }, "set": { "nope": 1 } }),
            json!({ "op": "insert", "values": { "id\" ; --": 1 } }),
            json!({ "op": "delete", "key": {} }),
            json!({ "op": "delete", "key": { "id": 1, "name": "x" } }),
            json!({ "op": "delete", "key": { "id": null } }),
            json!({ "op": "update", "key": { "id": 1 }, "set": {} }),
        ] {
            assert!(plan_changes(PG, "s", "t", &usual(), &changes(json!([change]))).is_err(), "{change}");
        }
        let keyless = columns(&[("name", "text", false)]);
        assert!(plan_changes(PG, "s", "t", &keyless, &changes(json!([{ "op": "delete", "key": { "name": "x" } }]))).is_err());
        assert!(plan_changes(PG, "s", "t", &keyless, &changes(json!([{ "op": "insert", "values": { "name": "x" } }]))).is_ok());
    }
}
