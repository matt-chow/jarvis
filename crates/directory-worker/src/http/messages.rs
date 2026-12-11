//! Partner chat and comments (D-057). Members of the household only;
//! assistants have no access (`oauth::allows` has no `messages` root).

use super::auth::principal;
use super::{error, error_with, json, no_content, read_json};
use crate::d1::{D1MessageRepository, D1NotificationRepository};
use crate::{bindings, entropy::WebCryptoEntropy, push, try_or_respond};
use directory_core::identity::Principal;
use directory_core::messages::{MessageError, MessageService, NewMessage};
use serde::Deserialize;
use serde_json::json as body;
use worker::{Date, Request, Response, Result, RouteContext};

fn message_error(e: MessageError) -> Result<Response> {
    match e {
        MessageError::NoPartner => error(409, "no_partner"),
        MessageError::NotFound => error(404, "not_found"),
        MessageError::Invalid(field, why) => {
            error_with(400, "invalid_input", format!("{field}: {why}"))
        }
        MessageError::Backend(detail) => {
            worker::console_error!("messages backend error: {detail}");
            error(502, "backend_unavailable")
        }
    }
}

struct Ctx {
    repo: D1MessageRepository,
    notices: D1NotificationRepository,
    principal: Principal,
    now: i64,
}

impl Ctx {
    fn service(
        &self,
    ) -> MessageService<'_, D1MessageRepository, D1NotificationRepository, WebCryptoEntropy> {
        MessageService::new(&self.repo, &self.notices, &WebCryptoEntropy, self.now)
    }
}

async fn ctx(req: &Request, rc: &RouteContext<()>) -> Result<std::result::Result<Ctx, Response>> {
    let p = match principal(req, &rc.env).await? {
        Ok(p) => p,
        Err(resp) => return Ok(Err(resp)),
    };
    Ok(Ok(Ctx {
        repo: D1MessageRepository::new(rc.env.d1(bindings::DB)?),
        notices: D1NotificationRepository::new(rc.env.d1(bindings::DB)?),
        principal: p,
        now: Date::now().as_millis() as i64,
    }))
}

fn query(req: &Request, key: &str) -> Option<String> {
    req.url()
        .ok()?
        .query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

/// `GET /api/v1/messages?thread=chat[&before=<ms>]`: the newest page, oldest first.
pub async fn list(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let thread = query(&req, "thread").unwrap_or_default();
    let before = match query(&req, "before").map(|b| b.parse::<i64>()) {
        None => None,
        Some(Ok(b)) => Some(b),
        Some(Err(_)) => return error_with(400, "invalid_input", "before: must be a number"),
    };
    match c.service().list(&c.principal, &thread, before).await {
        Ok(page) => json(200, &page),
        Err(e) => message_error(e),
    }
}

/// `POST /api/v1/messages`: 201 when stored, 200 when the outbox retried a
/// message that was already stored. A new message is pushed to the partner now
/// (best effort; the cron retries).
pub async fn send(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    if let Some(r) = super::together::over_quota(&rc.env, &c.principal.user_id, c.now).await? {
        return Ok(r);
    }
    let input: NewMessage = try_or_respond!(read_json(&mut req).await?);
    let (m, created) = match c.service().send(&c.principal, input).await {
        Ok(r) => r,
        Err(e) => return message_error(e),
    };
    if created {
        if let Err(e) = push::deliver(&rc.env, c.now).await {
            worker::console_error!("messages: immediate push failed: {e}");
        }
    }
    json(if created { 201 } else { 200 }, &m)
}

#[derive(Deserialize)]
struct ReadBody {
    thread: String,
    at: i64,
}

/// `POST /api/v1/messages/read`: move the caller's read marker forward.
pub async fn read(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: ReadBody = try_or_respond!(read_json(&mut req).await?);
    match c
        .service()
        .mark_read(&c.principal, &input.thread, input.at)
        .await
    {
        Ok(()) => no_content(),
        Err(e) => message_error(e),
    }
}

/// `GET /api/v1/messages/unread`: unread counts per thread.
pub async fn unread(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().unread(&c.principal).await {
        Ok(threads) => {
            let total: u32 = threads.iter().map(|t| t.count).sum();
            json(200, &body!({ "total": total, "threads": threads }))
        }
        Err(e) => message_error(e),
    }
}
