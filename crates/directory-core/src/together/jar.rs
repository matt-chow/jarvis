//! The Date Jar, soft invitations and Our Timeline (D-063, M6). One list per
//! household: ideas wait in the jar; either partner can invite the other to
//! one for a date, and only the invited partner answers ("I'm in" or "not
//! this time"). An invitation never books time or counts as consent: a real
//! plan still goes through the calendar. A done idea, or a memory added by
//! hand, is on the timeline. No counts, streaks or scores.

use crate::validate;
use serde::{Deserialize, Serialize};

pub const MAX_ITEMS: usize = 500;
const MAX_TITLE: usize = 120;
const MAX_NOTE: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JarKind {
    Idea,
    Memory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JarStatus {
    Open,
    Invited,
    Yes,
    Later,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JarItem {
    pub id: String,
    pub kind: JarKind,
    pub title: String,
    pub note: String,
    /// The invitation's date, or the day it happened once done.
    pub date: Option<String>,
    pub status: JarStatus,
    pub invited_by: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewJarItem {
    pub kind: JarKind,
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Step {
    /// Ask the partner, softly, for a day.
    Invite {
        date: String,
    },
    Yes,
    Later,
    /// It happened: onto the timeline (today unless a date is given).
    Done {
        #[serde(default)]
        date: Option<String>,
    },
    /// Back into the jar: withdraw an invitation, or undo done.
    Reopen,
    Edit {
        title: String,
        #[serde(default)]
        note: String,
    },
}

type Invalid = (&'static str, String);

fn words(title: &str, note: &str) -> Result<(String, String), Invalid> {
    let title = validate::text(title.trim(), MAX_TITLE).map_err(|w| ("title", w.to_string()))?;
    if title.is_empty() {
        return Err(("title", "required".into()));
    }
    let note = validate::text(note.trim(), MAX_NOTE).map_err(|w| ("note", w.to_string()))?;
    Ok((title, note))
}

fn day(d: &str) -> Result<String, Invalid> {
    validate::date(d).map_err(|w| ("date", w.to_string()))
}

pub fn create(input: NewJarItem, id: String, by: &str, now: i64) -> Result<JarItem, Invalid> {
    let (title, note) = words(&input.title, &input.note)?;
    let (date, status) = match input.kind {
        JarKind::Idea => (None, JarStatus::Open),
        JarKind::Memory => {
            let d = input
                .date
                .as_deref()
                .ok_or(("date", "required".to_string()))?;
            (Some(day(d)?), JarStatus::Done)
        }
    };
    Ok(JarItem {
        id,
        kind: input.kind,
        title,
        note,
        date,
        status,
        invited_by: None,
        created_by: by.into(),
        created_at: now,
        updated_at: now,
    })
}

pub fn step(
    mut item: JarItem,
    step: Step,
    by: &str,
    today: &str,
    now: i64,
) -> Result<JarItem, Invalid> {
    let idea = item.kind == JarKind::Idea;
    match step {
        Step::Edit { title, note } => (item.title, item.note) = words(&title, &note)?,
        Step::Invite { date }
            if idea && matches!(item.status, JarStatus::Open | JarStatus::Later) =>
        {
            let d = day(&date)?;
            if d.as_str() < today {
                return Err(("date", "today or later".into()));
            }
            item.date = Some(d);
            item.status = JarStatus::Invited;
            item.invited_by = Some(by.into());
        }
        Step::Yes | Step::Later if item.status == JarStatus::Invited => {
            if item.invited_by.as_deref() == Some(by) {
                return Err(("status", "only the invited partner answers".into()));
            }
            item.status = if matches!(step, Step::Yes) {
                JarStatus::Yes
            } else {
                JarStatus::Later
            };
        }
        Step::Done { date } if idea && item.status != JarStatus::Done => {
            item.date = Some(day(date.as_deref().unwrap_or(today))?);
            item.status = JarStatus::Done;
        }
        Step::Reopen if idea && item.status != JarStatus::Open => {
            item.status = JarStatus::Open;
            item.date = None;
            item.invited_by = None;
        }
        _ => return Err(("action", "not from here".into())),
    }
    item.updated_at = now;
    Ok(item)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn idea() -> JarItem {
        create(
            NewJarItem {
                kind: JarKind::Idea,
                title: " Picnic ".into(),
                note: String::new(),
                date: Some("2026-12-01".into()),
            },
            "j1".into(),
            "a",
            1,
        )
        .unwrap()
    }

    #[test]
    fn an_idea_is_invited_answered_and_lands_on_the_timeline() {
        let i = idea();
        assert_eq!(
            (i.title.as_str(), i.status, i.date.clone()),
            ("Picnic", JarStatus::Open, None)
        );
        let today = "2026-12-11";
        let inv = |d: &str| Step::Invite { date: d.into() };
        assert_eq!(
            step(i.clone(), inv("2026-12-10"), "a", today, 2)
                .unwrap_err()
                .0,
            "date"
        );
        let invited = step(i, inv("2026-12-12"), "a", today, 2).unwrap();
        assert_eq!(invited.invited_by.as_deref(), Some("a"));
        // The inviter can't answer their own invitation.
        assert_eq!(
            step(invited.clone(), Step::Yes, "a", today, 3)
                .unwrap_err()
                .0,
            "status"
        );
        let later = step(invited, Step::Later, "b", today, 3).unwrap();
        assert_eq!(later.status, JarStatus::Later);
        let again = step(later, inv("2026-12-19"), "b", today, 4).unwrap();
        let yes = step(again, Step::Yes, "a", today, 5).unwrap();
        assert_eq!(yes.status, JarStatus::Yes);
        let done = step(yes, Step::Done { date: None }, "b", today, 6).unwrap();
        assert_eq!(
            (done.status, done.date.as_deref()),
            (JarStatus::Done, Some(today))
        );
        let back = step(done, Step::Reopen, "a", today, 7).unwrap();
        assert_eq!(
            (back.status, back.date, back.invited_by),
            (JarStatus::Open, None, None)
        );
    }

    #[test]
    fn a_memory_needs_a_day_and_stays_put() {
        let new = |date: Option<&str>| NewJarItem {
            kind: JarKind::Memory,
            title: "First flat".into(),
            note: String::new(),
            date: date.map(Into::into),
        };
        assert_eq!(create(new(None), "m".into(), "a", 1).unwrap_err().0, "date");
        assert_eq!(
            create(
                NewJarItem {
                    title: "  ".into(),
                    ..new(Some("2024-05-01"))
                },
                "m".into(),
                "a",
                1
            )
            .unwrap_err()
            .0,
            "title"
        );
        let m = create(new(Some("2024-05-01")), "m".into(), "a", 1).unwrap();
        assert_eq!(m.status, JarStatus::Done);
        assert_eq!(
            step(m.clone(), Step::Reopen, "a", "2026-12-11", 2)
                .unwrap_err()
                .0,
            "action"
        );
        let m = step(
            m,
            Step::Edit {
                title: "Our first flat".into(),
                note: "Leeds".into(),
            },
            "b",
            "2026-12-11",
            2,
        )
        .unwrap();
        assert_eq!(m.title, "Our first flat");
    }
}
