use super::*;
use crate::entropy::testing::CountingEntropy;
use crate::identity::AuthMethod;
use crate::notifications::memory::MemoryNotifications;
use crate::test_util::block_on;
use std::cell::{Cell, RefCell};

const TASK: &str = "0123456789abcdef0123456789abcdef";

#[derive(Default)]
struct Repo {
    messages: RefCell<Vec<Message>>,
    reads: RefCell<Vec<(String, String, i64)>>,
    shared: RefCell<Vec<(Kind, String)>>,
    solo: bool,
}

impl MessageRepository for Repo {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        let partner = match user_id {
            "ann" if !self.solo => Some("bo".to_owned()),
            "bo" => Some("ann".to_owned()),
            "ann" => None,
            _ => return Ok(None),
        };
        Ok(Some(Household {
            id: "home".into(),
            me: user_id.into(),
            partner,
        }))
    }
    async fn is_shared(&self, _h: &str, kind: Kind, id: &str) -> Result<bool, String> {
        Ok(self
            .shared
            .borrow()
            .iter()
            .any(|(k, i)| *k == kind && i == id))
    }
    async fn insert(&self, m: &Message) -> Result<bool, String> {
        let mut all = self.messages.borrow_mut();
        if all
            .iter()
            .any(|x| x.author_id == m.author_id && x.client_id == m.client_id)
        {
            return Ok(false);
        }
        all.push(m.clone());
        Ok(true)
    }
    async fn by_client(&self, author: &str, client: &str) -> Result<Option<Message>, String> {
        Ok(self
            .messages
            .borrow()
            .iter()
            .find(|x| x.author_id == author && x.client_id == client)
            .cloned())
    }
    async fn list(
        &self,
        h: &str,
        thread: &str,
        before: Option<i64>,
        limit: u32,
    ) -> Result<Vec<Message>, String> {
        let mut v: Vec<Message> = self
            .messages
            .borrow()
            .iter()
            .filter(|m| m.household_id == h && m.thread == thread)
            .filter(|m| before.is_none_or(|b| m.created_at < b))
            .cloned()
            .collect();
        let skip = v.len().saturating_sub(limit as usize);
        Ok(v.split_off(skip))
    }
    async fn read_at(&self, user: &str, thread: &str) -> Result<Option<i64>, String> {
        Ok(self
            .reads
            .borrow()
            .iter()
            .find(|(u, t, _)| u == user && t == thread)
            .map(|r| r.2))
    }
    async fn mark_read(&self, user: &str, thread: &str, at: i64) -> Result<(), String> {
        let mut reads = self.reads.borrow_mut();
        match reads.iter_mut().find(|(u, t, _)| u == user && t == thread) {
            Some(r) => r.2 = r.2.max(at),
            None => reads.push((user.into(), thread.into(), at)),
        }
        Ok(())
    }
    async fn unread(&self, user: &str, h: &str) -> Result<Vec<Unread>, String> {
        let mut out: Vec<Unread> = Vec::new();
        for m in self.messages.borrow().iter() {
            let seen = block_on(self.read_at(user, &m.thread))?.unwrap_or(i64::MIN);
            if m.household_id != h || m.author_id == user || m.created_at <= seen {
                continue;
            }
            match out.iter_mut().find(|u| u.thread == m.thread) {
                Some(u) => {
                    u.count += 1;
                    u.last_at = u.last_at.max(m.created_at);
                }
                None => out.push(Unread {
                    thread: m.thread.clone(),
                    count: 1,
                    last_at: m.created_at,
                }),
            }
        }
        Ok(out)
    }
}

fn who(id: &str) -> Principal {
    Principal {
        user_id: id.into(),
        method: AuthMethod::Session,
    }
}

fn msg(thread: &str, body: &str, client: &str) -> NewMessage {
    NewMessage {
        thread: thread.into(),
        body: body.into(),
        client_id: client.into(),
    }
}

#[test]
fn partners_chat_with_unread_counts_and_a_push_notice_without_the_text() {
    let repo = Repo::default();
    let notices = RefCell::new(Vec::new());
    let n = MemoryNotifications::new(&notices);
    let e = CountingEntropy(Cell::new(0));
    let at = |now| MessageService::new(&repo, &n, &e, now);

    let (m, created) =
        block_on(at(1_000).send(&who("ann"), msg("chat", "  dinner at 7?  ", "c-000001"))).unwrap();
    assert!(created);
    assert_eq!(m.body, "dinner at 7?");
    // The sender has nothing unread; the partner has one.
    assert!(block_on(at(1_001).unread(&who("ann"))).unwrap().is_empty());
    let u = block_on(at(1_001).unread(&who("bo"))).unwrap();
    assert_eq!(
        u,
        vec![Unread {
            thread: "chat".into(),
            count: 1,
            last_at: 1_000
        }]
    );

    // One notice for the partner, keyed by thread and message; no text in it.
    let queued = notices.borrow();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].owner_id, "bo");
    assert_eq!(queued[0].reminder_id, "chat");
    assert_eq!(queued[0].slot, m.id);
    assert!(queued[0].is_message());
    drop(queued);

    // Reading clears it, and the sender sees "seen" up to that time.
    block_on(at(2_000).mark_read(&who("bo"), "chat", 1_000)).unwrap();
    assert!(block_on(at(2_001).unread(&who("bo"))).unwrap().is_empty());
    let page = block_on(at(2_002).list(&who("ann"), "chat", None)).unwrap();
    assert_eq!(page.messages.len(), 1);
    assert_eq!(page.partner_read_at, Some(1_000));
}

#[test]
fn a_retried_send_is_stored_once() {
    let repo = Repo::default();
    let notices = RefCell::new(Vec::new());
    let n = MemoryNotifications::new(&notices);
    let e = CountingEntropy(Cell::new(0));
    let (first, _) = block_on(
        MessageService::new(&repo, &n, &e, 10).send(&who("ann"), msg("chat", "hi", "retry-01")),
    )
    .unwrap();
    let (again, created) = block_on(
        MessageService::new(&repo, &n, &e, 20).send(&who("ann"), msg("chat", "hi", "retry-01")),
    )
    .unwrap();
    assert!(!created);
    assert_eq!(again, first);
    assert_eq!(repo.messages.borrow().len(), 1);
    assert_eq!(notices.borrow().len(), 1, "no second push for a retry");
}

#[test]
fn comments_need_a_shared_item_and_a_partner() {
    let repo = Repo::default();
    let notices = RefCell::new(Vec::new());
    let n = MemoryNotifications::new(&notices);
    let e = CountingEntropy(Cell::new(0));
    let s = MessageService::new(&repo, &n, &e, 5);
    let thread = format!("task:{TASK}");
    assert_eq!(
        block_on(s.send(&who("ann"), msg(&thread, "x", "c-000002"))).unwrap_err(),
        MessageError::NotFound
    );
    repo.shared.borrow_mut().push((Kind::Task, TASK.into()));
    let (m, _) =
        block_on(s.send(&who("ann"), msg(&thread, "picked up the paint", "c-000003"))).unwrap();
    assert_eq!(m.thread, thread);
    assert_eq!(
        block_on(s.list(&who("bo"), &thread, None))
            .unwrap()
            .messages,
        vec![m]
    );
    // Strangers and malformed threads see nothing.
    assert_eq!(
        block_on(s.list(&who("eve"), "chat", None)).unwrap_err(),
        MessageError::NoPartner
    );
    for bad in [
        "",
        "Chat",
        "task:",
        "task:xyz",
        "spaceship:0123456789abcdef0123456789abcdef",
    ] {
        assert_eq!(
            block_on(s.list(&who("ann"), bad, None)).unwrap_err(),
            MessageError::NotFound,
            "{bad}"
        );
    }
    // Without a partner there is no one to talk to.
    let solo = Repo {
        solo: true,
        ..Repo::default()
    };
    let s = MessageService::new(&solo, &n, &e, 5);
    assert_eq!(
        block_on(s.send(&who("ann"), msg("chat", "hi", "c-000004"))).unwrap_err(),
        MessageError::NoPartner
    );
    assert!(block_on(s.unread(&who("ann"))).unwrap().is_empty());
}

#[test]
fn bodies_and_client_ids_are_validated() {
    let repo = Repo::default();
    let notices = RefCell::new(Vec::new());
    let n = MemoryNotifications::new(&notices);
    let e = CountingEntropy(Cell::new(0));
    let s = MessageService::new(&repo, &n, &e, 5);
    let long = "a".repeat(BODY_MAX + 1);
    for (body, client) in [
        ("   ", "c-000005"),
        (long.as_str(), "c-000006"),
        ("bell\u{7}", "c-000007"),
        ("ok", "short"),
        ("ok", "has space!"),
    ] {
        assert!(
            matches!(
                block_on(s.send(&who("ann"), msg("chat", body, client))),
                Err(MessageError::Invalid(..))
            ),
            "{body:?} {client}"
        );
    }
    assert!(block_on(s.send(&who("ann"), msg("chat", "line one\nline two", "c-000008"))).is_ok());
    // A read marker can't run ahead of the server clock.
    block_on(s.mark_read(&who("bo"), "chat", i64::MAX)).unwrap();
    assert_eq!(block_on(repo.read_at("bo", "chat")).unwrap(), Some(5));
}
