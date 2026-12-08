-- Migration 0034: partner chat and comments on shared items (D-057).
-- Additive only. A thread is 'chat' or '<kind>:<item_id>' (comments on a
-- shared item). A retry from the sender's outbox reuses its client_id, so
-- the same message is stored once. Times are epoch milliseconds.

CREATE TABLE messages (
    id           TEXT PRIMARY KEY NOT NULL,
    household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    thread       TEXT NOT NULL,
    author_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id    TEXT NOT NULL,
    body         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    UNIQUE (author_id, client_id)
);
CREATE INDEX messages_thread ON messages (household_id, thread, created_at);

-- Each person's read marker per thread (only moves forward).
CREATE TABLE message_reads (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    thread  TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, thread)
);

UPDATE system_meta
   SET value = '34', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
