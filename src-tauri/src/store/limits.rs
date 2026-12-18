//! How long a statement may run and how many rows the editor returns.

use std::time::Duration;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::Store;
use crate::error::AppError;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryLimits {
    pub timeout_seconds: u32,
    pub max_rows: u32,
}

impl Default for QueryLimits {
    fn default() -> Self {
        Self { timeout_seconds: 30, max_rows: 1_000 }
    }
}

impl QueryLimits {
    fn valid(self) -> bool {
        (1..=600).contains(&self.timeout_seconds) && (1..=100_000).contains(&self.max_rows)
    }

    pub fn timeout(self) -> Duration {
        Duration::from_secs(self.timeout_seconds.into())
    }
}

impl Store {
    pub fn query_limits(&self) -> Result<QueryLimits, AppError> {
        let saved = self
            .db()
            .query_row("SELECT timeout_seconds, max_rows FROM query_limits WHERE id = 1", [], |row| {
                Ok(QueryLimits { timeout_seconds: row.get(0)?, max_rows: row.get(1)? })
            })
            .optional()?;
        // A hand-edited data file must not lift the bounds.
        Ok(saved.filter(|l| l.valid()).unwrap_or_default())
    }

    pub fn save_query_limits(&self, limits: QueryLimits) -> Result<(), AppError> {
        if !limits.valid() {
            return Err(AppError::invalid("The time limit is 1 to 600 seconds and the row limit 1 to 100,000."));
        }
        self.db().execute(
            "INSERT OR REPLACE INTO query_limits (id, timeout_seconds, max_rows) VALUES (1, ?1, ?2)",
            params![limits.timeout_seconds, limits.max_rows],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::secrets::OsSecrets;

    #[test]
    fn limits_default_then_persist_within_bounds() {
        let store = Store::open(std::path::Path::new(":memory:"), Box::new(OsSecrets)).unwrap();
        assert_eq!(store.query_limits().unwrap(), QueryLimits::default());
        let chosen = QueryLimits { timeout_seconds: 600, max_rows: 100_000 };
        store.save_query_limits(chosen).unwrap();
        for bad in [(0, 1), (601, 1), (1, 0), (1, 100_001)] {
            assert!(store.save_query_limits(QueryLimits { timeout_seconds: bad.0, max_rows: bad.1 }).is_err());
        }
        assert_eq!(store.query_limits().unwrap(), chosen);
    }
}
