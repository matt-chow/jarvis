//! D1 implementation of `OAuthRepository` (migration 0033, D-055).

use super::{changes, err, int, stmt, text};
use directory_core::oauth::{
    parse_scopes, scope_string, Client, Code, Grant, OAuthRepository, Token, TokenKind,
};
use serde::Deserialize;
use worker::D1Database;

pub struct D1OAuthRepository {
    db: D1Database,
}

impl D1OAuthRepository {
    pub fn new(db: D1Database) -> Self {
        Self { db }
    }
}

#[derive(Deserialize)]
struct ClientRow {
    id: String,
    name: String,
    redirect_uris: String,
    created_at: f64,
}

#[derive(Deserialize)]
struct GrantRow {
    id: String,
    user_id: String,
    client_id: String,
    client_name: String,
    scopes: String,
    created_at: f64,
    last_used_at: Option<f64>,
    revoked_at: Option<f64>,
}

impl From<GrantRow> for Grant {
    fn from(r: GrantRow) -> Self {
        Grant {
            id: r.id,
            user_id: r.user_id,
            client_id: r.client_id,
            client_name: r.client_name,
            scopes: parse_scopes(&r.scopes).unwrap_or_default(),
            created_at: r.created_at as i64,
            last_used_at: r.last_used_at.map(|v| v as i64),
            revoked_at: r.revoked_at.map(|v| v as i64),
        }
    }
}

#[derive(Deserialize)]
struct CodeRow {
    hash: String,
    grant_id: String,
    redirect_uri: String,
    challenge: String,
    expires_at: f64,
}

#[derive(Deserialize)]
struct TokenRow {
    hash: String,
    grant_id: String,
    kind: String,
    expires_at: f64,
}

const GRANT_COLS: &str =
    "id, user_id, client_id, client_name, scopes, created_at, last_used_at, revoked_at";

impl OAuthRepository for D1OAuthRepository {
    async fn insert_client(&self, c: &Client) -> Result<(), String> {
        let uris = serde_json::to_string(&c.redirect_uris).map_err(|e| e.to_string())?;
        stmt(
            &self.db,
            "INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)",
            &[text(&c.id), text(&c.name), text(&uris), int(c.created_at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn client(&self, id: &str) -> Result<Option<Client>, String> {
        let row = stmt(
            &self.db,
            "SELECT id, name, redirect_uris, created_at FROM oauth_clients WHERE id = ?1",
            &[text(id)],
        )?
        .first::<ClientRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(|r| Client {
            id: r.id,
            name: r.name,
            redirect_uris: serde_json::from_str(&r.redirect_uris).unwrap_or_default(),
            created_at: r.created_at as i64,
        }))
    }

    async fn insert_grant(&self, g: &Grant) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO oauth_grants (id, user_id, client_id, client_name, scopes, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            &[
                text(&g.id),
                text(&g.user_id),
                text(&g.client_id),
                text(&g.client_name),
                text(&scope_string(&g.scopes)),
                int(g.created_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn grant(&self, id: &str) -> Result<Option<Grant>, String> {
        Ok(stmt(
            &self.db,
            &format!("SELECT {GRANT_COLS} FROM oauth_grants WHERE id = ?1"),
            &[text(id)],
        )?
        .first::<GrantRow>(None)
        .await
        .map_err(err)?
        .map(Grant::from))
    }

    async fn grants(&self, user_id: &str) -> Result<Vec<Grant>, String> {
        Ok(stmt(
            &self.db,
            &format!(
                "SELECT {GRANT_COLS} FROM oauth_grants WHERE user_id = ?1 AND revoked_at IS NULL ORDER BY created_at DESC"
            ),
            &[text(user_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<GrantRow>()
        .map_err(err)?
        .into_iter()
        .map(Grant::from)
        .collect())
    }

    async fn revoke_grant(&self, user_id: &str, id: &str, now: i64) -> Result<bool, String> {
        let results = self
            .db
            .batch(vec![
                stmt(
                    &self.db,
                    "UPDATE oauth_grants SET revoked_at = ?3 WHERE id = ?1 AND user_id = ?2 AND revoked_at IS NULL",
                    &[text(id), text(user_id), int(now)],
                )?,
                stmt(
                    &self.db,
                    "DELETE FROM oauth_tokens WHERE grant_id = ?1 AND grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?2)",
                    &[text(id), text(user_id)],
                )?,
                stmt(
                    &self.db,
                    "DELETE FROM oauth_codes WHERE grant_id = ?1 AND grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?2)",
                    &[text(id), text(user_id)],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(results.first().map(changes).unwrap_or(0) > 0)
    }

    async fn touch_grant(&self, id: &str, now: i64) -> Result<(), String> {
        stmt(
            &self.db,
            "UPDATE oauth_grants SET last_used_at = ?2 WHERE id = ?1",
            &[text(id), int(now)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn insert_code(&self, c: &Code) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO oauth_codes (hash, grant_id, redirect_uri, challenge, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            &[
                text(&c.hash),
                text(&c.grant_id),
                text(&c.redirect_uri),
                text(&c.challenge),
                int(c.expires_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn take_code(&self, hash: &str) -> Result<Option<Code>, String> {
        // DELETE … RETURNING: only one caller ever gets the row.
        let row = stmt(
            &self.db,
            "DELETE FROM oauth_codes WHERE hash = ?1 RETURNING hash, grant_id, redirect_uri, challenge, expires_at",
            &[text(hash)],
        )?
        .first::<CodeRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(|r| Code {
            hash: r.hash,
            grant_id: r.grant_id,
            redirect_uri: r.redirect_uri,
            challenge: r.challenge,
            expires_at: r.expires_at as i64,
        }))
    }

    async fn insert_token(&self, t: &Token) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at) VALUES (?1, ?2, ?3, ?4)",
            &[
                text(&t.hash),
                text(&t.grant_id),
                text(t.kind.as_str()),
                int(t.expires_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn token(&self, hash: &str) -> Result<Option<Token>, String> {
        let row = stmt(
            &self.db,
            "SELECT hash, grant_id, kind, expires_at FROM oauth_tokens WHERE hash = ?1",
            &[text(hash)],
        )?
        .first::<TokenRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(|r| Token {
            hash: r.hash,
            grant_id: r.grant_id,
            kind: if r.kind == "refresh" {
                TokenKind::Refresh
            } else {
                TokenKind::Access
            },
            expires_at: r.expires_at as i64,
        }))
    }

    async fn delete_token(&self, hash: &str) -> Result<bool, String> {
        let r = stmt(
            &self.db,
            "DELETE FROM oauth_tokens WHERE hash = ?1",
            &[text(hash)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) > 0)
    }
}
