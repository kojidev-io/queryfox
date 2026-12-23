//! Whole-schema shapes: autocomplete and the ER diagram.

use serde_json::{Value, json};

use super::{MAX_COMPLETION_COLUMNS, MYSQL_SYSTEM, is_mysql, is_sqlite, list, my, number, pg, sqlite, text};
use crate::{db::Session, error::AppError};

/// Columns and foreign keys of one schema, or of every user schema.
pub async fn completion(session: &mut Session, schema: Option<&str>) -> Result<Value, AppError> {
    if is_sqlite(session) {
        return sqlite::completion(session);
    }
    if is_mysql(session) {
        let only = if schema.is_some() { " AND TABLE_SCHEMA = ?" } else { "" };
        let params: Vec<&str> = schema.into_iter().collect();
        let sql = format!(
            "SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA NOT IN {MYSQL_SYSTEM}{only}
             ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION LIMIT {MAX_COMPLETION_COLUMNS}"
        );
        let columns: Vec<Value> = my(session, &sql, params.clone())
            .await?
            .iter()
            .map(|r| json!({ "schema": text(r, 0), "table": text(r, 1), "column": text(r, 2) }))
            .collect();
        let sql = format!(
            "SELECT TABLE_SCHEMA, TABLE_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION SEPARATOR ','),
                    REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME, GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION SEPARATOR ',')
             FROM information_schema.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA NOT IN {MYSQL_SYSTEM}{only} AND REFERENCED_TABLE_NAME IS NOT NULL
             GROUP BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME
             ORDER BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME LIMIT {MAX_COMPLETION_COLUMNS}"
        );
        let keys: Vec<Value> = my(session, &sql, params)
            .await?
            .iter()
            .map(|r| json!({ "schema": text(r, 0), "table": text(r, 1), "columns": list(text(r, 2)), "refSchema": text(r, 3), "refTable": text(r, 4), "refColumns": list(text(r, 5)) }))
            .collect();
        return Ok(json!({ "columns": columns, "foreignKeys": keys }));
    }
    let sql = "SELECT n.nspname::text, c.relname::text, a.attname::text
               FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','f','v','m')
                 AND a.attnum > 0 AND NOT a.attisdropped AND ($2::text IS NULL OR n.nspname::text = $2)
               ORDER BY 1, 2, a.attnum LIMIT $1";
    let columns: Vec<Value> = pg(session, sql, &[&MAX_COMPLETION_COLUMNS, &schema])
        .await?
        .iter()
        .map(|r| json!({ "schema": r.get::<_, String>(0), "table": r.get::<_, String>(1), "column": r.get::<_, String>(2) }))
        .collect();
    let sql = "SELECT n.nspname::text, t.relname::text,
                      ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord),
                      rn.nspname::text, r.relname::text,
                      ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord)
               FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
               JOIN pg_class r ON r.oid = c.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
               WHERE c.contype = 'f' AND NOT t.relispartition AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                 AND ($2::text IS NULL OR n.nspname::text = $2)
               ORDER BY n.nspname, t.relname, c.conname LIMIT $1";
    let keys: Vec<Value> = pg(session, sql, &[&MAX_COMPLETION_COLUMNS, &schema])
        .await?
        .iter()
        .map(|r| {
            json!({ "schema": r.get::<_, String>(0), "table": r.get::<_, String>(1), "columns": r.get::<_, Vec<String>>(2),
                    "refSchema": r.get::<_, String>(3), "refTable": r.get::<_, String>(4), "refColumns": r.get::<_, Vec<String>>(5) })
        })
        .collect();
    Ok(json!({ "columns": columns, "foreignKeys": keys }))
}

/// Tables of one schema with their keys, for the ER diagram. Views are left out.
pub async fn schema_model(session: &mut Session, schema: &str) -> Result<Value, AppError> {
    if is_sqlite(session) {
        return sqlite::schema_model(session);
    }
    // (table, column, type, is primary key), ordered by table
    let columns: Vec<(String, String, String, bool)>;
    let key = |table: String, cols: Vec<String>, ref_schema: String, ref_table: String, ref_columns: Vec<String>| json!({ "table": table, "columns": cols, "refSchema": ref_schema, "refTable": ref_table, "refColumns": ref_columns });
    let keys: Vec<Value> = if is_mysql(session) {
        let sql = format!(
            "SELECT c.TABLE_NAME, c.COLUMN_NAME, c.COLUMN_TYPE, (c.COLUMN_KEY = 'PRI')
             FROM information_schema.COLUMNS c JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
             WHERE c.TABLE_SCHEMA = ? AND t.TABLE_TYPE = 'BASE TABLE' ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION LIMIT {MAX_COMPLETION_COLUMNS}"
        );
        columns = my(session, &sql, vec![schema])
            .await?
            .iter()
            .map(|r| {
                (text(r, 0).unwrap_or_default(), text(r, 1).unwrap_or_default(), text(r, 2).unwrap_or_default(), number(r, 3) == Some(1))
            })
            .collect();
        let sql = "SELECT TABLE_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION SEPARATOR ','), REFERENCED_TABLE_SCHEMA,
                          REFERENCED_TABLE_NAME, GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION SEPARATOR ',')
                   FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
                   GROUP BY TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_SCHEMA, REFERENCED_TABLE_NAME ORDER BY TABLE_NAME, CONSTRAINT_NAME";
        my(session, sql, vec![schema])
            .await?
            .iter()
            .map(|r| {
                key(
                    text(r, 0).unwrap_or_default(),
                    list(text(r, 1)),
                    text(r, 2).unwrap_or_default(),
                    text(r, 3).unwrap_or_default(),
                    list(text(r, 4)),
                )
            })
            .collect()
    } else {
        let sql = "SELECT c.relname::text, a.attname::text, format_type(a.atttypid, a.atttypmod),
                          EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey))
                   FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname::text = $1 AND c.relkind IN ('r','p','f') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
                   ORDER BY c.relname, a.attnum LIMIT $2";
        columns =
            pg(session, sql, &[&schema, &MAX_COMPLETION_COLUMNS]).await?.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3))).collect();
        let sql = "SELECT t.relname::text,
                          ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
                                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord),
                          rn.nspname::text, r.relname::text,
                          ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(attnum, ord)
                                JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord)
                   FROM pg_constraint c
                   JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
                   JOIN pg_class r ON r.oid = c.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
                   WHERE n.nspname::text = $1 AND c.contype = 'f' AND NOT t.relispartition ORDER BY t.relname, c.conname";
        pg(session, sql, &[&schema]).await?.iter().map(|r| key(r.get(0), r.get(1), r.get(2), r.get(3), r.get(4))).collect()
    };
    let truncated = columns.len() as i64 == MAX_COMPLETION_COLUMNS;
    let mut tables: Vec<Value> = Vec::new();
    for (table, name, kind, primary) in columns {
        if tables.last().is_none_or(|t| t["name"] != table.as_str()) {
            tables.push(json!({ "name": table, "columns": [] }));
        }
        if let Some(Value::Array(list)) = tables.last_mut().map(|t| &mut t["columns"]) {
            list.push(json!({ "name": name, "type": kind, "primaryKey": primary }));
        }
    }
    Ok(json!({ "tables": tables, "foreignKeys": keys, "truncated": truncated }))
}
