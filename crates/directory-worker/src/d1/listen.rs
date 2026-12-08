//! D1 implementation of `ListenRepository` (migration 0035, D-058).

use super::{changes, err, int, opt_text, stmt, text, D1FileRepository, D1MessageRepository};
use directory_core::files::FileEntry;
use directory_core::listen::{ListenRepository, Session};
use directory_core::messages::MessageRepository;
use directory_core::together::Household;
use serde::Deserialize;
use worker::D1Database;

pub struct D1ListenRepository {
    db: D1Database,
    files: D1FileRepository,
    members: D1MessageRepository,
}

impl D1ListenRepository {
    /// D1 handles don't clone, so each part gets its own from the binding.
    pub fn new(env: &worker::Env) -> worker::Result<Self> {
        let db = || env.d1(crate::bindings::DB);
        Ok(Self {
            db: db()?,
            files: D1FileRepository::new(db()?),
            members: D1MessageRepository::new(db()?),
        })
    }
}

#[derive(Deserialize)]
struct Row {
    queue: String,
    track: f64,
    playing: f64,
    position_ms: f64,
    at: f64,
    version: f64,
    updated_by: Option<String>,
}

impl ListenRepository for D1ListenRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        self.members.household(user_id).await
    }

    async fn session(&self, household_id: &str) -> Result<Option<Session>, String> {
        let Some(r) = stmt(
            &self.db,
            "SELECT queue, track, playing, position_ms, at, version, updated_by
               FROM listen_sessions WHERE household_id = ?1",
            &[text(household_id)],
        )?
        .first::<Row>(None)
        .await
        .map_err(err)?
        else {
            return Ok(None);
        };
        Ok(Some(Session {
            queue: serde_json::from_str(&r.queue).map_err(|e| e.to_string())?,
            track: r.track as u32,
            playing: r.playing != 0.0,
            position_ms: r.position_ms as i64,
            at: r.at as i64,
            version: r.version as i64,
            updated_by: r.updated_by,
        }))
    }

    async fn put(&self, household_id: &str, s: &Session, expected: i64) -> Result<bool, String> {
        let queue = serde_json::to_string(&s.queue).map_err(|e| e.to_string())?;
        let args = [
            text(household_id),
            text(&queue),
            int(s.track.into()),
            int(s.playing.into()),
            int(s.position_ms),
            int(s.at),
            int(s.version),
            opt_text(s.updated_by.as_deref()),
            int(expected),
        ];
        // The version check makes this a compare-and-swap: two partners
        // pressing at once can't both win.
        let sql = if expected == 0 {
            "INSERT OR IGNORE INTO listen_sessions
               (household_id, queue, track, playing, position_ms, at, version, updated_by)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE ?9 = 0"
        } else {
            "UPDATE listen_sessions
                SET queue = ?2, track = ?3, playing = ?4, position_ms = ?5, at = ?6,
                    version = ?7, updated_by = ?8
              WHERE household_id = ?1 AND version = ?9"
        };
        let result = stmt(&self.db, sql, &args)?.run().await.map_err(err)?;
        Ok(changes(&result) > 0)
    }

    async fn shared_files(&self, household_id: &str) -> Result<Vec<FileEntry>, String> {
        self.files.shared_in(household_id).await
    }
}
