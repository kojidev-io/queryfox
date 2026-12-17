use serde::Serialize;

/// What the UI receives when a command fails. `code` matches what the React code already checks for.
#[derive(Debug, Serialize)]
pub struct AppError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
    /// Extra fields the UI reads, e.g. `position` or `risk`.
    #[serde(flatten)]
    pub details: serde_json::Map<String, serde_json::Value>,
}

impl AppError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        Self { status, code, message: message.into(), details: Default::default() }
    }
    pub fn with(mut self, key: &str, value: serde_json::Value) -> Self {
        if !value.is_null() {
            self.details.insert(key.to_owned(), value);
        }
        self
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(400, "invalid_input", message)
    }
    pub fn not_found() -> Self {
        Self::new(404, "not_found", "Connection not found.")
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
            return Self::new(409, "name_taken", "A connection with this name already exists.");
        }
        log::error!("local store: {e}");
        Self::new(500, "store_failed", "Could not read or write the local data file.")
    }
}
