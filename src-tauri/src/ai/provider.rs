//! Talking to Claude, or to any server that speaks the OpenAI format.

use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    time::Duration,
};

use reqwest::{
    Client, RequestBuilder, Response, Url,
    dns::{Addrs, Name, Resolve, Resolving},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::error::AppError;

const ANTHROPIC_URL: &str = "https://api.anthropic.com";
const API_VERSION: &str = "2026-10-21";
const MAX_TOKENS: u32 = 16_000;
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

fn is_private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || matches!(v4.octets(), [100, 64..=127, ..]),
        IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00,
    }
}

/// Never reachable: link-local (cloud metadata), unspecified, multicast and reserved addresses.
fn is_forbidden(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let first = v4.octets()[0];
            first == 0 || first >= 224 || v4.is_link_local()
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            // NAT64 and IPv4-translated forms carry an IPv4 address in their last 32 bits.
            let embedded = matches!(s, [0x64, 0xff9b, 0, 0, 0, 0, ..] | [0, 0, 0, 0, 0xffff, 0, ..]).then(|| {
                let o = v6.octets();
                IpAddr::V4(Ipv4Addr::new(o[12], o[13], o[14], o[15]))
            });
            embedded.is_some_and(is_forbidden)
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xffc0) == 0xfe80
                || v6 == Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)
        }
    }
}

/// Plain HTTP with a key is only for servers that do not cross the internet.
#[derive(Clone, Copy)]
struct Guard {
    secure: bool,
    has_key: bool,
}

impl Guard {
    fn allows(self, ip: IpAddr) -> bool {
        !is_forbidden(ip) && (self.secure || !self.has_key || is_private(ip))
    }
}

/// Checked at the moment of connecting, so DNS cannot change in between.
impl Resolve for Guard {
    fn resolve(&self, name: Name) -> Resolving {
        let guard = *self;
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            if found.is_empty() || !found.iter().all(|a| guard.allows(a.ip())) {
                return Err("address not allowed".into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

/// A client and address for a user-chosen server. Redirects and proxies are not used, so the address
/// that was checked is the one that receives the key.
fn guarded(config: &ProviderConfig, path: &str) -> Result<(Client, Url), AppError> {
    let url = Url::parse(&format!("{}{path}", config.base_url)).map_err(|_| failed("blocked"))?;
    let guard = Guard { secure: url.scheme() == "https", has_key: !config.api_key.is_empty() };
    let literal = url.host_str().and_then(|h| h.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>().ok());
    if literal.is_some_and(|ip| !guard.allows(ip)) || matches!(url.host_str(), Some("metadata.google.internal" | "metadata")) {
        return Err(failed("blocked"));
    }
    let client = Client::builder()
        .dns_resolver(std::sync::Arc::new(guard))
        .redirect(Policy::none())
        .no_proxy()
        .timeout(TIMEOUT)
        .build()
        .map_err(|_| failed("unavailable"))?;
    Ok((client, url))
}

/// One retry for failures that usually pass.
async fn send(request: RequestBuilder) -> Result<Response, AppError> {
    let again = request.try_clone();
    let mut outcome = request.send().await;
    let transient = match &outcome {
        Ok(r) => r.status() == 429 || r.status().is_server_error(),
        Err(e) => e.is_connect(),
    };
    if transient && let Some(again) = again {
        tokio::time::sleep(Duration::from_secs(1)).await;
        outcome = again.send().await;
    }
    let response = outcome.map_err(|e| {
        // The error text can carry the URL, but never the headers that hold the key.
        log::warn!("ai: {e:?}");
        failed("unavailable")
    })?;
    if response.status().is_success() { Ok(response) } else { Err(status_error(response.status().as_u16())) }
}

async fn json_body(mut response: Response) -> Result<Value, AppError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| failed("unavailable"))? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_RESPONSE_BYTES {
            return Err(failed("bad_response"));
        }
    }
    serde_json::from_slice(&body).map_err(|_| failed("bad_response"))
}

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

pub async fn list_models(config: &ProviderConfig) -> Result<Vec<Model>, AppError> {
    let text = |m: &Value, key: &str| m[key].as_str().map(str::to_owned);
    if config.provider == ProviderName::Openai {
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
struct Stream {
    pending: Vec<u8>,
    text: String,
    stop_reason: Option<String>,
}

impl Stream {
    fn push(&mut self, chunk: &[u8]) -> Result<(), AppError> {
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

    fn finish(self) -> Result<String, AppError> {
        match self.stop_reason.as_deref() {
            Some("refusal") => Err(failed("refused")),
            Some("max_tokens") => Err(failed("too_long")),
            Some(_) => Ok(self.text),
            // The connection closed before the answer was complete.
            None => Err(failed("unavailable")),
        }
    }
}

pub async fn complete(config: &ProviderConfig, model: &str, system: &str, user: &str) -> Result<String, AppError> {
    if config.provider == ProviderName::Openai {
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

#[cfg(test)]
mod tests {
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    use super::*;

    #[test]
    fn reads_a_streamed_answer_split_anywhere() {
        let sse = "event: content_block_delta\r\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Halo é\"}}\r\n\r\n\
                   data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n";
        let mut stream = Stream::default();
        for byte in sse.as_bytes() {
            stream.push(&[*byte]).unwrap();
        }
        assert_eq!(stream.finish().unwrap(), "Halo é");
        let mut refused = Stream::default();
        refused.push(b"data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"}}\n").unwrap();
        assert!(refused.finish().unwrap_err().message.contains("declined"));
        assert!(Stream::default().finish().is_err());
    }

    #[test]
    fn keeps_keys_away_from_unsafe_addresses() {
        let config = |url: &str, key: &str| ProviderConfig { provider: ProviderName::Openai, base_url: url.into(), api_key: key.into() };
        for url in ["http://169.254.169.254/v1", "https://[fe80::1]/v1", "http://8.8.8.8/v1", "http://[::ffff:169.254.1.1]/v1"] {
            assert!(guarded(&config(url, "k"), "/models").is_err(), "{url}");
        }
        for url in ["http://127.0.0.1:11434/v1", "http://192.168.1.2/v1", "https://api.openai.com/v1"] {
            assert!(guarded(&config(url, "k"), "/models").is_ok(), "{url}");
        }
    }

    /// Answers one request with the given JSON.
    async fn server(body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            let _ = socket.read(&mut request).await;
            let reply = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            socket.write_all(reply.as_bytes()).await.unwrap();
        });
        url
    }

    #[test]
    fn talks_to_an_openai_compatible_server() {
        tauri::async_runtime::block_on(async {
            let config = |base_url| ProviderConfig { provider: ProviderName::Openai, base_url, api_key: String::new() };
            let list = server(r#"{"data":[{"id":"models/b"},{"id":"a"},{"id":"text-embedding-3"}]}"#).await;
            let ids: Vec<String> = list_models(&config(list)).await.unwrap().into_iter().map(|m| m.id).collect();
            assert_eq!(ids, ["a", "b"]);
            let chat = server(r#"{"choices":[{"message":{"content":"hi"},"finish_reason":"stop"}]}"#).await;
            assert_eq!(complete(&config(chat), "a", "s", "u").await.unwrap(), "hi");
        });
    }
}
