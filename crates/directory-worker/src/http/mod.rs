//! HTTP layer: translate requests into core calls and core results into JSON.
//! No business rules here.

pub mod auth;
pub mod automations;
pub mod backup;
pub mod blocks;
pub mod budget;
pub mod categories;
pub mod diagnostics;
pub mod events;
pub mod export;
pub mod files;
pub mod habits;
pub mod health;
pub mod inbox;
pub mod jarvis;
pub mod journal;
pub mod library;
pub mod links;
pub mod listen;
pub mod mcp;
pub mod messages;
pub mod music;
pub mod notes;
pub mod notifications;
pub mod oauth;
pub mod preferences;
pub mod projects;
pub mod reminders;
pub mod search;
pub mod shared_budget;
pub mod tasks;
pub mod together;

use serde::de::DeserializeOwned;
use serde::Serialize;
use worker::{Headers, Request, Response, Result};

/// JSON request bodies larger than this are rejected before parsing.
pub(crate) const MAX_JSON_BYTES: usize = 64 * 1024;

#[derive(Serialize)]
struct ErrorBody<'a> {
    error: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

/// API responses are private and never cached by browsers or intermediaries.
pub fn harden(headers: &mut Headers) -> Result<()> {
    headers.set("Cache-Control", "no-store")?;
    headers.set("X-Content-Type-Options", "nosniff")?;
    Ok(())
}

pub fn json<T: Serialize>(status: u16, body: &T) -> Result<Response> {
    let mut resp = Response::from_json(body)?.with_status(status);
    harden(resp.headers_mut())?;
    Ok(resp)
}

pub fn error(status: u16, code: &str) -> Result<Response> {
    json(
        status,
        &ErrorBody {
            error: code,
            message: None,
        },
    )
}

pub fn error_with(status: u16, code: &str, message: impl Into<String>) -> Result<Response> {
    json(
        status,
        &ErrorBody {
            error: code,
            message: Some(message.into()),
        },
    )
}

pub fn no_content() -> Result<Response> {
    let mut resp = Response::empty()?.with_status(204);
    harden(resp.headers_mut())?;
    Ok(resp)
}

/// Parse a JSON body of at most 64 KiB; `Err(response)` is a ready 4xx.
pub async fn read_json<T: DeserializeOwned>(
    req: &mut Request,
) -> Result<std::result::Result<T, Response>> {
    read_json_limited(req, MAX_JSON_BYTES).await
}

/// `read_json` with a route-specific byte limit (e.g. long note bodies).
pub async fn read_json_limited<T: DeserializeOwned>(
    req: &mut Request,
    max_bytes: usize,
) -> Result<std::result::Result<T, Response>> {
    let declared = req
        .headers()
        .get("Content-Length")?
        .and_then(|v| v.parse::<usize>().ok());
    if declared.is_some_and(|n| n > max_bytes) {
        return Ok(Err(error(413, "too_large")?));
    }
    let bytes = req.bytes().await?;
    if bytes.len() > max_bytes {
        return Ok(Err(error(413, "too_large")?));
    }
    match serde_json::from_slice(&bytes) {
        Ok(v) => Ok(Ok(v)),
        Err(e) => Ok(Err(error_with(400, "invalid_json", e.to_string())?)),
    }
}

/// Early-return a ready response from a `Result<Result<T, Response>>`.
#[macro_export]
macro_rules! try_or_respond {
    ($e:expr) => {
        match $e {
            Ok(v) => v,
            Err(resp) => return Ok(resp),
        }
    };
}
