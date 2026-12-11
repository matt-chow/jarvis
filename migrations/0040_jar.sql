-- Date Jar, soft invitations and Our Timeline (D-063, M6): one JSON row per
-- idea or memory, scoped to the household; deleted with it.
CREATE TABLE together_jar (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX together_jar_household ON together_jar (household_id, updated_at);

UPDATE system_meta
   SET value = '40', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
