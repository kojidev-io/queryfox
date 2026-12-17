//! Opening database sessions.

use std::time::Duration;

use mysql_async::prelude::Queryable;

use super::{
    Conn, Session,
    errors::{failure, mysql_error, postgres_error},
};
use crate::{
    error::AppError,
    store::{Engine, SslMode, Target},
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

pub async fn connect(target: &Target, password: &str) -> Result<Session, AppError> {
    let attempt = async {
        match target.engine {
            Engine::Postgres => connect_postgres(target, password).await,
            Engine::Mysql => connect_mysql(target, password).await,
        }
    };
    let conn = tokio::time::timeout(CONNECT_TIMEOUT, attempt).await.unwrap_or_else(|_| Err(failure("timeout")))?;
    Ok(Session { conn, read_only: target.read_only, database: target.database.clone(), broken: false })
}

async fn connect_postgres(t: &Target, password: &str) -> Result<Conn, AppError> {
    let mut config = tokio_postgres::Config::new();
    config.host(&t.host).port(t.port).user(&t.username).password(password).application_name("queryfox");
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

async fn connect_mysql(t: &Target, password: &str) -> Result<Conn, AppError> {
    let unverified = t.ssl_mode == SslMode::Require;
    let ssl = (t.ssl_mode != SslMode::Disable).then(|| {
        mysql_async::SslOpts::default().with_danger_accept_invalid_certs(unverified).with_danger_skip_domain_validation(unverified)
    });
    let options: mysql_async::Opts = mysql_async::OptsBuilder::default()
        .ip_or_hostname(t.host.clone())
        .tcp_port(t.port)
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
            let error = tauri::async_runtime::block_on(connect(&closed_port(engine), "p")).err().unwrap();
            assert_eq!(error.code, "connection_refused", "{engine:?}");
        }
    }
}
