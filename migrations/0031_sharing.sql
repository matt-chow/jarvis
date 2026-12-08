-- Migration 0031: sharing between partners, proposals, home time zones (D-052).
-- Additive only. Existing records get no share row, so they stay private.

CREATE TABLE shares (
    kind         TEXT NOT NULL,      -- event | task | budget_category | budget_transaction | budget_goal | file
    item_id      TEXT NOT NULL,
    owner_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    omit         TEXT NOT NULL DEFAULT '[]',   -- JSON list of fields left out
    detail       TEXT NOT NULL DEFAULT 'full', -- full | summary (budget categories)
    assignee_id  TEXT,                         -- tasks: who it's for (NULL = both)
    shared_at    INTEGER NOT NULL,
    PRIMARY KEY (kind, item_id)
);
CREATE INDEX shares_household ON shares (household_id);

-- Every proposal is kept: the rows are the audit log.
CREATE TABLE proposals (
    id           TEXT PRIMARY KEY NOT NULL,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    proposer_id  TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    action       TEXT NOT NULL,      -- create | update | delete | share | unshare | assign
    kind         TEXT NOT NULL,
    item_id      TEXT NOT NULL,
    owner_id     TEXT NOT NULL,      -- owner of the item (the proposer, for create)
    payload      TEXT NOT NULL,      -- JSON
    base_version INTEGER,            -- the item's updated_at when proposed
    status       TEXT NOT NULL,      -- pending | applying | accepted | declined | countered | withdrawn | stale | failed
    counter_of   TEXT,
    note         TEXT NOT NULL DEFAULT '',
    result       TEXT,               -- JSON
    created_at   INTEGER NOT NULL,
    decided_at   INTEGER,
    decided_by   TEXT
);
CREATE INDEX proposals_household ON proposals (household_id, status, created_at);
CREATE INDEX proposals_item ON proposals (kind, item_id);

ALTER TABLE household_members ADD COLUMN timezone TEXT;

UPDATE system_meta
   SET value = '31', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
