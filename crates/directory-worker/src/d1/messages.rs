//! D1 implementation of `MessageRepository` (migration 0034, D-057).

use super::{changes, err, int, opt_int, stmt, text};
use directory_core::messages::{Message, MessageRepository, Unread};
use directory_core::together::{Household, Kind};
use serde::Deserialize;
use worker::D1Database;

pub struct D1MessageRepository {
    db: D1Database,
}

impl D1MessageRepository {
    pub fn new(db: D1Database) -> Self {
        Self { db }
    }
}

const COLUMNS: &str = "id, household_id, thread, author_id, client_id, body, created_at";

#[derive(Deserialize)]
struct Row {
    id: String,
    household_id: String,
    thread: String,
    author_id: String,
    client_id: String,
    body: String,
    created_at: f64,
}

impl From<Row> for Message {
    fn from(r: Row) -> Self {
        Message {
            id: r.id,
            household_id: r.household_id,
            thread: r.thread,
            author_id: r.author_id,
            client_id: r.client_id,
            body: r.body,
            created_at: r.created_at as i64,
        }
    }
}

impl MessageRepository for D1MessageRepository {
    async fn household(&self, user_id: &str) -> Result<Option<Household>, String> {
        #[derive(Deserialize)]
        struct H {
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
        .first::<H>(None)
        .await
        .map_err(err)?
        .map(|r| Household {
            id: r.household_id,
            me: user_id.to_owned(),
            partner: r.partner,
        }))
    }

    async fn is_shared(
        &self,
        household_id: &str,
        kind: Kind,
        item_id: &str,
    ) -> Result<bool, String> {
        #[derive(Deserialize)]
        struct N {
            n: f64,
        }
        Ok(stmt(
            &self.db,
            "SELECT COUNT(*) AS n FROM shares
              WHERE household_id = ?1 AND kind = ?2 AND item_id = ?3 AND comments = 1",
            &[text(household_id), text(kind.as_str()), text(item_id)],
        )?
        .first::<N>(None)
        .await
        .map_err(err)?
        .is_some_and(|r| r.n > 0.0))
    }

    async fn insert(&self, m: &Message) -> Result<bool, String> {
        let sql = format!(
            "INSERT OR IGNORE INTO messages ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
        );
        let result = stmt(
            &self.db,
            &sql,
            &[
                text(&m.id),
                text(&m.household_id),
                text(&m.thread),
                text(&m.author_id),
                text(&m.client_id),
                text(&m.body),
                int(m.created_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&result) > 0)
    }

    async fn by_client(&self, author_id: &str, client_id: &str) -> Result<Option<Message>, String> {
        let sql = format!("SELECT {COLUMNS} FROM messages WHERE author_id = ?1 AND client_id = ?2");
        Ok(stmt(&self.db, &sql, &[text(author_id), text(client_id)])?
            .first::<Row>(None)
            .await
            .map_err(err)?
            .map(Message::from))
    }

    async fn list(
        &self,
        household_id: &str,
        thread: &str,
        before: Option<i64>,
        limit: u32,
    ) -> Result<Vec<Message>, String> {
        let sql = format!(
            "SELECT * FROM (SELECT {COLUMNS} FROM messages
                WHERE household_id = ?1 AND thread = ?2 AND (?3 IS NULL OR created_at < ?3)
                ORDER BY created_at DESC, id DESC LIMIT ?4)
             ORDER BY created_at, id"
        );
        Ok(stmt(
            &self.db,
            &sql,
            &[
                text(household_id),
                text(thread),
                opt_int(before),
                int(limit.into()),
            ],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<Row>()
        .map_err(err)?
        .into_iter()
        .map(Message::from)
        .collect())
    }

    async fn read_at(&self, user_id: &str, thread: &str) -> Result<Option<i64>, String> {
        #[derive(Deserialize)]
        struct R {
            read_at: f64,
        }
        Ok(stmt(
            &self.db,
            "SELECT read_at FROM message_reads WHERE user_id = ?1 AND thread = ?2",
            &[text(user_id), text(thread)],
        )?
        .first::<R>(None)
        .await
        .map_err(err)?
        .map(|r| r.read_at as i64))
    }

    async fn mark_read(&self, user_id: &str, thread: &str, at: i64) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO message_reads (user_id, thread, read_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (user_id, thread) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)",
            &[text(user_id), text(thread), int(at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn unread(&self, user_id: &str, household_id: &str) -> Result<Vec<Unread>, String> {
        #[derive(Deserialize)]
        struct U {
            thread: String,
            count: f64,
            last_at: f64,
        }
        // Comment threads count only while their item is still shared.
        Ok(stmt(
            &self.db,
            "SELECT m.thread, COUNT(*) AS count, MAX(m.created_at) AS last_at
               FROM messages m
               LEFT JOIN message_reads r ON r.user_id = ?1 AND r.thread = m.thread
              WHERE m.household_id = ?2 AND m.author_id <> ?1
                AND m.created_at > COALESCE(r.read_at, -1)
                AND (m.thread = 'chat' OR EXISTS (
                      SELECT 1 FROM shares s WHERE s.household_id = m.household_id
                         AND s.kind || ':' || s.item_id = m.thread))
              GROUP BY m.thread ORDER BY last_at DESC",
            &[text(user_id), text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<U>()
        .map_err(err)?
        .into_iter()
        .map(|u| Unread {
            thread: u.thread,
            count: u.count as u32,
            last_at: u.last_at as i64,
        })
        .collect())
    }
}
