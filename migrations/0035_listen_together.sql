-- Migration 0035: Listen Together, one shared queue and clock per household (D-058).
-- Additive only.

CREATE TABLE listen_sessions (
    household_id TEXT PRIMARY KEY NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    queue        TEXT NOT NULL DEFAULT '[]',  -- JSON list of shared audio file ids
    track        INTEGER NOT NULL DEFAULT 0,  -- index into queue
    playing      INTEGER NOT NULL DEFAULT 0,
    position_ms  INTEGER NOT NULL DEFAULT 0,  -- where playback was at `at`
    at           INTEGER NOT NULL,            -- server ms
    version      INTEGER NOT NULL,            -- compare-and-swap for concurrent presses
    updated_by   TEXT
);

UPDATE system_meta
   SET value = '35', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
