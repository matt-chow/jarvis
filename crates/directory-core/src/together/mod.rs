//! Sharing between the two household members, by proposal (DECISIONS D-052).
//!
//! - An item is shared when it has a [`Share`] row; everything else is
//!   private to its owner. Shared reads strip the fields the owner left out.
//! - Sharing, unsharing, creating a shared item, editing or deleting one, and
//!   reassigning a shared task are [`Proposal`]s that the other member
//!   accepts, declines, or counters. The confirmed item is untouched until
//!   then. Checking a shared task off is immediate.
//! - Accepting claims the proposal (`pending → applying`) atomically, checks
//!   the item's version, applies idempotent steps through [`Items`] (the
//!   module services, as the item's owner), and records the result. A retry
//!   returns the recorded result or finishes a claim that died midway.
//! - Only an interactive session decides; assistants and device tokens can
//!   only propose.

pub mod slots;

#[cfg(test)]
mod tests;

use crate::entropy::{is_id, new_id, Entropy};
use crate::identity::{AuthMethod, Principal};
use crate::validate;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// An `applying` claim older than this is treated as abandoned on retry.
pub const STALE_CLAIM_MS: i64 = 60_000;
/// Most proposals listed at once.
pub const LIST_LIMIT: u32 = 200;
/// Most shared items per household.
pub const MAX_SHARES: u32 = 2_000;
pub const NOTE_MAX: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Event,
    Task,
    BudgetCategory,
    BudgetTransaction,
    BudgetGoal,
    File,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Event => "event",
            Self::Task => "task",
            Self::BudgetCategory => "budget_category",
            Self::BudgetTransaction => "budget_transaction",
            Self::BudgetGoal => "budget_goal",
            Self::File => "file",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "event" => Self::Event,
            "task" => Self::Task,
            "budget_category" => Self::BudgetCategory,
            "budget_transaction" => Self::BudgetTransaction,
            "budget_goal" => Self::BudgetGoal,
            "file" => Self::File,
            _ => return None,
        })
    }

    /// Optional fields the owner may leave out when sharing.
    pub fn omittable(self) -> &'static [&'static str] {
        match self {
            Self::Event => &["notes", "location"],
            Self::Task => &["notes"],
            Self::BudgetTransaction => &["note", "payee"],
            // A summary category leaves its transactions out.
            Self::BudgetCategory => &["transactions"],
            Self::BudgetGoal | Self::File => &[],
        }
    }

    /// Kinds whose content the partners change through proposals (files are
    /// shared or unshared only).
    pub fn editable(self) -> bool {
        self != Self::File
    }

    /// Kinds that can be proposed as new shared items.
    pub fn creatable(self) -> bool {
        matches!(
            self,
            Self::Event | Self::Task | Self::BudgetTransaction | Self::BudgetGoal
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Detail {
    /// Everything the owner didn't leave out.
    #[default]
    Full,
    /// Budget categories: the limit and totals, no transactions.
    Summary,
}

impl Detail {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Summary => "summary",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "full" => Some(Self::Full),
            "summary" => Some(Self::Summary),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Share {
    pub kind: Kind,
    pub item_id: String,
    pub owner_id: String,
    #[serde(skip)]
    pub household_id: String,
    pub omit: Vec<String>,
    pub detail: Detail,
    pub assignee_id: Option<String>,
    pub shared_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Create,
    Update,
    Delete,
    Share,
    Unshare,
    Assign,
}

impl Action {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
            Self::Delete => "delete",
            Self::Share => "share",
            Self::Unshare => "unshare",
            Self::Assign => "assign",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "create" => Self::Create,
            "update" => Self::Update,
            "delete" => Self::Delete,
            "share" => Self::Share,
            "unshare" => Self::Unshare,
            "assign" => Self::Assign,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Applying,
    Accepted,
    Declined,
    Countered,
    Withdrawn,
    Stale,
    Failed,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Applying => "applying",
            Self::Accepted => "accepted",
            Self::Declined => "declined",
            Self::Countered => "countered",
            Self::Withdrawn => "withdrawn",
            Self::Stale => "stale",
            Self::Failed => "failed",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "pending" => Self::Pending,
            "applying" => Self::Applying,
            "accepted" => Self::Accepted,
            "declined" => Self::Declined,
            "countered" => Self::Countered,
            "withdrawn" => Self::Withdrawn,
            "stale" => Self::Stale,
            "failed" => Self::Failed,
            _ => return None,
        })
    }
}

/// What a proposal carries. `item` is the create input, the patch, or (for
/// `share`) the snapshot of exactly the fields that would be shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Payload {
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub item: Value,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub omit: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Detail>,
    /// `assign`/`share`/`create` of a task: who it's for (`None` = both).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Proposal {
    pub id: String,
    #[serde(skip)]
    pub household_id: String,
    pub proposer_id: String,
    pub recipient_id: String,
    pub action: Action,
    pub kind: Kind,
    pub item_id: String,
    pub owner_id: String,
    pub payload: Payload,
    pub base_version: Option<i64>,
    pub status: Status,
    pub counter_of: Option<String>,
    pub note: String,
    pub result: Option<Value>,
    pub created_at: i64,
    pub decided_at: Option<i64>,
    pub decided_by: Option<String>,
}

/// Request body for a new proposal.
#[derive(Debug, Clone, Deserialize)]
pub struct NewProposal {
    /// Optional client id (32 hex) so an offline or retried send is idempotent.
    #[serde(default)]
    pub id: Option<String>,
    pub action: Action,
    pub kind: Kind,
    /// Required for everything but `create`.
    #[serde(default)]
    pub item_id: Option<String>,
    #[serde(default)]
    pub item: Value,
    #[serde(default)]
    pub omit: Vec<String>,
    #[serde(default)]
    pub detail: Option<Detail>,
    #[serde(default)]
    pub assignee_id: Option<String>,
    #[serde(default)]
    pub note: String,
}

/// A shared item as either member sees it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SharedItem {
    #[serde(flatten)]
    pub share: Share,
    pub version: i64,
    pub item: Value,
    pub mine: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TogetherError {
    /// The caller has no partner to share with.
    NoPartner,
    NotFound,
    /// Not the caller's to do (e.g. accepting your own proposal).
    NotAllowed(&'static str),
    Invalid(&'static str, String),
    Exists,
    NotPending,
    Stale,
    InProgress,
    Backend(String),
}

fn backend(e: String) -> TogetherError {
    TogetherError::Backend(e)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ItemError {
    Invalid(String),
    NotFound,
    Exists,
    Backend(String),
}

/// Money one partner paid the other back (D-053). Only the partner who was
/// owed records it, so it is immediate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Settlement {
    pub id: String,
    #[serde(skip)]
    pub household_id: String,
    pub from_id: String,
    pub to_id: String,
    pub amount: i64,
    pub date: String,
    pub note: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewSettlement {
    #[serde(default)]
    pub id: Option<String>,
    pub amount: i64,
    pub date: String,
    #[serde(default)]
    pub note: String,
}

/// A shared expense with the partner's portion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SplitLine {
    pub item_id: String,
    /// Who paid (the expense's owner).
    pub paid_by: String,
    pub amount: i64,
    pub split: i64,
    pub date: String,
}

/// What the partners owe each other from shared expenses and settlements.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ledger {
    /// Positive: the partner owes the caller; negative: the caller owes.
    pub balance: i64,
    pub splits: Vec<SplitLine>,
    pub settlements: Vec<Settlement>,
}

/// The household as the caller sees it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Household {
    pub id: String,
    pub me: String,
    pub partner: Option<String>,
}

pub trait TogetherRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String>;
    async fn share(&self, kind: Kind, item_id: &str) -> Result<Option<Share>, String>;
    async fn shares(&self, household_id: &str) -> Result<Vec<Share>, String>;
    async fn count_shares(&self, household_id: &str) -> Result<u32, String>;
    /// Insert or replace.
    async fn put_share(&self, share: &Share) -> Result<(), String>;
    async fn delete_share(&self, kind: Kind, item_id: &str) -> Result<(), String>;
    /// `false` if the id exists.
    async fn insert_proposal(&self, p: &Proposal) -> Result<bool, String>;
    async fn proposal(&self, household_id: &str, id: &str) -> Result<Option<Proposal>, String>;
    /// Newest first. `open_only`: pending and applying.
    async fn proposals(
        &self,
        household_id: &str,
        open_only: bool,
        limit: u32,
    ) -> Result<Vec<Proposal>, String>;
    /// Move `id` from `from` to `to` if it is still in `from`; `true` if it moved.
    async fn transition(
        &self,
        id: &str,
        from: Status,
        to: Status,
        by: &str,
        at: i64,
        result: Option<&Value>,
    ) -> Result<bool, String>;
    /// `false` if the id exists.
    async fn insert_settlement(&self, s: &Settlement) -> Result<bool, String>;
    /// Newest first.
    async fn settlements(&self, household_id: &str) -> Result<Vec<Settlement>, String>;
}

/// Module services, acting as the item's owner. Implemented by the adapter.
pub trait Items {
    /// `(version, item as JSON)` for the owner's item.
    async fn load(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
    ) -> Result<Option<(i64, Value)>, ItemError>;
    /// Every listed item of the owner's that exists (one query per kind).
    async fn load_many(
        &self,
        owner: &Principal,
        kind: Kind,
        ids: &[String],
    ) -> Result<Vec<(String, i64, Value)>, ItemError>;
    /// Shape-check a create input or patch without writing.
    fn check(&self, kind: Kind, action: Action, item: &Value) -> Result<(), String>;
    /// Create with the given id (`Exists` if it already is).
    async fn create(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        input: &Value,
    ) -> Result<(), ItemError>;
    async fn update(
        &self,
        owner: &Principal,
        kind: Kind,
        id: &str,
        patch: &Value,
    ) -> Result<(), ItemError>;
    async fn delete(&self, owner: &Principal, kind: Kind, id: &str) -> Result<(), ItemError>;
}

/// Remove the fields the owner left out.
pub fn redact(item: Value, omit: &[String]) -> Value {
    match item {
        Value::Object(mut m) => {
            for f in omit {
                m.remove(f);
            }
            Value::Object(m)
        }
        other => other,
    }
}

fn as_owner(user_id: &str) -> Principal {
    Principal {
        user_id: user_id.to_owned(),
        method: AuthMethod::Session,
    }
}

/// Only the status changes (checking off or reopening): immediate.
pub fn is_check_off(kind: Kind, patch: &Value) -> bool {
    kind == Kind::Task
        && patch
            .as_object()
            .is_some_and(|m| !m.is_empty() && m.keys().all(|k| k == "status"))
}

pub struct TogetherService<'a, R, I, E: ?Sized> {
    repo: &'a R,
    items: &'a I,
    entropy: &'a E,
    now: i64,
}

impl<'a, R: TogetherRepository, I: Items, E: Entropy + ?Sized> TogetherService<'a, R, I, E> {
    pub fn new(repo: &'a R, items: &'a I, entropy: &'a E, now: i64) -> Self {
        Self {
            repo,
            items,
            entropy,
            now,
        }
    }

    pub async fn household(&self, p: &Principal) -> Result<Household, TogetherError> {
        self.repo
            .household(&p.user_id)
            .await
            .map_err(backend)?
            .ok_or(TogetherError::NoPartner)
    }

    async fn with_partner(&self, p: &Principal) -> Result<(Household, String), TogetherError> {
        let h = self.household(p).await?;
        let partner = h.partner.clone().ok_or(TogetherError::NoPartner)?;
        Ok((h, partner))
    }

    async fn version(
        &self,
        owner: &str,
        kind: Kind,
        id: &str,
    ) -> Result<Option<(i64, Value)>, TogetherError> {
        self.items
            .load(&as_owner(owner), kind, id)
            .await
            .map_err(|e| match e {
                ItemError::Backend(d) => TogetherError::Backend(d),
                _ => TogetherError::NotFound,
            })
    }

    fn check_omit(kind: Kind, omit: &[String]) -> Result<Vec<String>, TogetherError> {
        let mut out: Vec<String> = Vec::new();
        for f in omit {
            if !kind.omittable().contains(&f.as_str()) {
                return Err(TogetherError::Invalid(
                    "omit",
                    format!("{f} can't be left out of a {}", kind.as_str()),
                ));
            }
            if !out.contains(f) {
                out.push(f.clone());
            }
        }
        Ok(out)
    }

    fn check_assignee(h: &Household, kind: Kind, a: &Option<String>) -> Result<(), TogetherError> {
        match a {
            None => Ok(()),
            Some(_) if kind != Kind::Task => Err(TogetherError::Invalid(
                "assignee_id",
                "only tasks are assigned".into(),
            )),
            Some(id) if *id == h.me || h.partner.as_deref() == Some(id) => Ok(()),
            Some(_) => Err(TogetherError::Invalid(
                "assignee_id",
                "not a member of this household".into(),
            )),
        }
    }

    fn check_detail(kind: Kind, d: Option<Detail>) -> Result<Option<Detail>, TogetherError> {
        match d {
            Some(Detail::Summary) if kind != Kind::BudgetCategory => Err(TogetherError::Invalid(
                "detail",
                "summary is for budget categories".into(),
            )),
            d => Ok(d),
        }
    }

    /// Make a proposal to the partner.
    pub async fn propose(
        &self,
        p: &Principal,
        input: NewProposal,
    ) -> Result<Proposal, TogetherError> {
        let (h, partner) = self.with_partner(p).await?;
        let note = validate::text(&input.note, NOTE_MAX)
            .map_err(|w| TogetherError::Invalid("note", w.into()))?;
        let id = match input.id {
            Some(id) if is_id(&id) => id,
            Some(_) => {
                return Err(TogetherError::Invalid(
                    "id",
                    "expected 32 hex characters".into(),
                ))
            }
            None => new_id(self.entropy),
        };
        let mut omit = Self::check_omit(input.kind, &input.omit)?;
        let detail = Self::check_detail(input.kind, input.detail)?;
        if detail == Some(Detail::Summary) && !omit.iter().any(|f| f == "transactions") {
            omit.push("transactions".into());
        }
        Self::check_assignee(&h, input.kind, &input.assignee_id)?;
        let mut payload = Payload {
            item: Value::Null,
            omit: omit.clone(),
            detail,
            assignee_id: input.assignee_id.clone(),
        };
        let (item_id, owner_id, base_version) = match input.action {
            Action::Create => {
                if !input.kind.creatable() {
                    return Err(TogetherError::Invalid(
                        "kind",
                        format!("a shared {} can't be proposed new", input.kind.as_str()),
                    ));
                }
                if !input.item.is_object() {
                    return Err(TogetherError::Invalid(
                        "item",
                        "expected the new item's fields".into(),
                    ));
                }
                self.items
                    .check(input.kind, Action::Create, &input.item)
                    .map_err(|w| TogetherError::Invalid("item", w))?;
                if self.repo.count_shares(&h.id).await.map_err(backend)? >= MAX_SHARES {
                    return Err(TogetherError::Invalid(
                        "kind",
                        format!("at most {MAX_SHARES} shared items"),
                    ));
                }
                payload.item = strip_id(input.item);
                (id.clone(), p.user_id.clone(), None)
            }
            Action::Share => {
                let item_id = input
                    .item_id
                    .ok_or(TogetherError::Invalid("item_id", "required".into()))?;
                if self
                    .repo
                    .share(input.kind, &item_id)
                    .await
                    .map_err(backend)?
                    .is_some()
                {
                    return Err(TogetherError::Exists);
                }
                let (version, item) = self
                    .version(&p.user_id, input.kind, &item_id)
                    .await?
                    .ok_or(TogetherError::NotFound)?;
                if self.repo.count_shares(&h.id).await.map_err(backend)? >= MAX_SHARES {
                    return Err(TogetherError::Invalid(
                        "kind",
                        format!("at most {MAX_SHARES} shared items"),
                    ));
                }
                // The recipient sees exactly what would be shared, nothing else.
                payload.item = redact(item, &omit);
                (item_id, p.user_id.clone(), Some(version))
            }
            action => {
                let item_id = input
                    .item_id
                    .ok_or(TogetherError::Invalid("item_id", "required".into()))?;
                let share = self.shared_in(&h, input.kind, &item_id).await?;
                if action == Action::Update {
                    if !input.kind.editable() {
                        return Err(TogetherError::Invalid(
                            "action",
                            format!("a shared {} can't be edited", input.kind.as_str()),
                        ));
                    }
                    if !input.item.as_object().is_some_and(|m| !m.is_empty()) {
                        return Err(TogetherError::Invalid(
                            "item",
                            "expected the fields to change".into(),
                        ));
                    }
                    self.items
                        .check(input.kind, Action::Update, &input.item)
                        .map_err(|w| TogetherError::Invalid("item", w))?;
                    payload.item = strip_id(input.item);
                }
                if action == Action::Assign && input.kind != Kind::Task {
                    return Err(TogetherError::Invalid(
                        "action",
                        "only tasks are assigned".into(),
                    ));
                }
                if action == Action::Delete && !input.kind.editable() {
                    return Err(TogetherError::Invalid(
                        "action",
                        format!("unshare a {} instead", input.kind.as_str()),
                    ));
                }
                let (version, _) = self
                    .version(&share.owner_id, input.kind, &item_id)
                    .await?
                    .ok_or(TogetherError::NotFound)?;
                payload.omit = Vec::new();
                payload.detail = None;
                if action != Action::Assign {
                    payload.assignee_id = None;
                }
                (item_id, share.owner_id, Some(version))
            }
        };
        let proposal = Proposal {
            id,
            household_id: h.id.clone(),
            proposer_id: p.user_id.clone(),
            recipient_id: partner,
            action: input.action,
            kind: input.kind,
            item_id,
            owner_id,
            payload,
            base_version,
            status: Status::Pending,
            counter_of: None,
            note,
            result: None,
            created_at: self.now,
            decided_at: None,
            decided_by: None,
        };
        if !self
            .repo
            .insert_proposal(&proposal)
            .await
            .map_err(backend)?
        {
            return Err(TogetherError::Exists);
        }
        Ok(proposal)
    }

    /// The share of an item in the caller's household.
    async fn shared_in(
        &self,
        h: &Household,
        kind: Kind,
        item_id: &str,
    ) -> Result<Share, TogetherError> {
        match self.repo.share(kind, item_id).await.map_err(backend)? {
            Some(s) if s.household_id == h.id => Ok(s),
            _ => Err(TogetherError::NotFound),
        }
    }

    /// Called by module routes before the owner edits or deletes their own
    /// item. A shared item gets a proposal instead (`Some`); a private one,
    /// or a check-off, goes ahead (`None`).
    pub async fn intercept(
        &self,
        p: &Principal,
        kind: Kind,
        item_id: &str,
        action: Action,
        patch: Value,
    ) -> Result<Option<Proposal>, TogetherError> {
        let share = match self.repo.share(kind, item_id).await.map_err(backend)? {
            Some(s) if s.owner_id == p.user_id => s,
            _ => return Ok(None),
        };
        if action == Action::Update && is_check_off(kind, &patch) {
            return Ok(None);
        }
        let h = self.household(p).await?;
        if h.id != share.household_id || h.partner.is_none() {
            // A share left from a household without a partner: nothing to ask.
            return Ok(None);
        }
        self.propose(
            p,
            NewProposal {
                id: None,
                action,
                kind,
                item_id: Some(item_id.to_owned()),
                item: if action == Action::Update {
                    patch
                } else {
                    Value::Null
                },
                omit: Vec::new(),
                detail: None,
                assignee_id: None,
                note: String::new(),
            },
        )
        .await
        .map(Some)
    }

    pub async fn list(
        &self,
        p: &Principal,
        open_only: bool,
    ) -> Result<Vec<Proposal>, TogetherError> {
        let h = self.household(p).await?;
        self.repo
            .proposals(&h.id, open_only, LIST_LIMIT)
            .await
            .map_err(backend)
    }

    async fn get(&self, h: &Household, id: &str) -> Result<Proposal, TogetherError> {
        self.repo
            .proposal(&h.id, id)
            .await
            .map_err(backend)?
            .ok_or(TogetherError::NotFound)
    }

    fn interactive(p: &Principal) -> Result<(), TogetherError> {
        if p.method == AuthMethod::Session {
            Ok(())
        } else {
            Err(TogetherError::NotAllowed("session_required"))
        }
    }

    /// Accept: apply the proposal once.
    pub async fn accept(&self, p: &Principal, id: &str) -> Result<Proposal, TogetherError> {
        Self::interactive(p)?;
        let h = self.household(p).await?;
        let prop = self.get(&h, id).await?;
        if prop.recipient_id != p.user_id {
            return Err(TogetherError::NotAllowed("not_recipient"));
        }
        let recovering = match prop.status {
            Status::Accepted => return Ok(prop),
            Status::Pending => {
                if !self
                    .repo
                    .transition(
                        id,
                        Status::Pending,
                        Status::Applying,
                        &p.user_id,
                        self.now,
                        None,
                    )
                    .await
                    .map_err(backend)?
                {
                    // Someone else moved it first: report what it is now.
                    let now = self.get(&h, id).await?;
                    return match now.status {
                        Status::Accepted => Ok(now),
                        Status::Applying => Err(TogetherError::InProgress),
                        _ => Err(TogetherError::NotPending),
                    };
                }
                false
            }
            Status::Applying => {
                if self.now - prop.decided_at.unwrap_or(0) < STALE_CLAIM_MS {
                    return Err(TogetherError::InProgress);
                }
                true
            }
            _ => return Err(TogetherError::NotPending),
        };
        match self.apply(&h, &prop, recovering).await {
            Ok(result) => {
                self.finish(&prop, Status::Accepted, p, Some(&result))
                    .await?;
                self.get(&h, id).await
            }
            Err(Applied::Stale) => {
                self.finish(&prop, Status::Stale, p, None).await?;
                Err(TogetherError::Stale)
            }
            Err(Applied::Failed(msg)) => {
                let r = serde_json::json!({ "error": msg });
                self.finish(&prop, Status::Failed, p, Some(&r)).await?;
                Err(TogetherError::Invalid("item", msg))
            }
            // Left `applying`: the next retry after STALE_CLAIM_MS finishes it.
            Err(Applied::Backend(d)) => Err(TogetherError::Backend(d)),
        }
    }

    async fn finish(
        &self,
        prop: &Proposal,
        to: Status,
        p: &Principal,
        result: Option<&Value>,
    ) -> Result<(), TogetherError> {
        self.repo
            .transition(&prop.id, Status::Applying, to, &p.user_id, self.now, result)
            .await
            .map_err(backend)
            .map(|_| ())
    }

    /// Every step is idempotent, so a recovered claim simply runs again; a
    /// version that already moved then counts as this proposal's own write.
    async fn apply(
        &self,
        h: &Household,
        prop: &Proposal,
        recovering: bool,
    ) -> Result<Value, Applied> {
        let owner = as_owner(&prop.owner_id);
        let item_err = |e: ItemError| match e {
            ItemError::Invalid(m) => Applied::Failed(m),
            ItemError::NotFound => Applied::Stale,
            ItemError::Exists => Applied::Failed("exists".into()),
            ItemError::Backend(d) => Applied::Backend(d),
        };
        if prop.action != Action::Create {
            let current = self
                .items
                .load(&owner, prop.kind, &prop.item_id)
                .await
                .map_err(item_err)?;
            let moved = match (&current, prop.base_version) {
                (None, _) => {
                    if recovering && prop.action == Action::Delete {
                        self.repo
                            .delete_share(prop.kind, &prop.item_id)
                            .await
                            .map_err(Applied::Backend)?;
                        return Ok(serde_json::json!({ "item_id": prop.item_id }));
                    }
                    return Err(Applied::Stale);
                }
                (Some((v, _)), Some(base)) => *v != base,
                (Some(_), None) => false,
            };
            // When recovering, a moved version is our own update that landed;
            // the share steps below are idempotent, so fall through.
            if moved && !recovering {
                return Err(Applied::Stale);
            }
            let existing = self
                .repo
                .share(prop.kind, &prop.item_id)
                .await
                .map_err(Applied::Backend)?;
            match prop.action {
                Action::Share => {
                    if existing.as_ref().is_some_and(|s| s.household_id != h.id) {
                        return Err(Applied::Stale);
                    }
                    let share = Share {
                        kind: prop.kind,
                        item_id: prop.item_id.clone(),
                        owner_id: prop.owner_id.clone(),
                        household_id: h.id.clone(),
                        omit: prop.payload.omit.clone(),
                        detail: prop.payload.detail.unwrap_or_default(),
                        assignee_id: prop.payload.assignee_id.clone(),
                        shared_at: self.now,
                    };
                    self.repo
                        .put_share(&share)
                        .await
                        .map_err(Applied::Backend)?;
                }
                _ if existing.as_ref().is_none_or(|s| s.household_id != h.id) => {
                    if recovering && prop.action == Action::Unshare {
                        return Ok(serde_json::json!({ "item_id": prop.item_id }));
                    }
                    return Err(Applied::Stale);
                }
                Action::Unshare => {
                    self.repo
                        .delete_share(prop.kind, &prop.item_id)
                        .await
                        .map_err(Applied::Backend)?;
                }
                Action::Assign => {
                    let mut s = existing.clone().expect("checked above");
                    s.assignee_id = prop.payload.assignee_id.clone();
                    self.repo.put_share(&s).await.map_err(Applied::Backend)?;
                }
                Action::Update => {
                    if !moved {
                        self.items
                            .update(&owner, prop.kind, &prop.item_id, &prop.payload.item)
                            .await
                            .map_err(item_err)?;
                    }
                }
                Action::Delete => {
                    self.items
                        .delete(&owner, prop.kind, &prop.item_id)
                        .await
                        .map_err(item_err)?;
                    self.repo
                        .delete_share(prop.kind, &prop.item_id)
                        .await
                        .map_err(Applied::Backend)?;
                }
                Action::Create => unreachable!("handled below"),
            }
            return Ok(serde_json::json!({ "item_id": prop.item_id }));
        }
        // Create: the new item takes the proposal's id, so it exists once.
        match self
            .items
            .create(&owner, prop.kind, &prop.item_id, &prop.payload.item)
            .await
        {
            Ok(()) | Err(ItemError::Exists) => {}
            Err(e) => return Err(item_err(e)),
        }
        let share = Share {
            kind: prop.kind,
            item_id: prop.item_id.clone(),
            owner_id: prop.owner_id.clone(),
            household_id: h.id.clone(),
            omit: prop.payload.omit.clone(),
            detail: prop.payload.detail.unwrap_or_default(),
            assignee_id: prop.payload.assignee_id.clone(),
            shared_at: self.now,
        };
        self.repo
            .put_share(&share)
            .await
            .map_err(Applied::Backend)?;
        Ok(serde_json::json!({ "item_id": prop.item_id }))
    }

    pub async fn decline(&self, p: &Principal, id: &str) -> Result<Proposal, TogetherError> {
        Self::interactive(p)?;
        let h = self.household(p).await?;
        let prop = self.get(&h, id).await?;
        if prop.recipient_id != p.user_id {
            return Err(TogetherError::NotAllowed("not_recipient"));
        }
        self.close(&h, &prop, Status::Declined, p).await
    }

    pub async fn withdraw(&self, p: &Principal, id: &str) -> Result<Proposal, TogetherError> {
        let h = self.household(p).await?;
        let prop = self.get(&h, id).await?;
        if prop.proposer_id != p.user_id {
            return Err(TogetherError::NotAllowed("not_proposer"));
        }
        self.close(&h, &prop, Status::Withdrawn, p).await
    }

    async fn close(
        &self,
        h: &Household,
        prop: &Proposal,
        to: Status,
        p: &Principal,
    ) -> Result<Proposal, TogetherError> {
        if prop.status == to {
            return Ok(prop.clone());
        }
        if !self
            .repo
            .transition(&prop.id, Status::Pending, to, &p.user_id, self.now, None)
            .await
            .map_err(backend)?
        {
            let now = self.get(h, &prop.id).await?;
            return if now.status == to {
                Ok(now)
            } else {
                Err(TogetherError::NotPending)
            };
        }
        self.get(h, &prop.id).await
    }

    /// Counter a create or update with different fields: a new proposal back
    /// to the proposer; the original closes as `countered`.
    pub async fn counter(
        &self,
        p: &Principal,
        id: &str,
        item: Value,
        note: &str,
    ) -> Result<Proposal, TogetherError> {
        Self::interactive(p)?;
        let h = self.household(p).await?;
        let prop = self.get(&h, id).await?;
        if prop.recipient_id != p.user_id {
            return Err(TogetherError::NotAllowed("not_recipient"));
        }
        if !matches!(prop.action, Action::Create | Action::Update) {
            return Err(TogetherError::Invalid(
                "action",
                "only new items and edits can be countered".into(),
            ));
        }
        if prop.status != Status::Pending {
            return Err(TogetherError::NotPending);
        }
        let Value::Object(changes) = item else {
            return Err(TogetherError::Invalid(
                "item",
                "expected the fields to change".into(),
            ));
        };
        // The counter is the original with these fields replaced.
        let mut merged: Map<String, Value> =
            prop.payload.item.as_object().cloned().unwrap_or_default();
        merged.extend(changes);
        let merged = Value::Object(merged);
        self.items
            .check(prop.kind, prop.action, &merged)
            .map_err(|w| TogetherError::Invalid("item", w))?;
        let note =
            validate::text(note, NOTE_MAX).map_err(|w| TogetherError::Invalid("note", w.into()))?;
        let counter = Proposal {
            id: new_id(self.entropy),
            household_id: h.id.clone(),
            proposer_id: p.user_id.clone(),
            recipient_id: prop.proposer_id.clone(),
            payload: Payload {
                item: merged,
                ..prop.payload.clone()
            },
            status: Status::Pending,
            counter_of: Some(prop.id.clone()),
            note,
            result: None,
            created_at: self.now,
            decided_at: None,
            decided_by: None,
            ..prop.clone()
        };
        // Close the original first: if that loses a race, nothing is created.
        if !self
            .repo
            .transition(
                &prop.id,
                Status::Pending,
                Status::Countered,
                &p.user_id,
                self.now,
                Some(&serde_json::json!({ "counter": counter.id })),
            )
            .await
            .map_err(backend)?
        {
            return Err(TogetherError::NotPending);
        }
        self.repo.insert_proposal(&counter).await.map_err(backend)?;
        Ok(counter)
    }

    /// Every shared item in the household, as the caller may see it.
    pub async fn shared_items(&self, p: &Principal) -> Result<Vec<SharedItem>, TogetherError> {
        let h = self.household(p).await?;
        let shares = self.repo.shares(&h.id).await.map_err(backend)?;
        let mut groups: std::collections::BTreeMap<(String, Kind), Vec<Share>> = Default::default();
        for s in shares {
            groups
                .entry((s.owner_id.clone(), s.kind))
                .or_default()
                .push(s);
        }
        let mut out = Vec::new();
        for ((owner, kind), shares) in groups {
            let ids: Vec<String> = shares.iter().map(|s| s.item_id.clone()).collect();
            let found = self
                .items
                .load_many(&as_owner(&owner), kind, &ids)
                .await
                .map_err(|e| match e {
                    ItemError::Backend(d) => TogetherError::Backend(d),
                    _ => TogetherError::NotFound,
                })?;
            for (id, version, item) in found {
                if let Some(s) = shares.iter().find(|s| s.item_id == id) {
                    out.push(SharedItem {
                        item: redact(item, &s.omit),
                        mine: s.owner_id == p.user_id,
                        share: s.clone(),
                        version,
                    });
                }
            }
        }
        Ok(out)
    }

    /// One shared item (either member), with left-out fields removed.
    pub async fn shared_item(
        &self,
        p: &Principal,
        kind: Kind,
        id: &str,
    ) -> Result<SharedItem, TogetherError> {
        let h = self.household(p).await?;
        let share = self.shared_in(&h, kind, id).await?;
        let (version, item) = self
            .version(&share.owner_id, kind, id)
            .await?
            .ok_or(TogetherError::NotFound)?;
        Ok(SharedItem {
            item: redact(item, &share.omit),
            mine: share.owner_id == p.user_id,
            share,
            version,
        })
    }

    /// Check a shared task off or reopen it: immediate, by either member.
    pub async fn set_task_status(
        &self,
        p: &Principal,
        id: &str,
        status: &str,
    ) -> Result<SharedItem, TogetherError> {
        if !matches!(status, "todo" | "in_progress" | "done" | "cancelled") {
            return Err(TogetherError::Invalid(
                "status",
                "expected todo, in_progress, done, or cancelled".into(),
            ));
        }
        let h = self.household(p).await?;
        let share = self.shared_in(&h, Kind::Task, id).await?;
        self.items
            .update(
                &as_owner(&share.owner_id),
                Kind::Task,
                id,
                &serde_json::json!({ "status": status }),
            )
            .await
            .map_err(|e| match e {
                ItemError::Invalid(m) => TogetherError::Invalid("status", m),
                ItemError::Backend(d) => TogetherError::Backend(d),
                _ => TogetherError::NotFound,
            })?;
        self.shared_item(p, Kind::Task, id).await
    }

    /// Shared expenses with a split, settlements, and the net balance.
    /// Accounts and unshared transactions never enter it.
    pub async fn ledger(&self, p: &Principal) -> Result<Ledger, TogetherError> {
        let h = self.household(p).await?;
        let mut splits = Vec::new();
        for s in self.shared_items(p).await? {
            if s.share.kind != Kind::BudgetTransaction || s.item["kind"] != "expense" {
                continue;
            }
            let split = s.item["split"].as_i64().unwrap_or(0);
            if split <= 0 {
                continue;
            }
            splits.push(SplitLine {
                item_id: s.share.item_id.clone(),
                paid_by: s.share.owner_id.clone(),
                amount: s.item["amount"].as_i64().unwrap_or(0),
                split,
                date: s.item["date"].as_str().unwrap_or_default().to_owned(),
            });
        }
        splits.sort_by(|a, b| b.date.cmp(&a.date));
        let settlements = self.repo.settlements(&h.id).await.map_err(backend)?;
        let owed: i64 = splits
            .iter()
            .map(|l| {
                if l.paid_by == p.user_id {
                    l.split
                } else {
                    -l.split
                }
            })
            .sum();
        let paid: i64 = settlements
            .iter()
            .map(|s| {
                if s.to_id == p.user_id {
                    s.amount
                } else {
                    -s.amount
                }
            })
            .sum();
        Ok(Ledger {
            balance: owed - paid,
            splits,
            settlements,
        })
    }

    /// The caller records that the partner paid them back. Retry-safe with a
    /// client id.
    pub async fn settle(
        &self,
        p: &Principal,
        input: NewSettlement,
    ) -> Result<Settlement, TogetherError> {
        let (h, partner) = self.with_partner(p).await?;
        let id = match input.id {
            Some(id) if is_id(&id) => id,
            Some(_) => {
                return Err(TogetherError::Invalid(
                    "id",
                    "expected 32 hex characters".into(),
                ))
            }
            None => new_id(self.entropy),
        };
        if input.amount <= 0 || input.amount > crate::budget::MAX_AMOUNT {
            return Err(TogetherError::Invalid(
                "amount",
                "must be more than zero".into(),
            ));
        }
        let s = Settlement {
            id,
            household_id: h.id.clone(),
            from_id: partner,
            to_id: p.user_id.clone(),
            amount: input.amount,
            date: validate::date(&input.date)
                .map_err(|w| TogetherError::Invalid("date", w.into()))?,
            note: validate::text(&input.note, NOTE_MAX)
                .map_err(|w| TogetherError::Invalid("note", w.into()))?,
            created_at: self.now,
        };
        if !self.repo.insert_settlement(&s).await.map_err(backend)? {
            // A replay: answer with what was stored.
            return self
                .repo
                .settlements(&h.id)
                .await
                .map_err(backend)?
                .into_iter()
                .find(|x| x.id == s.id && x.to_id == p.user_id)
                .ok_or(TogetherError::Exists);
        }
        Ok(s)
    }

    /// Which of the caller's own items are shared (for the Shared chip).
    pub async fn my_shares(&self, p: &Principal) -> Result<Vec<Share>, TogetherError> {
        let h = match self.repo.household(&p.user_id).await.map_err(backend)? {
            Some(h) => h,
            None => return Ok(Vec::new()),
        };
        Ok(self
            .repo
            .shares(&h.id)
            .await
            .map_err(backend)?
            .into_iter()
            .filter(|s| s.owner_id == p.user_id)
            .collect())
    }
}

enum Applied {
    Stale,
    Failed(String),
    Backend(String),
}

/// A create input or patch never chooses its own id.
fn strip_id(v: Value) -> Value {
    match v {
        Value::Object(mut m) => {
            m.remove("id");
            Value::Object(m)
        }
        other => other,
    }
}
