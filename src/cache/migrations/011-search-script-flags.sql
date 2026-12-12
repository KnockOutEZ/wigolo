-- The runner checks for the column under the migration write lock.
ALTER TABLE search_cache ADD COLUMN script_flags BLOB;
