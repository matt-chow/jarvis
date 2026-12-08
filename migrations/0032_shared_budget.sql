-- Migration 0032: shared budget (D-053). Additive only.
-- A transaction can carry the partner's portion (split) and the shared plan it
-- pays for; savings goals; settlements between the partners.

ALTER TABLE budget_transactions ADD COLUMN split INTEGER;   -- partner's portion, cents
ALTER TABLE budget_transactions ADD COLUMN plan TEXT;       -- 'event:<id>' | 'task:<id>'

CREATE TABLE budget_goals (
    id          TEXT PRIMARY KEY NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    target      INTEGER NOT NULL CHECK (target > 0),
    saved       INTEGER NOT NULL DEFAULT 0 CHECK (saved >= 0),
    target_date TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);
CREATE INDEX budget_goals_owner ON budget_goals (owner_id);

-- Money one partner paid the other back. Only the partner who was owed
-- records it, so it needs no approval.
CREATE TABLE settlements (
    id           TEXT PRIMARY KEY NOT NULL,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    from_id      TEXT NOT NULL,
    to_id        TEXT NOT NULL,
    amount       INTEGER NOT NULL CHECK (amount > 0),
    date         TEXT NOT NULL,
    note         TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL
);
CREATE INDEX settlements_household ON settlements (household_id, date);

UPDATE system_meta
   SET value = '32', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
