//! Partner chat and comments (D-057).
//!
//! One household, two people. A thread is either `chat` (the partners'
//! conversation) or `<kind>:<item_id>`, the comments on a shared item. Only
//! household members read or write, and a comment thread exists only while
//! its item is shared. Sending is idempotent per author and `client_id`, so
//! an offline outbox can retry safely. Each new message queues one push
//! notice for the partner; the lock screen never shows the text.

use crate::entropy::{is_id, new_id, Entropy};
use crate::identity::Principal;
use crate::notifications::{notice, Notice, NotificationRepository};
use crate::together::{Household, Kind};
use serde::{Deserialize, Serialize};

pub const CHAT: &str = "chat";
pub const BODY_MAX: usize = 2_000;
pub const PAGE: u32 = 100;
/// `Notice::occurrence` of a message notice; `reminder_id` holds the thread.
pub const NOTICE_OCCURRENCE: &str = "message";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Message {
    pub id: String,
    #[serde(skip)]
    pub household_id: String,
    pub thread: String,
    pub author_id: String,
    pub client_id: String,
    pub body: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewMessage {
    pub thread: String,
    pub body: String,
    pub client_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Unread {
    pub thread: String,
    pub count: u32,
    pub last_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Page {
    pub messages: Vec<Message>,
    /// The partner has read up to here (for "Seen").
    pub partner_read_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MessageError {
    NoPartner,
    /// Not a thread the caller can see (or the item is no longer shared).
    NotFound,
    Invalid(&'static str, &'static str),
    Backend(String),
}

fn backend(e: String) -> MessageError {
    MessageError::Backend(e)
}

pub trait MessageRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String>;
    /// Whether `item_id` of `kind` is shared in this household.
    async fn is_shared(
        &self,
        household_id: &str,
        kind: Kind,
        item_id: &str,
    ) -> Result<bool, String>;
    /// `false` when the author already sent this `client_id`.
    async fn insert(&self, m: &Message) -> Result<bool, String>;
    async fn by_client(&self, author_id: &str, client_id: &str) -> Result<Option<Message>, String>;
    /// Newest `limit` messages before `before` (all when `None`), oldest first.
    async fn list(
        &self,
        household_id: &str,
        thread: &str,
        before: Option<i64>,
        limit: u32,
    ) -> Result<Vec<Message>, String>;
    async fn read_at(&self, user_id: &str, thread: &str) -> Result<Option<i64>, String>;
    /// Moves the read marker forward only.
    async fn mark_read(&self, user_id: &str, thread: &str, at: i64) -> Result<(), String>;
    /// Threads with messages from others newer than the user's read marker.
    async fn unread(&self, user_id: &str, household_id: &str) -> Result<Vec<Unread>, String>;
}

/// Parse a thread key: `chat`, or `<kind>:<id>` for comments.
pub fn parse_thread(t: &str) -> Option<Option<(Kind, &str)>> {
    if t == CHAT {
        return Some(None);
    }
    let (kind, id) = t.split_once(':')?;
    is_id(id).then_some(Some((Kind::parse(kind)?, id)))
}

fn clean_body(raw: &str) -> Result<String, MessageError> {
    let body = raw.trim();
    if body.is_empty() {
        return Err(MessageError::Invalid("body", "is empty"));
    }
    if body.chars().count() > BODY_MAX {
        return Err(MessageError::Invalid(
            "body",
            "is longer than 2000 characters",
        ));
    }
    if body
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(MessageError::Invalid("body", "has control characters"));
    }
    Ok(body.to_owned())
}

fn valid_client_id(s: &str) -> bool {
    (8..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub struct MessageService<'a, M, N, E: ?Sized> {
    repo: &'a M,
    notices: &'a N,
    entropy: &'a E,
    now: i64,
}

impl<'a, M: MessageRepository, N: NotificationRepository, E: Entropy + ?Sized>
    MessageService<'a, M, N, E>
{
    pub fn new(repo: &'a M, notices: &'a N, entropy: &'a E, now: i64) -> Self {
        Self {
            repo,
            notices,
            entropy,
            now,
        }
    }

    /// The household (with a partner) and the checked thread.
    async fn thread(
        &self,
        p: &Principal,
        thread: &str,
    ) -> Result<(Household, String), MessageError> {
        let h = self
            .repo
            .household(&p.user_id)
            .await
            .map_err(backend)?
            .filter(|h| h.partner.is_some())
            .ok_or(MessageError::NoPartner)?;
        match parse_thread(thread) {
            None => Err(MessageError::NotFound),
            Some(None) => Ok((h, thread.to_owned())),
            Some(Some((kind, id))) => {
                if self
                    .repo
                    .is_shared(&h.id, kind, id)
                    .await
                    .map_err(backend)?
                {
                    Ok((h, thread.to_owned()))
                } else {
                    Err(MessageError::NotFound)
                }
            }
        }
    }

    pub async fn send(
        &self,
        p: &Principal,
        input: NewMessage,
    ) -> Result<(Message, bool), MessageError> {
        if !valid_client_id(&input.client_id) {
            return Err(MessageError::Invalid(
                "client_id",
                "must be 8–64 letters, digits, - or _",
            ));
        }
        let body = clean_body(&input.body)?;
        let (h, thread) = self.thread(p, &input.thread).await?;
        let m = Message {
            id: new_id(self.entropy),
            household_id: h.id.clone(),
            thread,
            author_id: p.user_id.clone(),
            client_id: input.client_id,
            body,
            created_at: self.now,
        };
        if !self.repo.insert(&m).await.map_err(backend)? {
            // A retry: answer with what was stored the first time.
            let first = self
                .repo
                .by_client(&p.user_id, &m.client_id)
                .await
                .map_err(backend)?
                .ok_or_else(|| backend("duplicate message vanished".into()))?;
            return Ok((first, false));
        }
        // The sender has read their own message.
        self.repo
            .mark_read(&p.user_id, &m.thread, m.created_at)
            .await
            .map_err(backend)?;
        let partner = h.partner.unwrap_or_default();
        let n = Notice {
            id: new_id(self.entropy),
            owner_id: partner,
            reminder_id: m.thread.clone(),
            occurrence: NOTICE_OCCURRENCE.into(),
            slot: m.id.clone(),
            due_at: self.now,
            state: notice::PENDING.into(),
            created_at: self.now,
        };
        self.notices.insert_notice(&n).await.map_err(backend)?;
        Ok((m, true))
    }

    pub async fn list(
        &self,
        p: &Principal,
        thread: &str,
        before: Option<i64>,
    ) -> Result<Page, MessageError> {
        let (h, thread) = self.thread(p, thread).await?;
        let messages = self
            .repo
            .list(&h.id, &thread, before, PAGE)
            .await
            .map_err(backend)?;
        let partner = h.partner.unwrap_or_default();
        let partner_read_at = self
            .repo
            .read_at(&partner, &thread)
            .await
            .map_err(backend)?;
        Ok(Page {
            messages,
            partner_read_at,
        })
    }

    pub async fn mark_read(
        &self,
        p: &Principal,
        thread: &str,
        at: i64,
    ) -> Result<(), MessageError> {
        let (_, thread) = self.thread(p, thread).await?;
        // Never past now: a client clock can't mark future messages read.
        let at = at.clamp(0, self.now);
        self.repo
            .mark_read(&p.user_id, &thread, at)
            .await
            .map_err(backend)
    }

    /// Unread counts per thread. Without a partner there is nothing to read.
    pub async fn unread(&self, p: &Principal) -> Result<Vec<Unread>, MessageError> {
        match self.repo.household(&p.user_id).await.map_err(backend)? {
            Some(h) if h.partner.is_some() => {
                self.repo.unread(&p.user_id, &h.id).await.map_err(backend)
            }
            _ => Ok(Vec::new()),
        }
    }
}

#[cfg(test)]
mod tests;
