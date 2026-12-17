//! What the model is told about the database: names, types and keys, never row data.

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::{
    db::{Session, meta},
    error::AppError,
};

/// Roughly 15k tokens: enough for a large schema without an unbounded bill.
const MAX_CHARS: usize = 60_000;
/// Tables described with types and keys (two metadata queries each). The rest are listed by name.
const MAX_DETAILED: usize = 40;

pub struct SchemaContext {
    pub text: String,
    /// Tables included, and tables left out because the schema is too large.
    pub tables: usize,
    pub omitted: usize,
    /// Lower-cased schema, table and column names, for redacting error messages.
    pub identifiers: HashSet<String>,
}

struct Table {
    schema: String,
    name: String,
    columns: Vec<String>,
}

fn str_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn group(columns: &[Value]) -> Vec<Table> {
    let mut tables: Vec<Table> = Vec::new();
    let mut at = HashMap::new();
    for c in columns {
        let (schema, table) = (str_of(c, "schema"), str_of(c, "table"));
        let i = *at.entry((schema.to_owned(), table.to_owned())).or_insert_with(|| {
            tables.push(Table { schema: schema.to_owned(), name: table.to_owned(), columns: Vec::new() });
            tables.len() - 1
        });
        tables[i].columns.push(str_of(c, "column").to_owned());
    }
    tables
}

/// Tables the question or SQL mentions come first, then those of the default schema.
fn score(t: &Table, words: &HashSet<String>, default_schema: &str) -> usize {
    let name = t.name.to_lowercase();
    let singular = match name.strip_suffix("ies") {
        Some(stem) => format!("{stem}y"),
        None => name.strip_suffix('s').unwrap_or(&name).to_owned(),
    };
    let mut points = if words.contains(&name) || words.contains(&singular) { 100 } else { 0 };
    points += name.split('_').filter(|part| part.len() > 2 && words.contains(*part)).count() * 10;
    points += t.columns.iter().filter(|c| words.contains(&c.to_lowercase())).count().min(5);
    points * 2 + usize::from(t.schema == default_schema)
}

async fn describe(session: &mut Session, t: &Table, scope: Option<&str>) -> Result<String, AppError> {
    let table = meta::describe_table(session, &t.schema, &t.name).await?;
    let objects = meta::describe_objects(session, &t.schema, &t.name).await?;
    let mut references = HashMap::new();
    for constraint in list(&objects, "constraints") {
        let target = &constraint["references"];
        // A scoped editor must not learn about tables of other schemas.
        if target.is_object() && scope.is_none_or(|s| str_of(target, "schema") == s) {
            for (i, column) in list(constraint, "columns").iter().enumerate() {
                let there = list(target, "columns").get(i).and_then(Value::as_str).unwrap_or_default();
                let to = format!("{}.{}.{there}", str_of(target, "schema"), str_of(target, "table"));
                references.insert(column.as_str().unwrap_or_default().to_owned(), to);
            }
        }
    }
    // Defaults and check expressions are left out on purpose: they can contain literal values.
    let columns: Vec<String> = list(&table, "columns")
        .iter()
        .map(|c| {
            let name = str_of(c, "name");
            let key = if c["primaryKey"] == true {
                " PK"
            } else if c["nullable"] == true {
                ""
            } else {
                " not null"
            };
            let target = references.get(name).map(|r| format!(" -> {r}")).unwrap_or_default();
            format!("{name} {}{key}{target}", str_of(c, "type"))
        })
        .collect();
    Ok(format!("{}.{}({})", t.schema, t.name, columns.join(", ")))
}

pub async fn build(session: &mut Session, hint: &str, default_schema: &str, scope: Option<&str>) -> Result<SchemaContext, AppError> {
    let metadata = meta::completion(session, scope).await?;
    let mut all = group(list(&metadata, "columns"));
    let words: HashSet<String> =
        hint.to_lowercase().split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|w| !w.is_empty()).map(str::to_owned).collect();
    let identifiers = all.iter().flat_map(|t| [&t.schema, &t.name].into_iter().chain(&t.columns)).map(|name| name.to_lowercase()).collect();
    all.sort_by_cached_key(|t| std::cmp::Reverse(score(t, &words, default_schema)));

    let mut lines: Vec<String> = Vec::new();
    let mut size = 0;
    for (i, t) in all.iter().enumerate() {
        let line = if i < MAX_DETAILED {
            describe(session, t, scope).await?
        } else {
            format!("{}.{}({})", t.schema, t.name, t.columns.join(", "))
        };
        if size + line.len() + 1 > MAX_CHARS {
            break;
        }
        size += line.len() + 1;
        lines.push(line);
    }
    Ok(SchemaContext { tables: lines.len(), omitted: all.len() - lines.len(), text: lines.join("\n"), identifiers })
}
