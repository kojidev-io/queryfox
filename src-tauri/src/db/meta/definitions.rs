//! CREATE statements.

use mysql_async::{Row, prelude::Queryable};

use super::{is_mysql, is_sqlite, my, number, pg, sqlite, tables, text};
use crate::{
    db::{Conn, Session, mysql_error, quote_mysql},
    error::AppError,
};

/// CREATE statement(s) for a table or view; None when it does not exist.
pub async fn table_ddl(session: &mut Session, schema: &str, table: &str) -> Result<Option<String>, AppError> {
    if is_sqlite(session) {
        return sqlite::table_ddl(session, table);
    }
    if is_mysql(session) {
        if tables(session, schema).await?.iter().all(|t| t["name"] != table) {
            return Ok(None);
        }
        let sql = format!("SHOW CREATE TABLE {}.{}", quote_mysql(schema), quote_mysql(table));
        let rows = my(session, &sql, vec![]).await?;
        // The second column holds the statement, for tables and views alike.
        return Ok(rows.first().and_then(|r| text(r, 1)).map(|ddl| format!("{ddl};")));
    }
    let sql = "SELECT c.oid, c.relkind::text, format('%I.%I', n.nspname, c.relname)
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname::text = $1 AND c.relname::text = $2 AND c.relkind IN ('r','p','f','v','m')";
    let relations = pg(session, sql, &[&schema, &table]).await?;
    let Some(relation) = relations.first() else { return Ok(None) };
    let (oid, kind, name): (u32, &str, String) = (relation.get(0), relation.get(1), relation.get(2));
    if kind == "v" || kind == "m" {
        let view = pg(session, "SELECT pg_get_viewdef($1::oid, true)", &[&oid]).await?;
        let body: String = view.first().map(|r| r.get(0)).unwrap_or_default();
        let materialized = if kind == "m" { "MATERIALIZED " } else { "" };
        return Ok(Some(format!("CREATE {materialized}VIEW {name} AS\n{body}")));
    }
    // PostgreSQL has no SHOW CREATE TABLE, so the statement is assembled from the catalog.
    let sql = "(SELECT format('%I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                   CASE WHEN a.attidentity <> '' THEN ' GENERATED ' || CASE a.attidentity WHEN 'a' THEN 'ALWAYS' ELSE 'BY DEFAULT' END || ' AS IDENTITY'
                        WHEN a.attgenerated = 's' THEN ' GENERATED ALWAYS AS (' || pg_get_expr(d.adbin, d.adrelid) || ') STORED'
                        WHEN d.adbin IS NOT NULL THEN ' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid) ELSE '' END,
                   CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END)
           FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE a.attrelid = $1::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum)
         UNION ALL
         (SELECT format('CONSTRAINT %I %s', conname, pg_get_constraintdef(oid))
           FROM pg_constraint WHERE conrelid = $1::oid AND contype IN ('p','u','f','c','x') ORDER BY contype DESC, conname)";
    let lines: Vec<String> = pg(session, sql, &[&oid]).await?.iter().map(|r| format!("  {}", r.get::<_, String>(0))).collect();
    // Indexes that back a constraint are already covered by the constraint itself.
    let sql = "SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i
               WHERE i.indrelid = $1::oid AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.conrelid = i.indrelid)
               ORDER BY 1";
    let mut parts = vec![format!("CREATE TABLE {name} (\n{}\n);", lines.join(",\n"))];
    parts.extend(pg(session, sql, &[&oid]).await?.iter().map(|r| format!("{};", r.get::<_, String>(0))));
    Ok(Some(parts.join("\n\n")))
}

/// CREATE statement of a schema object; None when missing or not visible. `args` tells same names apart.
pub async fn routine_definition(
    session: &mut Session,
    schema: &str,
    name: &str,
    kind: &str,
    args: &str,
) -> Result<Option<String>, AppError> {
    if is_sqlite(session) {
        return sqlite::definition(session, name, kind);
    }
    if is_mysql(session) {
        if kind == "index" {
            let sql = "SELECT COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS
                       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? ORDER BY SEQ_IN_INDEX";
            let columns = my(session, sql, vec![schema, args, name]).await?;
            let Some(first) = columns.first() else { return Ok(None) };
            let names: Vec<String> =
                columns.iter().map(|r| text(r, 0).map_or_else(|| "(expression)".into(), |c| quote_mysql(&c))).collect();
            let table = format!("{}.{}", quote_mysql(schema), quote_mysql(args));
            let names = names.join(", ");
            if name == "PRIMARY" {
                return Ok(Some(format!("ALTER TABLE {table} ADD PRIMARY KEY ({names});")));
            }
            let unique = if number(first, 1) == Some(0) { "UNIQUE " } else { "" };
            return Ok(Some(format!("CREATE {unique}INDEX {} ON {table} ({names});", quote_mysql(name))));
        }
        let (what, column) = match kind {
            "function" => ("FUNCTION", 2),
            "procedure" => ("PROCEDURE", 2),
            "trigger" => ("TRIGGER", 2),
            "event" => ("EVENT", 3),
            _ => return Ok(None), // sequences and types are PostgreSQL only
        };
        // Identifiers cannot be bound as parameters.
        let sql = format!("SHOW CREATE {what} {}.{}", quote_mysql(schema), quote_mysql(name));
        let Conn::Mysql { conn, .. } = &mut session.conn else { return Ok(None) };
        return match conn.query_first::<Row, _>(sql).await {
            Ok(row) => Ok(row.and_then(|r| text(&r, column))),
            // 1305 routine, 1360 trigger, 1539 event: does not exist
            Err(mysql_async::Error::Server(e)) if [1305, 1360, 1539].contains(&e.code) => Ok(None),
            Err(e) => Err(mysql_error(e)),
        };
    }
    let sql = match kind {
        "function" | "procedure" => {
            "SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname::text = $1 AND p.proname::text = $2 AND p.prokind IN ('f','p') AND pg_get_function_identity_arguments(p.oid) = $3"
        }
        "index" => "SELECT indexdef || ';' FROM pg_indexes WHERE schemaname::text = $1 AND indexname::text = $2 AND tablename::text = $3",
        "trigger" => {
            "SELECT pg_get_triggerdef(t.oid, true) || ';' FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname::text = $1 AND t.tgname::text = $2 AND c.relname::text = $3 AND NOT t.tgisinternal"
        }
        "sequence" => {
            "SELECT format(E'CREATE SEQUENCE %I.%I AS %s\\n  INCREMENT BY %s MINVALUE %s MAXVALUE %s\\n  START WITH %s CACHE %s%s;\\n-- last value: %s',
                    schemaname, sequencename, data_type, increment_by, min_value, max_value, start_value, cache_size,
                    CASE WHEN cycle THEN ' CYCLE' ELSE '' END, COALESCE(last_value::text, 'not used yet'))
             FROM pg_sequences WHERE schemaname::text = $1 AND sequencename::text = $2 AND $3::text = ''"
        }
        "datatype" => {
            "SELECT CASE t.typtype
               WHEN 'e' THEN format('CREATE TYPE %I.%I AS ENUM (%s);', n.nspname, t.typname,
                 (SELECT string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid))
               WHEN 'd' THEN format('CREATE DOMAIN %I.%I AS %s%s;', n.nspname, t.typname, format_type(t.typbasetype, t.typtypmod),
                 COALESCE((SELECT ' ' || string_agg(pg_get_constraintdef(k.oid), ' ') FROM pg_constraint k WHERE k.contypid = t.oid), ''))
               ELSE format('CREATE TYPE %I.%I AS (%s);', n.nspname, t.typname,
                 (SELECT string_agg(format('%I %s', a.attname, format_type(a.atttypid, a.atttypmod)), ', ' ORDER BY a.attnum)
                    FROM pg_attribute a WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped))
             END
             FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname::text = $1 AND t.typname::text = $2 AND $3::text = ''"
        }
        _ => return Ok(None), // events are MySQL only
    };
    Ok(pg(session, sql, &[&schema, &name, &args]).await?.first().and_then(|r| r.get(0)))
}
