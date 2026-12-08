//! Listen Together (D-058): one shared queue per household and a transport
//! clock both partners follow.
//!
//! The server keeps where playback was (`position_ms`) at a server time
//! (`at`), and whether it is playing. A client works out the live position
//! as `position_ms + (now - at)` while playing and corrects its own player
//! towards it. Every change names the `version` it was based on; a stale one
//! is refused with the current state, so two partners pressing at once end
//! up agreeing instead of fighting. The queue holds only audio files shared
//! with the household.

use crate::files::FileEntry;
use crate::identity::Principal;
use crate::music::is_audio;
use crate::together::Household;
use serde::{Deserialize, Serialize};

pub const QUEUE_MAX: usize = 100;
/// Longer than any track; guards against nonsense positions.
pub const POSITION_MAX_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
pub struct Session {
    /// File ids in play order (a file may appear more than once).
    pub queue: Vec<String>,
    /// Index into `queue` of the current track.
    pub track: u32,
    pub playing: bool,
    /// Where playback was at `at` (server ms).
    pub position_ms: i64,
    pub at: i64,
    /// 0 before the first change.
    pub version: i64,
    pub updated_by: Option<String>,
}

impl Session {
    /// The live position at server time `now`.
    pub fn position_at(&self, now: i64) -> i64 {
        let moved = if self.playing {
            (now - self.at).max(0)
        } else {
            0
        };
        (self.position_ms + moved).min(POSITION_MAX_MS)
    }
}

/// A change based on `version`. Fields left out keep their value; without
/// `position_ms`, a different song starts from the beginning.
#[derive(Debug, Clone, Deserialize, Default)]
pub struct Change {
    pub version: i64,
    pub queue: Option<Vec<String>>,
    pub track: Option<u32>,
    pub playing: Option<bool>,
    pub position_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ListenError {
    NoPartner,
    /// Someone changed the session first; here is what it is now.
    Conflict(Box<Session>),
    NotFound,
    Invalid(&'static str, &'static str),
    Backend(String),
}

fn backend(e: String) -> ListenError {
    ListenError::Backend(e)
}

pub trait ListenRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String>;
    async fn session(&self, household_id: &str) -> Result<Option<Session>, String>;
    /// Store `s` only if the stored version is still `expected` (0: no row).
    async fn put(&self, household_id: &str, s: &Session, expected: i64) -> Result<bool, String>;
    /// Files shared in this household (any owner).
    async fn shared_files(&self, household_id: &str) -> Result<Vec<FileEntry>, String>;
}

pub struct ListenService<'a, R> {
    repo: &'a R,
    now: i64,
}

impl<'a, R: ListenRepository> ListenService<'a, R> {
    pub fn new(repo: &'a R, now: i64) -> Self {
        Self { repo, now }
    }

    async fn household(&self, p: &Principal) -> Result<Household, ListenError> {
        self.repo
            .household(&p.user_id)
            .await
            .map_err(backend)?
            .filter(|h| h.partner.is_some())
            .ok_or(ListenError::NoPartner)
    }

    async fn shared_audio(&self, household_id: &str) -> Result<Vec<FileEntry>, ListenError> {
        let mut files = self
            .repo
            .shared_files(household_id)
            .await
            .map_err(backend)?;
        files.retain(is_audio);
        Ok(files)
    }

    /// A shared audio file either partner may stream (the owner's blob).
    pub async fn file(&self, p: &Principal, id: &str) -> Result<FileEntry, ListenError> {
        let h = self.household(p).await?;
        self.shared_audio(&h.id)
            .await?
            .into_iter()
            .find(|f| f.id == id)
            .ok_or(ListenError::NotFound)
    }

    pub async fn get(&self, p: &Principal) -> Result<Session, ListenError> {
        let h = self.household(p).await?;
        Ok(self
            .repo
            .session(&h.id)
            .await
            .map_err(backend)?
            .unwrap_or_default())
    }

    pub async fn change(&self, p: &Principal, c: Change) -> Result<Session, ListenError> {
        let h = self.household(p).await?;
        let cur = self
            .repo
            .session(&h.id)
            .await
            .map_err(backend)?
            .unwrap_or_default();
        if c.version != cur.version {
            return Err(ListenError::Conflict(Box::new(cur)));
        }
        let edited = c.queue.is_some();
        let queue = match c.queue {
            Some(q) => {
                if q.len() > QUEUE_MAX {
                    return Err(ListenError::Invalid("queue", "at most 100 tracks"));
                }
                let ok = self.shared_audio(&h.id).await?;
                if q.iter().any(|id| !ok.iter().any(|f| &f.id == id)) {
                    return Err(ListenError::Invalid("queue", "not a shared audio file"));
                }
                q
            }
            None => cur.queue.clone(),
        };
        let track = c.track.unwrap_or(cur.track);
        // A queue edit that keeps the same song playing keeps its position.
        let same_song = if edited {
            cur.queue.get(cur.track as usize) == queue.get(track as usize)
        } else {
            track == cur.track
        };
        let mut position = match c.position_ms {
            Some(ms) => ms,
            None if same_song => cur.position_at(self.now),
            None => 0,
        };
        if !(0..=POSITION_MAX_MS).contains(&position) {
            return Err(ListenError::Invalid("position_ms", "out of range"));
        }
        let mut playing = c.playing.unwrap_or(cur.playing);
        let track = if queue.is_empty() {
            playing = false;
            position = 0;
            0
        } else if track as usize >= queue.len() {
            return Err(ListenError::Invalid("track", "past the end of the queue"));
        } else {
            track
        };
        let next = Session {
            queue,
            track,
            playing,
            position_ms: position,
            at: self.now,
            version: cur.version + 1,
            updated_by: Some(p.user_id.clone()),
        };
        if self
            .repo
            .put(&h.id, &next, cur.version)
            .await
            .map_err(backend)?
        {
            Ok(next)
        } else {
            // Lost a race between the read and the write.
            let now = self
                .repo
                .session(&h.id)
                .await
                .map_err(backend)?
                .unwrap_or_default();
            Err(ListenError::Conflict(Box::new(now)))
        }
    }
}

#[cfg(test)]
mod tests;
