-- Together v2 (D-063): a recurring expense can carry the partner's share,
-- so each posted occurrence is split like a one-off expense.
ALTER TABLE budget_templates ADD COLUMN split INTEGER;

UPDATE system_meta
   SET value = '38', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
