//! Together routes (D-052): shared items, proposals, busy time, and free
//! slots for the two household members. Every route resolves a `Principal`;
//! the core service scopes everything to the caller's household.

use super::auth::principal;
use super::shared_budget::SharedBudget;
use super::{error, error_with, json, read_json};
use crate::d1::{D1EventRepository, D1FileRepository, D1TaskRepository, D1TogetherRepository};
use crate::zone::IntlZones;
use crate::{bindings, entropy::WebCryptoEntropy, try_or_respond};
use directory_core::calendar::{CalendarError, CalendarService, EventPatch, NewEvent};
use directory_core::files::{FileError, FileService};
use directory_core::identity::Principal;
use directory_core::reminders::zone::local_at;
use directory_core::tasks::{NewTask, TaskError, TaskPatch, TaskService};
use directory_core::together::slots::{self, Busy, Person};
use directory_core::together::{
    Action, ItemError, Items, Kind, NewProposal, Proposal, TogetherError, TogetherRepository,
    TogetherService,
};
use directory_core::validate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{Date, Env, Request, Response, Result, RouteContext};

/// Module services as the item's owner.
pub struct WorkerItems {
    env: Env,
    now: i64,
}

impl WorkerItems {
    pub fn new(env: Env, now: i64) -> Self {
        Self { env, now }
    }
    fn db(&self) -> std::result::Result<worker::D1Database, ItemError> {
        self.env
            .d1(bindings::DB)
            .map_err(|e| ItemError::Backend(e.to_string()))
    }
    fn tasks(&self) -> std::result::Result<D1TaskRepository, ItemError> {
        self.db().map(D1TaskRepository::new)
    }
    fn events(&self) -> std::result::Result<D1EventRepository, ItemError> {
        self.db().map(D1EventRepository::new)
    }
    fn budget(&self) -> std::result::Result<SharedBudget, ItemError> {
        Ok(SharedBudget::new(self.db()?, self.now))
    }
}

fn task_err(e: TaskError) -> ItemError {
    match e {
        TaskError::Invalid(f, w) => ItemError::Invalid(format!("{f}: {w}")),
        TaskError::Exists => ItemError::Exists,
        TaskError::NotFound => ItemError::NotFound,
        TaskError::Backend(d) => ItemError::Backend(d),
    }
}

fn event_err(e: CalendarError) -> ItemError {
    match e {
        CalendarError::Invalid(f, w) => ItemError::Invalid(format!("{f}: {w}")),
        CalendarError::Exists => ItemError::Exists,
        CalendarError::NotFound => ItemError::NotFound,
        CalendarError::Backend(d) => ItemError::Backend(d),
    }
}

fn shape<T: serde::de::DeserializeOwned>(v: &Value) -> std::result::Result<T, ItemError> {
    serde_json::from_value(v.clone()).map_err(|e| ItemError::Invalid(e.to_string()))
}

fn to_value<T: Serialize>(v: &T) -> std::result::Result<Value, ItemError> {
    serde_json::to_value(v).map_err(|e| ItemError::Backend(e.to_string()))
}

impl Items for WorkerItems {
    async fn load(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
    ) -> std::result::Result<Option<(i64, Value)>, ItemError> {
        let found = match kind {
            Kind::Task => {
                let repo = self.tasks()?;
                match TaskService::new(&repo, &WebCryptoEntropy, self.now)
                    .get(owner, id)
                    .await
                {
                    Ok(t) => Some((t.updated_at, to_value(&t)?)),
                    Err(TaskError::NotFound) => None,
                    Err(e) => return Err(task_err(e)),
                }
            }
            Kind::Event => {
                let repo = self.events()?;
                match CalendarService::new(&repo, &WebCryptoEntropy, self.now)
                    .get(owner, id)
                    .await
                {
                    Ok(e) => Some((e.updated_at, to_value(&e)?)),
                    Err(CalendarError::NotFound) => None,
                    Err(e) => return Err(event_err(e)),
                }
            }
            Kind::File => {
                let repo = D1FileRepository::new(self.db()?);
                match FileService::new(&repo, &WebCryptoEntropy, self.now, 0)
                    .get(owner, id)
                    .await
                {
                    Ok(f) => Some((f.updated_at, to_value(&f)?)),
                    Err(FileError::NotFound) => None,
                    Err(_) => return Err(ItemError::Backend("files".into())),
                }
            }
            _ => return self.budget()?.load(owner, kind, id).await,
        };
        Ok(found)
    }

    async fn load_many(
        &self,
        owner: &Principal,
        kind: Kind,
        ids: &[String],
    ) -> std::result::Result<Vec<(String, i64, Value)>, ItemError> {
        // shortcut: one lookup per item; a household shares tens, not thousands.
        let mut out = Vec::new();
        for id in ids {
            if let Some((v, item)) = self.load(owner, kind, id).await? {
                out.push((id.clone(), v, item));
            }
        }
        Ok(out)
    }

    fn check(&self, kind: Kind, action: Action, item: &Value) -> std::result::Result<(), String> {
        let r = match (kind, action) {
            (Kind::Task, Action::Create) => shape::<NewTask>(item).map(|_| ()),
            (Kind::Task, _) => shape::<TaskPatch>(item).map(|_| ()),
            (Kind::Event, Action::Create) => shape::<NewEvent>(item).map(|_| ()),
            (Kind::Event, _) => shape::<EventPatch>(item).map(|_| ()),
            _ => SharedBudget::check(kind, action, item),
        };
        r.map_err(|e| match e {
            ItemError::Invalid(m) => m,
            _ => "invalid".into(),
        })
    }

    async fn create(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        input: &Value,
    ) -> std::result::Result<(), ItemError> {
        match kind {
            Kind::Task => {
                let mut t: NewTask = shape(input)?;
                t.id = Some(id.to_owned());
                let repo = self.tasks()?;
                TaskService::new(&repo, &WebCryptoEntropy, self.now)
                    .create(owner, t)
                    .await
                    .map(|_| ())
                    .map_err(task_err)
            }
            Kind::Event => {
                let mut e: NewEvent = shape(input)?;
                e.id = Some(id.to_owned());
                let repo = self.events()?;
                CalendarService::new(&repo, &WebCryptoEntropy, self.now)
                    .create(owner, e)
                    .await
                    .map(|_| ())
                    .map_err(event_err)
            }
            _ => self.budget()?.create(owner, kind, id, input).await,
        }
    }

    async fn update(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        patch: &Value,
    ) -> std::result::Result<(), ItemError> {
        match kind {
            Kind::Task => {
                let repo = self.tasks()?;
                TaskService::new(&repo, &WebCryptoEntropy, self.now)
                    .update(owner, id, shape(patch)?)
                    .await
                    .map(|_| ())
                    .map_err(task_err)
            }
            Kind::Event => {
                let repo = self.events()?;
                CalendarService::new(&repo, &WebCryptoEntropy, self.now)
                    .update(owner, id, shape(patch)?)
                    .await
                    .map(|_| ())
                    .map_err(event_err)
            }
            _ => self.budget()?.update(owner, kind, id, patch).await,
        }
    }

    async fn delete(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
    ) -> std::result::Result<(), ItemError> {
        match kind {
            Kind::Task => {
                let repo = self.tasks()?;
                TaskService::new(&repo, &WebCryptoEntropy, self.now)
                    .delete(owner, id)
                    .await
                    .map_err(task_err)
            }
            Kind::Event => {
                let repo = self.events()?;
                CalendarService::new(&repo, &WebCryptoEntropy, self.now)
                    .delete(owner, id)
                    .await
                    .map_err(event_err)
            }
            _ => self.budget()?.delete(owner, kind, id).await,
        }
    }
}

pub fn together_error(e: TogetherError) -> Result<Response> {
    match e {
        TogetherError::NoPartner => error(409, "no_partner"),
        TogetherError::NotFound => error(404, "not_found"),
        TogetherError::NotAllowed(code) => error(403, code),
        TogetherError::Invalid(field, why) => {
            error_with(400, "invalid_input", format!("{field}: {why}"))
        }
        TogetherError::Exists => error(409, "exists"),
        TogetherError::NotPending => error(409, "not_pending"),
        TogetherError::Stale => {
            error_with(409, "stale", "the item changed after this was proposed")
        }
        TogetherError::InProgress => error(409, "in_progress"),
        TogetherError::Backend(detail) => {
            worker::console_error!("together backend error: {detail}");
            error(502, "backend_unavailable")
        }
    }
}

pub struct Ctx {
    pub repo: D1TogetherRepository,
    pub items: WorkerItems,
    pub principal: Principal,
    pub now: i64,
}

impl Ctx {
    pub fn service(
        &self,
    ) -> TogetherService<'_, D1TogetherRepository, WorkerItems, WebCryptoEntropy> {
        TogetherService::new(&self.repo, &self.items, &WebCryptoEntropy, self.now)
    }

    pub fn for_principal(env: &Env, principal: Principal) -> Result<Self> {
        let db = env.d1(bindings::DB)?;
        let now = Date::now().as_millis() as i64;
        Ok(Self {
            repo: D1TogetherRepository::new(db),
            items: WorkerItems::new(env.clone(), now),
            principal,
            now,
        })
    }
}

async fn ctx(req: &Request, rc: &RouteContext<()>) -> Result<std::result::Result<Ctx, Response>> {
    let principal = match principal(req, &rc.env).await? {
        Ok(p) => p,
        Err(resp) => return Ok(Err(resp)),
    };
    Ok(Ok(Ctx::for_principal(&rc.env, principal)?))
}

fn id_param(rc: &RouteContext<()>) -> String {
    rc.param("id").cloned().unwrap_or_default()
}

/// Run before a module route edits or deletes the caller's item. `Some` is
/// the response to send instead: `202` with the unchanged item and a
/// `Directory-Proposal` header when the item is shared.
pub async fn intercept(
    env: &worker::Env,
    p: &Principal,
    kind: Kind,
    id: &str,
    action: Action,
    patch: Value,
) -> Result<Option<Response>> {
    let c = Ctx::for_principal(env, p.clone())?;
    match c.service().intercept(p, kind, id, action, patch).await {
        Ok(None) => Ok(None),
        Ok(Some(proposal)) => {
            let item = match c.items.load(p, kind, id).await {
                Ok(Some((_, item))) => item,
                _ => Value::Null,
            };
            let mut resp = json(202, &item)?;
            resp.headers_mut().set("Directory-Proposal", &proposal.id)?;
            Ok(Some(resp))
        }
        Err(TogetherError::NotFound) => Ok(None),
        Err(e) => together_error(e).map(Some),
    }
}

#[derive(Serialize)]
struct Overview {
    me: String,
    partner: Option<String>,
    shared: Vec<directory_core::together::SharedItem>,
    proposals: Vec<Proposal>,
    zones: Vec<Zone>,
}

#[derive(Serialize)]
struct Zone {
    user_id: String,
    timezone: Option<String>,
}

/// `GET /api/v1/together`: the household, shared items, and recent proposals.
pub async fn overview(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let s = c.service();
    let h = match s.household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let shared = match s.shared_items(&c.principal).await {
        Ok(v) => v,
        Err(e) => return together_error(e),
    };
    let proposals = match s.list(&c.principal, false).await {
        Ok(v) => v,
        Err(e) => return together_error(e),
    };
    let zones = match c.repo.timezones(&h.id).await {
        Ok(z) => z
            .into_iter()
            .map(|(user_id, timezone)| Zone { user_id, timezone })
            .collect(),
        Err(e) => return together_error(TogetherError::Backend(e)),
    };
    json(
        200,
        &Overview {
            me: h.me,
            partner: h.partner,
            shared,
            proposals,
            zones,
        },
    )
}

pub async fn propose(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: NewProposal = try_or_respond!(read_json(&mut req).await?);
    match c.service().propose(&c.principal, input).await {
        Ok(p) => json(201, &p),
        Err(e) => together_error(e),
    }
}

pub async fn accept(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().accept(&c.principal, &id_param(&rc)).await {
        Ok(p) => json(200, &p),
        Err(e) => together_error(e),
    }
}

pub async fn decline(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().decline(&c.principal, &id_param(&rc)).await {
        Ok(p) => json(200, &p),
        Err(e) => together_error(e),
    }
}

pub async fn withdraw(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().withdraw(&c.principal, &id_param(&rc)).await {
        Ok(p) => json(200, &p),
        Err(e) => together_error(e),
    }
}

#[derive(Deserialize)]
struct Counter {
    item: Value,
    #[serde(default)]
    note: String,
}

pub async fn counter(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: Counter = try_or_respond!(read_json(&mut req).await?);
    match c
        .service()
        .counter(&c.principal, &id_param(&rc), input.item, &input.note)
        .await
    {
        Ok(p) => json(201, &p),
        Err(e) => together_error(e),
    }
}

#[derive(Deserialize)]
struct StatusBody {
    status: String,
}

/// `POST /api/v1/together/tasks/:id/status`: check a shared task off or
/// reopen it (immediate, either member).
pub async fn task_status(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: StatusBody = try_or_respond!(read_json(&mut req).await?);
    match c
        .service()
        .set_task_status(&c.principal, &id_param(&rc), &input.status)
        .await
    {
        Ok(item) => json(200, &item),
        Err(e) => together_error(e),
    }
}

#[derive(Deserialize)]
struct ZoneBody {
    timezone: String,
}

/// `PUT /api/v1/together/timezone`: the caller's home zone.
pub async fn set_timezone(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: ZoneBody = try_or_respond!(read_json(&mut req).await?);
    let zone = match validate::timezone(&input.timezone) {
        Ok(z) if local_at(&IntlZones, &z, c.now).is_some() => z,
        _ => return error_with(400, "invalid_input", "timezone: expected an IANA zone"),
    };
    if let Err(e) = c.service().household(&c.principal).await {
        return together_error(e);
    }
    match c.repo.set_timezone(&c.principal.user_id, &zone).await {
        Ok(()) => json(200, &serde_json::json!({ "timezone": zone })),
        Err(e) => together_error(TogetherError::Backend(e)),
    }
}

struct Range {
    from: String,
    to: String,
    minutes: u32,
}

fn range(req: &Request) -> Result<std::result::Result<Range, Response>> {
    let url = req.url()?;
    let get = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    };
    let (from, to) = match (validate::date(&get("from")), validate::date(&get("to"))) {
        (Ok(f), Ok(t))
            if slots::span_days(&f, &t) >= 0 && slots::span_days(&f, &t) <= slots::MAX_DAYS =>
        {
            (f, t)
        }
        _ => {
            return Ok(Err(error_with(
                400,
                "invalid_input",
                format!(
                    "from, to: expected dates at most {} days apart",
                    slots::MAX_DAYS
                ),
            )?))
        }
    };
    let minutes = match get("minutes").as_str() {
        "" => 60,
        m => match m.parse::<u32>() {
            Ok(m) if (15..=720).contains(&m) => m,
            _ => return Ok(Err(error_with(400, "invalid_input", "minutes: 15 to 720")?)),
        },
    };
    Ok(Ok(Range { from, to, minutes }))
}

/// Both members' busy intervals and zones. Events are read as each owner;
/// only start and end leave this function.
type Both = Vec<(String, String, Vec<Busy>)>;

async fn busy_both(c: &Ctx, r: &Range) -> Result<std::result::Result<Both, Response>> {
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return Ok(Err(together_error(e)?)),
    };
    let Some(partner) = h.partner.clone() else {
        return Ok(Err(together_error(TogetherError::NoPartner)?));
    };
    let zones = c.repo.timezones(&h.id).await.unwrap_or_default();
    let Ok(repo) = c.items.events() else {
        return Ok(Err(error(502, "backend_unavailable")?));
    };
    let mut out = Vec::new();
    for user in [h.me.clone(), partner] {
        let zone = zones
            .iter()
            .find(|(u, _)| *u == user)
            .and_then(|(_, z)| z.clone())
            .unwrap_or_else(|| "UTC".into());
        let owner = Principal {
            user_id: user.clone(),
            method: directory_core::identity::AuthMethod::Session,
        };
        let events = match CalendarService::new(&repo, &WebCryptoEntropy, c.now)
            .list(&owner)
            .await
        {
            Ok(e) => e,
            Err(_) => return Ok(Err(error(502, "backend_unavailable")?)),
        };
        // A day either side catches events that cross midnight between zones.
        let busy = slots::event_busy(
            &IntlZones,
            &events,
            &zone,
            &validate::add_days(&r.from, -1),
            &validate::add_days(&r.to, 1),
        );
        out.push((user, zone, busy));
    }
    Ok(Ok(out))
}

/// `GET /api/v1/together/busy?from&to`: the partner's busy time (no titles).
pub async fn busy(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let r = try_or_respond!(range(&req)?);
    let both = try_or_respond!(busy_both(&c, &r).await?);
    let (_, zone, busy) = &both[1];
    json(200, &serde_json::json!({ "timezone": zone, "busy": busy }))
}

/// `GET /api/v1/together/slots?from&to&minutes`: times both are free in
/// waking hours, with each member's local time.
pub async fn find_slots(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let r = try_or_respond!(range(&req)?);
    let both = try_or_respond!(busy_both(&c, &r).await?);
    let found = slots::find(
        &IntlZones,
        Person {
            zone: &both[0].1,
            busy: &both[0].2,
        },
        Person {
            zone: &both[1].1,
            busy: &both[1].2,
        },
        &r.from,
        &r.to,
        r.minutes,
        (slots::WAKE_START, slots::WAKE_END),
        c.now,
    );
    json(
        200,
        &serde_json::json!({ "minutes": r.minutes, "slots": found }),
    )
}

/// Which of the caller's items are shared, for Private/Shared chips.
pub async fn mine(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().my_shares(&c.principal).await {
        Ok(shares) => json(200, &serde_json::json!({ "shares": shares })),
        Err(e) => together_error(e),
    }
}

/// Whether an item is shared (for routes that can't become a proposal).
pub async fn is_shared(env: &worker::Env, kind: Kind, id: &str) -> Result<bool> {
    let repo = D1TogetherRepository::new(env.d1(bindings::DB)?);
    Ok(repo.share(kind, id).await.ok().flatten().is_some())
}

/// `GET /api/v1/together/ledger`: shared splits, settlements, and the balance (D-053).
pub async fn ledger(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().ledger(&c.principal).await {
        Ok(l) => json(200, &l),
        Err(e) => together_error(e),
    }
}

/// `POST /api/v1/together/settlements {id?, amount, date, note}`: the caller
/// records that the partner paid them back.
pub async fn settle(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: directory_core::together::NewSettlement =
        try_or_respond!(read_json(&mut req).await?);
    match c.service().settle(&c.principal, input).await {
        Ok(s) => json(201, &s),
        Err(e) => together_error(e),
    }
}
