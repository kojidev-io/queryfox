use std::{collections::HashMap, sync::Arc};

use rusqlite::Connection as Sqlite;

use super::{ssh::SECRET_CHUNK, *};

#[derive(Clone, Default)]
struct MemorySecrets(Arc<Mutex<HashMap<String, String>>>);

impl Secrets for MemorySecrets {
    fn set(&self, id: &str, password: &str) -> Result<(), AppError> {
        self.0.lock().unwrap().insert(id.into(), password.into());
        Ok(())
    }
    fn get(&self, id: &str) -> Result<String, AppError> {
        self.0.lock().unwrap().get(id).cloned().ok_or_else(AppError::not_found)
    }
    fn delete(&self, id: &str) -> Result<(), AppError> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }
}

fn store() -> (Store, MemorySecrets) {
    let secrets = MemorySecrets::default();
    (Store::init(Sqlite::open_in_memory().unwrap(), Box::new(secrets.clone())).unwrap(), secrets)
}

fn input(name: &str) -> NewConnection {
    serde_json::from_value(serde_json::json!({
        "name": name, "engine": "postgres", "host": "db.example.com", "port": 5432, "database": "app",
        "username": "me", "sslMode": "verify-full", "readOnly": true, "password": "s3cret-pw", "ssh": null
    }))
    .unwrap()
}

#[test]
fn saves_without_exposing_the_password() {
    let (store, _) = store();
    let saved = store.create(input("Main")).unwrap();
    let json = serde_json::to_string(&store.list().unwrap()).unwrap();
    assert!(!json.contains("s3cret-pw"));
    assert!(json.contains("\"sslMode\":\"verify-full\""));
    assert_eq!(store.password(&saved.id).unwrap(), "s3cret-pw");
}

#[test]
fn rejects_a_duplicate_name_and_keeps_no_secret_for_it() {
    let (store, secrets) = store();
    store.create(input("Main")).unwrap();
    assert_eq!(store.create(input("Main")).unwrap_err().code, "name_taken");
    assert_eq!(secrets.0.lock().unwrap().len(), 1);
}

#[test]
fn changing_the_target_requires_the_password_again() {
    let (store, _) = store();
    let id = store.create(input("Main")).unwrap().id;
    let moved = Patch { host: Some("other.example.com".into()), ..Patch::default() };
    assert_eq!(store.update(&id, moved).unwrap_err().code, "password_required_when_target_changes");
    let renamed = store.update(&id, Patch { name: Some("Renamed".into()), ..Patch::default() }).unwrap();
    assert_eq!(renamed.name, "Renamed");
    assert_eq!(renamed.target.host, "db.example.com");
}

#[test]
fn rejects_bad_hosts() {
    let (store, _) = store();
    for host in ["", "http://db", "db:5432", "a b", "-x"] {
        let mut bad = input("Main");
        bad.target.host = host.into();
        assert_eq!(store.create(bad).unwrap_err().code, "invalid_input", "{host}");
    }
}

#[test]
fn keeps_history_and_saved_queries_per_connection() {
    let (store, _) = store();
    let id = store.create(input("Main")).unwrap().id;
    let entry = || NewHistory { sql: "select 1", command: "SELECT", status: "ok", duration_ms: 3, row_count: Some(1) };
    store.add_history(&id, entry()).unwrap();
    store.add_history(&id, entry()).unwrap();
    let newest = store.history(&id).unwrap()[0].id;
    store.delete_history(&id, Some(newest)).unwrap();
    assert_eq!(store.history(&id).unwrap().len(), 1);

    store.create_saved(&id, " Users ", "select 1").unwrap();
    assert_eq!(store.create_saved(&id, "users", "select 2").unwrap_err().code, "name_taken");
    assert_eq!(store.saved_queries(&id).unwrap()[0].name, "Users");

    store.delete(&id).unwrap();
    assert!(store.history(&id).unwrap().is_empty());
    assert!(store.saved_queries(&id).unwrap().is_empty());
    store.add_history(&id, entry()).unwrap();
    assert!(store.history(&id).unwrap().is_empty());
}

#[test]
fn keeps_ssh_secrets_apart_and_pins_the_host_key() {
    let (store, secrets) = store();
    let mut new = input("Main");
    let key = "k".repeat(4_000);
    new.ssh = Some(
        serde_json::from_value(serde_json::json!({
            "host": "bastion", "port": 22, "username": "me", "authMethod": "key", "privateKey": key
        }))
        .unwrap(),
    );
    let saved = store.create(new).unwrap();
    assert!(!serde_json::to_string(&saved).unwrap().contains("kkkk"));
    assert!(secrets.0.lock().unwrap().values().all(|v| v.len() <= SECRET_CHUNK));
    assert_eq!(store.ssh_params(&saved.id).unwrap().unwrap().secret.private_key.unwrap(), key);

    store.pin_fingerprint(&saved.id, "SHA256:a").unwrap();
    store.pin_fingerprint(&saved.id, "SHA256:b").unwrap();
    assert_eq!(store.ssh_params(&saved.id).unwrap().unwrap().fingerprint.as_deref(), Some("SHA256:a"));
    store.update(&saved.id, Patch { name: Some("Other".into()), ..Patch::default() }).unwrap();
    assert!(store.ssh_params(&saved.id).unwrap().unwrap().fingerprint.is_some());

    // Removing the tunnel changes where the password goes.
    let remove: Patch = serde_json::from_str(r#"{"ssh":null}"#).unwrap();
    assert_eq!(store.update(&saved.id, remove).unwrap_err().code, "password_required_when_target_changes");
    let remove: Patch = serde_json::from_str(r#"{"ssh":null,"password":"again"}"#).unwrap();
    assert!(store.update(&saved.id, remove).unwrap().ssh.is_none());
    assert_eq!(secrets.0.lock().unwrap().len(), 1);
}

#[test]
fn a_saved_ai_key_never_moves_to_another_address() {
    let (store, _) = store();
    let target = |url: &str, key: Option<&str>| -> AiTarget {
        serde_json::from_value(serde_json::json!({ "provider": "openai", "baseUrl": url, "apiKey": key })).unwrap()
    };
    store.save_ai(&target("https://a.example/v1/", Some("sk-secret-123456")), "m").unwrap();
    let view = store.ai_view().unwrap().unwrap();
    assert_eq!((view.base_url.as_str(), view.key_hint.as_deref()), ("https://a.example/v1", Some("3456")));
    assert!(!serde_json::to_string(&view).unwrap().contains("secret"));
    assert_eq!(store.ai_target(&target("https://a.example/v1", None)).unwrap().api_key, "sk-secret-123456");
    assert_eq!(store.ai_target(&target("https://b.example/v1", None)).err().unwrap().code, "api_key_required");
    store.delete_ai().unwrap();
    assert!(store.ai_view().unwrap().is_none());
}

#[test]
fn delete_removes_the_secret() {
    let (store, secrets) = store();
    let id = store.create(input("Main")).unwrap().id;
    store.delete(&id).unwrap();
    assert!(store.list().unwrap().is_empty());
    assert!(secrets.0.lock().unwrap().is_empty());
}
