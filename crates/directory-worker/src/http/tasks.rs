//! Task routes. Every route requires an authenticated owner.

use super::auth::principal;
use super::automations;
use super::together;
use super::{error, error_with, json, no_content, read_json};
use crate::d1::{D1ProjectRepository, D1TaskRepository};
use crate::{bindings, entropy::WebCryptoEntropy, try_or_respond};
use directory_core::automations::Event;
use directory_core::identity::Principal;
use directory_core::planner;
use directory_core::projects::ProjectRepository;
use directory_core::tasks::{Filter, NewTask, Status, Task, TaskError, TaskPatch, TaskService};
use directory_core::together::{Action, Kind};
use serde::Serialize;
use serde_json::Value;
use worker::{Date, Env, Request, Response, Result, RouteContext};

fn task_error(e: TaskError) -> Result<Response> {
    match e {
        TaskError::Invalid(field, why) => {
            error_with(400, "invalid_input", format!("{field}: {why}"))
        }
        TaskError::Exists => error(409, "exists"),
        TaskError::NotFound => error(404, "not_found"),
        TaskError::Backend(detail) => {
            worker::console_error!("tasks backend error: {detail}");
            error(502, "backend_unavailable")
        }
    }
}

struct Ctx {
    repo: D1TaskRepository,
    principal: Principal,
}

impl Ctx {
    fn service(&self) -> TaskService<'_, D1TaskRepository, WebCryptoEntropy> {
        TaskService::new(
            &self.repo,
            &WebCryptoEntropy,
            Date::now().as_millis() as i64,
        )
    }
}

async fn ctx(req: &Request, rc: &RouteContext<()>) -> Result<std::result::Result<Ctx, Response>> {
    let principal = match principal(req, &rc.env).await? {
        Ok(p) => p,
        Err(resp) => return Ok(Err(resp)),
    };
    Ok(Ok(Ctx {
        repo: D1TaskRepository::new(rc.env.d1(bindings::DB)?),
        principal,
    }))
}

fn id_param(rc: &RouteContext<()>) -> String {
    rc.param("id").cloned().unwrap_or_default()
}

#[derive(Serialize)]
struct ListBody<T: Serialize> {
    tasks: Vec<T>,
}

pub async fn list(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let url = req.url()?;
    let filter = match url.query_pairs().find(|(k, _)| k == "status") {
        None => Filter::All,
        Some((_, v)) => match Filter::parse(&v) {
            Some(f) => f,
            None => {
                return error_with(
                    400,
                    "invalid_input",
                    "status: expected all, open, or closed",
                )
            }
        },
    };
    match c.service().list(&c.principal, filter).await {
        Ok(tasks) => json(200, &ListBody { tasks }),
        Err(e) => task_error(e),
    }
}

pub async fn create(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let raw: serde_json::Value = try_or_respond!(read_json(&mut req).await?);
    let input: NewTask = match serde_json::from_value(raw.clone()) {
        Ok(v) => v,
        Err(e) => return super::error_with(400, "invalid_json", e.to_string()),
    };
    match c.service().create(&c.principal, input).await {
        Ok(task) => {
            super::together::apply_level(
                &rc.env,
                &c.principal,
                directory_core::together::Kind::Task,
                &task.id,
                &raw,
            )
            .await;
            json(201, &task)
        }
        Err(e) => task_error(e),
    }
}

pub async fn get(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().get(&c.principal, &id_param(&rc)).await {
        Ok(task) => json(200, &task),
        Err(e) => task_error(e),
    }
}

pub async fn update(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let raw: Value = try_or_respond!(read_json(&mut req).await?);
    let id = id_param(&rc);
    let patch: TaskPatch = match serde_json::from_value(raw.clone()) {
        Ok(p) => p,
        Err(e) => return error_with(400, "invalid_json", e.to_string()),
    };
    if let Some(resp) =
        together::intercept(&rc.env, &c.principal, Kind::Task, &id, Action::Update, raw).await?
    {
        return Ok(resp);
    }
    let was_open = c
        .service()
        .get(&c.principal, &id)
        .await
        .is_ok_and(|t| t.status.is_open());
    match c.service().update(&c.principal, &id, patch).await {
        Ok(task) => {
            if was_open && task.status == Status::Done {
                completed(&automations::local_date(&req), &rc.env, &c.principal, &task).await;
            }
            json(200, &task)
        }
        Err(e) => task_error(e),
    }
}

/// Fire "task completed" automations (D-024).
/// `date` is the caller's local date (the day the automation records).
pub(crate) async fn completed(date: &str, env: &Env, p: &Principal, task: &Task) {
    super::reminders::task_completed(env, p, &task.id).await;
    let project_name = match (&task.project_id, env.d1(bindings::DB)) {
        (Some(id), Ok(db)) => D1ProjectRepository::new(db)
            .get(&p.user_id, id)
            .await
            .ok()
            .flatten()
            .map(|pr| pr.name),
        _ => None,
    };
    let event = Event::TaskCompleted {
        title: task.title.clone(),
        project_id: task.project_id.clone(),
        project_name,
        date: date.to_owned(),
    };
    automations::fire(env, p, event).await;
}

pub async fn delete(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    if let Some(resp) = together::intercept(
        &rc.env,
        &c.principal,
        Kind::Task,
        &id_param(&rc),
        Action::Delete,
        Value::Null,
    )
    .await?
    {
        return Ok(resp);
    }
    match c.service().delete(&c.principal, &id_param(&rc)).await {
        Ok(()) => no_content(),
        Err(e) => task_error(e),
    }
}

/// `GET /api/v1/tasks/plan?date=YYYY-MM-DD[&minutes=N][&project_id=…]`: the
/// planner's proposal (D-041). Read-only; nothing is saved.
pub async fn plan(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let url = req.url()?;
    let get = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    let date = get("date").unwrap_or_default();
    let minutes = match get("minutes").filter(|m| !m.is_empty()) {
        None => None,
        Some(m) => match m.parse::<u32>() {
            Ok(m) => Some(m),
            Err(_) => return error_with(400, "invalid_input", "minutes: expected a number"),
        },
    };
    let open = match c.service().list(&c.principal, Filter::Open).await {
        Ok(open) => open,
        Err(e) => return task_error(e),
    };
    let constraints = planner::Constraints {
        minutes,
        project_id: get("project_id").filter(|p| !p.is_empty()),
        max_items: None,
    };
    let now = Date::now().as_millis() as i64;
    match planner::propose(&open, &date, now, &constraints) {
        Ok(p) => json(200, &p),
        Err(planner::PlanError::Invalid(f, w)) => {
            error_with(400, "invalid_input", format!("{f}: {w}"))
        }
    }
}
