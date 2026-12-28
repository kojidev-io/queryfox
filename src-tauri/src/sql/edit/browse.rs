//! Reading a table: filters, sorting and paging.

use serde_json::Value;

use super::{Builder, Column, Filter, Op, Planned, refuse};
use crate::{error::AppError, sql::lexer::plain_skeleton, store::Engine};

const MAX_FILTERS: usize = 10;

const MAX_CONDITION_CHARS: usize = 2_000;

pub struct Browse<'a> {
    pub filters: &'a [Filter],
    /// A WHERE condition typed by the user; "" for none.
    pub condition: &'a str,
    pub sort: Option<&'a str>,
    pub descending: bool,
    pub limit: usize,
    pub offset: usize,
}

/// The typed condition, checked to be nothing but a condition: it cannot close the brackets put
/// around it, add a statement or take a parameter. The database still parses it, read-only rules apply.
fn checked_condition(condition: &str, engine: Engine) -> Result<Option<&str>, AppError> {
    let condition = condition.trim();
    if condition.is_empty() {
        return Ok(None);
    }
    if condition.chars().count() > MAX_CONDITION_CHARS {
        return Err(refuse("The WHERE condition is too long."));
    }
    if engine == Engine::Mysql && (condition.contains("/*!") || condition.contains("/*M!")) {
        return Err(refuse("Executable comments are not allowed in a WHERE condition."));
    }
    let skeleton = plain_skeleton(condition, engine, true, false);
    if skeleton.contains(';') || skeleton.contains('?') {
        return Err(refuse("A WHERE condition cannot contain “;” or “?”."));
    }
    let mut depth = 0i32;
    for c in skeleton.chars() {
        depth += match c {
            '(' => 1,
            ')' => -1,
            _ => 0,
        };
        if depth < 0 {
            break;
        }
    }
    if depth != 0 {
        return Err(refuse("The brackets in the WHERE condition do not match."));
    }
    Ok(Some(condition))
}

/// The WHERE clause of the grid's filters, with a leading space; empty without filters.
fn where_clause(b: &mut Builder, filters: &[Filter], condition: &str) -> Result<String, AppError> {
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
                    Engine::Sqlite => format!("CAST({name} AS TEXT) LIKE {pattern} ESCAPE '\\'"),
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
    if let Some(typed) = checked_condition(condition, engine)? {
        // The line break ends a "--" comment before the closing bracket.
        conditions.push(format!("({typed}\n)"));
    }
    Ok(if conditions.is_empty() { String::new() } else { format!(" WHERE {}", conditions.join(" AND ")) })
}

/// How many rows of a table pass the filters.
pub fn plan_count(
    engine: Engine,
    schema: &str,
    table: &str,
    columns: &[Column],
    filters: &[Filter],
    condition: &str,
) -> Result<Planned, AppError> {
    let mut b = Builder { engine, columns, params: Vec::new() };
    let mut sql = format!("SELECT COUNT(*) FROM {}", b.table(schema, table)?);
    sql.push_str(&where_clause(&mut b, filters, condition)?);
    Ok(Planned { sql, params: b.params })
}

/// One page of a table, plus one extra row to know whether there are more. The primary key is always
/// the last sort key so pages stay stable; sorting by part of it turns the whole key that way.
pub fn plan_browse(engine: Engine, schema: &str, table: &str, columns: &[Column], request: &Browse) -> Result<Planned, AppError> {
    let mut b = Builder { engine, columns, params: Vec::new() };
    let mut sql = format!("SELECT * FROM {}", b.table(schema, table)?);
    sql.push_str(&where_clause(&mut b, request.filters, request.condition)?);

    let mut order = Vec::new();
    let direction = if request.descending { "DESC" } else { "ASC" };
    let mut by_key = false;
    if let Some(sort) = request.sort {
        let (column, name) = b.column(sort)?;
        by_key = column.primary_key;
        order.push(format!("{name} {direction}"));
    }
    for key in columns.iter().filter(|c| c.primary_key && Some(c.name.as_str()) != request.sort) {
        let name = b.quote(&key.name)?;
        order.push(if by_key { format!("{name} {direction}") } else { name });
    }
    if !order.is_empty() {
        sql.push_str(&format!(" ORDER BY {}", order.join(", ")));
    }
    sql.push_str(&format!(" LIMIT {} OFFSET {}", request.limit + 1, request.offset));
    Ok(Planned { sql, params: b.params })
}
