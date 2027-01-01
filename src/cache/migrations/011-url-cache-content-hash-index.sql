-- Index url_cache.content_hash so the reverse lookup behind `diff`'s
-- `old.content_hash` input is an index seek rather than a full table scan.
-- NOT UNIQUE: url_cache is unique on normalized_url only, so two URLs serving
-- identical markdown legitimately share one hash.
--
-- This .sql file is a grep-mirror only — the runner.ts MIGRATIONS[] entry
-- (postStep-guarded on PRAGMA table_info(url_cache), since url_cache is
-- created inline by initDatabase()) is what actually runs.

CREATE INDEX IF NOT EXISTS idx_url_cache_content_hash ON url_cache(content_hash);
