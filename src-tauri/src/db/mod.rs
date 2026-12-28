//! Everything that talks to a database server.

mod cancel;
mod connect;
mod errors;
pub mod meta;
pub mod query;
mod tunnel;
pub mod values;

use std::sync::{Arc, Mutex};

use mysql_async::prelude::Queryable;

pub use cancel::Canceller;
pub use connect::connect;
pub use errors::{mysql_error, postgres_error, sqlite_error};

use crate::{error::AppError, store::Engine};

pub enum Conn {
    Postgres { client: tokio_postgres::Client, tls: Option<postgres_native_tls::MakeTlsConnector> },
    Mysql { conn: mysql_async::Conn, options: mysql_async::Opts },
    Sqlite { conn: Arc<Mutex<rusqlite::Connection>>, interrupt: Arc<rusqlite::InterruptHandle> },
}

pub struct Session {
    pub conn: Conn,
    pub read_only: bool,
    /// The configured database ("" if none).
    pub database: String,
    /// A transaction the user began and has not committed or rolled back.
    pub in_tx: bool,
    /// Set when the connection can no longer be trusted; it is replaced on next use.
    pub broken: bool,
    /// Kept open for as long as the session lives.
    pub tunnel: Option<tunnel::Tunnel>,
}

impl Session {
    pub fn engine(&self) -> Engine {
        match self.conn {
            Conn::Postgres { .. } => Engine::Postgres,
            Conn::Mysql { .. } => Engine::Mysql,
            Conn::Sqlite { .. } => Engine::Sqlite,
        }
    }

    /// Returns the server version, and fails if the connection has died.
    pub async fn ping(&mut self) -> Result<String, AppError> {
        match &mut self.conn {
            Conn::Postgres { client, .. } => {
                let row = client.query_one("SHOW server_version", &[]).await.map_err(postgres_error)?;
                Ok(format!("PostgreSQL {}", row.get::<_, String>(0)))
            }
            Conn::Mysql { conn, .. } => {
                let version: Option<String> = conn.query_first("SELECT VERSION()").await.map_err(mysql_error)?;
                let version = version.unwrap_or_default();
                let server = if version.contains("MariaDB") { "MariaDB" } else { "MySQL" };
                Ok(format!("{server} {version}"))
            }
            Conn::Sqlite { .. } => Ok(format!("SQLite {}", rusqlite::version())),
        }
    }

    /// Whether the session can still be used (a dropped network or restarted server says no).
    pub async fn alive(&mut self) -> bool {
        !self.broken
            && match &mut self.conn {
                Conn::Postgres { client, .. } => !client.is_closed(),
                Conn::Mysql { conn, .. } => conn.ping().await.is_ok(),
                Conn::Sqlite { .. } => true,
            }
    }

    pub fn canceller(&self) -> Canceller {
        match &self.conn {
            Conn::Postgres { client, tls } => Canceller::Postgres(client.cancel_token(), tls.clone()),
            Conn::Mysql { conn, options } => Canceller::Mysql(options.clone(), conn.id()),
            Conn::Sqlite { interrupt, .. } => Canceller::Sqlite(interrupt.clone()),
        }
    }
}

pub fn quote_pg(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

pub fn quote_mysql(name: &str) -> String {
    format!("`{}`", name.replace('`', "``"))
}
