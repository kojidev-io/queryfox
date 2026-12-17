//! Database passwords live in the operating system's credential store, never in the data file.

use crate::error::AppError;

pub trait Secrets: Send + Sync {
    fn set(&self, id: &str, password: &str) -> Result<(), AppError>;
    fn get(&self, id: &str) -> Result<String, AppError>;
    fn delete(&self, id: &str) -> Result<(), AppError>;
}

/// Windows Credential Manager, or the Secret Service (GNOME Keyring, KWallet) on Linux.
pub struct OsSecrets;

const SERVICE: &str = "cloud.kojidev.queryfox";

fn entry(id: &str) -> Result<keyring::Entry, AppError> {
    keyring::Entry::new(SERVICE, id).map_err(failed)
}

fn failed(e: keyring::Error) -> AppError {
    log::error!("credential store: {e}");
    AppError::new(
        500,
        "credentials_unreadable",
        "Could not access the password in the system's credential store. Edit the connection and enter it again.",
    )
}

impl Secrets for OsSecrets {
    fn set(&self, id: &str, password: &str) -> Result<(), AppError> {
        entry(id)?.set_password(password).map_err(failed)
    }
    fn get(&self, id: &str) -> Result<String, AppError> {
        entry(id)?.get_password().map_err(failed)
    }
    fn delete(&self, id: &str) -> Result<(), AppError> {
        match entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(failed(e)),
        }
    }
}
