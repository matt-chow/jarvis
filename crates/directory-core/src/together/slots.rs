//! Free time for both partners (D-052): busy intervals from each calendar,
//! waking hours in each partner's own zone, and the gaps where both are free.

use crate::blocks::{BlockStatus, TimeBlock};
use crate::calendar::{occurrences, Event};
use crate::preferences::Planner;
use crate::reminders::zone::{local_at, local_to_utc, ZoneClock, MINUTE_MS};
use crate::validate;
use serde::Serialize;

/// Default waking hours, local minutes of the day.
pub const WAKE_START: u32 = 8 * 60;
pub const WAKE_END: u32 = 22 * 60;
/// Most days searched at once.
pub const MAX_DAYS: i64 = 31;
/// Most slots returned.
pub const MAX_SLOTS: usize = 20;
/// Slot starts are rounded up to this.
const STEP_MS: i64 = 15 * MINUTE_MS;

/// A busy interval (UTC epoch ms). Private events are sent to the partner
/// only in this form.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Busy {
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
}

/// A time both partners are free, with each partner's local time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Slot {
    pub start: i64,
    pub end: i64,
    /// `[(zone, local date, "HH:MM")]`, one per partner.
    pub local: Vec<Local>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Local {
    pub zone: String,
    pub date: String,
    pub time: String,
}

pub fn hhmm(minute: u32) -> String {
    format!("{:02}:{:02}", minute / 60, minute % 60)
}

pub fn local(clock: &impl ZoneClock, zone: &str, utc: i64) -> Option<Local> {
    let (date, minute) = local_at(clock, zone, utc)?;
    Some(Local {
        zone: zone.to_owned(),
        date,
        time: hhmm(minute),
    })
}

/// Busy intervals for `events` between local dates `from..=to`, with
/// `fallback_zone` for events that don't name a zone.
/// Scheduled time (work sessions and focus blocks) is busy too; a task with
/// only a due date blocks nothing, and a skipped session frees its time.
pub fn block_busy(
    clock: &impl ZoneClock,
    blocks: &[TimeBlock],
    fallback_zone: &str,
    from: &str,
    to: &str,
) -> Vec<Busy> {
    let mut out: Vec<Busy> = blocks
        .iter()
        .filter(|b| {
            b.status != BlockStatus::Skipped && b.date.as_str() >= from && b.date.as_str() <= to
        })
        .filter_map(|b| {
            let zone = b.timezone.as_deref().unwrap_or(fallback_zone);
            let s = validate::clock(&b.start_time, false).ok()?;
            let e = validate::clock(&b.end_time, true).ok()?;
            let start = local_to_utc(clock, zone, &b.date, s)?;
            let end = local_to_utc(clock, zone, &b.date, e)?;
            (end > start).then_some(Busy {
                start,
                end,
                all_day: false,
            })
        })
        .collect();
    out.sort_by_key(|b| (b.start, b.end));
    out
}

pub fn event_busy(
    clock: &impl ZoneClock,
    events: &[Event],
    fallback_zone: &str,
    from: &str,
    to: &str,
) -> Vec<Busy> {
    let mut out = Vec::new();
    for o in occurrences(events, from, to) {
        let zone = events
            .iter()
            .find(|e| e.id == o.event_id)
            .and_then(|e| e.timezone.clone())
            .unwrap_or_else(|| fallback_zone.to_owned());
        let minute =
            |t: &Option<String>, end: bool| t.as_deref().and_then(|t| validate::clock(t, end).ok());
        let (start, end, all_day) = match (minute(&o.start_time, false), minute(&o.end_time, true))
        {
            (Some(s), e) => {
                let start = local_to_utc(clock, &zone, &o.start_date, s);
                let end = local_to_utc(clock, &zone, &o.end_date, e.unwrap_or(s + 60).max(s));
                (start, end, false)
            }
            (None, _) => (
                local_to_utc(clock, &zone, &o.start_date, 0),
                local_to_utc(clock, &zone, &validate::add_days(&o.end_date, 1), 0),
                true,
            ),
        };
        if let (Some(start), Some(end)) = (start, end) {
            if end > start {
                out.push(Busy {
                    start,
                    end,
                    all_day,
                });
            }
        }
    }
    out.sort_by_key(|b| (b.start, b.end));
    out
}

/// Waking windows (UTC) for each local date in `from..=to` in `zone`.
pub fn windows(
    clock: &impl ZoneClock,
    zone: &str,
    from: &str,
    to: &str,
    wake: (u32, u32),
) -> Vec<(i64, i64)> {
    let days = validate::days_from_civil(to) - validate::days_from_civil(from);
    (0..=days.clamp(0, MAX_DAYS + 1))
        .filter_map(|d| {
            let date = validate::add_days(from, d);
            Some((
                local_to_utc(clock, zone, &date, wake.0)?,
                local_to_utc(clock, zone, &date, wake.1)?,
            ))
        })
        .filter(|(s, e)| e > s)
        .collect()
}

/// Overlap of two sorted, non-overlapping interval lists.
pub fn intersect(a: &[(i64, i64)], b: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        let s = a[i].0.max(b[j].0);
        let e = a[i].1.min(b[j].1);
        if e > s {
            out.push((s, e));
        }
        if a[i].1 < b[j].1 {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// Remove busy time from windows.
pub fn subtract(windows: &[(i64, i64)], busy: &[Busy]) -> Vec<(i64, i64)> {
    let mut busy: Vec<(i64, i64)> = busy.iter().map(|b| (b.start, b.end)).collect();
    busy.sort();
    let mut out = Vec::new();
    for &(ws, we) in windows {
        let mut cursor = ws;
        for &(bs, be) in &busy {
            if be <= cursor || bs >= we {
                continue;
            }
            if bs > cursor {
                out.push((cursor, bs));
            }
            cursor = cursor.max(be);
            if cursor >= we {
                break;
            }
        }
        if cursor < we {
            out.push((cursor, we));
        }
    }
    out
}

/// Gaps of at least `minutes` in `free`, one slot per gap (its earliest
/// start on a 15-minute step), after `not_before`.
pub fn gaps(free: &[(i64, i64)], minutes: u32, not_before: i64) -> Vec<(i64, i64)> {
    let len = i64::from(minutes) * MINUTE_MS;
    free.iter()
        .filter_map(|&(s, e)| {
            let s = s.max(not_before);
            let start = (s + STEP_MS - 1).div_euclid(STEP_MS) * STEP_MS;
            (start + len <= e).then_some((start, start + len))
        })
        .take(MAX_SLOTS)
        .collect()
}

/// Shortcut for the whole search: both partners' busy time and zones.
pub struct Person<'a> {
    pub zone: &'a str,
    pub busy: &'a [Busy],
}

#[allow(clippy::too_many_arguments)]
pub fn find(
    clock: &impl ZoneClock,
    a: Person,
    b: Person,
    from: &str,
    to: &str,
    minutes: u32,
    wake: (u32, u32),
    now: i64,
) -> Vec<Slot> {
    let wa = subtract(&windows(clock, a.zone, from, to, wake), a.busy);
    let wb = subtract(&windows(clock, b.zone, from, to, wake), b.busy);
    gaps(&intersect(&wa, &wb), minutes, now)
        .into_iter()
        .map(|(start, end)| Slot {
            start,
            end,
            local: [a.zone, b.zone]
                .iter()
                .filter_map(|z| local(clock, z, start))
                .collect(),
        })
        .collect()
}

/// Busy time widened by a buffer on each side (travel, breathing room).
pub fn pad(busy: &[Busy], minutes: u32) -> Vec<Busy> {
    let m = i64::from(minutes) * MINUTE_MS;
    busy.iter()
        .map(|b| Busy {
            start: b.start - m,
            end: b.end + m,
            all_day: b.all_day,
        })
        .collect()
}

/// Working hours on working days as busy time (the client's default is
/// 09:00–17:00, Monday to Friday, when none are set).
pub fn work_busy(
    clock: &impl ZoneClock,
    zone: &str,
    hours: Option<&Planner>,
    from: &str,
    to: &str,
) -> Vec<Busy> {
    let (start, end, days) = match hours {
        Some(h) => (
            validate::clock(&h.day_start, false).unwrap_or(9 * 60),
            validate::clock(&h.day_end, true).unwrap_or(17 * 60),
            h.work_days.clone(),
        ),
        None => (9 * 60, 17 * 60, vec![0, 1, 2, 3, 4]),
    };
    let n = validate::days_from_civil(to) - validate::days_from_civil(from);
    (0..=n.clamp(0, MAX_DAYS + 1))
        .map(|d| validate::add_days(from, d))
        // 1970-01-01 was a Thursday (3, Monday = 0).
        .filter(|date| days.contains(&((validate::days_from_civil(date) + 3).rem_euclid(7) as u8)))
        .filter_map(|date| {
            Some(Busy {
                start: local_to_utc(clock, zone, &date, start)?,
                end: local_to_utc(clock, zone, &date, end)?,
                all_day: false,
            })
        })
        .collect()
}

/// Days between two local dates, for range checks.
pub fn span_days(from: &str, to: &str) -> i64 {
    validate::days_from_civil(to) - validate::days_from_civil(from)
}
