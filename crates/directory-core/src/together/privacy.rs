//! Private / Visible / Together (D-063): levels, defaults, and the one-time
//! move of existing records to Visible.

use super::{Action, Kind, Proposal, Status};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// Only the owner (no share row).
    Private,
    /// The partner reads (minus hidden fields) and may comment; never edits.
    Visible,
    /// Joint: both edit; significant changes are mutual decisions.
    Together,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::Visible => "visible",
            Self::Together => "together",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "private" => Self::Private,
            "visible" => Self::Visible,
            "together" => Self::Together,
            _ => return None,
        })
    }
}

/// The system default when neither the item, its category, nor the person's
/// module default says otherwise. Money and inner life stay private.
pub fn system_default(kind: Kind) -> Level {
    match kind {
        Kind::Event | Kind::Task | Kind::Habit | Kind::Project | Kind::BudgetGoal => Level::Visible,
        Kind::BudgetCategory
        | Kind::BudgetTransaction
        | Kind::File
        | Kind::Note
        | Kind::Reminder
        | Kind::Journal
        | Kind::Inbox => Level::Private,
    }
}

/// Item > category > module > system.
pub fn resolve(
    kind: Kind,
    item: Option<Level>,
    category: Option<Level>,
    module: &BTreeMap<String, Level>,
) -> Level {
    item.or(category)
        .or_else(|| module.get(kind.as_str()).copied())
        .unwrap_or_else(|| system_default(kind))
}

/// Kinds whose existing records move to Visible once.
pub const MIGRATED: &[Kind] = &[
    Kind::Event,
    Kind::Task,
    Kind::Habit,
    Kind::Project,
    Kind::BudgetGoal,
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RunItem {
    pub kind: Kind,
    pub item_id: String,
    pub level: Level,
    /// Why an item stayed private ("" when it moved).
    pub reason: String,
}

/// What the move did for one person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Summary {
    pub ran_at: Option<i64>,
    pub rolled_back_at: Option<i64>,
    /// Items made Visible, per kind.
    pub visible: BTreeMap<String, u32>,
    /// Items kept private on purpose, with the reason.
    pub exceptions: Vec<RunItem>,
}

pub fn summarize(ran_at: Option<i64>, rolled_back_at: Option<i64>, items: &[RunItem]) -> Summary {
    let mut visible = BTreeMap::new();
    let mut exceptions = Vec::new();
    for i in items {
        if i.level == Level::Visible {
            *visible.entry(i.kind.as_str().to_owned()).or_insert(0) += 1;
        } else {
            exceptions.push(i.clone());
        }
    }
    Summary {
        ran_at,
        rolled_back_at,
        visible,
        exceptions,
    }
}

/// Decide each candidate (an item made before the cutoff with no share row).
/// Anything the proposal history makes ambiguous stays private, with why:
/// fail closed.
pub fn plan(owner: &str, candidates: &[(Kind, String)], history: &[Proposal]) -> Vec<RunItem> {
    candidates
        .iter()
        .map(|(kind, id)| {
            let mut mine: Vec<&Proposal> = history
                .iter()
                .filter(|p| p.kind == *kind && p.item_id == *id && p.owner_id == owner)
                .filter(|p| matches!(p.action, Action::Share | Action::Unshare))
                .collect();
            mine.sort_by_key(|p| std::cmp::Reverse(p.created_at));
            let reason = match mine.first() {
                None => "",
                Some(p) if p.action == Action::Unshare && p.status == Status::Accepted => {
                    "access_revoked"
                }
                Some(p) if matches!(p.status, Status::Pending | Status::Applying) => {
                    "proposal_pending"
                }
                Some(p) if p.action == Action::Share && p.status == Status::Accepted => {
                    // Shared once, then the row went away (partner removed).
                    "previously_shared"
                }
                Some(_) => "share_not_accepted",
            };
            RunItem {
                kind: *kind,
                item_id: id.clone(),
                level: if reason.is_empty() {
                    Level::Visible
                } else {
                    Level::Private
                },
                reason: reason.into(),
            }
        })
        .collect()
}
