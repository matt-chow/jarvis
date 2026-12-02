-- Migration 0029: "Remember me" sessions (D-051). A remembered session slides
-- to one year from last use with no absolute cap; others keep 30 days sliding
-- with a 90-day cap. Existing sessions are not remembered.

ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 0
    CHECK (remember IN (0, 1));

UPDATE system_meta
   SET value = '29', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
