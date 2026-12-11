-- Migration 0037: Private / Visible / Together (D-063). Additive only.
--
-- A share row now carries a level: 'visible' (the partner reads, never edits)
-- or 'together' (joint). No row is still private. Every row shared so far was
-- a D-052 share, which is joint collaboration, so it becomes 'together'.

ALTER TABLE shares ADD COLUMN level TEXT NOT NULL DEFAULT 'together'
    CHECK (level IN ('visible', 'together'));
ALTER TABLE shares ADD COLUMN comments INTEGER NOT NULL DEFAULT 1;   -- 0: partner can't comment
ALTER TABLE shares ADD COLUMN completion TEXT NOT NULL DEFAULT 'single'
    CHECK (completion IN ('single', 'each'));                       -- joint tasks and habits
CREATE INDEX shares_owner ON shares (owner_id, kind);

-- D-052 used NULL for "both"; v2 separates Both ('both') from Unassigned (NULL).
UPDATE shares SET assignee_id = 'both' WHERE kind = 'task' AND assignee_id IS NULL;

-- Per-person completion of an 'each' joint task.
CREATE TABLE task_completions (
    task_id    TEXT NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    done_at    INTEGER NOT NULL,
    PRIMARY KEY (task_id, user_id)
);

-- A category can set the level of what is created in it.
ALTER TABLE categories ADD COLUMN visibility TEXT
    CHECK (visibility IS NULL OR visibility IN ('private', 'visible', 'together'));

-- The one-time move of existing records to Visible, per person. Items made
-- before the cutoff without a share row are candidates; anything made after
-- it without a row was chosen private by the new code and is never touched.
INSERT INTO system_meta (key, value, updated_at)
VALUES ('privacy_cutoff', CAST(CAST(strftime('%s', 'now') AS INTEGER) * 1000 AS TEXT),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO NOTHING;

CREATE TABLE privacy_runs (
    user_id        TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    ran_at         INTEGER NOT NULL,
    rolled_back_at INTEGER
);

-- One row per candidate: what happened and why (the summary and the undo list).
CREATE TABLE privacy_run_items (
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind     TEXT NOT NULL,
    item_id  TEXT NOT NULL,
    outcome  TEXT NOT NULL CHECK (outcome IN ('visible', 'private')),
    reason   TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, kind, item_id)
);

UPDATE system_meta
   SET value = '37', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
