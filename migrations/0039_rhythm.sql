-- Together v2 (D-063, M3): Our Rhythm, the couple's recurring time together
-- (for example Friday 19:00–22:00), with a pause that ends on its own.
CREATE TABLE household_rhythm (
    household_id TEXT PRIMARY KEY NOT NULL REFERENCES households (id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

UPDATE system_meta
   SET value = '39', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
