//! OAuth 2.1 for the remote MCP connector (D-055). Each partner connects
//! Claude or ChatGPT with their own passkey session; the assistant gets a
//! grant with scopes (`read`, `write`) that the partner can revoke in
//! Settings. Public clients only (PKCE S256), dynamic client registration,
//! short-lived access tokens, rotating refresh tokens. Secrets are stored as
//! SHA-256 hashes.
//!
//! An assistant never stands in for partner approval: its principal is not a
//! session, so it can propose but never accept, decline, or counter (D-052),
//! and it can only reach the routes in [`allows`].

use crate::encoding::{b64url_encode, constant_time_eq, sha256, sha256_hex};
use crate::entropy::{new_id, Entropy};
use crate::identity::{AuthMethod, Principal};
use serde::{Deserialize, Serialize};

pub const ACCESS_PREFIX: &str = "dmcp_";
pub const REFRESH_PREFIX: &str = "dmrt_";
const CODE_PREFIX: &str = "dmco_";
pub const CODE_TTL_MS: i64 = 10 * 60 * 1000;
pub const ACCESS_TTL_MS: i64 = 60 * 60 * 1000;
pub const REFRESH_TTL_MS: i64 = 90 * 24 * 60 * 60 * 1000;
/// `last_used_at` is written at most this often.
const TOUCH_AFTER_MS: i64 = 60 * 60 * 1000;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    /// Read tasks, events, notes, reminders, projects, habits, the budget,
    /// and what is shared with the partner.
    Read,
    /// Also create and change tasks, events, notes, reminders, and inbox
    /// items, and propose sharing. Never delete; never approve.
    Write,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Read => "read",
            Scope::Write => "write",
        }
    }
}

/// Parse a space-separated scope list. Empty means `read`; `write`
/// implies `read`.
pub fn parse_scopes(s: &str) -> Result<Vec<Scope>, OAuthError> {
    let mut out = vec![Scope::Read];
    for part in s.split_whitespace() {
        match part {
            "read" => {}
            "write" => out.push(Scope::Write),
            _ => return Err(OAuthError::InvalidScope),
        }
    }
    out.sort();
    out.dedup();
    Ok(out)
}

pub fn scope_string(scopes: &[Scope]) -> String {
    scopes
        .iter()
        .map(|s| s.as_str())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Which REST routes an assistant principal may call. Read: `GET` on the
/// planner's own data. Write: also creating and editing those items and
/// proposing to the partner. Never: deletes, files, backups, credentials,
/// settings, or answering proposals.
pub fn allows(method: AuthMethod, verb: &str, path: &str) -> bool {
    let write = match method {
        AuthMethod::AssistantRead => false,
        AuthMethod::AssistantWrite => true,
        _ => return true,
    };
    let Some(rest) = path.strip_prefix("/api/v1/") else {
        return false;
    };
    let parts: Vec<&str> = rest.split('/').collect();
    const READ: &[&str] = &[
        "tasks",
        "events",
        "notes",
        "reminders",
        "projects",
        "habits",
        "inbox",
        "search",
        "budget",
        "together",
    ];
    match (verb, parts.as_slice()) {
        ("GET", [root, ..]) => READ.contains(root),
        _ if !write => false,
        ("POST", ["tasks" | "events" | "notes" | "reminders" | "inbox"]) => true,
        ("PATCH", ["tasks" | "events" | "notes" | "reminders", _id]) => true,
        ("POST", ["reminders", _id, "complete" | "snooze"]) => true,
        ("POST", ["together", "proposals"]) => true,
        ("POST", ["together", "tasks", _id, "status"]) => true,
        _ => false,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Client {
    pub id: String,
    pub name: String,
    pub redirect_uris: Vec<String>,
    pub created_at: i64,
}

/// One partner's consent for one assistant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Grant {
    pub id: String,
    #[serde(skip)]
    pub user_id: String,
    pub client_id: String,
    pub client_name: String,
    pub scopes: Vec<Scope>,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    #[serde(skip)]
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Code {
    pub hash: String,
    pub grant_id: String,
    pub redirect_uri: String,
    pub challenge: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenKind {
    Access,
    Refresh,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TokenKind::Access => "access",
            TokenKind::Refresh => "refresh",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    pub hash: String,
    pub grant_id: String,
    pub kind: TokenKind,
    pub expires_at: i64,
}

/// The token endpoint's answer (RFC 6749 §5.1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Tokens {
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub refresh_token: String,
    pub scope: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AuthorizeRequest {
    pub client_id: String,
    pub redirect_uri: String,
    pub code_challenge: String,
    #[serde(default)]
    pub code_challenge_method: String,
    #[serde(default)]
    pub scope: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OAuthError {
    InvalidRequest(&'static str),
    InvalidClient,
    InvalidGrant,
    InvalidScope,
    /// Consent and grant management need an interactive passkey session.
    SessionRequired,
    NotFound,
    Backend(String),
}

impl OAuthError {
    /// The RFC 6749 error code.
    pub fn code(&self) -> &'static str {
        match self {
            OAuthError::InvalidRequest(_) => "invalid_request",
            OAuthError::InvalidClient => "invalid_client",
            OAuthError::InvalidGrant => "invalid_grant",
            OAuthError::InvalidScope => "invalid_scope",
            OAuthError::SessionRequired => "session_required",
            OAuthError::NotFound => "not_found",
            OAuthError::Backend(_) => "server_error",
        }
    }
}

pub trait OAuthRepository {
    async fn insert_client(&self, c: &Client) -> Result<(), String>;
    async fn client(&self, id: &str) -> Result<Option<Client>, String>;
    async fn insert_grant(&self, g: &Grant) -> Result<(), String>;
    async fn grant(&self, id: &str) -> Result<Option<Grant>, String>;
    /// Unrevoked grants of one user, newest first.
    async fn grants(&self, user_id: &str) -> Result<Vec<Grant>, String>;
    /// Revoke the grant and delete its codes and tokens. `false` if it isn't
    /// this user's or is already revoked.
    async fn revoke_grant(&self, user_id: &str, id: &str, now: i64) -> Result<bool, String>;
    async fn touch_grant(&self, id: &str, now: i64) -> Result<(), String>;
    async fn insert_code(&self, c: &Code) -> Result<(), String>;
    /// Delete and return the code: a code works once.
    async fn take_code(&self, hash: &str) -> Result<Option<Code>, String>;
    async fn insert_token(&self, t: &Token) -> Result<(), String>;
    async fn token(&self, hash: &str) -> Result<Option<Token>, String>;
    /// `true` only for the call that deleted it (refresh rotation).
    async fn delete_token(&self, hash: &str) -> Result<bool, String>;
}

fn backend(e: String) -> OAuthError {
    OAuthError::Backend(e)
}

/// `https://…`, or `http://localhost` / `127.0.0.1` for local clients.
fn redirect_ok(uri: &str) -> bool {
    let local = ["http://localhost", "http://127.0.0.1"].iter().any(|p| {
        uri.strip_prefix(p)
            .is_some_and(|r| r.is_empty() || r.starts_with([':', '/']))
    });
    uri.len() <= 512 && !uri.contains('#') && (uri.starts_with("https://") || local)
}

pub fn pkce_matches(verifier: &str, challenge: &str) -> bool {
    (43..=128).contains(&verifier.len())
        && constant_time_eq(
            b64url_encode(&sha256(verifier.as_bytes())).as_bytes(),
            challenge.as_bytes(),
        )
}

pub struct OAuthService<'a, R, E: ?Sized> {
    repo: &'a R,
    entropy: &'a E,
    now: i64,
}

impl<'a, R: OAuthRepository, E: Entropy + ?Sized> OAuthService<'a, R, E> {
    pub fn new(repo: &'a R, entropy: &'a E, now: i64) -> Self {
        Self { repo, entropy, now }
    }

    fn secret(&self, prefix: &str) -> String {
        let mut buf = [0u8; 32];
        self.entropy.fill(&mut buf);
        format!("{prefix}{}", b64url_encode(&buf))
    }

    /// Dynamic client registration (RFC 7591), public clients only.
    pub async fn register(
        &self,
        name: Option<&str>,
        redirect_uris: Vec<String>,
    ) -> Result<Client, OAuthError> {
        if redirect_uris.is_empty() || redirect_uris.len() > MAX_REDIRECTS {
            return Err(OAuthError::InvalidRequest("redirect_uris: 1 to 5 required"));
        }
        if !redirect_uris.iter().all(|u| redirect_ok(u)) {
            return Err(OAuthError::InvalidRequest(
                "redirect_uris: https only (or http://localhost)",
            ));
        }
        let name: String = name
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or("Assistant")
            .chars()
            .filter(|c| !c.is_control())
            .take(80)
            .collect();
        let client = Client {
            id: new_id(self.entropy),
            name,
            redirect_uris,
            created_at: self.now,
        };
        self.repo.insert_client(&client).await.map_err(backend)?;
        Ok(client)
    }

    /// Check an authorization request before showing consent.
    pub async fn check(&self, req: &AuthorizeRequest) -> Result<(Client, Vec<Scope>), OAuthError> {
        let client = self
            .repo
            .client(&req.client_id)
            .await
            .map_err(backend)?
            .ok_or(OAuthError::InvalidClient)?;
        if !client.redirect_uris.contains(&req.redirect_uri) {
            return Err(OAuthError::InvalidRequest("redirect_uri is not registered"));
        }
        if req.code_challenge_method != "S256" || !(43..=128).contains(&req.code_challenge.len()) {
            return Err(OAuthError::InvalidRequest("PKCE with S256 is required"));
        }
        Ok((client, parse_scopes(&req.scope)?))
    }

    /// The partner approved: create the grant and a one-time code.
    /// `scopes` may narrow what the client asked for, never widen it.
    pub async fn approve(
        &self,
        p: &Principal,
        req: &AuthorizeRequest,
        scopes: &[Scope],
    ) -> Result<(Grant, String), OAuthError> {
        if p.method != AuthMethod::Session {
            return Err(OAuthError::SessionRequired);
        }
        let (client, asked) = self.check(req).await?;
        let mut scopes: Vec<Scope> = scopes
            .iter()
            .copied()
            .filter(|s| asked.contains(s))
            .collect();
        if !scopes.contains(&Scope::Read) {
            scopes.push(Scope::Read);
        }
        scopes.sort();
        scopes.dedup();
        let grant = Grant {
            id: new_id(self.entropy),
            user_id: p.user_id.clone(),
            client_id: client.id,
            client_name: client.name,
            scopes,
            created_at: self.now,
            last_used_at: None,
            revoked_at: None,
        };
        self.repo.insert_grant(&grant).await.map_err(backend)?;
        let code = self.secret(CODE_PREFIX);
        self.repo
            .insert_code(&Code {
                hash: sha256_hex(code.as_bytes()),
                grant_id: grant.id.clone(),
                redirect_uri: req.redirect_uri.clone(),
                challenge: req.code_challenge.clone(),
                expires_at: self.now + CODE_TTL_MS,
            })
            .await
            .map_err(backend)?;
        Ok((grant, code))
    }

    async fn live_grant(&self, id: &str) -> Result<Grant, OAuthError> {
        match self.repo.grant(id).await.map_err(backend)? {
            Some(g) if g.revoked_at.is_none() => Ok(g),
            _ => Err(OAuthError::InvalidGrant),
        }
    }

    async fn issue(&self, grant: &Grant) -> Result<Tokens, OAuthError> {
        let access = self.secret(ACCESS_PREFIX);
        let refresh = self.secret(REFRESH_PREFIX);
        for (secret, kind, ttl) in [
            (&access, TokenKind::Access, ACCESS_TTL_MS),
            (&refresh, TokenKind::Refresh, REFRESH_TTL_MS),
        ] {
            self.repo
                .insert_token(&Token {
                    hash: sha256_hex(secret.as_bytes()),
                    grant_id: grant.id.clone(),
                    kind,
                    expires_at: self.now + ttl,
                })
                .await
                .map_err(backend)?;
        }
        Ok(Tokens {
            access_token: access,
            token_type: "Bearer",
            expires_in: ACCESS_TTL_MS / 1000,
            refresh_token: refresh,
            scope: scope_string(&grant.scopes),
        })
    }

    /// `grant_type=authorization_code`.
    pub async fn exchange(
        &self,
        code: &str,
        verifier: &str,
        client_id: &str,
        redirect_uri: &str,
    ) -> Result<Tokens, OAuthError> {
        let c = self
            .repo
            .take_code(&sha256_hex(code.as_bytes()))
            .await
            .map_err(backend)?
            .ok_or(OAuthError::InvalidGrant)?;
        let grant = self.live_grant(&c.grant_id).await?;
        if c.expires_at <= self.now
            || grant.client_id != client_id
            || c.redirect_uri != redirect_uri
            || !pkce_matches(verifier, &c.challenge)
        {
            return Err(OAuthError::InvalidGrant);
        }
        self.issue(&grant).await
    }

    /// `grant_type=refresh_token`, rotating: the old refresh token dies.
    pub async fn refresh(&self, refresh: &str, client_id: &str) -> Result<Tokens, OAuthError> {
        let hash = sha256_hex(refresh.as_bytes());
        let t = match self.repo.token(&hash).await.map_err(backend)? {
            Some(t) if t.kind == TokenKind::Refresh && t.expires_at > self.now => t,
            _ => return Err(OAuthError::InvalidGrant),
        };
        if !self.repo.delete_token(&hash).await.map_err(backend)? {
            return Err(OAuthError::InvalidGrant);
        }
        let grant = self.live_grant(&t.grant_id).await?;
        if grant.client_id != client_id {
            return Err(OAuthError::InvalidGrant);
        }
        self.issue(&grant).await
    }

    /// Resolve an access token. `None` = not a live token (answer 401).
    pub async fn authenticate(
        &self,
        access: &str,
    ) -> Result<Option<(Principal, Grant)>, OAuthError> {
        if !access.starts_with(ACCESS_PREFIX) {
            return Ok(None);
        }
        let t = match self
            .repo
            .token(&sha256_hex(access.as_bytes()))
            .await
            .map_err(backend)?
        {
            Some(t) if t.kind == TokenKind::Access && t.expires_at > self.now => t,
            _ => return Ok(None),
        };
        let Ok(mut grant) = self.live_grant(&t.grant_id).await else {
            return Ok(None);
        };
        if grant
            .last_used_at
            .is_none_or(|u| self.now - u >= TOUCH_AFTER_MS)
        {
            self.repo
                .touch_grant(&grant.id, self.now)
                .await
                .map_err(backend)?;
            grant.last_used_at = Some(self.now);
        }
        let method = if grant.scopes.contains(&Scope::Write) {
            AuthMethod::AssistantWrite
        } else {
            AuthMethod::AssistantRead
        };
        Ok(Some((
            Principal {
                user_id: grant.user_id.clone(),
                method,
            },
            grant,
        )))
    }

    /// RFC 7009: always succeeds, whether or not the token existed.
    pub async fn revoke_token(&self, token: &str) -> Result<(), OAuthError> {
        self.repo
            .delete_token(&sha256_hex(token.as_bytes()))
            .await
            .map_err(backend)?;
        Ok(())
    }

    pub async fn list(&self, p: &Principal) -> Result<Vec<Grant>, OAuthError> {
        if p.method != AuthMethod::Session {
            return Err(OAuthError::SessionRequired);
        }
        self.repo.grants(&p.user_id).await.map_err(backend)
    }

    /// Disconnect an assistant: its tokens stop working at once.
    pub async fn revoke(&self, p: &Principal, id: &str) -> Result<(), OAuthError> {
        if p.method != AuthMethod::Session {
            return Err(OAuthError::SessionRequired);
        }
        if self
            .repo
            .revoke_grant(&p.user_id, id, self.now)
            .await
            .map_err(backend)?
        {
            Ok(())
        } else {
            Err(OAuthError::NotFound)
        }
    }
}

#[cfg(test)]
mod tests;
