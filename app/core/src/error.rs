//! Fehler mit HTTP-Status, festem Code (übersetzt die Oberfläche) und Werten für Platzhalter.
//! Der deutsche Text entspricht dem PowerShell-Server; er dient dem Protokoll und als Ersatz,
//! falls die Oberfläche einen Code nicht kennt.

use serde_json::{Map, Value};
use std::fmt;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
    pub params: Map<String, Value>,
}

pub type ApiResult<T> = Result<T, ApiError>;

/// Ungültige Anfrage (400)
pub(crate) fn bad(code: &'static str, msg: &str) -> ApiError {
    ApiError::new(400, code, msg)
}

impl ApiError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        ApiError { status, code, message: message.into(), params: Map::new() }
    }

    /// Wert für einen Platzhalter anhängen.
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.params.insert(key.to_string(), value.into());
        self
    }

    /// Unerwarteter Fehler (Datei nicht schreibbar o. Ä.). Details gehen ins Protokoll, nicht ins Fenster.
    pub fn internal(detail: impl fmt::Display) -> Self {
        ApiError::new(500, "internal", detail.to_string())
    }

    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("error".into(), Value::String(self.message.clone()));
        m.insert("code".into(), Value::String(self.code.to_string()));
        if !self.params.is_empty() {
            m.insert("params".into(), Value::Object(self.params.clone()));
        }
        Value::Object(m)
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for ApiError {}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        ApiError::internal(e)
    }
}
