//! Calendar event routes. Every route requires an authenticated owner.

use super::auth::principal;
use super::together;
use super::{error, error_with, json, no_content, read_json};
use crate::{bindings, d1::D1EventRepository, entropy::WebCryptoEntropy, try_or_respond};
use directory_core::calendar::{CalendarError, CalendarService, EventPatch, NewEvent, Split};
use directory_core::identity::Principal;
use directory_core::together::{Action, Kind};
use serde_json::json as body;
use worker::{Date, Request, Response, Result, RouteContext};

fn calendar_error(e: CalendarError) -> Result<Response> {
    match e {
        CalendarError::Invalid(field, why) => {
            error_with(400, "invalid_input", format!("{field}: {why}"))
        }
        CalendarError::Exists => error(409, "exists"),
        CalendarError::NotFound => error(404, "not_found"),
        CalendarError::Backend(detail) => {
            worker::console_error!("calendar backend error: {detail}");
            error(502, "backend_unavailable")
        }
    }
}

struct Ctx {
    repo: D1EventRepository,
    principal: Principal,
}

impl Ctx {
    fn service(&self) -> CalendarService<'_, D1EventRepository, WebCryptoEntropy> {
        CalendarService::new(
            &self.repo,
            &WebCryptoEntropy,
            Date::now().as_millis() as i64,
        )
    }
}

async fn ctx(req: &Request, rc: &RouteContext<()>) -> Result<std::result::Result<Ctx, Response>> {
    let p = match principal(req, &rc.env).await? {
        Ok(p) => p,
        Err(resp) => return Ok(Err(resp)),
    };
    Ok(Ok(Ctx {
        repo: D1EventRepository::new(rc.env.d1(bindings::DB)?),
        principal: p,
    }))
}

fn id_param(rc: &RouteContext<()>) -> String {
    rc.param("id").cloned().unwrap_or_default()
}

/// Every event (not expanded); clients expand repeats for any range offline.
pub async fn list(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().list(&c.principal).await {
        Ok(events) => json(200, &body!({ "events": events })),
        Err(e) => calendar_error(e),
    }
}

/// `?from=&to=` (inclusive dates): occurrences with repeats expanded.
pub async fn agenda(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let url = req.url()?;
    let get = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    };
    match c
        .service()
        .agenda(&c.principal, &get("from"), &get("to"))
        .await
    {
        Ok(occurrences) => json(200, &body!({ "occurrences": occurrences })),
        Err(e) => calendar_error(e),
    }
}

pub async fn create(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let raw: serde_json::Value = try_or_respond!(read_json(&mut req).await?);
    let input: NewEvent = match serde_json::from_value(raw.clone()) {
        Ok(v) => v,
        Err(e) => return super::error_with(400, "invalid_json", e.to_string()),
    };
    match c.service().create(&c.principal, input).await {
        Ok(e) => {
            super::together::apply_level(
                &rc.env,
                &c.principal,
                directory_core::together::Kind::Event,
                &e.id,
                &raw,
            )
            .await;
            json(201, &e)
        }
        Err(e) => calendar_error(e),
    }
}

pub async fn update(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let raw: serde_json::Value = try_or_respond!(read_json(&mut req).await?);
    let patch: EventPatch = match serde_json::from_value(raw.clone()) {
        Ok(p) => p,
        Err(e) => return error_with(400, "invalid_json", e.to_string()),
    };
    if let Some(resp) = together::intercept(
        &rc.env,
        &c.principal,
        Kind::Event,
        &id_param(&rc),
        Action::Update,
        raw,
    )
    .await?
    {
        return Ok(resp);
    }
    match c
        .service()
        .update(&c.principal, &id_param(&rc), patch)
        .await
    {
        Ok(e) => json(200, &e),
        Err(e) => calendar_error(e),
    }
}

/// Cancel, move, or end part of a repeating series in one transaction.
pub async fn split(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: Split = try_or_respond!(read_json(&mut req).await?);
    if together::is_shared(&rc.env, Kind::Event, &id_param(&rc)).await? {
        return error_with(
            409,
            "shared",
            "propose changes to a shared series from Together",
        );
    }
    match c.service().split(&c.principal, &id_param(&rc), input).await {
        Ok(r) => json(200, &r),
        Err(e) => calendar_error(e),
    }
}

pub async fn delete(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    if let Some(resp) = together::intercept(
        &rc.env,
        &c.principal,
        Kind::Event,
        &id_param(&rc),
        Action::Delete,
        serde_json::Value::Null,
    )
    .await?
    {
        return Ok(resp);
    }
    match c.service().delete(&c.principal, &id_param(&rc)).await {
        Ok(()) => no_content(),
        Err(e) => calendar_error(e),
    }
}
