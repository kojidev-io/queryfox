//! Turning driver errors into a small, safe vocabulary.

use std::error::Error as _;

use crate::error::AppError;

/// Raw driver messages are not shown to the user, only these.
pub(super) fn failure(code: &'static str) -> AppError {
    let message = match code {
        "host_not_found" => "Host name could not be resolved.",
        "connection_refused" => "Connection refused. Check host and port.",
        "timeout" => "Connection timed out.",
        "auth_failed" => "Authentication failed. Check username and password.",
        "database_not_found" => "Database does not exist.",
        "tls_error" => "TLS/SSL error. Check the SSL mode and the server certificate.",
        "permission_denied" => "The database user lacks permission for this operation.",
        "ssh_auth_failed" => "SSH authentication failed. Check the SSH username, password or private key.",
        "ssh_host_key_changed" => {
            "The SSH server key has changed. Edit the connection and enter the SSH password or key again to trust it."
        }
        "ssh_failed" => "Could not open the SSH tunnel. Check the SSH host and port.",
        _ => "Could not connect to the database.",
    };
    AppError::new(502, code, message)
}

fn io_code(e: &std::io::Error) -> &'static str {
    use std::io::ErrorKind;
    match e.kind() {
        ErrorKind::ConnectionRefused => "connection_refused",
        ErrorKind::TimedOut => "timeout",
        // Windows reports a failed DNS lookup as WSAHOST_NOT_FOUND (11001).
        _ if e.raw_os_error() == Some(11001) => "host_not_found",
        _ => "connection_failed",
    }
}

pub fn sqlite_error(e: rusqlite::Error) -> AppError {
    log::warn!("sqlite: {e:?}");
    let message = match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::CannotOpen) => "The database file could not be opened. Check that it still exists.",
        Some(rusqlite::ErrorCode::NotADatabase) => "That file is not a SQLite database.",
        Some(rusqlite::ErrorCode::DatabaseBusy) => "The database file is locked by another program.",
        _ => "Could not read the database file.",
    };
    AppError::new(502, "connection_failed", message)
}

pub fn postgres_error(e: tokio_postgres::Error) -> AppError {
    log::warn!("postgres: {e:?}");
    let code = match e.code().map(|c| c.code()) {
        Some("28P01" | "28000") => "auth_failed",
        Some("3D000") => "database_not_found",
        Some("42501") => "permission_denied",
        Some(_) => "connection_failed",
        None => match e.source().and_then(|s| s.downcast_ref::<std::io::Error>()) {
            Some(io) => io_code(io),
            None if e.to_string().to_lowercase().contains("tls") => "tls_error",
            None => "connection_failed",
        },
    };
    failure(code)
}

pub fn mysql_error(e: mysql_async::Error) -> AppError {
    log::warn!("mysql: {e:?}");
    let code = match &e {
        mysql_async::Error::Server(s) => match s.code {
            1045 => "auth_failed",
            1049 => "database_not_found",
            1044 | 1142 => "permission_denied",
            _ => "connection_failed",
        },
        mysql_async::Error::Io(mysql_async::IoError::Io(io)) => io_code(io),
        mysql_async::Error::Io(mysql_async::IoError::Tls(_)) => "tls_error",
        _ => "connection_failed",
    };
    failure(code)
}
