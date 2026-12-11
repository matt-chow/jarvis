//! Together routes (D-052): shared items, proposals, busy time, and free
//! slots for the two household members. Every route resolves a `Principal`;
//! the core service scopes everything to the caller's household.

use super::auth::principal;
use super::shared_budget::SharedBudget;
use super::{error, error_with, json, read_json};
use crate::d1::{
    D1BlockRepository, D1EventRepository, D1FileRepository, D1HabitRepository, D1InboxRepository,
    D1JournalRepository, D1NoteRepository, D1PreferencesRepository, D1ProjectRepository,
    D1ReminderRepository, D1TaskRepository, D1TogetherRepository,
};
use crate::zone::IntlZones;
use crate::{bindings, entropy::WebCryptoEntropy, try_or_respond};
use directory_core::blocks::BlockService;
use directory_core::calendar::{CalendarError, CalendarService, EventPatch, NewEvent};
use directory_core::entropy::new_id;
use directory_core::files::{FileError, FileService};
use directory_core::habits::{HabitError, HabitPatch, HabitService, NewHabit};
use directory_core::identity::Principal;
use directory_core::inbox::InboxService;
use directory_core::journal::{JournalError, JournalService};
use directory_core::notes::{NoteError, NoteService};
use directory_core::preferences::PreferencesService;
use directory_core::projects::{NewProject, ProjectError, ProjectPatch, ProjectService};
use directory_core::reminders::zone::local_at;
use directory_core::reminders::{ReminderError, ReminderService};
use directory_core::tasks::Filter as TaskFilter;
use directory_core::tasks::{NewTask, TaskError, TaskPatch, TaskService};
use directory_core::together::jar::{self, JarItem, NewJarItem};
use directory_core::together::privacy;
use directory_core::together::rhythm::Rhythm;
use directory_core::together::slots::{self, Busy, Person};
use directory_core::together::{
    Action, ItemError, Items, JointEdit, Kind, Level, LevelChange, LevelOutcome, NewProposal,
    Proposal, TogetherError, TogetherRepository, TogetherService,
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

    /// Every item of a kind the owner has, in one or two queries: Visible
    /// by default (D-063) means hundreds of rows, and D1 allows ~50 queries.
    async fn list_all(
        &self,
        owner: &Principal,
        kind: Kind,
    ) -> std::result::Result<Option<Vec<(String, i64, Value)>>, ItemError> {
        fn rows<T: Serialize>(
            all: Vec<T>,
            key: impl Fn(&T) -> (String, i64),
        ) -> std::result::Result<Vec<(String, i64, Value)>, ItemError> {
            all.iter()
                .map(|t| {
                    let (id, v) = key(t);
                    Ok((id, v, to_value(t)?))
                })
                .collect()
        }
        let e = &WebCryptoEntropy;
        Ok(Some(match kind {
            Kind::Task => {
                let repo = self.tasks()?;
                let all = TaskService::new(&repo, e, self.now)
                    .list(owner, TaskFilter::All)
                    .await
                    .map_err(task_err)?;
                rows(all, |t| (t.id.clone(), t.updated_at))?
            }
            Kind::Event => {
                let repo = self.events()?;
                let all = CalendarService::new(&repo, e, self.now)
                    .list(owner)
                    .await
                    .map_err(event_err)?;
                rows(all, |t| (t.id.clone(), t.updated_at))?
            }
            Kind::Habit => rows(self.habit_views(owner).await?, |v| {
                (v.habit.id.clone(), v.habit.updated_at)
            })?,
            Kind::Project => {
                let repo = self.projects()?;
                let all = ProjectService::new(&repo, e, self.now)
                    .list(owner, true)
                    .await
                    .map_err(project_err)?;
                rows(all, |t| (t.id.clone(), t.updated_at))?
            }
            _ => return Ok(None),
        }))
    }
    fn habits(&self) -> std::result::Result<D1HabitRepository, ItemError> {
        self.db().map(D1HabitRepository::new)
    }
    /// Habits with the last 30 days of check-ins and the streak.
    // shortcut: "today" is the UTC date, so the newest day can be off by one near midnight; pass the owner's zone if partners notice.
    async fn habit_views(
        &self,
        owner: &Principal,
    ) -> std::result::Result<Vec<directory_core::habits::HabitView>, ItemError> {
        let repo = self.habits()?;
        let today = validate::civil_from_days(self.now.div_euclid(86_400_000));
        HabitService::new(&repo, &WebCryptoEntropy, self.now)
            .list(owner, &today, 30)
            .await
            .map_err(habit_err)
    }
    fn projects(&self) -> std::result::Result<D1ProjectRepository, ItemError> {
        self.db().map(D1ProjectRepository::new)
    }
}

fn habit_err(e: HabitError) -> ItemError {
    match e {
        HabitError::Invalid(f, w) => ItemError::Invalid(format!("{f}: {w}")),
        HabitError::Exists => ItemError::Exists,
        HabitError::NotFound => ItemError::NotFound,
        HabitError::Backend(d) => ItemError::Backend(d),
    }
}

fn project_err(e: ProjectError) -> ItemError {
    match e {
        ProjectError::Invalid(f, w) => ItemError::Invalid(format!("{f}: {w}")),
        ProjectError::Exists => ItemError::Exists,
        ProjectError::NotFound => ItemError::NotFound,
        ProjectError::Backend(d) => ItemError::Backend(d),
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
            Kind::Habit => match self
                .habit_views(owner)
                .await?
                .into_iter()
                .find(|v| v.habit.id == id)
            {
                Some(v) => Some((v.habit.updated_at, to_value(&v)?)),
                None => None,
            },
            Kind::Project => {
                let repo = self.projects()?;
                match ProjectService::new(&repo, &WebCryptoEntropy, self.now)
                    .get(owner, id)
                    .await
                {
                    Ok(p) => Some((p.updated_at, to_value(&p)?)),
                    Err(ProjectError::NotFound) => None,
                    Err(e) => return Err(project_err(e)),
                }
            }
            // Visible only (read by the partner, never edited): D-063.
            Kind::Note => {
                let repo = D1NoteRepository::new(self.db()?);
                match NoteService::new(&repo, &WebCryptoEntropy, self.now)
                    .get(owner, id)
                    .await
                {
                    Ok(n) => Some((n.updated_at, to_value(&n)?)),
                    Err(NoteError::NotFound) => None,
                    Err(_) => return Err(ItemError::Backend("notes".into())),
                }
            }
            Kind::Journal => {
                let repo = D1JournalRepository::new(self.db()?);
                match JournalService::new(&repo, self.now).get(owner, id).await {
                    Ok(e) => Some((e.updated_at, to_value(&e)?)),
                    Err(JournalError::NotFound) => None,
                    Err(_) => return Err(ItemError::Backend("journal".into())),
                }
            }
            Kind::Reminder => {
                let repo = D1ReminderRepository::new(self.db()?);
                match ReminderService::new(&repo, &WebCryptoEntropy, &IntlZones, self.now)
                    .get(owner, id)
                    .await
                {
                    Ok(r) => Some((r.updated_at, to_value(&r)?)),
                    Err(ReminderError::NotFound) => None,
                    Err(_) => return Err(ItemError::Backend("reminders".into())),
                }
            }
            Kind::Inbox => {
                let repo = D1InboxRepository::new(self.db()?);
                InboxService::new(&repo, &WebCryptoEntropy, self.now)
                    .list(owner)
                    .await
                    .map_err(|_| ItemError::Backend("inbox".into()))?
                    .into_iter()
                    .find(|i| i.id == id)
                    .map(|i| to_value(&i).map(|v| (i.created_at, v)))
                    .transpose()?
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
        if ids.len() > 4 {
            if let Some(all) = self.list_all(owner, kind).await? {
                let want: std::collections::HashSet<&str> =
                    ids.iter().map(String::as_str).collect();
                return Ok(all
                    .into_iter()
                    .filter(|(id, _, _)| want.contains(id.as_str()))
                    .collect());
            }
        }
        // shortcut: one lookup per item for few items and budget kinds; bulk-load budget rows if a household shares hundreds.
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
            (Kind::Habit, Action::Create) => shape::<NewHabit>(item).map(|_| ()),
            (Kind::Habit, _) => shape::<HabitPatch>(item).map(|_| ()),
            (Kind::Project, Action::Create) => shape::<NewProject>(item).map(|_| ()),
            (Kind::Project, _) => shape::<ProjectPatch>(item).map(|_| ()),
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
            Kind::Habit => {
                let mut h: NewHabit = shape(input)?;
                h.id = Some(id.to_owned());
                let repo = self.habits()?;
                HabitService::new(&repo, &WebCryptoEntropy, self.now)
                    .create(owner, h)
                    .await
                    .map(|_| ())
                    .map_err(habit_err)
            }
            Kind::Project => {
                let mut p: NewProject = shape(input)?;
                p.id = Some(id.to_owned());
                let repo = self.projects()?;
                ProjectService::new(&repo, &WebCryptoEntropy, self.now)
                    .create(owner, p)
                    .await
                    .map(|_| ())
                    .map_err(project_err)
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
            Kind::Habit => {
                let repo = self.habits()?;
                HabitService::new(&repo, &WebCryptoEntropy, self.now)
                    .update(owner, id, shape(patch)?)
                    .await
                    .map(|_| ())
                    .map_err(habit_err)
            }
            Kind::Project => {
                let repo = self.projects()?;
                ProjectService::new(&repo, &WebCryptoEntropy, self.now)
                    .update(owner, id, shape(patch)?)
                    .await
                    .map(|_| ())
                    .map_err(project_err)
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
            Kind::Habit => {
                let repo = self.habits()?;
                HabitService::new(&repo, &WebCryptoEntropy, self.now)
                    .delete(owner, id)
                    .await
                    .map_err(habit_err)
            }
            Kind::Project => {
                let repo = self.projects()?;
                ProjectService::new(&repo, &WebCryptoEntropy, self.now)
                    .delete(owner, id)
                    .await
                    .map_err(project_err)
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
    if let Some(r) = over_quota(&rc.env, &c.principal.user_id, c.now).await? {
        return Ok(r);
    }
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
        let blocks = match c.items.db() {
            Ok(db) => BlockService::new(&D1BlockRepository::new(db), &WebCryptoEntropy, c.now)
                .list(&owner)
                .await
                .map_err(|_| ())
                .ok(),
            Err(_) => None,
        };
        let Some(blocks) = blocks else {
            return Ok(Err(error(502, "backend_unavailable")?));
        };
        // A day either side catches events that cross midnight between zones.
        let (from, to) = (
            validate::add_days(&r.from, -1),
            validate::add_days(&r.to, 1),
        );
        let mut busy = slots::event_busy(&IntlZones, &events, &zone, &from, &to);
        busy.extend(slots::block_busy(&IntlZones, &blocks, &zone, &from, &to));
        busy.sort_by_key(|b| (b.start, b.end));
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
    let mut both = try_or_respond!(busy_both(&c, &r).await?);
    let url = req.url()?;
    let get = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    let buffer = match get("buffer").map(|b| b.parse::<u32>()) {
        None => 0,
        Some(Ok(b)) if b <= 120 => b,
        _ => return error_with(400, "invalid_input", "buffer: 0 to 120 minutes"),
    };
    // Preferred window, in each partner's own zone; waking hours by default.
    let clock = |name: &str, end: bool, default: u32| match get(name) {
        None => Some(default),
        Some(t) => validate::clock(&t, end).ok(),
    };
    let window = match (
        clock("after", false, slots::WAKE_START),
        clock("before", true, slots::WAKE_END),
    ) {
        (Some(a), Some(b)) if b > a => (a, b),
        _ => return error_with(400, "invalid_input", "after, before: HH:MM, after first"),
    };
    let avoid_work = get("work").as_deref() == Some("avoid");
    for (user, zone, busy) in both.iter_mut() {
        let mut more = slots::pad(busy, buffer);
        if avoid_work {
            let hours = match c.items.db() {
                Ok(db) => PreferencesService::new(&D1PreferencesRepository::new(db), c.now)
                    .get(&Principal {
                        user_id: user.clone(),
                        method: directory_core::identity::AuthMethod::Session,
                    })
                    .await
                    .ok()
                    .and_then(|p| p.planner),
                Err(_) => None,
            };
            more.extend(slots::work_busy(
                &IntlZones,
                zone,
                hours.as_ref(),
                &r.from,
                &r.to,
            ));
        }
        *busy = more;
    }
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
        window,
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

/// Whether an item is joint (for routes that can't become a proposal).
pub async fn is_shared(env: &worker::Env, kind: Kind, id: &str) -> Result<bool> {
    let repo = D1TogetherRepository::new(env.d1(bindings::DB)?);
    Ok(repo
        .share(kind, id)
        .await
        .ok()
        .flatten()
        .is_some_and(|s| s.level == Level::Together))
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

fn kind_param(rc: &RouteContext<()>) -> Result<std::result::Result<Kind, Response>> {
    match rc.param("kind").and_then(|k| Kind::parse(k)) {
        Some(k) => Ok(Ok(k)),
        None => error_with(400, "invalid_input", "kind: unknown").map(Err),
    }
}

fn level_outcome(r: std::result::Result<LevelOutcome, TogetherError>) -> Result<Response> {
    match r {
        Ok(o @ LevelOutcome::Applied { .. }) => json(200, &o),
        Ok(o @ LevelOutcome::Proposed { .. }) => json(202, &o),
        Err(e) => together_error(e),
    }
}

/// `PUT /api/v1/together/visibility/:kind/:id`: the owner sets Private,
/// Visible or Together (D-063). `202` when the partner must agree.
pub async fn set_visibility(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let kind = try_or_respond!(kind_param(&rc)?);
    let input: LevelChange = try_or_respond!(read_json(&mut req).await?);
    level_outcome(
        c.service()
            .set_level(&c.principal, kind, &id_param(&rc), input)
            .await,
    )
}

#[derive(Deserialize)]
struct AssignBody {
    #[serde(default)]
    assignee_id: Option<String>,
}

/// `PUT /api/v1/together/assign/:kind/:id`: Mine, Both or Unassigned at
/// once; handing it to the partner asks them (`202`).
pub async fn assign(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let kind = try_or_respond!(kind_param(&rc)?);
    let input: AssignBody = try_or_respond!(read_json(&mut req).await?);
    level_outcome(
        c.service()
            .assign(&c.principal, kind, &id_param(&rc), input.assignee_id)
            .await,
    )
}

/// `PATCH /api/v1/together/items/:kind/:id`: either partner edits a joint
/// item. Routine changes apply (`200`); commitments and money ask (`202`).
pub async fn edit_joint(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let kind = try_or_respond!(kind_param(&rc)?);
    let patch: Value = try_or_respond!(read_json(&mut req).await?);
    match c
        .service()
        .edit_joint(&c.principal, kind, &id_param(&rc), patch)
        .await
    {
        Ok(o @ JointEdit::Applied { .. }) => json(200, &o),
        Ok(o @ JointEdit::Proposed { .. }) => json(202, &o),
        Err(e) => together_error(e),
    }
}

/// `GET /api/v1/privacy/migration`: what the one-time move did.
pub async fn privacy_summary(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().privacy_summary(&c.principal).await {
        Ok(s) => json(200, &s),
        Err(e) => together_error(e),
    }
}

/// `POST /api/v1/privacy/migration`: run the move once (idempotent).
pub async fn privacy_migrate(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().migrate(&c.principal).await {
        Ok(s) => json(200, &s),
        Err(e) => together_error(e),
    }
}

/// `POST /api/v1/privacy/migration/rollback`.
pub async fn privacy_rollback(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    match c.service().rollback(&c.principal).await {
        Ok(s) => json(200, &s),
        Err(e) => together_error(e),
    }
}

#[derive(Deserialize)]
struct BulkBody {
    kind: Kind,
    level: Level,
}

/// `POST /api/v1/privacy/bulk`: every item of a kind Private or Visible.
pub async fn privacy_bulk(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: BulkBody = try_or_respond!(read_json(&mut req).await?);
    match c
        .service()
        .bulk(&c.principal, input.kind, input.level)
        .await
    {
        Ok(n) => json(200, &serde_json::json!({ "changed": n })),
        Err(e) => together_error(e),
    }
}

/// After a module creates an item: give it its level (D-063). The body's
/// `visibility` wins, then the person's module default, then the system's.
/// On any failure the item stays private (fail closed).
pub async fn apply_level(env: &Env, p: &Principal, kind: Kind, id: &str, raw: &Value) {
    let item = raw
        .get("visibility")
        .and_then(Value::as_str)
        .and_then(Level::parse);
    let Ok(c) = Ctx::for_principal(env, p.clone()) else {
        return;
    };
    let prefs_repo = D1PreferencesRepository::new(match env.d1(bindings::DB) {
        Ok(db) => db,
        Err(_) => return,
    });
    let module = PreferencesService::new(&prefs_repo, c.now)
        .get(p)
        .await
        .ok()
        .and_then(|prefs| prefs.privacy)
        .unwrap_or_default();
    // Categories are attached after create, so the client sends a category's level as `visibility`.
    let level = privacy::resolve(kind, item, None, &module);
    if level == Level::Private {
        return;
    }
    let assignee = raw
        .get("assignee_id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Err(e) = c.service().after_create(p, kind, id, level, assignee).await {
        worker::console_error!("visibility for new {}: {e:?}", kind.as_str());
    }
}

/// `GET /api/v1/together/rhythm`: the household's rhythm, a finished pause dropped.
pub async fn rhythm(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    #[derive(serde::Deserialize)]
    struct Row {
        body: String,
    }
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    let row = match crate::d1::stmt(
        &db,
        "SELECT body FROM household_rhythm WHERE household_id = ?1",
        &[crate::d1::text(&h.id)],
    ) {
        Ok(s) => s.first::<Row>(None).await.ok().flatten(),
        Err(_) => return error(502, "backend_unavailable"),
    };
    let stored: Rhythm = row
        .and_then(|r| serde_json::from_str(&r.body).ok())
        .unwrap_or_default();
    json(200, &stored.as_of(&utc_today(c.now)))
}

/// `PUT /api/v1/together/rhythm`: either partner changes it at once (routine).
pub async fn set_rhythm(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: Rhythm = try_or_respond!(read_json(&mut req).await?);
    // shortcut: "today" is the UTC date, so a pause can end a few hours early or late; use the caller's zone if partners notice.
    let rhythm = match input.validate(&utc_today(c.now)) {
        Ok(r) => r,
        Err((field, why)) => return error_with(400, "invalid_input", format!("{field}: {why}")),
    };
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    let body =
        serde_json::to_string(&rhythm).map_err(|e| worker::Error::RustError(e.to_string()))?;
    let saved = match crate::d1::stmt(
        &db,
        "INSERT INTO household_rhythm (household_id, body, updated_by, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (household_id) DO UPDATE SET body = ?2, updated_by = ?3, updated_at = ?4",
        &[
            crate::d1::text(&h.id),
            crate::d1::text(&body),
            crate::d1::text(&c.principal.user_id),
            crate::d1::int(c.now),
        ],
    ) {
        Ok(s) => s.run().await.is_ok(),
        Err(_) => false,
    };
    if !saved {
        return error(502, "backend_unavailable");
    }
    json(200, &rhythm)
}

fn utc_today(now: i64) -> String {
    validate::civil_from_days(now.div_euclid(86_400_000))
}

#[derive(serde::Deserialize)]
struct Body {
    body: String,
}

async fn jar_rows(
    db: &worker::D1Database,
    sql: &str,
    args: &[worker::wasm_bindgen::JsValue],
) -> Option<Vec<JarItem>> {
    let s = crate::d1::stmt(db, sql, args).ok()?;
    let rows = s.all().await.ok()?.results::<Body>().ok()?;
    Some(
        rows.iter()
            .filter_map(|r| serde_json::from_str(&r.body).ok())
            .collect(),
    )
}

async fn jar_save(db: &worker::D1Database, household: &str, item: &JarItem, insert: bool) -> bool {
    let Ok(body) = serde_json::to_string(item) else {
        return false;
    };
    let sql = if insert {
        "INSERT INTO together_jar (id, household_id, body, updated_at) VALUES (?1, ?2, ?3, ?4)"
    } else {
        "UPDATE together_jar SET body = ?3, updated_at = ?4 WHERE id = ?1 AND household_id = ?2"
    };
    let args = [
        crate::d1::text(&item.id),
        crate::d1::text(household),
        crate::d1::text(&body),
        crate::d1::int(item.updated_at),
    ];
    match crate::d1::stmt(db, sql, &args) {
        Ok(s) => s.run().await.is_ok(),
        Err(_) => false,
    }
}

/// `GET /api/v1/together/jar`: the household's ideas and memories, newest change first.
pub async fn jar(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    match jar_rows(
        &db,
        "SELECT body FROM together_jar WHERE household_id = ?1 ORDER BY updated_at DESC LIMIT 500",
        &[crate::d1::text(&h.id)],
    )
    .await
    {
        Some(items) => json(200, &serde_json::json!({ "items": items })),
        None => error(502, "backend_unavailable"),
    }
}

/// `POST /api/v1/together/jar`: an idea for the jar, or a memory for the timeline.
pub async fn add_to_jar(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    if let Some(r) = over_quota(&rc.env, &c.principal.user_id, c.now).await? {
        return Ok(r);
    }
    let input: NewJarItem = try_or_respond!(read_json(&mut req).await?);
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let item = match jar::create(
        input,
        new_id(&WebCryptoEntropy),
        &c.principal.user_id,
        c.now,
    ) {
        Ok(i) => i,
        Err((field, why)) => return error_with(400, "invalid_input", format!("{field}: {why}")),
    };
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    #[derive(serde::Deserialize)]
    struct Count {
        n: i64,
    }
    let count = match crate::d1::stmt(
        &db,
        "SELECT COUNT(*) AS n FROM together_jar WHERE household_id = ?1",
        &[crate::d1::text(&h.id)],
    ) {
        Ok(s) => s.first::<Count>(None).await.ok().flatten().map(|c| c.n),
        Err(_) => None,
    };
    match count {
        None => return error(502, "backend_unavailable"),
        Some(n) if n as usize >= jar::MAX_ITEMS => return error(409, "jar_full"),
        Some(_) => {}
    }
    if !jar_save(&db, &h.id, &item, true).await {
        return error(502, "backend_unavailable");
    }
    json(201, &item)
}

/// `POST /api/v1/together/jar/:id`: invite, answer, mark done, reopen or edit.
pub async fn jar_step(mut req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let input: jar::Step = try_or_respond!(read_json(&mut req).await?);
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    let id = id_param(&rc);
    let Some(found) = jar_rows(
        &db,
        "SELECT body FROM together_jar WHERE id = ?1 AND household_id = ?2",
        &[crate::d1::text(&id), crate::d1::text(&h.id)],
    )
    .await
    else {
        return error(502, "backend_unavailable");
    };
    let Some(item) = found.into_iter().next() else {
        return error(404, "not_found");
    };
    // shortcut: "today" is the UTC date; use the caller's zone if an invitation for today is refused near midnight.
    let item = match jar::step(item, input, &c.principal.user_id, &utc_today(c.now), c.now) {
        Ok(i) => i,
        Err((field, why)) => return error_with(400, "invalid_input", format!("{field}: {why}")),
    };
    if !jar_save(&db, &h.id, &item, false).await {
        return error(502, "backend_unavailable");
    }
    json(200, &item)
}

/// `DELETE /api/v1/together/jar/:id`: either partner takes it out.
pub async fn jar_delete(req: Request, rc: RouteContext<()>) -> Result<Response> {
    let c = try_or_respond!(ctx(&req, &rc).await?);
    let h = match c.service().household(&c.principal).await {
        Ok(h) => h,
        Err(e) => return together_error(e),
    };
    let Ok(db) = c.items.db() else {
        return error(502, "backend_unavailable");
    };
    let done = match crate::d1::stmt(
        &db,
        "DELETE FROM together_jar WHERE id = ?1 AND household_id = ?2",
        &[crate::d1::text(&id_param(&rc)), crate::d1::text(&h.id)],
    ) {
        Ok(s) => s.run().await.is_ok(),
        Err(_) => false,
    };
    if !done {
        return error(502, "backend_unavailable");
    }
    Response::empty().map(|r| r.with_status(204))
}

/// `Some(429)` once a person passes the partner-write quota (D-063, M7).
/// Fails open if the counter store is down, like sign-in's limit.
pub async fn over_quota(env: &worker::Env, user_id: &str, now: i64) -> Result<Option<Response>> {
    use directory_core::rate_limit::{check, Decision, TOGETHER_POLICY};
    let store = crate::d1::D1RateLimitStore::new(env.d1(bindings::DB)?);
    match check(&store, TOGETHER_POLICY, &format!("together:{user_id}"), now).await {
        Ok(Decision::Limited { retry_after_secs }) => {
            let mut resp = error(429, "rate_limited")?;
            resp.headers_mut()
                .set("Retry-After", &retry_after_secs.to_string())?;
            Ok(Some(resp))
        }
        Ok(Decision::Allowed) => Ok(None),
        Err(e) => {
            worker::console_error!("together quota store error: {e}");
            Ok(None)
        }
    }
}
