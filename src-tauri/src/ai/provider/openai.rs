//! Servers that speak the OpenAI format, including local ones.

use serde_json::{Value, json};

use super::{
    Model, ProviderConfig, failed,
    guard::guarded,
    transport::{json_body, send},
};
use crate::error::AppError;

/// Model lists also carry image, audio, embedding and agent models, which reject a chat request.
fn for_text(id: &str) -> bool {
    const OTHER: [&str; 17] = [
        "embed",
        "imagen",
        "image",
        "veo",
        "tts",
        "audio",
        "whisper",
        "transcribe",
        "realtime",
        "live",
        "dall-e",
        "sora",
        "moderation",
        "antigravity",
        "robotics",
        "computer-use",
        "deep-research",
    ];
    let id = id.to_lowercase();
    !OTHER.iter().chain(&["lyria", "aqa"]).any(|word| id.contains(word))
}

pub(super) async fn list_models(config: &ProviderConfig) -> Result<Vec<Model>, AppError> {
    let text = |m: &Value, key: &str| m[key].as_str().map(str::to_owned);
    let (client, url) = guarded(config, "/models")?;
    let mut request = client.get(url);
    if !config.api_key.is_empty() {
        request = request.bearer_auth(&config.api_key);
    }
    let body = json_body(send(request).await?).await?;
    let data = body["data"].as_array().ok_or_else(|| failed("bad_response"))?;
    let mut models: Vec<Model> = data
        .iter()
        .filter_map(|m| text(m, "id"))
        .filter(|id| for_text(id))
        .map(|id| id.strip_prefix("models/").map(str::to_owned).unwrap_or(id))
        .map(|id| Model { name: id.clone(), id })
        .collect();
    models.sort_by(|a, b| a.id.cmp(&b.id));
    return Ok(models);
}

pub(super) async fn complete(config: &ProviderConfig, model: &str, system: &str, user: &str) -> Result<String, AppError> {
    let (client, url) = guarded(config, "/chat/completions")?;
    let body = json!({ "model": model, "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }] });
    let mut request = client.post(url).json(&body);
    if !config.api_key.is_empty() {
        request = request.bearer_auth(&config.api_key);
    }
    let answer = json_body(send(request).await?).await?;
    let choice = &answer["choices"][0];
    if choice["finish_reason"] == "length" {
        return Err(failed("too_long"));
    }
    return choice["message"]["content"].as_str().filter(|c| !c.is_empty()).map(str::to_owned).ok_or_else(|| failed("bad_response"));
}
