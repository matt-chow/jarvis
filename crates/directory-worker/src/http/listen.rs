//! Listen Together (D-058). Members of the household only; assistants have
//! no access (`oauth::allows` has no `listen` root).

use super::auth::principal;
use super::{error, error_with, json, read_json};
use crate::d1::D1ListenRepository;
use crate::{bindings, r2::R2Blobs, try_or_respond};
use directory_core::identity::Principal;
use directory_core::listen::{Change, ListenError, ListenService, Session};
use serde_json::json as body;
use worker::{Date, Request, Response, Result, RouteContext};

struct Ctx {
    repo: D1ListenRepository,
    principal: Principal,
    now: i64,
}

impl Ctx {
    fn service(&self) -> ListenService<'_, D1ListenRepository> {
        ListenService::new(&self.repo, self.now)
    }

    /// The session with the server clock, so clients can line theirs up.
    fn state(&self, status: u16, s: &Session) -> Result<Response> {
        json(status, &body!({ "session": s, "now": self.now }))
    }

    fn fail(&self, e: ListenError) -> Result<Response> {
        match e {
            ListenError::NoPartner => error(409, "no_partner"),
            ListenError::NotFound => error(404, "not_found"),
            ListenError::Conflict(s) => json(
                409,
                &body!({ "error": "conflict", "session": s, "now": self.now }),
            ),
            ListenError::Invalid(field, why) => {
                error_with(400, "invalid_input", format!("{field}: {why}"))
            }
            ListenError::Backend(detail) => {
                worker::console_error!("listen backend error: {detail}");
                error(502, "backend_unavailable")
            }
        }
    }
}

async fn ctx(req: &Request, rc: &RouteContext<()>) -> Result<std::result::Result<Ctx, Response>> {
    let p = match principal(req, &rc.env).await? {
        Ok(p) => p,
        Err(resp) => return Ok(Err(resp)),
    };
    Ok(Ok(Ctx {
        repo: D1ListenRepository::new(&rc.env)?,
        principal: p,
        now: Date::now().as_millis() as i64,
    }))
}

/// `GET /api/v1/listen`: the household's session and the server clock.
pub async fn get(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().get(&c.principal).await {
        Ok(s) => c.state(200, &s),
        Err(e) => c.fail(e),
    }
}

/// `PUT /api/v1/listen`: change the queue or transport, based on `version`.
/// A stale version answers 409 with the current session.
pub async fn change(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let change: Change = try_or_respond!(read_json(&mut req).await?);
    match c.service().change(&c.principal, change).await {
        Ok(s) => c.state(200, &s),
        Err(e) => c.fail(e),
    }
}

/// `GET /api/v1/listen/files/:id/content`: stream a shared audio file,
/// whichever partner owns it.
pub async fn content(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let id = rc.param("id").cloned().unwrap_or_default();
    let entry = match c.service().file(&c.principal, &id).await {
        Ok(f) => f,
        Err(e) => return c.fail(e),
    };
    let blobs = R2Blobs::new(rc.env.bucket(bindings::FILES)?);
    super::files::stream(&req, &blobs, &entry).await
}
