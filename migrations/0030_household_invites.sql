-- Migration 0030: households, members, and partner invites (D-051 slice 1b).
-- One household per deployment: the owner and at most one partner. Invite
-- secrets are stored only as SHA-256 hex. Times are epoch milliseconds.

CREATE TABLE households (
    id         TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE household_members (
    user_id      TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    role         TEXT NOT NULL CHECK (role IN ('owner', 'partner')),
    joined_at    INTEGER NOT NULL,
    UNIQUE (household_id, role)   -- one owner and at most one partner
);

CREATE TABLE household_invites (
    id           TEXT PRIMARY KEY NOT NULL,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_by   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    used_at      INTEGER,
    used_by      TEXT,
    revoked_at   INTEGER
);
CREATE INDEX household_invites_household ON household_invites (household_id);

-- The existing owner (the first user) gets the household.
INSERT INTO households (id, created_at)
SELECT 'home-' || id, created_at FROM users ORDER BY created_at, id LIMIT 1;
INSERT INTO household_members (user_id, household_id, role, joined_at)
SELECT id, 'home-' || id, 'owner', created_at FROM users ORDER BY created_at, id LIMIT 1;

-- Challenges gain the 'join' purpose and the invite they belong to. Rows
-- live five minutes at most, so the table is rebuilt rather than migrated.
DROP TABLE auth_challenges;
CREATE TABLE auth_challenges (
    id           TEXT PRIMARY KEY NOT NULL,
    challenge    TEXT NOT NULL,
    purpose      TEXT NOT NULL CHECK (purpose IN ('setup', 'login', 'add_passkey', 'join')),
    user_id      TEXT,
    display_name TEXT,
    invite_id    TEXT,
    expires_at   INTEGER NOT NULL
);
CREATE INDEX auth_challenges_expiry ON auth_challenges (expires_at);

UPDATE system_meta
   SET value = '30', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
