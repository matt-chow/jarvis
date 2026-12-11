//! D1 implementation of `TogetherRepository` (migration 0031, D-052).

use super::{changes, count, err, int, opt_int, opt_text, stmt, text};
use directory_core::together::{
    privacy, Action, Completion, Detail, Household, Kind, Level, Payload, Proposal, Settlement,
    Share, Status, TogetherRepository,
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
    "kind, item_id, owner_id, household_id, omit, detail, assignee_id, shared_at, level, comments, completion";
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
    level: String,
    comments: f64,
    completion: String,
}

/// The table holding a kind's items, for the one-time move and bulk.
fn item_table(kind: Kind) -> Option<&'static str> {
    Some(match kind {
        Kind::Event => "events",
        Kind::Task => "tasks",
        Kind::Habit => "habits",
        Kind::Project => "projects",
        Kind::BudgetGoal => "budget_goals",
        _ => return None,
    })
}

impl D1TogetherRepository {
    fn share_stmt(
        &self,
        s: &Share,
        on_conflict: &str,
    ) -> Result<worker::D1PreparedStatement, String> {
        let omit = serde_json::to_string(&s.omit).map_err(|e| e.to_string())?;
        stmt(
            &self.db,
            &format!(
                "INSERT INTO shares ({SHARE_COLUMNS})
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) {on_conflict}"
            ),
            &[
                text(s.kind.as_str()),
                text(&s.item_id),
                text(&s.owner_id),
                text(&s.household_id),
                text(&omit),
                text(s.detail.as_str()),
                opt_text(s.assignee_id.as_deref()),
                int(s.shared_at),
                text(s.level.as_str()),
                int(s.comments.into()),
                text(s.completion.as_str()),
            ],
        )
    }
}

impl TryFrom<ShareRow> for Share {
    type Error = String;
    fn try_from(r: ShareRow) -> Result<Self, String> {
        Ok(Share {
            kind: Kind::parse(&r.kind).ok_or("corrupt share kind")?,
            detail: Detail::parse(&r.detail).ok_or("corrupt share detail")?,
            level: Level::parse(&r.level).ok_or("corrupt share level")?,
            comments: r.comments != 0.0,
            completion: Completion::parse(&r.completion).ok_or("corrupt share completion")?,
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
            "SELECT COUNT(*) AS n FROM shares WHERE household_id = ?1 AND level = 'together'",
            &[text(household_id)],
        )
        .await
    }

    async fn put_share(&self, s: &Share) -> Result<(), String> {
        self.share_stmt(
            s,
            "ON CONFLICT (kind, item_id) DO UPDATE SET
               omit = excluded.omit, detail = excluded.detail, assignee_id = excluded.assignee_id,
               level = excluded.level, comments = excluded.comments, completion = excluded.completion",
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn privacy_cutoff(&self) -> Result<Option<i64>, String> {
        #[derive(Deserialize)]
        struct Row {
            value: String,
        }
        Ok(stmt(
            &self.db,
            "SELECT value FROM system_meta WHERE key = 'privacy_cutoff'",
            &[],
        )?
        .first::<Row>(None)
        .await
        .map_err(err)?
        .and_then(|r| r.value.parse().ok()))
    }

    async fn privacy_run(&self, user_id: &str) -> Result<Option<(i64, Option<i64>)>, String> {
        #[derive(Deserialize)]
        struct Row {
            ran_at: f64,
            rolled_back_at: Option<f64>,
        }
        Ok(stmt(
            &self.db,
            "SELECT ran_at, rolled_back_at FROM privacy_runs WHERE user_id = ?1",
            &[text(user_id)],
        )?
        .first::<Row>(None)
        .await
        .map_err(err)?
        .map(|r| (r.ran_at as i64, r.rolled_back_at.map(|v| v as i64))))
    }

    async fn unshared(
        &self,
        owner_id: &str,
        kind: Kind,
        before: i64,
    ) -> Result<Vec<String>, String> {
        #[derive(Deserialize)]
        struct Row {
            id: String,
        }
        let Some(table) = item_table(kind) else {
            return Ok(Vec::new());
        };
        let top = if kind == Kind::Task {
            "AND t.parent_id IS NULL"
        } else {
            ""
        };
        let sql = format!(
            "SELECT t.id FROM {table} t
              WHERE t.owner_id = ?1 AND t.created_at < ?2 {top}
                AND NOT EXISTS (SELECT 1 FROM shares s WHERE s.kind = ?3 AND s.item_id = t.id)"
        );
        Ok(stmt(
            &self.db,
            &sql,
            &[text(owner_id), int(before), text(kind.as_str())],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?
        .into_iter()
        .map(|r| r.id)
        .collect())
    }

    async fn owner_proposals(&self, owner_id: &str) -> Result<Vec<Proposal>, String> {
        let sql = format!(
            "SELECT {PROPOSAL_COLUMNS} FROM proposals
              WHERE owner_id = ?1 AND action IN ('share', 'unshare')"
        );
        stmt(&self.db, &sql, &[text(owner_id)])?
            .all()
            .await
            .map_err(err)?
            .results::<ProposalRow>()
            .map_err(err)?
            .into_iter()
            .map(Proposal::try_from)
            .collect()
    }

    async fn record_privacy_run(
        &self,
        user_id: &str,
        at: i64,
        items: &[privacy::RunItem],
        shares: &[Share],
    ) -> Result<(), String> {
        // Rows and items first, the run row last: a run cut short is
        // finished by the next call, and every insert ignores duplicates.
        let mut all = Vec::new();
        for s in shares {
            all.push(self.share_stmt(s, "ON CONFLICT (kind, item_id) DO NOTHING")?);
        }
        for i in items {
            all.push(stmt(
                &self.db,
                "INSERT INTO privacy_run_items (user_id, kind, item_id, outcome, reason)
                 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
                &[
                    text(user_id),
                    text(i.kind.as_str()),
                    text(&i.item_id),
                    text(i.level.as_str()),
                    text(&i.reason),
                ],
            )?);
        }
        for chunk in all.chunks(100) {
            self.db.batch(chunk.to_vec()).await.map_err(err)?;
        }
        stmt(
            &self.db,
            "INSERT INTO privacy_runs (user_id, ran_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
            &[text(user_id), int(at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn privacy_items(&self, user_id: &str) -> Result<Vec<privacy::RunItem>, String> {
        #[derive(Deserialize)]
        struct Row {
            kind: String,
            item_id: String,
            outcome: String,
            reason: String,
        }
        stmt(
            &self.db,
            "SELECT kind, item_id, outcome, reason FROM privacy_run_items WHERE user_id = ?1
              ORDER BY kind, item_id",
            &[text(user_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?
        .into_iter()
        .map(|r| {
            Ok(privacy::RunItem {
                kind: Kind::parse(&r.kind).ok_or("corrupt run kind")?,
                level: Level::parse(&r.outcome).ok_or("corrupt run outcome")?,
                item_id: r.item_id,
                reason: r.reason,
            })
        })
        .collect()
    }

    async fn rollback_privacy_run(
        &self,
        user_id: &str,
        ran_at: i64,
        at: i64,
    ) -> Result<u32, String> {
        let results = self
            .db
            .batch(vec![
                stmt(
                    &self.db,
                    "DELETE FROM shares
                      WHERE owner_id = ?1 AND level = 'visible' AND shared_at = ?2
                        AND EXISTS (SELECT 1 FROM privacy_run_items r
                                     WHERE r.user_id = ?1 AND r.outcome = 'visible'
                                       AND r.kind = shares.kind AND r.item_id = shares.item_id)",
                    &[text(user_id), int(ran_at)],
                )?,
                stmt(
                    &self.db,
                    "UPDATE privacy_runs SET rolled_back_at = ?2 WHERE user_id = ?1",
                    &[text(user_id), int(at)],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(results.first().map_or(0, changes) as u32)
    }

    async fn add_shares(&self, shares: &[Share]) -> Result<(), String> {
        let all = shares
            .iter()
            .map(|s| self.share_stmt(s, "ON CONFLICT (kind, item_id) DO NOTHING"))
            .collect::<Result<Vec<_>, _>>()?;
        for chunk in all.chunks(100) {
            self.db.batch(chunk.to_vec()).await.map_err(err)?;
        }
        Ok(())
    }

    async fn delete_visible(&self, owner_id: &str, kind: Kind) -> Result<u32, String> {
        let r = stmt(
            &self.db,
            "DELETE FROM shares WHERE owner_id = ?1 AND kind = ?2 AND level = 'visible'",
            &[text(owner_id), text(kind.as_str())],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) as u32)
    }

    async fn completions(&self, household_id: &str) -> Result<Vec<(String, String)>, String> {
        #[derive(Deserialize)]
        struct Row {
            task_id: String,
            user_id: String,
        }
        Ok(stmt(
            &self.db,
            "SELECT c.task_id, c.user_id FROM task_completions c
               JOIN shares s ON s.kind = 'task' AND s.item_id = c.task_id
              WHERE s.household_id = ?1 AND s.level = 'together'",
            &[text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?
        .into_iter()
        .map(|r| (r.task_id, r.user_id))
        .collect())
    }

    async fn set_completion(
        &self,
        task_id: &str,
        user_id: &str,
        at: Option<i64>,
    ) -> Result<(), String> {
        let s = match at {
            Some(at) => stmt(
                &self.db,
                "INSERT INTO task_completions (task_id, user_id, done_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (task_id, user_id) DO NOTHING",
                &[text(task_id), text(user_id), int(at)],
            )?,
            None => stmt(
                &self.db,
                "DELETE FROM task_completions WHERE task_id = ?1 AND user_id = ?2",
                &[text(task_id), text(user_id)],
            )?,
        };
        s.run().await.map_err(err)?;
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
