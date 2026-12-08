-- Migration 0033: OAuth for the remote MCP connector (D-055). Additive only.
-- Public clients (dynamic registration, PKCE S256). One grant per partner and
-- assistant connection, revocable in Settings. Codes and tokens are stored as
-- SHA-256 hashes, never in the clear.

CREATE TABLE oauth_clients (
    id            TEXT PRIMARY KEY NOT NULL,
    name          TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,            -- JSON array
    created_at    INTEGER NOT NULL
);

CREATE TABLE oauth_grants (
    id           TEXT PRIMARY KEY NOT NULL,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id    TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
    client_name  TEXT NOT NULL,
    scopes       TEXT NOT NULL,             -- space-separated: 'read' | 'read write'
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at   INTEGER
);
CREATE INDEX oauth_grants_user ON oauth_grants (user_id, created_at);

CREATE TABLE oauth_codes (
    hash         TEXT PRIMARY KEY NOT NULL,
    grant_id     TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    challenge    TEXT NOT NULL,
    expires_at   INTEGER NOT NULL
);

CREATE TABLE oauth_tokens (
    hash       TEXT PRIMARY KEY NOT NULL,
    grant_id   TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
    expires_at INTEGER NOT NULL
);
CREATE INDEX oauth_tokens_grant ON oauth_tokens (grant_id);

UPDATE system_meta
   SET value = '33', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
