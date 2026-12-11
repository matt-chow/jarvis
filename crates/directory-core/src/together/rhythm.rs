//! Our Rhythm (D-063, M3): a household's recurring time together, such as
//! Friday 19:00–22:00, and a pause that ends on its own. Either partner may
//! change it at once (a routine joint change); it is a reminder of intent,
//! never a booking, so it never blocks time or counts as consent.

use crate::validate;
use serde::{Deserialize, Serialize};

pub const MAX_SLOTS: usize = 14;
const MAX_LABEL: usize = 60;
const MAX_PAUSE_DAYS: i64 = 92;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Slot {
    /// 0 = Monday … 6 = Sunday.
    pub day: u8,
    /// `HH:MM`, local to whoever views it.
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rhythm {
    #[serde(default)]
    pub slots: Vec<Slot>,
    /// Paused through this date (`YYYY-MM-DD`); `None` = running.
    #[serde(default)]
    pub paused_until: Option<String>,
}

impl Rhythm {
    /// Checked at the trust boundary; `today` bounds the pause.
    pub fn validate(mut self, today: &str) -> Result<Self, (&'static str, String)> {
        if self.slots.len() > MAX_SLOTS {
            return Err(("slots", format!("at most {MAX_SLOTS}")));
        }
        for s in &mut self.slots {
            if s.day > 6 {
                return Err(("day", "0 (Monday) to 6 (Sunday)".into()));
            }
            let a = validate::clock(&s.start, false).map_err(|w| ("start", w.to_string()))?;
            let b = validate::clock(&s.end, true).map_err(|w| ("end", w.to_string()))?;
            if b <= a {
                return Err(("end", "after start".into()));
            }
            s.label =
                validate::text(s.label.trim(), MAX_LABEL).map_err(|w| ("label", w.to_string()))?;
        }
        self.slots
            .sort_by(|x, y| (x.day, &x.start).cmp(&(y.day, &y.start)));
        if let Some(until) = &self.paused_until {
            let d = validate::date(until).map_err(|w| ("paused_until", w.to_string()))?;
            let ahead = validate::days_from_civil(&d) - validate::days_from_civil(today);
            if !(0..=MAX_PAUSE_DAYS).contains(&ahead) {
                return Err((
                    "paused_until",
                    format!("today to {MAX_PAUSE_DAYS} days ahead"),
                ));
            }
        }
        Ok(self)
    }

    /// The stored rhythm as seen on `today`: a pause that has ended is dropped.
    pub fn as_of(mut self, today: &str) -> Self {
        if self.paused_until.as_deref().is_some_and(|d| d < today) {
            self.paused_until = None;
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(day: u8, start: &str, end: &str) -> Slot {
        Slot {
            day,
            start: start.into(),
            end: end.into(),
            label: " Date night ".into(),
        }
    }

    #[test]
    fn a_rhythm_is_checked_and_its_pause_expires() {
        let ok = Rhythm {
            slots: vec![slot(4, "19:00", "22:00"), slot(1, "07:30", "08:00")],
            paused_until: Some("2026-12-20".into()),
        }
        .validate("2026-12-11")
        .unwrap();
        assert_eq!(ok.slots[0].day, 1);
        assert_eq!(ok.slots[1].label, "Date night");
        assert_eq!(
            ok.clone().as_of("2026-12-20").paused_until.as_deref(),
            Some("2026-12-20")
        );
        assert_eq!(ok.as_of("2026-12-21").paused_until, None);

        let bad = |r: Rhythm| r.validate("2026-12-11").unwrap_err().0;
        assert_eq!(
            bad(Rhythm {
                slots: vec![slot(7, "19:00", "22:00")],
                paused_until: None
            }),
            "day"
        );
        assert_eq!(
            bad(Rhythm {
                slots: vec![slot(4, "22:00", "19:00")],
                paused_until: None
            }),
            "end"
        );
        assert_eq!(
            bad(Rhythm {
                slots: vec![],
                paused_until: Some("2026-12-10".into())
            }),
            "paused_until"
        );
        assert_eq!(
            bad(Rhythm {
                slots: vec![],
                paused_until: Some("2027-06-01".into())
            }),
            "paused_until"
        );
    }
}
