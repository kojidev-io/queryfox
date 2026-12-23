//! Everything the UI is allowed to ask for.

pub mod ai;
pub mod connections;
pub mod explorer;
pub mod files;
pub mod library;
pub mod query;
pub mod rows;
pub mod settings;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use tokio::sync::{Notify, OwnedMutexGuard};

use crate::{
    db::{self, Session},
    error::AppError,
    store::{Engine, Store, Target},
};

type Slot = Arc<tokio::sync::Mutex<Option<Session>>>;

type Live = OwnedMutexGuard<Option<Session>>;

/// One live database session per saved connection, and the queries that can be cancelled.
#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Slot>>, Mutex<HashMap<String, Arc<Notify>>>);

impl Sessions {
    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<String, Slot>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn slot(&self, id: &str) -> Slot {
        self.slots().entry(id.to_owned()).or_default().clone()
    }
    fn drop_session(&self, id: &str) {
        self.slots().remove(id);
    }
    fn running(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Notify>>> {
        self.1.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Opens a new session for a saved connection, through its tunnel if it has one.
async fn connect_saved(store: &Store, id: &str, target: &Target) -> Result<Session, AppError> {
    let ssh = store.ssh_params(id)?;
    // A database file has no password to look up.
    let password = if target.engine == Engine::Sqlite { String::new() } else { store.password(id)? };
    let session = db::connect(target, &password, ssh.as_ref()).await?;
    if let Some(fingerprint) = session.tunnel.as_ref().and_then(|t| t.new_fingerprint.as_deref()) {
        store.pin_fingerprint(id, fingerprint)?;
    }
    Ok(session)
}

/// The live session, opened or replaced if needed. Statements on it run one after another.
async fn open(store: &Store, sessions: &Sessions, id: &str) -> Result<Live, AppError> {
    let saved = store.get(id)?;
    let mut live = sessions.slot(id).lock_owned().await;
    if let Some(session) = live.as_mut()
        && !session.alive().await
    {
        *live = None;
    }
    if live.is_none() {
        *live = Some(connect_saved(store, id, &saved.target).await?);
    }
    Ok(live)
}

fn session(live: &mut Live) -> Result<&mut Session, AppError> {
    live.as_mut().ok_or_else(|| AppError::new(502, "connection_failed", "Could not connect to the database."))
}
