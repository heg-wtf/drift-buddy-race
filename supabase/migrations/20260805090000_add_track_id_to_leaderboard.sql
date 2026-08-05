-- Records the track_id column that was applied to the live project out-of-band
-- (via the dashboard), so a fresh environment matches production.
--
-- Written idempotently because the live database already has this column:
-- running this against production must be a no-op.
--
-- The default 'istanbul-park' matches production and backfills the rows that
-- predate multi-track support.

ALTER TABLE public.leaderboard
  ADD COLUMN IF NOT EXISTS track_id TEXT NOT NULL DEFAULT 'istanbul-park';
