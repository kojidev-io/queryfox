//! What is in a SQLite file. It has one schema, "main".

use rusqlite::{Params, Row};
use serde_json::{Value, json};

use super::MAX_COMPLETION_COLUMNS;
use crate::{
    db::{Conn, Session, sqlite_error},
    error::AppError,
};

pub const SCHEMA: &str = "main";

/// Names SQLite keeps for itself start like this.
const OWN: &str = "name NOT LIKE 'sqlite\\_%' ESCAPE '\\'";

fn rows<T>(session: &Session, sql: &str, params: impl Params, map: impl Fn(&Row<'_>) -> rusqlite::Result<T>) -> Result<Vec<T>, AppError> {
    let Conn::Sqlite { conn, .. } = &session.conn else { return Err(AppError::invalid("Wrong session.")) };
    let conn = conn.lock().unwrap_or_else(|e| e.into_inner());
    let mut statement = conn.prepare(sql).map_err(sqlite_error)?;
    let found = statement.query_map(params, |row| map(row)).map_err(sqlite_error)?;
    found.collect::<rusqlite::Result<Vec<T>>>().map_err(sqlite_error)
}

struct Column {
    name: String,
    kind: String,
    nullable: bool,
    default: Option<String>,
    /// Position in the primary key, 0 when not part of it.
    key: i64,
}

fn columns(session: &Session, table: &str) -> Result<Vec<Column>, AppError> {
    // hidden = 1 marks the internal columns of virtual tables.
    let sql = "SELECT name, type, \"notnull\", dflt_value, pk FROM pragma_table_xinfo(?1) WHERE hidden <> 1 ORDER BY cid";
    rows(session, sql, [table], |r| {
        Ok(Column { name: r.get(0)?, kind: r.get(1)?, nullable: r.get::<_, i64>(2)? == 0, default: r.get(3)?, key: r.get(4)? })
    })
}

fn primary_key(session: &Session, table: &str) -> Result<Vec<String>, AppError> {
    let mut key: Vec<Column> = columns(session, table)?.into_iter().filter(|c| c.key > 0).collect();
    key.sort_by_key(|c| c.key);
    Ok(key.into_iter().map(|c| c.name).collect())
}

struct ForeignKey {
    columns: Vec<String>,
    table: String,
    ref_columns: Vec<String>,
}

fn foreign_keys(session: &Session, table: &str) -> Result<Vec<ForeignKey>, AppError> {
    let sql = "SELECT id, \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?1) ORDER BY id, seq";
    let parts = rows(session, sql, [table], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?))
    })?;
    let mut keys: Vec<(i64, ForeignKey)> = Vec::new();
    for (id, target, from, to) in parts {
        if keys.last().is_none_or(|(last, _)| *last != id) {
            keys.push((id, ForeignKey { columns: Vec::new(), table: target, ref_columns: Vec::new() }));
        }
        if let Some((_, key)) = keys.last_mut() {
            key.columns.push(from);
            key.ref_columns.extend(to);
        }
    }
    let mut keys: Vec<ForeignKey> = keys.into_iter().map(|(_, k)| k).collect();
    // "REFERENCES other" without columns means the other table's primary key.
    for key in &mut keys {
        if key.ref_columns.is_empty() {
            key.ref_columns = primary_key(session, &key.table)?;
        }
    }
    Ok(keys)
}

fn table_names(session: &Session, types: &str) -> Result<Vec<(String, String)>, AppError> {
    let sql = format!("SELECT name, type FROM sqlite_schema WHERE type IN ({types}) AND {OWN} ORDER BY name");
    rows(session, &sql, [], |r| Ok((r.get(0)?, r.get(1)?)))
}

pub fn schemas() -> Vec<String> {
    vec![SCHEMA.to_owned()]
}

pub fn tables(session: &Session) -> Result<Vec<Value>, AppError> {
    let all = table_names(session, "'table','view'")?;
    Ok(all.into_iter().map(|(name, kind)| json!({ "name": name, "kind": kind, "estimatedRows": null })).collect())
}

pub fn describe_table(session: &Session, table: &str) -> Result<Value, AppError> {
    let columns: Vec<Value> = columns(session, table)?
        .into_iter()
        .map(|c| json!({ "name": c.name, "type": c.kind, "nullable": c.nullable, "default": c.default, "primaryKey": c.key > 0 }))
        .collect();
    let sql = "SELECT name, \"unique\" FROM pragma_index_list(?1) ORDER BY name";
    let mut indexes = Vec::new();
    for (name, unique) in rows(session, sql, [table], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))? {
        let sql = "SELECT COALESCE(name, '(expression)') FROM pragma_index_info(?1) ORDER BY seqno";
        let parts: Vec<String> = rows(session, sql, [&name], |r| r.get(0))?;
        indexes.push(json!({ "name": name, "unique": unique, "columns": parts, "definition": null }));
    }
    Ok(json!({ "columns": columns, "indexes": indexes }))
}

pub fn describe_objects(session: &Session, table: &str) -> Result<Value, AppError> {
    let mut constraints = Vec::new();
    let key = primary_key(session, table)?;
    if !key.is_empty() {
        constraints.push(json!({ "name": "primary key", "type": "primary key", "columns": key, "definition": null }));
    }
    for fk in foreign_keys(session, table)? {
        constraints.push(json!({
            "name": format!("fk_{}", fk.columns.join("_")),
            "type": "foreign key",
            "columns": fk.columns,
            "definition": format!("REFERENCES {} ({})", fk.table, fk.ref_columns.join(", ")),
            "references": { "schema": SCHEMA, "table": fk.table, "columns": fk.ref_columns },
        }));
    }
    let sql = "SELECT name, COALESCE(sql, '') FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = ?1 ORDER BY name";
    let triggers: Vec<Value> = rows(session, sql, [table], |r| {
        // The timing and event are only written in the statement, which is shown as it is.
        Ok(json!({ "name": r.get::<_, String>(0)?, "timing": "", "event": "", "definition": r.get::<_, String>(1)? }))
    })?;
    Ok(json!({ "constraints": constraints, "triggers": triggers }))
}

/// Indexes and triggers; SQLite has no stored routines.
pub fn routines(session: &Session) -> Result<Vec<Value>, AppError> {
    let sql = format!("SELECT type, name, tbl_name FROM sqlite_schema WHERE type IN ('index','trigger') AND {OWN} ORDER BY type, name");
    rows(session, &sql, [], |r| {
        Ok(json!({ "name": r.get::<_, String>(1)?, "kind": r.get::<_, String>(0)?, "args": r.get::<_, String>(2)?, "returns": null }))
    })
}

pub fn table_ddl(session: &Session, table: &str) -> Result<Option<String>, AppError> {
    let sql = "SELECT sql FROM sqlite_schema WHERE name = ?1 AND type IN ('table','view') AND sql IS NOT NULL";
    let Some(mut ddl) = rows(session, sql, [table], |r| r.get::<_, String>(0))?.pop() else { return Ok(None) };
    ddl.push(';');
    let sql = "SELECT sql FROM sqlite_schema WHERE tbl_name = ?1 AND type = 'index' AND sql IS NOT NULL ORDER BY name";
    for index in rows(session, sql, [table], |r| r.get::<_, String>(0))? {
        ddl.push_str(&format!("\n\n{index};"));
    }
    Ok(Some(ddl))
}

pub fn definition(session: &Session, name: &str, kind: &str) -> Result<Option<String>, AppError> {
    let sql = "SELECT sql FROM sqlite_schema WHERE name = ?1 AND type = ?2 AND sql IS NOT NULL";
    Ok(rows(session, sql, [name, kind], |r| r.get::<_, String>(0))?.pop().map(|s| format!("{s};")))
}

pub fn completion(session: &Session) -> Result<Value, AppError> {
    let mut all = Vec::new();
    let mut keys = Vec::new();
    for (table, kind) in table_names(session, "'table','view'")? {
        if all.len() as i64 >= MAX_COMPLETION_COLUMNS {
            break;
        }
        // A view over a dropped table cannot be described; the others still can.
        for column in columns(session, &table).unwrap_or_default() {
            all.push(json!({ "schema": SCHEMA, "table": table, "column": column.name }));
        }
        if kind == "table" {
            for fk in foreign_keys(session, &table)? {
                keys.push(json!({ "schema": SCHEMA, "table": table, "columns": fk.columns, "refSchema": SCHEMA, "refTable": fk.table, "refColumns": fk.ref_columns }));
            }
        }
    }
    Ok(json!({ "columns": all, "foreignKeys": keys }))
}

pub fn schema_model(session: &Session) -> Result<Value, AppError> {
    let mut tables = Vec::new();
    let mut keys = Vec::new();
    let mut count = 0;
    for (table, _) in table_names(session, "'table'")? {
        let columns: Vec<Value> =
            columns(session, &table)?.into_iter().map(|c| json!({ "name": c.name, "type": c.kind, "primaryKey": c.key > 0 })).collect();
        count += columns.len() as i64;
        for fk in foreign_keys(session, &table)? {
            keys.push(
                json!({ "table": table, "columns": fk.columns, "refSchema": SCHEMA, "refTable": fk.table, "refColumns": fk.ref_columns }),
            );
        }
        tables.push(json!({ "name": table, "columns": columns }));
        if count >= MAX_COMPLETION_COLUMNS {
            break;
        }
    }
    Ok(json!({ "tables": tables, "foreignKeys": keys, "truncated": count >= MAX_COMPLETION_COLUMNS }))
}
