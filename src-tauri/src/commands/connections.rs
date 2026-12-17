//! Saved connections and their live sessions.

use serde::{Deserialize, Serialize};
use tauri::State;

use super::{Sessions, connect_saved, open, session};
use crate::{
    db,
    error::AppError,
    store::{self, NewConnection, Patch, SavedConnection, SshInput, SshParams, Store, Target},
};

#[derive(Serialize)]
pub struct Connected {
    version: String,
}

#[tauri::command]
pub fn list_connections(store: State<'_, Store>) -> Result<Vec<SavedConnection>, AppError> {
    store.list()
}

#[tauri::command]
pub fn create_connection(store: State<'_, Store>, input: NewConnection) -> Result<SavedConnection, AppError> {
    store.create(input)
}

#[tauri::command]
pub fn update_connection(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    patch: Patch,
) -> Result<SavedConnection, AppError> {
    let updated = store.update(&id, patch)?;
    // The live session still uses the old settings.
    sessions.drop_session(&id);
    Ok(updated)
}

#[tauri::command]
pub fn delete_connection(store: State<'_, Store>, sessions: State<'_, Sessions>, id: String) -> Result<(), AppError> {
    store.delete(&id)?;
    sessions.drop_session(&id);
    Ok(())
}

/// Settings typed into the dialog, not saved yet.
#[derive(Deserialize)]
pub struct Unsaved {
    #[serde(flatten)]
    target: Target,
    password: String,
    ssh: Option<SshInput>,
}

#[tauri::command]
pub async fn test_connection(input: Unsaved) -> Result<Connected, AppError> {
    store::check_target(&input.target, Some(&input.password))?;
    let ssh = match input.ssh {
        Some(ssh) => {
            store::check_ssh(&ssh)?;
            let secret = ssh.secret().ok_or_else(store::secret_required)?;
            Some(SshParams { host: ssh.host, port: ssh.port, username: ssh.username, secret, fingerprint: None })
        }
        None => None,
    };
    let mut session = db::connect(&input.target, &input.password, ssh.as_ref()).await?;
    Ok(Connected { version: session.ping().await? })
}

#[tauri::command]
pub async fn test_saved_connection(store: State<'_, Store>, id: String) -> Result<Connected, AppError> {
    let saved = store.get(&id)?;
    let mut session = connect_saved(&store, &id, &saved.target).await?;
    Ok(Connected { version: session.ping().await? })
}

/// Opens the session, or reuses the live one.
#[tauri::command]
pub async fn connect_connection(store: State<'_, Store>, sessions: State<'_, Sessions>, id: String) -> Result<Connected, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    Ok(Connected { version: session(&mut live)?.ping().await? })
}

#[tauri::command]
pub fn disconnect_connection(sessions: State<'_, Sessions>, id: String) {
    sessions.drop_session(&id);
}

#[tauri::command]
pub fn connected_ids(sessions: State<'_, Sessions>) -> Vec<String> {
    sessions
        .slots()
        .iter()
        // A session that is locked is busy running something.
        .filter(|(_, slot)| slot.try_lock().map_or(true, |s| s.as_ref().is_some_and(|s| !s.broken)))
        .map(|(id, _)| id.clone())
        .collect()
}
