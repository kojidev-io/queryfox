//! Talking to Claude, or to any server that speaks the OpenAI format.

mod anthropic;
mod guard;
mod openai;
#[cfg(test)]
mod tests;
mod transport;

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::AppError;

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderName {
    Anthropic,
    Openai,
}

pub struct ProviderConfig {
    pub provider: ProviderName,
    /// Only for OpenAI-compatible servers; empty for Claude.
    pub base_url: String,
    /// Empty for local servers that need none.
    pub api_key: String,
}

#[derive(Serialize)]
pub struct Model {
    pub id: String,
    pub name: String,
}

/// Safe to show to the user: provider responses are never copied into these.
fn failed(code: &str) -> AppError {
    let message = match code {
        "auth" => "The AI provider rejected the API key.",
        "not_found" => "The AI provider does not know this model or address. Check the model and base URL.",
        "rate_limited" => "The AI provider is rate limiting this key, or its quota is used up.",
        "unavailable" => "The AI provider could not be reached. Try again later.",
        "rejected" => "The AI provider rejected the request. This model may not work with chat requests: pick another one.",
        "blocked" => "This base URL is not allowed. Use HTTPS, or HTTP only for a server on your own network.",
        "refused" => "The model declined to answer this request.",
        "too_long" => "The answer was cut off because it grew too long. Ask for something smaller.",
        _ => "The AI provider answered with something unexpected. Check the base URL.",
    };
    AppError::new(502, "ai_error", message)
}

fn status_error(status: u16) -> AppError {
    failed(match status {
        401 | 403 => "auth",
        404 => "not_found",
        429 => "rate_limited",
        500.. => "unavailable",
        300..=399 => "bad_response",
        _ => "rejected",
    })
}

pub async fn list_models(config: &ProviderConfig) -> Result<Vec<Model>, AppError> {
    match config.provider {
        ProviderName::Openai => openai::list_models(config).await,
        ProviderName::Anthropic => anthropic::list_models(config).await,
    }
}

pub async fn complete(config: &ProviderConfig, model: &str, system: &str, user: &str) -> Result<String, AppError> {
    match config.provider {
        ProviderName::Openai => openai::complete(config, model, system, user).await,
        ProviderName::Anthropic => anthropic::complete(config, model, system, user).await,
    }
}
