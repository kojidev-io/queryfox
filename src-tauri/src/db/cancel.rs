//! Stopping a running statement.

use std::{sync::Arc, time::Duration};

use mysql_async::prelude::Queryable;

/// Asks the server, over a second connection, to stop what a session is running.
pub enum Canceller {
    Postgres(tokio_postgres::CancelToken, Option<postgres_native_tls::MakeTlsConnector>),
    Mysql(mysql_async::Opts, u32),
    Sqlite(Arc<rusqlite::InterruptHandle>),
}

impl Canceller {
    /// Best effort.
    pub async fn cancel(&self) {
        let attempt = async {
            match self {
                Canceller::Postgres(token, Some(tls)) => drop(token.cancel_query(tls.clone()).await),
                Canceller::Postgres(token, None) => drop(token.cancel_query(tokio_postgres::NoTls).await),
                Canceller::Sqlite(handle) => handle.interrupt(),
                Canceller::Mysql(options, id) => {
                    if let Ok(mut killer) = mysql_async::Conn::new(options.clone()).await {
                        let _ = killer.query_drop(format!("KILL QUERY {id}")).await;
                        let _ = killer.disconnect().await;
                    }
                }
            }
        };
        let _ = tokio::time::timeout(Duration::from_secs(3), attempt).await;
    }
}
