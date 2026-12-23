//! Claude, with streamed answers.

use reqwest::{Client, RequestBuilder, Url, redirect::Policy};
use serde_json::{Value, json};

use super::{
    MAX_RESPONSE_BYTES, Model, ProviderConfig, TIMEOUT, failed,
    transport::{json_body, send},
};
use crate::error::AppError;

const ANTHROPIC_URL: &str = "https://api.anthropic.com";
const API_VERSION: &str = "2026-10-21";
const MAX_TOKENS: u32 = 16_000;

fn anthropic_client() -> Result<Client, AppError> {
    Client::builder()
        .redirect(Policy::none())
        // Between chunks, not for the whole answer: long streams are fine.
        .read_timeout(TIMEOUT)
        .build()
        .map_err(|_| failed("unavailable"))
}

fn anthropic(request: RequestBuilder, key: &str) -> RequestBuilder {
    request.header("x-api-key", key).header("anthropic-version", API_VERSION)
}

pub(super) async fn list_models(config: &ProviderConfig) -> Result<Vec<Model>, AppError> {
    let text = |m: &Value, key: &str| m[key].as_str().map(str::to_owned);
    let client = anthropic_client()?;
    let mut models = Vec::new();
    let mut after: Option<String> = None;
    // Bounded, in case a page keeps claiming there is another.
    for _ in 0..20 {
        let mut query = vec![("limit", "1000".to_owned())];
        query.extend(after.take().map(|id| ("after_id", id)));
        let url = Url::parse_with_params(&format!("{ANTHROPIC_URL}/v1/models"), &query).map_err(|_| failed("bad_response"))?;
        let body = json_body(send(anthropic(client.get(url), &config.api_key)).await?).await?;
        for m in body["data"].as_array().ok_or_else(|| failed("bad_response"))? {
            if let Some(id) = text(m, "id") {
                models.push(Model { name: text(m, "display_name").unwrap_or_else(|| id.clone()), id });
            }
        }
        match (body["has_more"] == true, text(&body, "last_id")) {
            (true, Some(id)) => after = Some(id),
            _ => break,
        }
    }
    Ok(models)
}

/// Models that accept automatic server-side fallback when a safety classifier declines a request.
fn with_fallback(model: &str) -> bool {
    ["claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"].iter().any(|m| model.starts_with(m))
}

/// The text and stop reason of a streamed answer, fed one network chunk at a time.
#[derive(Default)]
pub(super) struct Stream {
    pending: Vec<u8>,
    text: String,
    stop_reason: Option<String>,
}

impl Stream {
    pub(super) fn push(&mut self, chunk: &[u8]) -> Result<(), AppError> {
        self.pending.extend_from_slice(chunk);
        // Whole lines only, so a character split between chunks is never decoded in half.
        while let Some(end) = self.pending.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=end).collect();
            let Some(data) = line.strip_prefix(b"data:") else { continue };
            let event: Value = serde_json::from_slice(data).map_err(|_| failed("bad_response"))?;
            match event["type"].as_str() {
                Some("content_block_delta") if event["delta"]["type"] == "text_delta" => {
                    self.text.push_str(event["delta"]["text"].as_str().unwrap_or_default());
                }
                Some("message_delta") => {
                    if let Some(reason) = event["delta"]["stop_reason"].as_str() {
                        self.stop_reason = Some(reason.to_owned());
                    }
                }
                Some("error") => return Err(failed("unavailable")),
                _ => {}
            }
        }
        if self.text.len() > MAX_RESPONSE_BYTES || self.pending.len() > MAX_RESPONSE_BYTES {
            return Err(failed("bad_response"));
        }
        Ok(())
    }

    pub(super) fn finish(self) -> Result<String, AppError> {
        match self.stop_reason.as_deref() {
            Some("refusal") => Err(failed("refused")),
            Some("max_tokens") => Err(failed("too_long")),
            Some(_) => Ok(self.text),
            // The connection closed before the answer was complete.
            None => Err(failed("unavailable")),
        }
    }
}

pub(super) async fn complete(config: &ProviderConfig, model: &str, system: &str, user: &str) -> Result<String, AppError> {
    let mut body = json!({
        "model": model, "max_tokens": MAX_TOKENS, "stream": true, "system": system,
        "messages": [{ "role": "user", "content": user }],
    });
    let mut request = anthropic(anthropic_client()?.post(format!("{ANTHROPIC_URL}/v1/messages")), &config.api_key);
    if with_fallback(model) {
        body["fallbacks"] = "default".into();
        request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    let mut response = send(request.json(&body)).await?;
    let mut stream = Stream::default();
    while let Some(chunk) = response.chunk().await.map_err(|_| failed("unavailable"))? {
        stream.push(&chunk)?;
    }
    stream.finish()
}
