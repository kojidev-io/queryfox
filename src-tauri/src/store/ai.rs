//! The one AI provider setup. Its key lives in the credential store.

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::{Store, from_text, now, to_text};
use crate::{
    ai::provider::{ProviderConfig, ProviderName},
    error::AppError,
};

const KEY: &str = "ai:key";

/// Provider, address and key as typed in the form.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTarget {
    pub provider: ProviderName,
    #[serde(default)]
    pub base_url: String,
    /// Left out: keep using the saved key (same provider and address only).
    pub api_key: Option<String>,
}

/// What the UI sees. The key itself is never returned.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiView {
    pub provider: ProviderName,
    pub base_url: String,
    pub model: String,
    pub has_key: bool,
    pub key_hint: Option<String>,
}

struct Row {
    provider: ProviderName,
    base_url: String,
    model: String,
    has_key: bool,
}

fn base_url(target: &AiTarget) -> Result<String, AppError> {
    if target.provider == ProviderName::Anthropic {
        return Ok(String::new());
    }
    let url = target.base_url.trim().trim_end_matches('/');
    let ok = url.len() <= 500
        && reqwest::Url::parse(url).is_ok_and(|u| {
            matches!(u.scheme(), "http" | "https")
                && u.username().is_empty()
                && u.password().is_none()
                && u.query().is_none()
                && u.fragment().is_none()
        });
    if ok { Ok(url.to_owned()) } else { Err(AppError::invalid("Enter a base URL starting with http:// or https://.")) }
}

impl Store {
    fn ai_row(&self) -> Result<Option<Row>, AppError> {
        let row = self
            .db()
            .query_row("SELECT provider, base_url, model, has_key FROM ai_settings WHERE id = 1", [], |row| {
                Ok(Row { provider: from_text(row, 0)?, base_url: row.get(1)?, model: row.get(2)?, has_key: row.get(3)? })
            })
            .optional()?;
        Ok(row)
    }

    pub fn ai_view(&self) -> Result<Option<AiView>, AppError> {
        let Some(row) = self.ai_row()? else { return Ok(None) };
        // Still shown when unreadable, so the user can see what is stored and enter the key again.
        let key = if row.has_key { self.secrets.get(KEY).unwrap_or_default() } else { String::new() };
        let key_hint = (key.len() >= 12).then(|| key[key.len() - 4..].to_owned());
        Ok(Some(AiView { provider: row.provider, base_url: row.base_url, model: row.model, has_key: row.has_key, key_hint }))
    }

    /// The provider to use for what was typed in the form. A saved key is only ever reused for the
    /// same provider and address, so it is never handed to a different server.
    pub fn ai_target(&self, target: &AiTarget) -> Result<ProviderConfig, AppError> {
        let base_url = base_url(target)?;
        let provider = target.provider;
        if let Some(key) = target.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
            if key.len() > 500 || !key.bytes().all(|b| b.is_ascii_graphic()) {
                return Err(AppError::invalid("The API key contains characters that are not allowed."));
            }
            return Ok(ProviderConfig { provider, base_url, api_key: key.to_owned() });
        }
        let row = self.ai_row()?;
        let same = row.as_ref().is_some_and(|r| r.provider == provider && r.base_url == base_url);
        let saved_key = row.is_some_and(|r| r.has_key);
        if same && saved_key {
            return Ok(ProviderConfig { provider, base_url, api_key: self.secrets.get(KEY)? });
        }
        // A local OpenAI-compatible server may need no key at all; Claude always does.
        if provider == ProviderName::Anthropic || (!same && saved_key) {
            return Err(AppError::new(400, "api_key_required", "Enter the API key for this provider and address."));
        }
        Ok(ProviderConfig { provider, base_url, api_key: String::new() })
    }

    pub fn save_ai(&self, target: &AiTarget, model: &str) -> Result<(), AppError> {
        let model = model.trim();
        if model.is_empty() || model.chars().count() > 200 {
            return Err(AppError::invalid("Choose a model."));
        }
        let config = self.ai_target(target)?;
        if config.api_key.is_empty() {
            self.secrets.delete(KEY)?;
        } else {
            self.secrets.set(KEY, &config.api_key)?;
        }
        self.db().execute(
            "INSERT OR REPLACE INTO ai_settings (id, provider, base_url, model, has_key, updated_at) VALUES (1, ?1, ?2, ?3, ?4, ?5)",
            params![to_text(config.provider), config.base_url, model, !config.api_key.is_empty(), now()],
        )?;
        Ok(())
    }

    /// The saved setup, ready to use.
    pub fn ai_config(&self) -> Result<Option<(ProviderConfig, String)>, AppError> {
        let Some(row) = self.ai_row()? else { return Ok(None) };
        let api_key = if row.has_key { self.secrets.get(KEY)? } else { String::new() };
        Ok(Some((ProviderConfig { provider: row.provider, base_url: row.base_url, api_key }, row.model)))
    }

    pub fn delete_ai(&self) -> Result<(), AppError> {
        self.secrets.delete(KEY)?;
        self.db().execute("DELETE FROM ai_settings", [])?;
        Ok(())
    }
}
