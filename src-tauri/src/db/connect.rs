//! Opening database sessions.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use mysql_async::prelude::Queryable;

use super::{
    Conn, Session,
    errors::{failure, mysql_error, postgres_error, sqlite_error},
    tunnel,
};
use crate::{
    error::AppError,
    store::{Engine, SshParams, SslMode, Target},
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

pub async fn connect(target: &Target, password: &str, ssh: Option<&SshParams>) -> Result<Session, AppError> {
    let attempt = async {
        let tunnel = match ssh {
            Some(ssh) => Some(tunnel::open(ssh, &target.host, target.port).await?),
            None => None,
        };
        let local = tunnel.as_ref().map(|t| t.local_port);
        let conn = match target.engine {
            Engine::Postgres => connect_postgres(target, password, local).await?,
            Engine::Mysql => connect_mysql(target, password, local).await?,
            Engine::Sqlite => open_sqlite(target)?,
        };
        Ok::<_, AppError>((conn, tunnel))
    };
    let (conn, tunnel) = tokio::time::timeout(CONNECT_TIMEOUT, attempt).await.unwrap_or_else(|_| Err(failure("timeout")))?;
    Ok(Session { conn, read_only: target.read_only, database: target.database.clone(), broken: false, in_tx: false, tunnel })
}

/// Opens an existing file; a missing one is an error, never created empty.
fn open_sqlite(t: &Target) -> Result<Conn, AppError> {
    use rusqlite::{OpenFlags, limits::Limit};

    let access = if t.read_only { OpenFlags::SQLITE_OPEN_READ_ONLY } else { OpenFlags::SQLITE_OPEN_READ_WRITE };
    let conn = rusqlite::Connection::open_with_flags(&t.database, access | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(sqlite_error)?;
    // Opening is lazy: this fails now for a file that is not a database.
    conn.query_row("PRAGMA schema_version", [], |_| Ok(())).map_err(sqlite_error)?;
    if t.read_only {
        // "VACUUM INTO" and ATTACH could otherwise reach other files.
        conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0).map_err(sqlite_error)?;
    } else {
        conn.pragma_update(None, "foreign_keys", true).map_err(sqlite_error)?;
    }
    let interrupt = Arc::new(conn.get_interrupt_handle());
    Ok(Conn::Sqlite { conn: Arc::new(Mutex::new(conn)), interrupt })
}

/// `tunnel` is the local port to dial instead; TLS is still checked against the real host name.
async fn connect_postgres(t: &Target, password: &str, tunnel: Option<u16>) -> Result<Conn, AppError> {
    let mut config = tokio_postgres::Config::new();
    config.host(&t.host).port(tunnel.unwrap_or(t.port)).user(&t.username).password(password).application_name("queryfox");
    if tunnel.is_some() {
        config.hostaddr(std::net::Ipv4Addr::LOCALHOST.into());
    }
    if !t.database.is_empty() {
        config.dbname(&t.database);
    }
    // The server enforces read-only for the whole session, whatever SQL is sent later.
    if t.read_only {
        config.options("-c default_transaction_read_only=on");
    }

    if t.ssl_mode == SslMode::Disable {
        config.ssl_mode(tokio_postgres::config::SslMode::Disable);
        let (client, connection) = config.connect(tokio_postgres::NoTls).await.map_err(postgres_error)?;
        tauri::async_runtime::spawn(connection);
        return Ok(Conn::Postgres { client, tls: None });
    }

    config.ssl_mode(tokio_postgres::config::SslMode::Require);
    let unverified = t.ssl_mode == SslMode::Require;
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(unverified)
        .danger_accept_invalid_hostnames(unverified)
        .build()
        .map_err(|_| failure("tls_error"))?;
    let tls = postgres_native_tls::MakeTlsConnector::new(tls);
    let (client, connection) = config.connect(tls.clone()).await.map_err(postgres_error)?;
    tauri::async_runtime::spawn(connection);
    Ok(Conn::Postgres { client, tls: Some(tls) })
}

async fn connect_mysql(t: &Target, password: &str, tunnel: Option<u16>) -> Result<Conn, AppError> {
    let unverified = t.ssl_mode == SslMode::Require;
    let ssl = (t.ssl_mode != SslMode::Disable).then(|| {
        let ssl =
            mysql_async::SslOpts::default().with_danger_accept_invalid_certs(unverified).with_danger_skip_domain_validation(unverified);
        // Despite its name, this keeps verification on the real host while dialling the tunnel.
        match tunnel {
            Some(_) => ssl.with_danger_tls_hostname_override(Some(t.host.clone())),
            None => ssl,
        }
    });
    let options: mysql_async::Opts = mysql_async::OptsBuilder::default()
        .ip_or_hostname(if tunnel.is_some() { "127.0.0.1".to_owned() } else { t.host.clone() })
        .tcp_port(tunnel.unwrap_or(t.port))
        .user(Some(t.username.clone()))
        .pass(Some(password.to_owned()))
        .db_name((!t.database.is_empty()).then(|| t.database.clone()))
        .prefer_socket(Some(false))
        .client_found_rows(true)
        .ssl_opts(ssl)
        .into();
    let mut conn = mysql_async::Conn::new(options.clone()).await.map_err(mysql_error)?;
    if t.read_only {
        conn.query_drop("SET SESSION TRANSACTION READ ONLY").await.map_err(mysql_error)?;
    }
    Ok(Conn::Mysql { conn, options })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn closed_port(engine: Engine) -> Target {
        // Bind then drop, so nothing is listening on the port that was just handed out.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        Target {
            engine,
            host: "127.0.0.1".into(),
            port,
            database: String::new(),
            username: "u".into(),
            ssl_mode: SslMode::Disable,
            read_only: true,
        }
    }

    #[test]
    fn reports_a_refused_connection_for_both_engines() {
        for engine in [Engine::Postgres, Engine::Mysql] {
            let error = tauri::async_runtime::block_on(connect(&closed_port(engine), "p", None)).err().unwrap();
            assert_eq!(error.code, "connection_refused", "{engine:?}");
        }
    }
}
