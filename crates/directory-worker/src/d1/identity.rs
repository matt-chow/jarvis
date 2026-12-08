//! D1 implementation of `IdentityRepository` (tables from migration 0002).

use super::{changes, err, int, opt_int, opt_text, stmt, text};
use directory_core::encoding::{b64url_decode, b64url_encode};
use directory_core::identity::{
    household_id_for, ApiToken, Challenge, ChallengePurpose, HouseholdRepository,
    IdentityRepository, Invite, MemberRole, Membership, Passkey, Session, TokenScope, User,
};
use serde::Deserialize;
use worker::D1Database;

pub struct D1IdentityRepository {
    db: D1Database,
}

impl D1IdentityRepository {
    pub fn new(db: D1Database) -> Self {
        Self { db }
    }
}

// Row types: D1 returns numbers as JS doubles.
#[derive(Deserialize)]
struct UserRow {
    id: String,
    display_name: String,
    created_at: f64,
}

impl From<UserRow> for User {
    fn from(r: UserRow) -> Self {
        Self {
            id: r.id,
            display_name: r.display_name,
            created_at: r.created_at as i64,
        }
    }
}

#[derive(Deserialize)]
struct PasskeyRow {
    id: String,
    user_id: String,
    public_key: String,
    algorithm: f64,
    sign_count: f64,
    name: String,
    created_at: f64,
    last_used_at: Option<f64>,
}

impl TryFrom<PasskeyRow> for Passkey {
    type Error = String;
    fn try_from(r: PasskeyRow) -> Result<Self, String> {
        Ok(Self {
            id: r.id,
            user_id: r.user_id,
            public_key: b64url_decode(&r.public_key)
                .map_err(|_| "corrupt public key".to_string())?,
            algorithm: r.algorithm as i64,
            sign_count: r.sign_count as u32,
            name: r.name,
            created_at: r.created_at as i64,
            last_used_at: r.last_used_at.map(|t| t as i64),
        })
    }
}

#[derive(Deserialize)]
struct ChallengeRow {
    id: String,
    challenge: String,
    purpose: String,
    user_id: Option<String>,
    display_name: Option<String>,
    invite_id: Option<String>,
    expires_at: f64,
}

impl TryFrom<ChallengeRow> for Challenge {
    type Error = String;
    fn try_from(r: ChallengeRow) -> Result<Self, String> {
        let missing = || "corrupt challenge".to_string();
        let purpose = match r.purpose.as_str() {
            "setup" => ChallengePurpose::Setup {
                user_id: r.user_id.ok_or_else(missing)?,
                display_name: r.display_name.ok_or_else(missing)?,
            },
            "login" => ChallengePurpose::Login,
            "add_passkey" => ChallengePurpose::AddPasskey {
                user_id: r.user_id.ok_or_else(missing)?,
            },
            "join" => ChallengePurpose::Join {
                user_id: r.user_id.ok_or_else(missing)?,
                display_name: r.display_name.ok_or_else(missing)?,
                invite_id: r.invite_id.ok_or_else(missing)?,
            },
            _ => return Err(missing()),
        };
        Ok(Self {
            id: r.id,
            challenge: b64url_decode(&r.challenge).map_err(|_| missing())?,
            purpose,
            expires_at: r.expires_at as i64,
        })
    }
}

#[derive(Deserialize)]
struct SessionRow {
    token_hash: String,
    user_id: String,
    created_at: f64,
    expires_at: f64,
    last_seen_at: f64,
    remember: f64,
}

impl From<SessionRow> for Session {
    fn from(r: SessionRow) -> Self {
        Self {
            token_hash: r.token_hash,
            user_id: r.user_id,
            created_at: r.created_at as i64,
            expires_at: r.expires_at as i64,
            last_seen_at: r.last_seen_at as i64,
            remember: r.remember != 0.0,
        }
    }
}

#[derive(Deserialize)]
struct ApiTokenRow {
    id: String,
    user_id: String,
    name: String,
    token_hash: String,
    scope: String,
    created_at: f64,
    last_used_at: Option<f64>,
}

impl From<ApiTokenRow> for ApiToken {
    fn from(r: ApiTokenRow) -> Self {
        Self {
            id: r.id,
            user_id: r.user_id,
            name: r.name,
            token_hash: r.token_hash,
            // An unknown scope (newer schema) gets the narrowest access.
            scope: TokenScope::parse(&r.scope).unwrap_or(TokenScope::Jarvis),
            created_at: r.created_at as i64,
            last_used_at: r.last_used_at.map(|t| t as i64),
        }
    }
}

const PASSKEY_COLUMNS: &str =
    "id, user_id, public_key, algorithm, sign_count, name, created_at, last_used_at";

impl IdentityRepository for D1IdentityRepository {
    async fn owner_exists(&self) -> Result<bool, String> {
        let row = stmt(&self.db, "SELECT COUNT(*) AS n FROM users", &[])?
            .first::<f64>(Some("n"))
            .await
            .map_err(err)?;
        Ok(row.unwrap_or(0.0) > 0.0)
    }

    async fn get_user(&self, id: &str) -> Result<Option<User>, String> {
        let row = stmt(
            &self.db,
            "SELECT id, display_name, created_at FROM users WHERE id = ?1",
            &[text(id)],
        )?
        .first::<UserRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(User::from))
    }

    async fn create_owner(&self, user: &User, passkey: &Passkey) -> Result<bool, String> {
        // One transaction: the user insert is skipped if any owner exists, and the
        // passkey insert only succeeds if that user row was just created.
        let household = household_id_for(&user.id);
        let results = self
            .db
            .batch(vec![
                stmt(
                    &self.db,
                    "INSERT INTO users (id, display_name, created_at)
                     SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM users)",
                    &[text(&user.id), text(&user.display_name), int(user.created_at)],
                )?,
                stmt(
                    &self.db,
                    "INSERT INTO passkeys (id, user_id, public_key, algorithm, sign_count, name, created_at)
                     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)",
                    &[
                        text(&passkey.id),
                        text(&passkey.user_id),
                        text(&b64url_encode(&passkey.public_key)),
                        int(passkey.algorithm),
                        int(passkey.sign_count.into()),
                        text(&passkey.name),
                        int(passkey.created_at),
                    ],
                )?,
                // The owner's household (D-051), only alongside a new owner row.
                stmt(
                    &self.db,
                    "INSERT INTO households (id, created_at)
                     SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?3)
                       AND NOT EXISTS (SELECT 1 FROM household_members WHERE user_id = ?3)",
                    &[text(&household), int(user.created_at), text(&user.id)],
                )?,
                stmt(
                    &self.db,
                    "INSERT INTO household_members (user_id, household_id, role, joined_at)
                     SELECT ?1, ?2, 'owner', ?3 WHERE EXISTS (SELECT 1 FROM households WHERE id = ?2)
                       AND NOT EXISTS (SELECT 1 FROM household_members WHERE user_id = ?1)",
                    &[text(&user.id), text(&household), int(user.created_at)],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(results.first().is_some_and(|r| changes(r) == 1))
    }

    async fn add_passkey(&self, p: &Passkey) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO passkeys (id, user_id, public_key, algorithm, sign_count, name, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            &[
                text(&p.id),
                text(&p.user_id),
                text(&b64url_encode(&p.public_key)),
                int(p.algorithm),
                int(p.sign_count.into()),
                text(&p.name),
                int(p.created_at),
            ],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn find_passkey(&self, id: &str) -> Result<Option<Passkey>, String> {
        let sql = format!("SELECT {PASSKEY_COLUMNS} FROM passkeys WHERE id = ?1");
        stmt(&self.db, &sql, &[text(id)])?
            .first::<PasskeyRow>(None)
            .await
            .map_err(err)?
            .map(Passkey::try_from)
            .transpose()
    }

    async fn list_passkeys(&self, user_id: &str) -> Result<Vec<Passkey>, String> {
        let sql = format!(
            "SELECT {PASSKEY_COLUMNS} FROM passkeys WHERE user_id = ?1 ORDER BY created_at"
        );
        stmt(&self.db, &sql, &[text(user_id)])?
            .all()
            .await
            .map_err(err)?
            .results::<PasskeyRow>()
            .map_err(err)?
            .into_iter()
            .map(Passkey::try_from)
            .collect()
    }

    async fn record_passkey_use(&self, id: &str, sign_count: u32, at: i64) -> Result<(), String> {
        stmt(
            &self.db,
            "UPDATE passkeys SET sign_count = ?2, last_used_at = ?3 WHERE id = ?1",
            &[text(id), int(sign_count.into()), int(at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn delete_passkey(&self, user_id: &str, id: &str) -> Result<bool, String> {
        let r = stmt(
            &self.db,
            "DELETE FROM passkeys WHERE user_id = ?1 AND id = ?2",
            &[text(user_id), text(id)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) > 0)
    }

    async fn save_challenge(&self, c: &Challenge, now: i64) -> Result<(), String> {
        let (purpose, user_id, display_name, invite_id) = match &c.purpose {
            ChallengePurpose::Setup {
                user_id,
                display_name,
            } => (
                "setup",
                Some(user_id.as_str()),
                Some(display_name.as_str()),
                None,
            ),
            ChallengePurpose::Login => ("login", None, None, None),
            ChallengePurpose::AddPasskey { user_id } => {
                ("add_passkey", Some(user_id.as_str()), None, None)
            }
            ChallengePurpose::Join {
                user_id,
                display_name,
                invite_id,
            } => (
                "join",
                Some(user_id.as_str()),
                Some(display_name.as_str()),
                Some(invite_id.as_str()),
            ),
        };
        self.db
            .batch(vec![
                stmt(&self.db, "DELETE FROM auth_challenges WHERE expires_at <= ?1", &[int(now)])?,
                stmt(
                    &self.db,
                    "INSERT INTO auth_challenges (id, challenge, purpose, user_id, display_name, invite_id, expires_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    &[
                        text(&c.id),
                        text(&b64url_encode(&c.challenge)),
                        text(purpose),
                        opt_text(user_id),
                        opt_text(display_name),
                        opt_text(invite_id),
                        int(c.expires_at),
                    ],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(())
    }

    async fn take_challenge(&self, id: &str) -> Result<Option<Challenge>, String> {
        stmt(
            &self.db,
            "DELETE FROM auth_challenges WHERE id = ?1
             RETURNING id, challenge, purpose, user_id, display_name, invite_id, expires_at",
            &[text(id)],
        )?
        .first::<ChallengeRow>(None)
        .await
        .map_err(err)?
        .map(Challenge::try_from)
        .transpose()
    }

    async fn create_session(&self, s: &Session) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, remember) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            &[text(&s.token_hash), text(&s.user_id), int(s.created_at), int(s.expires_at), int(s.last_seen_at), int(i64::from(s.remember))],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn find_session(&self, token_hash: &str) -> Result<Option<Session>, String> {
        let row = stmt(
            &self.db,
            "SELECT token_hash, user_id, created_at, expires_at, last_seen_at, remember FROM sessions WHERE token_hash = ?1",
            &[text(token_hash)],
        )?
        .first::<SessionRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(Session::from))
    }

    async fn touch_session(
        &self,
        token_hash: &str,
        last_seen_at: i64,
        expires_at: i64,
    ) -> Result<(), String> {
        stmt(
            &self.db,
            "UPDATE sessions SET last_seen_at = ?2, expires_at = ?3 WHERE token_hash = ?1",
            &[text(token_hash), int(last_seen_at), int(expires_at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn delete_session(&self, token_hash: &str) -> Result<(), String> {
        stmt(
            &self.db,
            "DELETE FROM sessions WHERE token_hash = ?1",
            &[text(token_hash)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn create_api_token(&self, t: &ApiToken) -> Result<(), String> {
        stmt(
            &self.db,
            "INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, last_used_at, scope) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            &[text(&t.id), text(&t.user_id), text(&t.name), text(&t.token_hash), int(t.created_at), opt_int(t.last_used_at), text(t.scope.as_str())],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn find_api_token(&self, token_hash: &str) -> Result<Option<ApiToken>, String> {
        let row = stmt(
            &self.db,
            "SELECT id, user_id, name, token_hash, created_at, last_used_at, scope FROM api_tokens WHERE token_hash = ?1",
            &[text(token_hash)],
        )?
        .first::<ApiTokenRow>(None)
        .await
        .map_err(err)?;
        Ok(row.map(ApiToken::from))
    }

    async fn touch_api_token(&self, id: &str, at: i64) -> Result<(), String> {
        stmt(
            &self.db,
            "UPDATE api_tokens SET last_used_at = ?2 WHERE id = ?1",
            &[text(id), int(at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(())
    }

    async fn list_api_tokens(&self, user_id: &str) -> Result<Vec<ApiToken>, String> {
        Ok(stmt(
            &self.db,
            "SELECT id, user_id, name, token_hash, created_at, last_used_at, scope FROM api_tokens WHERE user_id = ?1 ORDER BY created_at",
            &[text(user_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<ApiTokenRow>()
        .map_err(err)?
        .into_iter()
        .map(ApiToken::from)
        .collect())
    }

    async fn delete_api_token(&self, user_id: &str, id: &str) -> Result<bool, String> {
        let r = stmt(
            &self.db,
            "DELETE FROM api_tokens WHERE user_id = ?1 AND id = ?2",
            &[text(user_id), text(id)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&r) > 0)
    }
}

#[derive(Deserialize)]
struct MemberRow {
    user_id: String,
    household_id: String,
    role: String,
    joined_at: f64,
    display_name: String,
    created_at: f64,
}

#[derive(Deserialize)]
struct MembershipRow {
    user_id: String,
    household_id: String,
    role: String,
    joined_at: f64,
}

fn membership(
    user_id: String,
    household_id: String,
    role: &str,
    joined_at: f64,
) -> Result<Membership, String> {
    Ok(Membership {
        household_id,
        user_id,
        role: MemberRole::parse(role).ok_or("corrupt member role")?,
        joined_at: joined_at as i64,
    })
}

#[derive(Deserialize)]
struct InviteRow {
    id: String,
    household_id: String,
    token_hash: String,
    created_by: String,
    created_at: f64,
    expires_at: f64,
    used_at: Option<f64>,
    used_by: Option<String>,
    revoked_at: Option<f64>,
}

impl From<InviteRow> for Invite {
    fn from(r: InviteRow) -> Self {
        Self {
            id: r.id,
            household_id: r.household_id,
            token_hash: r.token_hash,
            created_by: r.created_by,
            created_at: r.created_at as i64,
            expires_at: r.expires_at as i64,
            used_at: r.used_at.map(|t| t as i64),
            used_by: r.used_by,
            revoked_at: r.revoked_at.map(|t| t as i64),
        }
    }
}

const INVITE_COLUMNS: &str =
    "id, household_id, token_hash, created_by, created_at, expires_at, used_at, used_by, revoked_at";

impl HouseholdRepository for D1IdentityRepository {
    async fn membership(&self, user_id: &str) -> Result<Option<Membership>, String> {
        stmt(
            &self.db,
            "SELECT user_id, household_id, role, joined_at FROM household_members WHERE user_id = ?1",
            &[text(user_id)],
        )?
        .first::<MembershipRow>(None)
        .await
        .map_err(err)?
        .map(|r| membership(r.user_id, r.household_id, &r.role, r.joined_at))
        .transpose()
    }

    async fn list_members(&self, household_id: &str) -> Result<Vec<(Membership, User)>, String> {
        let rows = stmt(
            &self.db,
            "SELECT m.user_id, m.household_id, m.role, m.joined_at, u.display_name, u.created_at
               FROM household_members m JOIN users u ON u.id = m.user_id
              WHERE m.household_id = ?1
              ORDER BY m.role = 'partner', m.joined_at",
            &[text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<MemberRow>()
        .map_err(err)?;
        rows.into_iter()
            .map(|r| {
                let user = User {
                    id: r.user_id.clone(),
                    display_name: r.display_name,
                    created_at: r.created_at as i64,
                };
                Ok((
                    membership(r.user_id, r.household_id, &r.role, r.joined_at)?,
                    user,
                ))
            })
            .collect()
    }

    async fn create_invite(&self, i: &Invite) -> Result<(), String> {
        self.db
            .batch(vec![
                stmt(
                    &self.db,
                    "UPDATE household_invites SET revoked_at = ?2
                      WHERE household_id = ?1 AND used_at IS NULL AND revoked_at IS NULL",
                    &[text(&i.household_id), int(i.created_at)],
                )?,
                stmt(
                    &self.db,
                    "INSERT INTO household_invites (id, household_id, token_hash, created_by, created_at, expires_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    &[
                        text(&i.id),
                        text(&i.household_id),
                        text(&i.token_hash),
                        text(&i.created_by),
                        int(i.created_at),
                        int(i.expires_at),
                    ],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(())
    }

    async fn list_invites(&self, household_id: &str) -> Result<Vec<Invite>, String> {
        let rows = stmt(
            &self.db,
            &format!(
                "SELECT {INVITE_COLUMNS} FROM household_invites WHERE household_id = ?1
                 ORDER BY created_at DESC LIMIT 20"
            ),
            &[text(household_id)],
        )?
        .all()
        .await
        .map_err(err)?
        .results::<InviteRow>()
        .map_err(err)?;
        Ok(rows.into_iter().map(Invite::from).collect())
    }

    async fn find_invite(&self, token_hash: &str) -> Result<Option<Invite>, String> {
        Ok(stmt(
            &self.db,
            &format!("SELECT {INVITE_COLUMNS} FROM household_invites WHERE token_hash = ?1"),
            &[text(token_hash)],
        )?
        .first::<InviteRow>(None)
        .await
        .map_err(err)?
        .map(Invite::from))
    }

    async fn revoke_invite(&self, household_id: &str, id: &str, at: i64) -> Result<bool, String> {
        let result = stmt(
            &self.db,
            "UPDATE household_invites SET revoked_at = ?3
              WHERE household_id = ?1 AND id = ?2 AND used_at IS NULL AND revoked_at IS NULL",
            &[text(household_id), text(id), int(at)],
        )?
        .run()
        .await
        .map_err(err)?;
        Ok(changes(&result) == 1)
    }

    async fn join_household(
        &self,
        invite_id: &str,
        user: &User,
        passkey: &Passkey,
        now: i64,
    ) -> Result<bool, String> {
        // One transaction. The claim succeeds only for a live invite in a
        // household without a partner; every later insert requires that
        // claim (used_by = this new user), so a lost race writes nothing.
        let claimed = "EXISTS (SELECT 1 FROM household_invites WHERE id = ?1 AND used_by = ?2)";
        let results = self
            .db
            .batch(vec![
                stmt(
                    &self.db,
                    "UPDATE household_invites SET used_at = ?3, used_by = ?2
                      WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?3
                        AND NOT EXISTS (SELECT 1 FROM household_members m
                                         WHERE m.household_id = household_invites.household_id
                                           AND m.role = 'partner')",
                    &[text(invite_id), text(&user.id), int(now)],
                )?,
                stmt(
                    &self.db,
                    &format!(
                        "INSERT INTO users (id, display_name, created_at)
                         SELECT ?2, ?3, ?4 WHERE {claimed}"
                    ),
                    &[text(invite_id), text(&user.id), text(&user.display_name), int(user.created_at)],
                )?,
                stmt(
                    &self.db,
                    "INSERT INTO household_members (user_id, household_id, role, joined_at)
                     SELECT ?2, household_id, 'partner', ?3 FROM household_invites
                      WHERE id = ?1 AND used_by = ?2",
                    &[text(invite_id), text(&user.id), int(now)],
                )?,
                stmt(
                    &self.db,
                    &format!(
                        "INSERT INTO passkeys (id, user_id, public_key, algorithm, sign_count, name, created_at)
                         SELECT ?3, ?2, ?4, ?5, ?6, ?7, ?8 WHERE {claimed}"
                    ),
                    &[
                        text(invite_id),
                        text(&user.id),
                        text(&passkey.id),
                        text(&b64url_encode(&passkey.public_key)),
                        int(passkey.algorithm),
                        int(passkey.sign_count.into()),
                        text(&passkey.name),
                        int(passkey.created_at),
                    ],
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(results.first().is_some_and(|r| changes(r) == 1))
    }

    async fn remove_partner(&self, household_id: &str, user_id: &str) -> Result<bool, String> {
        // Credentials first, each guarded by the partner membership, which is
        // deleted last. The user row and their data stay.
        let guard = "EXISTS (SELECT 1 FROM household_members
                              WHERE user_id = ?1 AND household_id = ?2 AND role = 'partner')";
        let args = [text(user_id), text(household_id)];
        let results = self
            .db
            .batch(vec![
                stmt(&self.db, &format!("DELETE FROM passkeys WHERE user_id = ?1 AND {guard}"), &args)?,
                stmt(&self.db, &format!("DELETE FROM sessions WHERE user_id = ?1 AND {guard}"), &args)?,
                stmt(&self.db, &format!("DELETE FROM api_tokens WHERE user_id = ?1 AND {guard}"), &args)?,
                // Sharing ends with the partnership (D-052); items stay with their owners.
                stmt(&self.db, &format!("DELETE FROM shares WHERE household_id = ?2 AND {guard}"), &args)?,
                stmt(
                    &self.db,
                    &format!(
                        "UPDATE proposals SET status = 'withdrawn', decided_by = ?1,
                                decided_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
                          WHERE household_id = ?2 AND status IN ('pending', 'applying') AND {guard}"
                    ),
                    &args,
                )?,
                stmt(
                    &self.db,
                    "DELETE FROM household_members WHERE user_id = ?1 AND household_id = ?2 AND role = 'partner'",
                    &args,
                )?,
            ])
            .await
            .map_err(err)?;
        Ok(results.last().is_some_and(|r| changes(r) == 1))
    }
}
