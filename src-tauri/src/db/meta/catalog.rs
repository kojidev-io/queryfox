//! Schemas, tables, columns, keys, triggers and routines.

use serde_json::{Value, json};

use super::{MYSQL_SYSTEM, is_mysql, is_sqlite, list, my, number, pg, sqlite, text};
use crate::{db::Session, error::AppError};

pub async fn schemas(session: &mut Session) -> Result<Vec<String>, AppError> {
    if is_sqlite(session) {
        return Ok(sqlite::schemas());
    }
    if is_mysql(session) {
        let sql = format!("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN {MYSQL_SYSTEM} ORDER BY 1");
        return Ok(my(session, &sql, vec![]).await?.iter().filter_map(|r| text(r, 0)).collect());
    }
    let sql = "SELECT nspname::text FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1";
    Ok(pg(session, sql, &[]).await?.iter().map(|r| r.get(0)).collect())
}

pub async fn tables(session: &mut Session, schema: &str) -> Result<Vec<Value>, AppError> {
    if is_sqlite(session) {
        return sqlite::tables(session);
    }
    if is_mysql(session) {
        let sql = "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME";
        let rows = my(session, sql, vec![schema]).await?;
        return Ok(rows
            .iter()
            .map(|r| {
                let kind = match text(r, 1).as_deref() {
                    Some("VIEW") => "view",
                    Some("BASE TABLE") => "table",
                    _ => "other",
                };
                json!({ "name": text(r, 0), "kind": kind, "estimatedRows": number(r, 2) })
            })
            .collect());
    }
    let sql = "SELECT c.relname::text, c.relkind::text, c.reltuples::bigint
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname::text = $1 AND c.relkind IN ('r','p','f','v','m') ORDER BY c.relname";
    Ok(pg(session, sql, &[&schema])
        .await?
        .iter()
        .map(|r| {
            let kind = match r.get::<_, &str>(1) {
                "v" => "view",
                "m" => "materialized_view",
                _ => "table",
            };
            let estimate: i64 = r.get(2);
            // -1 = never analyzed
            json!({ "name": r.get::<_, String>(0), "kind": kind, "estimatedRows": (estimate >= 0).then_some(estimate) })
        })
        .collect())
}

pub async fn describe_table(session: &mut Session, schema: &str, table: &str) -> Result<Value, AppError> {
    if is_sqlite(session) {
        return sqlite::describe_table(session, table);
    }
    if is_mysql(session) {
        let sql = "SELECT COLUMN_NAME, COLUMN_TYPE, (IS_NULLABLE = 'YES'), COLUMN_DEFAULT, (COLUMN_KEY = 'PRI')
                   FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION";
        let columns: Vec<Value> = my(session, sql, vec![schema, table])
            .await?
            .iter()
            .map(|r| json!({ "name": text(r, 0), "type": text(r, 1), "nullable": number(r, 2) == Some(1), "default": text(r, 3), "primaryKey": number(r, 4) == Some(1) }))
            .collect();
        let sql = "SELECT INDEX_NAME, MIN(NON_UNIQUE), GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',')
                   FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? GROUP BY INDEX_NAME ORDER BY INDEX_NAME";
        let indexes: Vec<Value> = my(session, sql, vec![schema, table])
            .await?
            .iter()
            .map(|r| json!({ "name": text(r, 0), "unique": number(r, 1) == Some(0), "columns": list(text(r, 2)), "definition": null }))
            .collect();
        return Ok(json!({ "columns": columns, "indexes": indexes }));
    }
    let sql = "SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull, pg_get_expr(d.adbin, d.adrelid),
                      EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey))
               FROM pg_attribute a
               JOIN pg_class c ON c.oid = a.attrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
               LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
               WHERE n.nspname::text = $1 AND c.relname::text = $2 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum";
    let columns: Vec<Value> = pg(session, sql, &[&schema, &table])
        .await?
        .iter()
        .map(|r| {
            json!({ "name": r.get::<_, String>(0), "type": r.get::<_, String>(1), "nullable": r.get::<_, bool>(2),
                    "default": r.get::<_, Option<String>>(3), "primaryKey": r.get::<_, bool>(4) })
        })
        .collect();
    let sql = "SELECT ic.relname::text, pg_get_indexdef(i.indexrelid), i.indisunique,
                      ARRAY(SELECT a.attname::text FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord)
               FROM pg_index i
               JOIN pg_class c ON c.oid = i.indrelid
               JOIN pg_class ic ON ic.oid = i.indexrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname::text = $1 AND c.relname::text = $2 ORDER BY ic.relname";
    let indexes: Vec<Value> = pg(session, sql, &[&schema, &table])
        .await?
        .iter()
        .map(|r| json!({ "name": r.get::<_, String>(0), "definition": r.get::<_, String>(1), "unique": r.get::<_, bool>(2), "columns": r.get::<_, Vec<String>>(3) }))
        .collect();
    Ok(json!({ "columns": columns, "indexes": indexes }))
}

/// Constraints (keys, checks) and triggers of one table.
pub async fn describe_objects(session: &mut Session, schema: &str, table: &str) -> Result<Value, AppError> {
    if is_sqlite(session) {
        return sqlite::describe_objects(session, table);
    }
    if is_mysql(session) {
        let sql = "SELECT tc.CONSTRAINT_NAME, tc.CONSTRAINT_TYPE,
                          GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ','),
                          MAX(k.REFERENCED_TABLE_SCHEMA), MAX(k.REFERENCED_TABLE_NAME),
                          GROUP_CONCAT(k.REFERENCED_COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ',')
                   FROM information_schema.TABLE_CONSTRAINTS tc
                   LEFT JOIN information_schema.KEY_COLUMN_USAGE k
                     ON k.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND k.TABLE_NAME = tc.TABLE_NAME AND k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
                   WHERE tc.TABLE_SCHEMA = ? AND tc.TABLE_NAME = ?
                   GROUP BY tc.CONSTRAINT_NAME, tc.CONSTRAINT_TYPE ORDER BY tc.CONSTRAINT_TYPE, tc.CONSTRAINT_NAME";
        let constraints: Vec<Value> = my(session, sql, vec![schema, table])
            .await?
            .iter()
            .map(|r| {
                let kind = match text(r, 1).as_deref() {
                    Some("PRIMARY KEY") => "primary key",
                    Some("UNIQUE") => "unique",
                    Some("FOREIGN KEY") => "foreign key",
                    _ => "check",
                };
                let mut out = json!({ "name": text(r, 0), "type": kind, "columns": list(text(r, 2)), "definition": null });
                if kind == "foreign key"
                    && let Some(target) = text(r, 4)
                {
                    out["definition"] = format!("REFERENCES {target} ({})", text(r, 5).unwrap_or_default()).into();
                    out["references"] =
                        json!({ "schema": text(r, 3).unwrap_or_else(|| schema.to_owned()), "table": target, "columns": list(text(r, 5)) });
                }
                out
            })
            .collect();
        let sql = "SELECT TRIGGER_NAME, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT FROM information_schema.TRIGGERS
                   WHERE EVENT_OBJECT_SCHEMA = ? AND EVENT_OBJECT_TABLE = ? ORDER BY TRIGGER_NAME";
        let triggers: Vec<Value> = my(session, sql, vec![schema, table])
            .await?
            .iter()
            .map(|r| json!({ "name": text(r, 0), "timing": text(r, 1), "event": text(r, 2), "definition": text(r, 3) }))
            .collect();
        return Ok(json!({ "constraints": constraints, "triggers": triggers }));
    }
    let sql = "SELECT c.conname::text, c.contype::text, pg_get_constraintdef(c.oid),
                      ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord),
                      (SELECT rn.nspname::text FROM pg_class r JOIN pg_namespace rn ON rn.oid = r.relnamespace WHERE r.oid = c.confrelid),
                      (SELECT r.relname::text FROM pg_class r WHERE r.oid = c.confrelid),
                      ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord)
               FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid
               JOIN pg_namespace n ON n.oid = t.relnamespace
               WHERE n.nspname::text = $1 AND t.relname::text = $2 AND c.contype IN ('p','u','f','c','x')
               ORDER BY c.contype, c.conname";
    let constraints: Vec<Value> = pg(session, sql, &[&schema, &table])
        .await?
        .iter()
        .map(|r| {
            let kind = match r.get::<_, &str>(1) {
                "p" => "primary key",
                "u" => "unique",
                "f" => "foreign key",
                "x" => "exclusion",
                _ => "check",
            };
            // For keys only the columns are worth showing.
            let definition = (!matches!(kind, "primary key" | "unique")).then(|| r.get::<_, String>(2));
            let mut out = json!({ "name": r.get::<_, String>(0), "type": kind, "columns": r.get::<_, Vec<String>>(3), "definition": definition });
            if kind == "foreign key" {
                out["references"] = json!({ "schema": r.get::<_, Option<String>>(4), "table": r.get::<_, Option<String>>(5), "columns": r.get::<_, Vec<String>>(6) });
            }
            out
        })
        .collect();
    let sql = "SELECT g.tgname::text, g.tgtype::int, pg_get_triggerdef(g.oid)
               FROM pg_trigger g JOIN pg_class t ON t.oid = g.tgrelid JOIN pg_namespace n ON n.oid = t.relnamespace
               WHERE n.nspname::text = $1 AND t.relname::text = $2 AND NOT g.tgisinternal ORDER BY g.tgname";
    let triggers: Vec<Value> = pg(session, sql, &[&schema, &table])
        .await?
        .iter()
        .map(|r| {
            // pg_trigger.tgtype bits: 2 BEFORE, 4 INSERT, 8 DELETE, 16 UPDATE, 32 TRUNCATE, 64 INSTEAD OF
            let bits: i32 = r.get(1);
            let events: Vec<&str> = [(4, "INSERT"), (8, "DELETE"), (16, "UPDATE"), (32, "TRUNCATE")]
                .iter()
                .filter(|(b, _)| bits & b != 0)
                .map(|(_, e)| *e)
                .collect();
            let timing = if bits & 64 != 0 {
                "INSTEAD OF"
            } else if bits & 2 != 0 {
                "BEFORE"
            } else {
                "AFTER"
            };
            json!({ "name": r.get::<_, String>(0), "timing": timing, "event": events.join(" OR "), "definition": r.get::<_, String>(2) })
        })
        .collect();
    Ok(json!({ "constraints": constraints, "triggers": triggers }))
}

pub async fn routines(session: &mut Session, schema: &str) -> Result<Vec<Value>, AppError> {
    if is_sqlite(session) {
        return sqlite::routines(session);
    }
    let routine = |name: Option<String>, kind: &str, args: Option<String>, returns: Option<String>| json!({ "name": name, "kind": kind, "args": args.unwrap_or_default(), "returns": returns });
    if is_mysql(session) {
        let sql = "SELECT r.ROUTINE_NAME, r.ROUTINE_TYPE, CASE WHEN r.ROUTINE_TYPE = 'FUNCTION' THEN r.DTD_IDENTIFIER END,
                     (SELECT GROUP_CONCAT(TRIM(CONCAT_WS(' ', IF(r.ROUTINE_TYPE = 'PROCEDURE', p.PARAMETER_MODE, NULL), p.PARAMETER_NAME, p.DTD_IDENTIFIER))
                                          ORDER BY p.ORDINAL_POSITION SEPARATOR ', ')
                        FROM information_schema.PARAMETERS p
                       WHERE p.SPECIFIC_SCHEMA = r.ROUTINE_SCHEMA AND p.SPECIFIC_NAME = r.SPECIFIC_NAME AND p.ORDINAL_POSITION > 0)
                   FROM information_schema.ROUTINES r WHERE r.ROUTINE_SCHEMA = ? ORDER BY r.ROUTINE_NAME";
        let mut all: Vec<Value> = my(session, sql, vec![schema])
            .await?
            .iter()
            .map(|r| {
                let kind = if text(r, 1).as_deref() == Some("PROCEDURE") { "procedure" } else { "function" };
                routine(text(r, 0), kind, text(r, 3), text(r, 2))
            })
            .collect();
        let sql = "SELECT DISTINCT 'index', INDEX_NAME, TABLE_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?
                   UNION ALL SELECT 'trigger', TRIGGER_NAME, EVENT_OBJECT_TABLE FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?
                   UNION ALL SELECT 'event', EVENT_NAME, '' FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?
                   ORDER BY 1, 2";
        for r in my(session, sql, vec![schema, schema, schema]).await? {
            all.push(routine(text(&r, 1), &text(&r, 0).unwrap_or_default(), text(&r, 2), None));
        }
        return Ok(all);
    }
    let sql = "SELECT p.proname::text, p.prokind::text, pg_get_function_identity_arguments(p.oid),
                      CASE WHEN p.prokind = 'f' THEN pg_get_function_result(p.oid) END
               FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname::text = $1 AND p.prokind IN ('f', 'p')
                 AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
               ORDER BY p.proname, 3";
    let mut all: Vec<Value> = pg(session, sql, &[&schema])
        .await?
        .iter()
        .map(|r| {
            let kind = if r.get::<_, &str>(1) == "p" { "procedure" } else { "function" };
            routine(r.get(0), kind, r.get(2), r.get(3))
        })
        .collect();
    let sql = "SELECT 'index', indexname::text, tablename::text FROM pg_indexes WHERE schemaname::text = $1
               UNION ALL SELECT 'sequence', sequencename::text, '' FROM pg_sequences WHERE schemaname::text = $1
               UNION ALL SELECT 'trigger', t.tgname::text, c.relname::text
                 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname::text = $1 AND NOT t.tgisinternal
               UNION ALL SELECT 'datatype', t.typname::text, ''
                 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace LEFT JOIN pg_class c ON c.oid = t.typrelid
                WHERE n.nspname::text = $1 AND (t.typtype IN ('e', 'd') OR (t.typtype = 'c' AND c.relkind = 'c'))
                  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')
               ORDER BY 1, 2";
    for r in pg(session, sql, &[&schema]).await? {
        all.push(routine(r.get(1), r.get(0), r.get(2), None));
    }
    Ok(all)
}
