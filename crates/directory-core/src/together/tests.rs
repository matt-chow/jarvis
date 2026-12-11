use super::slots::{self, Busy, Person};
use super::*;
use crate::entropy::testing::CountingEntropy;
use crate::reminders::zone::testing::FakeZones;
use crate::test_util::block_on;
use serde_json::json;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;

#[derive(Default)]
struct Repo {
    shares: RefCell<Vec<Share>>,
    proposals: RefCell<Vec<Proposal>>,
    settlements: RefCell<Vec<Settlement>>,
    partner: bool,
    /// (owner, kind, id, created_at) of items the migration can see.
    made: RefCell<Vec<(String, Kind, String, i64)>>,
    runs: RefCell<HashMap<String, (i64, Option<i64>)>>,
    run_items: RefCell<Vec<(String, privacy::RunItem)>>,
    done: RefCell<Vec<(String, String)>>,
}

impl TogetherRepository for Repo {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        let other = if user_id == "a" { "b" } else { "a" };
        Ok(Some(Household {
            id: "h".into(),
            me: user_id.into(),
            partner: self.partner.then(|| other.into()),
        }))
    }
    async fn share(&self, kind: Kind, item_id: &str) -> Result<Option<Share>, String> {
        Ok(self
            .shares
            .borrow()
            .iter()
            .find(|s| s.kind == kind && s.item_id == item_id)
            .cloned())
    }
    async fn shares(&self, _h: &str) -> Result<Vec<Share>, String> {
        Ok(self.shares.borrow().clone())
    }
    async fn count_shares(&self, _h: &str) -> Result<u32, String> {
        Ok(self.shares.borrow().len() as u32)
    }
    async fn put_share(&self, share: &Share) -> Result<(), String> {
        let mut s = self.shares.borrow_mut();
        s.retain(|x| !(x.kind == share.kind && x.item_id == share.item_id));
        s.push(share.clone());
        Ok(())
    }
    async fn delete_share(&self, kind: Kind, item_id: &str) -> Result<(), String> {
        self.shares
            .borrow_mut()
            .retain(|x| !(x.kind == kind && x.item_id == item_id));
        Ok(())
    }
    async fn insert_proposal(&self, p: &Proposal) -> Result<bool, String> {
        let mut all = self.proposals.borrow_mut();
        if all.iter().any(|x| x.id == p.id) {
            return Ok(false);
        }
        all.push(p.clone());
        Ok(true)
    }
    async fn proposal(&self, _h: &str, id: &str) -> Result<Option<Proposal>, String> {
        Ok(self.proposals.borrow().iter().find(|p| p.id == id).cloned())
    }
    async fn proposals(&self, _h: &str, open_only: bool, _l: u32) -> Result<Vec<Proposal>, String> {
        Ok(self
            .proposals
            .borrow()
            .iter()
            .filter(|p| !open_only || matches!(p.status, Status::Pending | Status::Applying))
            .cloned()
            .collect())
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
        let mut all = self.proposals.borrow_mut();
        let Some(p) = all.iter_mut().find(|p| p.id == id && p.status == from) else {
            return Ok(false);
        };
        p.status = to;
        p.decided_by = Some(by.into());
        p.decided_at = Some(at);
        if let Some(r) = result {
            p.result = Some(r.clone());
        }
        Ok(true)
    }
    async fn insert_settlement(&self, s: &Settlement) -> Result<bool, String> {
        let mut all = self.settlements.borrow_mut();
        if all.iter().any(|x| x.id == s.id) {
            return Ok(false);
        }
        all.insert(0, s.clone());
        Ok(true)
    }
    async fn settlements(&self, _h: &str) -> Result<Vec<Settlement>, String> {
        Ok(self.settlements.borrow().clone())
    }
    async fn privacy_cutoff(&self) -> Result<Option<i64>, String> {
        Ok(Some(100))
    }
    async fn privacy_run(&self, user_id: &str) -> Result<Option<(i64, Option<i64>)>, String> {
        Ok(self.runs.borrow().get(user_id).copied())
    }
    async fn unshared(&self, owner: &str, kind: Kind, before: i64) -> Result<Vec<String>, String> {
        let shares = self.shares.borrow();
        Ok(self
            .made
            .borrow()
            .iter()
            .filter(|(o, k, id, at)| {
                o == owner
                    && *k == kind
                    && *at < before
                    && !shares.iter().any(|s| s.kind == kind && s.item_id == *id)
            })
            .map(|(_, _, id, _)| id.clone())
            .collect())
    }
    async fn owner_proposals(&self, owner: &str) -> Result<Vec<Proposal>, String> {
        Ok(self
            .proposals
            .borrow()
            .iter()
            .filter(|p| p.owner_id == owner)
            .cloned()
            .collect())
    }
    async fn record_privacy_run(
        &self,
        user_id: &str,
        at: i64,
        items: &[privacy::RunItem],
        shares: &[Share],
    ) -> Result<(), String> {
        self.runs
            .borrow_mut()
            .entry(user_id.into())
            .or_insert((at, None));
        for i in items {
            let mut all = self.run_items.borrow_mut();
            if !all
                .iter()
                .any(|(u, x)| u == user_id && x.kind == i.kind && x.item_id == i.item_id)
            {
                all.push((user_id.into(), i.clone()));
            }
        }
        self.add_shares(shares).await
    }
    async fn privacy_items(&self, user_id: &str) -> Result<Vec<privacy::RunItem>, String> {
        Ok(self
            .run_items
            .borrow()
            .iter()
            .filter(|(u, _)| u == user_id)
            .map(|(_, i)| i.clone())
            .collect())
    }
    async fn rollback_privacy_run(
        &self,
        user_id: &str,
        ran_at: i64,
        at: i64,
    ) -> Result<u32, String> {
        let moved: Vec<(Kind, String)> = self
            .privacy_items(user_id)
            .await?
            .into_iter()
            .filter(|i| i.level == Level::Visible)
            .map(|i| (i.kind, i.item_id))
            .collect();
        let mut shares = self.shares.borrow_mut();
        let before = shares.len();
        shares.retain(|s| {
            !(s.owner_id == user_id
                && s.level == Level::Visible
                && s.shared_at == ran_at
                && moved.contains(&(s.kind, s.item_id.clone())))
        });
        if let Some(r) = self.runs.borrow_mut().get_mut(user_id) {
            r.1 = Some(at);
        }
        Ok((before - shares.len()) as u32)
    }
    async fn add_shares(&self, rows: &[Share]) -> Result<(), String> {
        let mut s = self.shares.borrow_mut();
        for r in rows {
            if !s.iter().any(|x| x.kind == r.kind && x.item_id == r.item_id) {
                s.push(r.clone());
            }
        }
        Ok(())
    }
    async fn delete_visible(&self, owner: &str, kind: Kind) -> Result<u32, String> {
        let mut s = self.shares.borrow_mut();
        let before = s.len();
        s.retain(|x| !(x.owner_id == owner && x.kind == kind && x.level == Level::Visible));
        Ok((before - s.len()) as u32)
    }
    async fn completions(&self, _h: &str) -> Result<Vec<(String, String)>, String> {
        Ok(self.done.borrow().clone())
    }
    async fn set_completion(&self, task: &str, user: &str, at: Option<i64>) -> Result<(), String> {
        let mut d = self.done.borrow_mut();
        d.retain(|(t, u)| !(t == task && u == user));
        if at.is_some() {
            d.push((task.into(), user.into()));
        }
        Ok(())
    }
}

/// Items keyed by (owner, id) with a version that ticks on every write.
#[derive(Default)]
struct Store {
    items: RefCell<HashMap<(String, String), (i64, Value)>>,
    tick: Cell<i64>,
    updates: Cell<u32>,
}

impl Store {
    fn put(&self, owner: &str, id: &str, v: Value) {
        self.tick.set(self.tick.get() + 1);
        self.items
            .borrow_mut()
            .insert((owner.into(), id.into()), (self.tick.get(), v));
    }
    fn get(&self, owner: &str, id: &str) -> Option<Value> {
        self.items
            .borrow()
            .get(&(owner.into(), id.into()))
            .map(|(_, v)| v.clone())
    }
}

impl Items for Store {
    async fn load(
        &self,
        owner: &Principal,
        _k: Kind,
        id: &str,
    ) -> Result<Option<(i64, Value)>, ItemError> {
        Ok(self
            .items
            .borrow()
            .get(&(owner.user_id.clone(), id.into()))
            .cloned())
    }
    async fn load_many(
        &self,
        owner: &Principal,
        k: Kind,
        ids: &[String],
    ) -> Result<Vec<(String, i64, Value)>, ItemError> {
        let mut out = Vec::new();
        for id in ids {
            if let Some((v, item)) = self.load(owner, k, id).await? {
                out.push((id.clone(), v, item));
            }
        }
        Ok(out)
    }
    fn check(&self, _k: Kind, _a: Action, item: &Value) -> Result<(), String> {
        match item.get("title") {
            Some(Value::String(t)) if t.is_empty() => Err("title: required".into()),
            _ => Ok(()),
        }
    }
    async fn create(
        &self,
        owner: &Principal,
        _k: Kind,
        id: &str,
        input: &Value,
    ) -> Result<(), ItemError> {
        if self.get(&owner.user_id, id).is_some() {
            return Err(ItemError::Exists);
        }
        self.put(&owner.user_id, id, input.clone());
        Ok(())
    }
    async fn update(
        &self,
        owner: &Principal,
        _k: Kind,
        id: &str,
        patch: &Value,
    ) -> Result<(), ItemError> {
        let mut item = self.get(&owner.user_id, id).ok_or(ItemError::NotFound)?;
        if patch.get("title") == Some(&json!("")) {
            return Err(ItemError::Invalid("title: required".into()));
        }
        for (k, v) in patch.as_object().unwrap() {
            item[k] = v.clone();
        }
        self.updates.set(self.updates.get() + 1);
        self.put(&owner.user_id, id, item);
        Ok(())
    }
    async fn delete(&self, owner: &Principal, _k: Kind, id: &str) -> Result<(), ItemError> {
        self.items
            .borrow_mut()
            .remove(&(owner.user_id.clone(), id.into()))
            .map(|_| ())
            .ok_or(ItemError::NotFound)
    }
}

fn who(id: &str) -> Principal {
    Principal {
        user_id: id.into(),
        method: AuthMethod::Session,
    }
}

fn token(id: &str) -> Principal {
    Principal {
        user_id: id.into(),
        method: AuthMethod::ApiToken,
    }
}

struct World {
    repo: Repo,
    store: Store,
    entropy: CountingEntropy,
}

impl World {
    fn new() -> Self {
        let w = World {
            repo: Repo {
                partner: true,
                ..Default::default()
            },
            store: Store::default(),
            entropy: CountingEntropy::default(),
        };
        w.store.put(
            "a",
            "t1",
            json!({ "title": "Groceries", "notes": "secret", "status": "todo" }),
        );
        w
    }
    fn svc(&self, now: i64) -> TogetherService<'_, Repo, Store, CountingEntropy> {
        TogetherService::new(&self.repo, &self.store, &self.entropy, now)
    }
}

fn proposal(action: Action, item_id: Option<&str>, item: Value) -> NewProposal {
    NewProposal {
        id: None,
        action,
        kind: Kind::Task,
        item_id: item_id.map(Into::into),
        item,
        omit: vec![],
        detail: None,
        assignee_id: None,
        level: None,
        note: String::new(),
    }
}

fn share_t1(w: &World) {
    let s = w.svc(1);
    let p =
        block_on(s.propose(&who("a"), proposal(Action::Share, Some("t1"), Value::Null))).unwrap();
    block_on(s.accept(&who("b"), &p.id)).unwrap();
}

#[test]
fn sharing_is_a_proposal_and_shows_only_the_shared_fields() {
    let w = World::new();
    let s = w.svc(1);
    let mut input = proposal(Action::Share, Some("t1"), Value::Null);
    input.omit = vec!["notes".into()];
    let p = block_on(s.propose(&who("a"), input)).unwrap();
    // The recipient sees the snapshot without the left-out notes.
    assert_eq!(
        p.payload.item,
        json!({ "title": "Groceries", "status": "todo" })
    );
    assert_eq!(p.recipient_id, "b");
    // Still private until accepted.
    assert!(block_on(s.shared_items(&who("b"))).unwrap().is_empty());
    assert_eq!(
        block_on(s.shared_item(&who("b"), Kind::Task, "t1")),
        Err(TogetherError::NotFound)
    );
    // The proposer can't accept their own.
    assert_eq!(
        block_on(s.accept(&who("a"), &p.id)),
        Err(TogetherError::NotAllowed("not_recipient"))
    );
    let done = block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert_eq!(done.status, Status::Accepted);
    let shared = block_on(s.shared_items(&who("b"))).unwrap();
    assert_eq!(shared.len(), 1);
    assert_eq!(shared[0].item.get("notes"), None);
    assert!(!shared[0].mine);
    // Omitting a field that isn't optional is refused.
    let mut bad = proposal(Action::Share, Some("t1"), Value::Null);
    bad.omit = vec!["title".into()];
    assert!(matches!(
        block_on(s.propose(&who("a"), bad)),
        Err(TogetherError::Invalid("omit", _))
    ));
}

#[test]
fn no_partner_means_nothing_to_share_with() {
    let mut w = World::new();
    w.repo.partner = false;
    let s = w.svc(1);
    assert_eq!(
        block_on(s.propose(&who("a"), proposal(Action::Share, Some("t1"), Value::Null))),
        Err(TogetherError::NoPartner)
    );
    // And the owner's own edits go ahead.
    assert_eq!(
        block_on(s.intercept(
            &who("a"),
            Kind::Task,
            "t1",
            Action::Update,
            json!({ "title": "x" })
        )),
        Ok(None)
    );
}

#[test]
fn edits_to_a_shared_item_wait_for_the_partner_and_check_offs_do_not() {
    let w = World::new();
    share_t1(&w);
    let s = w.svc(2);
    // A private item is edited directly.
    w.store.put("a", "t2", json!({ "title": "Private" }));
    assert_eq!(
        block_on(s.intercept(
            &who("a"),
            Kind::Task,
            "t2",
            Action::Update,
            json!({ "title": "x" })
        )),
        Ok(None)
    );
    // A check-off is immediate.
    assert_eq!(
        block_on(s.intercept(
            &who("a"),
            Kind::Task,
            "t1",
            Action::Update,
            json!({ "status": "done" })
        )),
        Ok(None)
    );
    // A routine rename of a joint task is immediate too (D-063).
    assert_eq!(
        block_on(s.intercept(
            &who("a"),
            Kind::Task,
            "t1",
            Action::Update,
            json!({ "title": "Big shop" })
        )),
        Ok(None)
    );
    // Deleting it is a mutual decision; the item stays until accepted.
    let p = block_on(s.intercept(&who("a"), Kind::Task, "t1", Action::Delete, Value::Null))
        .unwrap()
        .unwrap();
    assert!(w.store.get("a", "t1").is_some());
    block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert!(w.store.get("a", "t1").is_none());
}

#[test]
fn moving_an_event_waits_for_the_partner_and_its_notes_do_not() {
    assert!(needs_approval(
        Kind::Event,
        Action::Update,
        &json!({ "start_time": "10:00" })
    ));
    assert!(!needs_approval(
        Kind::Event,
        Action::Update,
        &json!({ "notes": "x" })
    ));
    assert!(needs_approval(
        Kind::BudgetTransaction,
        Action::Update,
        &json!({ "amount": 5 })
    ));
    assert!(!needs_approval(Kind::Task, Action::Create, &Value::Null));
    assert!(needs_approval(Kind::Event, Action::Create, &Value::Null));
}

#[test]
fn visible_is_immediate_read_only_and_together_is_agreed() {
    let w = World::new();
    let s = w.svc(2);
    let to = |level| LevelChange {
        level,
        omit: Some(vec!["notes".into()]),
        comments: None,
        completion: None,
        assignee_id: None,
    };
    let out = block_on(s.set_level(&who("a"), Kind::Task, "t1", to(Level::Visible))).unwrap();
    assert!(matches!(
        out,
        LevelOutcome::Applied {
            level: Level::Visible,
            ..
        }
    ));
    // The partner reads it without the hidden field, and can't edit it.
    let seen = block_on(s.shared_item(&who("b"), Kind::Task, "t1")).unwrap();
    assert_eq!(seen.item.get("notes"), None);
    assert!(matches!(
        block_on(s.edit_joint(&who("b"), Kind::Task, "t1", json!({ "title": "x" }))),
        Err(TogetherError::NotAllowed("not_joint"))
    ));
    // The owner's edits to a Visible item never wait.
    assert_eq!(
        block_on(s.intercept(
            &who("a"),
            Kind::Task,
            "t1",
            Action::Update,
            json!({ "title": "y" })
        )),
        Ok(None)
    );
    // Becoming joint asks the partner; once accepted, both edit at once.
    let LevelOutcome::Proposed { proposal: p } =
        block_on(s.set_level(&who("a"), Kind::Task, "t1", to(Level::Together))).unwrap()
    else {
        panic!("joint needs agreement")
    };
    block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert!(matches!(
        block_on(s.edit_joint(&who("b"), Kind::Task, "t1", json!({ "title": "Ours" }))),
        Ok(JointEdit::Applied { .. })
    ));
    assert_eq!(w.store.get("a", "t1").unwrap()["title"], "Ours");
    // Back to private is a proposal too, landing on Visible when asked.
    let LevelOutcome::Proposed { proposal: p } =
        block_on(s.set_level(&who("a"), Kind::Task, "t1", to(Level::Visible))).unwrap()
    else {
        panic!("leaving joint needs agreement")
    };
    block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert_eq!(
        block_on(w.repo.share(Kind::Task, "t1"))
            .unwrap()
            .unwrap()
            .level,
        Level::Visible
    );
    // Private is immediate and the partner loses it.
    block_on(s.set_level(&who("a"), Kind::Task, "t1", to(Level::Private))).unwrap();
    assert_eq!(
        block_on(s.shared_item(&who("b"), Kind::Task, "t1")),
        Err(TogetherError::NotFound)
    );
}

#[test]
fn handing_a_joint_task_to_the_partner_asks_them() {
    let w = World::new();
    let s = w.svc(2);
    w.store.put("a", "t3", json!({ "title": "Bins" }));
    let out = block_on(s.after_create(&who("a"), Kind::Task, "t3", Level::Together, None)).unwrap();
    assert!(matches!(
        out,
        LevelOutcome::Applied {
            level: Level::Together,
            ..
        }
    ));
    // Taking it yourself is immediate; giving it to the partner is asked.
    assert!(matches!(
        block_on(s.assign(&who("a"), Kind::Task, "t3", Some("a".into()))).unwrap(),
        LevelOutcome::Applied { .. }
    ));
    assert!(matches!(
        block_on(s.assign(&who("a"), Kind::Task, "t3", Some("b".into()))).unwrap(),
        LevelOutcome::Proposed { .. }
    ));
}

#[test]
fn the_move_to_visible_is_once_fail_closed_and_undoable() {
    let w = World::new();
    let made = |id: &str, at| {
        w.repo
            .made
            .borrow_mut()
            .push(("a".into(), Kind::Task, id.into(), at));
        w.store.put("a", id, json!({ "title": id }));
    };
    made("old", 10);
    made("revoked", 10);
    made("new", 500); // after the cutoff: chosen private by v2 code
    share_t1(&w); // t1 is joint already: never a candidate
    w.repo
        .made
        .borrow_mut()
        .push(("a".into(), Kind::Task, "t1".into(), 10));
    // "revoked" was shared, then unshared.
    for (action, status) in [
        (Action::Share, Status::Accepted),
        (Action::Unshare, Status::Accepted),
    ] {
        let p = Proposal {
            id: format!("p-{}", action.as_str()),
            household_id: "h".into(),
            action,
            kind: Kind::Task,
            item_id: "revoked".into(),
            owner_id: "a".into(),
            proposer_id: "a".into(),
            recipient_id: "b".into(),
            status,
            payload: Payload::default(),
            base_version: None,
            note: String::new(),
            created_at: if action == Action::Share { 1 } else { 2 },
            decided_at: None,
            decided_by: None,
            result: None,
            counter_of: None,
        };
        w.repo.proposals.borrow_mut().push(p);
    }
    let s = w.svc(200);
    let sum = block_on(s.migrate(&who("a"))).unwrap();
    assert_eq!(sum.visible.get("task"), Some(&1));
    assert_eq!(sum.exceptions.len(), 1);
    assert_eq!(sum.exceptions[0].reason, "access_revoked");
    assert!(block_on(w.repo.share(Kind::Task, "new")).unwrap().is_none());
    // Idempotent: a second run reports the same and changes nothing.
    let before = w.repo.shares.borrow().len();
    assert_eq!(block_on(w.svc(300).migrate(&who("a"))).unwrap(), sum);
    assert_eq!(w.repo.shares.borrow().len(), before);
    // Rollback returns "old" to private and leaves the joint t1 alone.
    block_on(w.svc(400).rollback(&who("a"))).unwrap();
    assert!(block_on(w.repo.share(Kind::Task, "old")).unwrap().is_none());
    assert!(block_on(w.repo.share(Kind::Task, "t1")).unwrap().is_some());
}

#[test]
fn accepting_is_once_only_and_retry_safe() {
    let w = World::new();
    share_t1(&w);
    let s = w.svc(2);
    let p = block_on(s.propose(
        &who("b"),
        proposal(
            Action::Update,
            Some("t1"),
            json!({ "title": "Weekly shop" }),
        ),
    ))
    .unwrap();
    assert_eq!(p.owner_id, "a");
    assert_eq!(p.recipient_id, "a");
    // An assistant (device or MCP token) can't approve.
    assert_eq!(
        block_on(s.accept(&token("a"), &p.id)),
        Err(TogetherError::NotAllowed("session_required"))
    );
    let first = block_on(s.accept(&who("a"), &p.id)).unwrap();
    let again = block_on(s.accept(&who("a"), &p.id)).unwrap();
    assert_eq!(first, again);
    assert_eq!(w.store.updates.get(), 1);
    assert_eq!(
        block_on(s.decline(&who("a"), &p.id)),
        Err(TogetherError::NotPending)
    );
}

#[test]
fn a_claim_that_died_midway_is_finished_on_retry() {
    let w = World::new();
    share_t1(&w);
    let p = block_on(w.svc(2).propose(
        &who("b"),
        proposal(Action::Update, Some("t1"), json!({ "title": "New" })),
    ))
    .unwrap();
    // Simulate: claimed, the update landed, then the Worker died.
    block_on(
        w.repo
            .transition(&p.id, Status::Pending, Status::Applying, "a", 10, None),
    )
    .unwrap();
    block_on(
        w.store
            .update(&who("a"), Kind::Task, "t1", &json!({ "title": "New" })),
    )
    .unwrap();
    // Too soon: still in progress.
    assert_eq!(
        block_on(w.svc(20).accept(&who("a"), &p.id)),
        Err(TogetherError::InProgress)
    );
    let done = block_on(w.svc(10 + STALE_CLAIM_MS).accept(&who("a"), &p.id)).unwrap();
    assert_eq!(done.status, Status::Accepted);
    assert_eq!(w.store.updates.get(), 1, "not applied twice");
}

#[test]
fn a_proposal_on_a_changed_item_is_stale() {
    let w = World::new();
    share_t1(&w);
    let s = w.svc(2);
    let rename = block_on(s.propose(
        &who("b"),
        proposal(Action::Update, Some("t1"), json!({ "title": "A" })),
    ))
    .unwrap();
    let delete =
        block_on(s.propose(&who("b"), proposal(Action::Delete, Some("t1"), Value::Null))).unwrap();
    block_on(s.accept(&who("a"), &rename.id)).unwrap();
    assert_eq!(
        block_on(s.accept(&who("a"), &delete.id)),
        Err(TogetherError::Stale)
    );
    let closed = block_on(s.list(&who("a"), false)).unwrap();
    assert_eq!(
        closed.iter().find(|p| p.id == delete.id).unwrap().status,
        Status::Stale
    );
    assert!(w.store.get("a", "t1").is_some(), "not deleted");
}

#[test]
fn new_shared_items_are_created_once_on_acceptance() {
    let w = World::new();
    let s = w.svc(3);
    let mut input = proposal(
        Action::Create,
        None,
        json!({ "title": "Dinner", "id": "ignored" }),
    );
    input.kind = Kind::Event;
    let p = block_on(s.propose(&who("b"), input)).unwrap();
    assert_eq!(p.owner_id, "b");
    assert!(w.store.get("b", &p.id).is_none());
    block_on(s.accept(&who("a"), &p.id)).unwrap();
    assert_eq!(
        w.store.get("b", &p.id).unwrap(),
        json!({ "title": "Dinner" })
    );
    assert_eq!(block_on(s.shared_items(&who("a"))).unwrap().len(), 1);
    // Validation runs at proposal time.
    let mut bad = proposal(Action::Create, None, json!({ "title": "" }));
    bad.kind = Kind::Event;
    assert!(matches!(
        block_on(s.propose(&who("b"), bad)),
        Err(TogetherError::Invalid("item", _))
    ));
    // Files can't be proposed new.
    let mut file = proposal(Action::Create, None, json!({}));
    file.kind = Kind::File;
    assert!(matches!(
        block_on(s.propose(&who("b"), file)),
        Err(TogetherError::Invalid("kind", _))
    ));
}

#[test]
fn a_counter_goes_back_to_the_proposer_with_the_changes() {
    let w = World::new();
    let s = w.svc(3);
    let mut input = proposal(
        Action::Create,
        None,
        json!({ "title": "Dinner", "start_time": "18:00" }),
    );
    input.kind = Kind::Event;
    let p = block_on(s.propose(&who("b"), input)).unwrap();
    let c =
        block_on(s.counter(&who("a"), &p.id, json!({ "start_time": "19:30" }), "later?")).unwrap();
    assert_eq!(c.recipient_id, "b");
    assert_eq!(c.counter_of.as_deref(), Some(p.id.as_str()));
    assert_eq!(
        c.payload.item,
        json!({ "title": "Dinner", "start_time": "19:30" })
    );
    let all = block_on(s.list(&who("a"), false)).unwrap();
    assert_eq!(
        all.iter().find(|x| x.id == p.id).unwrap().status,
        Status::Countered
    );
    // The original can't be accepted any more; the counter can, by its recipient.
    assert_eq!(
        block_on(s.accept(&who("a"), &p.id)),
        Err(TogetherError::NotPending)
    );
    block_on(s.accept(&who("b"), &c.id)).unwrap();
    assert_eq!(c.item_id, p.id, "a counter creates the same item");
    assert_eq!(w.store.get("b", &p.id).unwrap()["start_time"], "19:30");
}

#[test]
fn either_partner_checks_off_a_shared_task_and_withdraws_their_own() {
    let w = World::new();
    share_t1(&w);
    let s = w.svc(4);
    let item = block_on(s.set_task_status(&who("b"), "t1", "done")).unwrap();
    assert_eq!(item.item["status"], "done");
    // Not on private tasks.
    w.store.put("a", "t9", json!({ "title": "Mine" }));
    assert_eq!(
        block_on(s.set_task_status(&who("b"), "t9", "done")),
        Err(TogetherError::NotFound)
    );
    let p = block_on(s.propose(
        &who("b"),
        proposal(Action::Unshare, Some("t1"), Value::Null),
    ))
    .unwrap();
    assert_eq!(
        block_on(s.withdraw(&who("a"), &p.id)),
        Err(TogetherError::NotAllowed("not_proposer"))
    );
    assert_eq!(
        block_on(s.withdraw(&who("b"), &p.id)).unwrap().status,
        Status::Withdrawn
    );
    // Assigning goes through a proposal too.
    let mut assign = proposal(Action::Assign, Some("t1"), Value::Null);
    assign.assignee_id = Some("b".into());
    let p = block_on(s.propose(&who("a"), assign)).unwrap();
    block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert_eq!(
        block_on(s.shared_item(&who("a"), Kind::Task, "t1"))
            .unwrap()
            .share
            .assignee_id
            .as_deref(),
        Some("b")
    );
    let mut stranger = proposal(Action::Assign, Some("t1"), Value::Null);
    stranger.assignee_id = Some("z".into());
    assert!(matches!(
        block_on(s.propose(&who("a"), stranger)),
        Err(TogetherError::Invalid("assignee_id", _))
    ));
}

#[test]
fn slots_are_free_for_both_in_each_zone() {
    let z = FakeZones;
    let utc =
        |date: &str, h: i64| crate::validate::days_from_civil(date) * 86_400_000 + h * 3_600_000;
    // A is in UTC, B is UTC+5. Waking 08–22 local: overlap is 08:00–17:00 UTC.
    // A is busy 08–12 UTC; B is busy 13–14 UTC.
    let a_busy = [Busy {
        start: utc("2026-12-10", 8),
        end: utc("2026-12-10", 12),
        all_day: false,
    }];
    let b_busy = [Busy {
        start: utc("2026-12-10", 13),
        end: utc("2026-12-10", 14),
        all_day: false,
    }];
    let found = slots::find(
        &z,
        Person {
            zone: "UTC",
            busy: &a_busy,
        },
        Person {
            zone: "Fixed/300",
            busy: &b_busy,
        },
        "2026-12-10",
        "2026-12-10",
        60,
        (slots::WAKE_START, slots::WAKE_END),
        0,
    );
    let starts: Vec<i64> = found.iter().map(|s| s.start).collect();
    assert_eq!(starts, vec![utc("2026-12-10", 12), utc("2026-12-10", 14)]);
    assert_eq!(found[0].local[0].time, "12:00");
    assert_eq!(found[0].local[1].time, "17:00");
    // Two hours fits only after B's meeting.
    let long = slots::find(
        &z,
        Person {
            zone: "UTC",
            busy: &a_busy,
        },
        Person {
            zone: "Fixed/300",
            busy: &b_busy,
        },
        "2026-12-10",
        "2026-12-10",
        120,
        (slots::WAKE_START, slots::WAKE_END),
        0,
    );
    assert_eq!(long.len(), 1);
    assert_eq!(long[0].start, utc("2026-12-10", 14));
}

fn share_as(w: &World, owner: &str, kind: Kind, id: &str, detail: Option<Detail>) {
    let s = w.svc(1);
    let mut input = proposal(Action::Share, Some(id), Value::Null);
    input.kind = kind;
    input.detail = detail;
    let p = block_on(s.propose(&who(owner), input)).unwrap();
    let other = if owner == "a" { "b" } else { "a" };
    block_on(s.accept(&who(other), &p.id)).unwrap();
}

#[test]
fn a_summary_category_leaves_its_transactions_out() {
    let w = World::new();
    w.store.put(
        "a",
        "c1",
        json!({ "name": "Food", "spent": 9000, "transactions": [{ "payee": "Grocer" }] }),
    );
    share_as(&w, "a", Kind::BudgetCategory, "c1", Some(Detail::Summary));
    let shared = block_on(w.svc(2).shared_items(&who("b"))).unwrap();
    assert_eq!(shared[0].item, json!({ "name": "Food", "spent": 9000 }));
    // Summary is only for categories and habits.
    let mut bad = proposal(Action::Share, Some("t1"), Value::Null);
    bad.detail = Some(Detail::Summary);
    assert!(block_on(w.svc(2).propose(&who("a"), bad)).is_err());
}

#[test]
fn the_ledger_nets_shared_splits_and_settlements() {
    let w = World::new();
    let e = |amount: i64, split: i64| json!({ "kind": "expense", "amount": amount, "split": split, "date": "2026-12-01" });
    w.store.put("a", "x1", e(8_000, 4_000)); // a paid; b owes 40
    w.store.put("b", "x2", e(3_000, 1_000)); // b paid; a owes 10
    w.store.put("a", "x3", e(5_000, 5_000)); // private: never counted
    share_as(&w, "a", Kind::BudgetTransaction, "x1", None);
    share_as(&w, "b", Kind::BudgetTransaction, "x2", None);
    let s = w.svc(3);
    assert_eq!(block_on(s.ledger(&who("a"))).unwrap().balance, 3_000);
    assert_eq!(block_on(s.ledger(&who("b"))).unwrap().balance, -3_000);
    // a records that b paid 20 back; a replay is the same settlement.
    let input = || NewSettlement {
        id: Some(format!("{:032x}", 9)),
        amount: 2_000,
        date: "2026-12-05".into(),
        note: String::new(),
    };
    let first = block_on(s.settle(&who("a"), input())).unwrap();
    assert_eq!((first.from_id.as_str(), first.to_id.as_str()), ("b", "a"));
    assert_eq!(block_on(s.settle(&who("a"), input())).unwrap(), first);
    assert_eq!(block_on(s.ledger(&who("a"))).unwrap().balance, 1_000);
    assert_eq!(block_on(s.ledger(&who("b"))).unwrap().balance, -1_000);
    // b can't replay a's settlement id as their own.
    assert!(block_on(s.settle(&who("b"), input())).is_err());
    let bad = NewSettlement {
        amount: 0,
        ..input()
    };
    assert!(block_on(s.settle(&who("a"), bad)).is_err());
}

#[test]
fn a_per_person_task_closes_when_both_have_checked_it_off() {
    let w = World::new();
    let s = w.svc(2);
    w.store.put(
        "a",
        "t4",
        json!({ "title": "Call grandma", "status": "todo" }),
    );
    block_on(s.after_create(&who("a"), Kind::Task, "t4", Level::Together, None)).unwrap();
    let each = LevelChange {
        level: Level::Together,
        omit: None,
        comments: None,
        completion: Some(Completion::Each),
        assignee_id: None,
    };
    block_on(s.set_level(&who("a"), Kind::Task, "t4", each)).unwrap();
    let mine = block_on(s.set_task_status(&who("a"), "t4", "done")).unwrap();
    assert_eq!(
        (mine.item["status"].as_str(), mine.done_by.clone()),
        (Some("todo"), vec!["a".to_string()])
    );
    let both = block_on(s.set_task_status(&who("b"), "t4", "done")).unwrap();
    assert_eq!(both.item["status"], "done");
    assert_eq!(both.done_by.len(), 2);
    // Un-checking your part reopens it.
    let back = block_on(s.set_task_status(&who("a"), "t4", "todo")).unwrap();
    assert_eq!(
        (back.item["status"].as_str(), back.done_by),
        (Some("todo"), vec!["b".to_string()])
    );
}

#[test]
fn a_summary_habit_shows_its_streak_not_its_days() {
    let w = World::new();
    w.store.put(
        "a",
        "h1",
        json!({ "name": "Run", "streak": 4, "checkins": ["2026-12-10"] }),
    );
    share_as(&w, "a", Kind::Habit, "h1", Some(Detail::Summary));
    let shared = block_on(w.svc(2).shared_items(&who("b"))).unwrap();
    assert_eq!(shared[0].item, json!({ "name": "Run", "streak": 4 }));
}

#[test]
fn notes_can_be_visible_but_never_joint() {
    let w = World::new();
    let s = w.svc(2);
    w.store
        .put("a", "n1", json!({ "title": "Gift ideas", "body": "…" }));
    let out = block_on(s.after_create(&who("a"), Kind::Note, "n1", Level::Together, None)).unwrap();
    assert!(matches!(
        out,
        LevelOutcome::Applied {
            level: Level::Visible,
            ..
        }
    ));
    let mut join = proposal(Action::Share, Some("n1"), Value::Null);
    join.kind = Kind::Note;
    assert!(matches!(
        block_on(s.propose(&who("a"), join)),
        Err(TogetherError::NotAllowed("visible_only"))
    ));
}

#[test]
fn scheduled_sessions_block_time_and_skipped_ones_free_it() {
    use crate::blocks::{BlockStatus, TimeBlock};
    let block = |id: &str, status| TimeBlock {
        id: id.into(),
        owner_id: "b".into(),
        task_id: Some("t1".into()),
        title: String::new(),
        date: "2026-12-10".into(),
        start_time: "09:00".into(),
        end_time: "10:30".into(),
        timezone: Some("UTC".into()),
        fixed: false,
        status,
        actual_minutes: None,
        notes: String::new(),
        created_at: 0,
        updated_at: 0,
    };
    let busy = slots::block_busy(
        &FakeZones,
        &[
            block("k1", BlockStatus::Planned),
            block("k2", BlockStatus::Skipped),
        ],
        "UTC",
        "2026-12-10",
        "2026-12-10",
    );
    let day = crate::validate::days_from_civil("2026-12-10") * 86_400_000;
    assert_eq!(busy.len(), 1);
    assert_eq!(
        (busy[0].start - day, busy[0].end - day),
        (9 * 3_600_000, 10 * 3_600_000 + 1_800_000)
    );
}

#[test]
fn work_hours_and_buffers_shrink_the_free_time() {
    let day = crate::validate::days_from_civil("2026-12-10") * 86_400_000; // a Thursday
    let h = 3_600_000;
    let work = slots::work_busy(&FakeZones, "UTC", None, "2026-12-10", "2026-12-12");
    // Thursday and Friday 09–17; Saturday is off.
    assert_eq!(work.len(), 2);
    assert_eq!((work[0].start - day, work[0].end - day), (9 * h, 17 * h));
    let padded = slots::pad(&work[..1], 15);
    assert_eq!(padded[0].start - day, 9 * h - 900_000);
    assert_eq!(padded[0].end - day, 17 * h + 900_000);
}
