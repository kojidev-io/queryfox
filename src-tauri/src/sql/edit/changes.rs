//! Saving grid edits.

use super::{Builder, Change, Column, Planned, Record, refuse};
use crate::{error::AppError, store::Engine};

const MAX_CHANGES: usize = 200;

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
                Engine::Postgres | Engine::Sqlite => format!("INSERT INTO {target} DEFAULT VALUES"),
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
