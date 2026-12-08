//! D1 implementation of `TogetherRepository` (migration 0031, D-052).

use super::{changes, count, err, int, opt_int, opt_text, stmt, text};
use directory_core::together::{
    Action, Detail, Household, Kind, Payload, Proposal, Settlement, Share, Status,
    TogetherRepository,
};
use serde::Deserialize;
use serde_json::Value;
use worker::D1Database;

pub struct D1TogetherRepository {
    db: D1Database,
}

impl D1TogetherRepository {
    pub fn new(db: D1Database) -> Self {
        Self { db }
    }

    /// Each member's home zone (`None` until set).
    pub async fn timezones(
        &self,
        household_id: &str,
    ) -> Result<Vec<(String, Option<String>)>, String> {
        #[derive(Deserialize)]
        struct Row {
            user_id: String,
            timezone: Option<String>,
        }
        Ok(stmt(
            &self.db,
            "SELECT user_id, timezone FROM household_members WHERE household_id = ?1",
            &[text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?
        .into_iter()
        .map(|r| (r.user_id, r.timezone))
        .collect())
    }

    pub async fn set_timezone(&self, user_id: &str, zone: &str) -> Result<(), String> {
        stmt(
            &self.db,
            "UPDATE household_members SET timezone = ?2 WHERE user_id = ?1",
            &[text(user_id), text(zone)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }
}

const SHARE_COLUMNS: &str =
    "kind, item_id, owner_id, household_id, omit, detail, assignee_id, shared_at";
const PROPOSAL_COLUMNS: &str = "id, household_id, proposer_id, recipient_id, action, kind, item_id, owner_id, payload, base_version, status, counter_of, note, result, created_at, decided_at, decided_by";

#[derive(Deserialize)]
struct ShareRow {
    kind: String,
    item_id: String,
    owner_id: String,
    household_id: String,
    omit: String,
    detail: String,
    assignee_id: Option<String>,
    shared_at: f64,
}

impl TryFrom<ShareRow> for Share {
    type Error = String;
    fn try_from(r: ShareRow) -> Result<Self, String> {
        Ok(Share {
            kind: Kind::parse(&r.kind).ok_or("corrupt share kind")?,
            detail: Detail::parse(&r.detail).ok_or("corrupt share detail")?,
            omit: serde_json::from_str(&r.omit).map_err(|e| e.to_string())?,
            item_id: r.item_id,
            owner_id: r.owner_id,
            household_id: r.household_id,
            assignee_id: r.assignee_id,
            shared_at: r.shared_at as i64,
        })
    }
}

#[derive(Deserialize)]
struct ProposalRow {
    id: String,
    household_id: String,
    proposer_id: String,
    recipient_id: String,
    action: String,
    kind: String,
    item_id: String,
    owner_id: String,
    payload: String,
    base_version: Option<f64>,
    status: String,
    counter_of: Option<String>,
    note: String,
    result: Option<String>,
    created_at: f64,
    decided_at: Option<f64>,
    decided_by: Option<String>,
}

impl TryFrom<ProposalRow> for Proposal {
    type Error = String;
    fn try_from(r: ProposalRow) -> Result<Self, String> {
        let payload: Payload = serde_json::from_str(&r.payload).map_err(|e| e.to_string())?;
        let result: Option<Value> = r
            .result
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|e| e.to_string())?;
        Ok(Proposal {
            action: Action::parse(&r.action).ok_or("corrupt proposal action")?,
            kind: Kind::parse(&r.kind).ok_or("corrupt proposal kind")?,
            status: Status::parse(&r.status).ok_or("corrupt proposal status")?,
            id: r.id,
            household_id: r.household_id,
            proposer_id: r.proposer_id,
            recipient_id: r.recipient_id,
            item_id: r.item_id,
            owner_id: r.owner_id,
            payload,
            base_version: r.base_version.map(|v| v as i64),
            counter_of: r.counter_of,
            note: r.note,
            result,
            created_at: r.created_at as i64,
            decided_at: r.decided_at.map(|v| v as i64),
            decided_by: r.decided_by,
        })
    }
}

impl TogetherRepository for D1TogetherRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        #[derive(Deserialize)]
        struct Row {
            household_id: String,
            partner: Option<String>,
        }
        Ok(stmt(
            &self.db,
            "SELECT m.household_id,
                    (SELECT o.user_id FROM household_members o
                      WHERE o.household_id = m.household_id AND o.user_id <> m.user_id) AS partner
               FROM household_members m WHERE m.user_id = ?1",
            &[text(user_id)],
        )?
        .first::<Row>(None)
        .await
        .map_err(err)?
        .map(|r| Household {
            id: r.household_id,
            me: user_id.to_owned(),
            partner: r.partner,
        }))
    }

    async fn share(&self, kind: Kind, item_id: &str) -> Result<Option<Share>, String> {
        let sql = format!("SELECT {SHARE_COLUMNS} FROM shares WHERE kind = ?1 AND item_id = ?2");
        stmt(&self.db, &sql, &[text(kind.as_str()), text(item_id)])?
            .first::<ShareRow>(None)
            .await
            .map_err(err)?
            .map(Share::try_from)
            .transpose()
    }

    async fn shares(&self, household_id: &str) -> Result<Vec<Share>, String> {
        let sql = format!(
            "SELECT {SHARE_COLUMNS} FROM shares WHERE household_id = ?1 ORDER BY shared_at, item_id"
        );
        stmt(&self.db, &sql, &[text(household_id)])?
            .all()
            .await
            .map_err(err)?
            .results::<ShareRow>()
            .map_err(err)?
            .into_iter()
            .map(Share::try_from)
            .collect()
    }

    async fn count_shares(&self, household_id: &str) -> Result<u32, String> {
        count(
            &self.db,
            "SELECT COUNT(*) AS n FROM shares WHERE household_id = ?1",
            &[text(household_id)],
        )
        .await
    }

    async fn put_share(&self, s: &Share) -> Result<(), String> {
        let omit = serde_json::to_string(&s.omit).map_err(|e| e.to_string())?;
        let sql = format!(
            "INSERT INTO shares ({SHARE_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT (kind, item_id) DO UPDATE SET
               omit = excluded.omit, detail = excluded.detail, assignee_id = excluded.assignee_id"
        );
        stmt(
            &self.db,
            &sql,
            &[
                text(s.kind.as_str()),
                text(&s.item_id),
                text(&s.owner_id),
                text(&s.household_id),
                text(&omit),
                text(s.detail.as_str()),
                opt_text(s.assignee_id.as_deref()),
                int(s.shared_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn delete_share(&self, kind: Kind, item_id: &str) -> Result<(), String> {
        stmt(
            &self.db,
            "DELETE FROM shares WHERE kind = ?1 AND item_id = ?2",
            &[text(kind.as_str()), text(item_id)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn insert_proposal(&self, p: &Proposal) -> Result<bool, String> {
        let payload = serde_json::to_string(&p.payload).map_err(|e| e.to_string())?;
        let result = p.result.as_ref().map(Value::to_string);
        let sql = format!(
            "INSERT INTO proposals ({PROPOSAL_COLUMNS})
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
             ON CONFLICT (id) DO NOTHING"
        );
        let r = stmt(
            &self.db,
            &sql,
            &[
                text(&p.id),
                text(&p.household_id),
                text(&p.proposer_id),
                text(&p.recipient_id),
                text(p.action.as_str()),
                text(p.kind.as_str()),
                text(&p.item_id),
                text(&p.owner_id),
                text(&payload),
                opt_int(p.base_version),
                text(p.status.as_str()),
                opt_text(p.counter_of.as_deref()),
                text(&p.note),
                opt_text(result.as_deref()),
                int(p.created_at),
                opt_int(p.decided_at),
                opt_text(p.decided_by.as_deref()),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) == 1)
    }

    async fn proposal(&self, household_id: &str, id: &str) -> Result<Option<Proposal>, String> {
        let sql =
            format!("SELECT {PROPOSAL_COLUMNS} FROM proposals WHERE household_id = ?1 AND id = ?2");
        stmt(&self.db, &sql, &[text(household_id), text(id)])?
            .first::<ProposalRow>(None)
            .await
            .map_err(err)?
            .map(Proposal::try_from)
            .transpose()
    }

    async fn proposals(
        &self,
        household_id: &str,
        open_only: bool,
        limit: u32,
    ) -> Result<Vec<Proposal>, String> {
        let open = if open_only {
            "AND status IN ('pending', 'applying')"
        } else {
            ""
        };
        let sql = format!(
            "SELECT {PROPOSAL_COLUMNS} FROM proposals WHERE household_id = ?1 {open}
             ORDER BY created_at DESC, id LIMIT ?2"
        );
        stmt(&self.db, &sql, &[text(household_id), int(limit.into())])?
            .all()
            .await
            .map_err(err)?
            .results::<ProposalRow>()
            .map_err(err)?
            .into_iter()
            .map(Proposal::try_from)
            .collect()
    }

    async fn transition(
        &self,
        id: &str,
        from: Status,
        to: Status,
        by: &str,
        at: i64,
        result: Option<&Value>,
    ) -> Result<bool, String> {
        let result = result.map(Value::to_string);
        let r = stmt(
            &self.db,
            "UPDATE proposals
                SET status = ?3, decided_by = ?4, decided_at = ?5, result = COALESCE(?6, result)
              WHERE id = ?1 AND status = ?2",
            &[
                text(id),
                text(from.as_str()),
                text(to.as_str()),
                text(by),
                int(at),
                opt_text(result.as_deref()),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) == 1)
    }

    async fn insert_settlement(&self, s: &Settlement) -> Result<bool, String> {
        let r = stmt(
            &self.db,
            "INSERT INTO settlements (id, household_id, from_id, to_id, amount, date, note, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (id) DO NOTHING",
            &[
                text(&s.id),
                text(&s.household_id),
                text(&s.from_id),
                text(&s.to_id),
                int(s.amount),
                text(&s.date),
                text(&s.note),
                int(s.created_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) == 1)
    }

    async fn settlements(&self, household_id: &str) -> Result<Vec<Settlement>, String> {
        #[derive(Deserialize)]
        struct Row {
            id: String,
            household_id: String,
            from_id: String,
            to_id: String,
            amount: f64,
            date: String,
            note: String,
            created_at: f64,
        }
        let rows = stmt(
            &self.db,
            "SELECT id, household_id, from_id, to_id, amount, date, note, created_at
               FROM settlements WHERE household_id = ?1 ORDER BY date DESC, created_at DESC",
            &[text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?;
        Ok(rows
            .into_iter()
            .map(|r| Settlement {
                id: r.id,
                household_id: r.household_id,
                from_id: r.from_id,
                to_id: r.to_id,
                amount: r.amount as i64,
                date: r.date,
                note: r.note,
                created_at: r.created_at as i64,
            })
            .collect())
    }
}
