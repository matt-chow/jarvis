-- Migration 0036: subcategories (D-061). A category may sit under one
-- top-level category of the same owner. Additive only.

ALTER TABLE categories ADD COLUMN parent_id TEXT;

CREATE INDEX categories_parent ON categories (owner_id, parent_id);

UPDATE system_meta
   SET value = '36', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'schema_version';
