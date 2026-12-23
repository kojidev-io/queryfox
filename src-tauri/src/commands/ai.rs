//! AI settings and requests.

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::State;
use tokio::sync::Notify;

use super::{Sessions, open, session};
use crate::{
    ai::{
        self, Task, context,
        mask::Masker,
        provider::{self, Model},
        redact::redact_error,
    },
    error::AppError,
    store::{AiTarget, AiView, Engine, Store},
};

#[tauri::command]
pub fn get_ai_settings(store: State<'_, Store>) -> Result<Option<AiView>, AppError> {
    store.ai_view()
}

#[tauri::command]
pub fn save_ai_settings(store: State<'_, Store>, input: AiTarget, model: String) -> Result<Option<AiView>, AppError> {
    store.save_ai(&input, &model)?;
    store.ai_view()
}

#[tauri::command]
pub fn delete_ai_settings(store: State<'_, Store>) -> Result<(), AppError> {
    store.delete_ai()
}

#[tauri::command]
pub async fn list_ai_models(store: State<'_, Store>, input: AiTarget) -> Result<Vec<Model>, AppError> {
    let target = store.ai_target(&input)?;
    provider::list_models(&target).await
}

#[derive(Deserialize)]
pub struct AiRequest {
    task: String,
    prompt: Option<String>,
    sql: Option<String>,
    error: Option<String>,
    language: String,
    /// Hide values from the provider.
    mask: bool,
    /// Return what would be sent, without sending it.
    #[serde(default)]
    preview: bool,
    schema: Option<String>,
}

fn filled(value: Option<String>, max: usize) -> Result<String, AppError> {
    value
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty() && v.chars().count() <= max)
        .ok_or_else(|| AppError::invalid("The text is empty or too long."))
}

#[tauri::command]
pub async fn ask_ai(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    query_id: String,
    request: AiRequest,
) -> Result<Value, AppError> {
    let stop = Arc::new(Notify::new());
    sessions.running().insert(query_id.clone(), stop.clone());
    let result = tokio::select! {
        _ = stop.notified() => Err(AppError::new(400, "ai_error", "Cancelled.")),
        result = ask(&store, &sessions, &id, request) => result,
    };
    sessions.running().remove(&query_id);
    result
}

async fn ask(store: &Store, sessions: &Sessions, id: &str, request: AiRequest) -> Result<Value, AppError> {
    let target = store.get(id)?.target;
    let task = match request.task.as_str() {
        "generate" => Task::Generate { prompt: filled(request.prompt, 4_000)? },
        "explain" => Task::Explain { sql: filled(request.sql, 50_000)? },
        "fix" => Task::Fix { sql: filled(request.sql, 50_000)?, error: filled(request.error, 2_000)? },
        _ => return Err(AppError::invalid("Unknown task.")),
    };
    let (config, model) =
        store.ai_config()?.ok_or_else(|| AppError::new(409, "ai_not_configured", "Set up an AI provider first (AI settings)."))?;

    let scope = request.schema.as_deref();
    let default_schema = scope.unwrap_or(match target.engine {
        Engine::Postgres => "public",
        Engine::Mysql => &target.database,
        Engine::Sqlite => "main",
    });
    let hint = match &task {
        Task::Generate { prompt } => prompt,
        Task::Explain { sql } | Task::Fix { sql, .. } => sql,
    };
    // The session is released before the provider is called, so queries are not held up by it.
    let schema = {
        let mut live = open(store, sessions, id).await?;
        context::build(session(&mut live)?, hint, default_schema, scope).await?
    };

    let task = match task {
        Task::Fix { sql, error } => Task::Fix { error: redact_error(&error, &schema.identifiers, &sql), sql },
        other => other,
    };
    let mut masker = request.mask.then(|| Masker::new(target.engine, &schema.identifiers));
    let outgoing = match (&mut masker, task) {
        (None, task) => task,
        (Some(m), Task::Generate { prompt }) => Task::Generate { prompt: m.prose(&prompt)? },
        (Some(m), Task::Explain { sql }) => Task::Explain { sql: m.sql(&sql)? },
        // SQL first, so the same value gets the same stand-in in the error message.
        (Some(m), Task::Fix { sql, error }) => Task::Fix { sql: m.sql(&sql)?, error: m.prose(&error)? },
    };
    let sent = ai::user_prompt(&outgoing, &schema.text, &request.language);
    if request.preview {
        return Ok(json!({ "sent": sent }));
    }

    let system = ai::system_prompt(target.engine, &target.database, target.read_only, &request.language, scope);
    let answer = provider::complete(&config, &model, &system, &sent).await?;
    let answer = match &masker {
        Some(masker) => masker.restore(&answer)?,
        None => answer,
    };
    let (text, sql) = ai::parse_answer(&answer, !matches!(outgoing, Task::Explain { .. }));
    Ok(json!({ "text": text, "sql": sql, "sent": sent, "tables": schema.tables, "omitted": schema.omitted, "model": model }))
}
