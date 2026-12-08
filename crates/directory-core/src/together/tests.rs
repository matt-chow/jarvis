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
    // A rename becomes a proposal; the confirmed item is untouched.
    let p = block_on(s.intercept(
        &who("a"),
        Kind::Task,
        "t1",
        Action::Update,
        json!({ "title": "Big shop" }),
    ))
    .unwrap()
    .unwrap();
    assert_eq!(w.store.get("a", "t1").unwrap()["title"], "Groceries");
    block_on(s.accept(&who("b"), &p.id)).unwrap();
    assert_eq!(w.store.get("a", "t1").unwrap()["title"], "Big shop");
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
    // Summary is only for categories.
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
