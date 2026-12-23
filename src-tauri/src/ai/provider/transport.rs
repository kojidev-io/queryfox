//! Sending a request and reading the answer, with limits.

use std::time::Duration;

use reqwest::{RequestBuilder, Response};
use serde_json::Value;

use super::{MAX_RESPONSE_BYTES, failed, status_error};
use crate::error::AppError;

/// One retry for failures that usually pass.
pub(super) async fn send(request: RequestBuilder) -> Result<Response, AppError> {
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

pub(super) async fn json_body(mut response: Response) -> Result<Value, AppError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| failed("unavailable"))? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_RESPONSE_BYTES {
            return Err(failed("bad_response"));
        }
    }
    serde_json::from_slice(&body).map_err(|_| failed("bad_response"))
}
