-- Bounds the values the leaderboard will accept from anonymous clients.
--
-- The RLS insert policy is WITH CHECK (true) and lap times are computed entirely
-- in the browser, so anyone can POST an arbitrary row. Scores therefore cannot be
-- made trustworthy without server-side lap validation, which the current
-- client-only architecture does not support. What these constraints do achieve is
-- rejecting values that are impossible rather than merely improbable, and capping
-- the damage a spammer can do to the table's shape.
--
-- NOT VALID is deliberately avoided: every existing row was verified to satisfy
-- all four constraints before this migration was written, so they validate
-- immediately.

-- Lap time floor of 5 seconds.
--
-- This is a sanity bound, not a tight physical bound. After the frame-rate
-- normalization in Car.tsx the theoretical minimum lap (full throttle along the
-- centre line, 2s of boost) is ~16.0s on the shortest track (Tokyo, 1198 units at
-- ~70 units/s cruise and ~107 boosting), ~18.9s on Monaco and ~20.0s on Istanbul.
-- Cutting the inside line shortens that further, and the pre-existing records were
-- set under the old frame-rate-dependent physics where a 120Hz display could lap
-- Monaco in ~12s. 5s sits clearly below every legitimate result while still
-- rejecting the forgeries this is meant to stop (0, negative, 0.001).
--
-- A tighter per-track floor would need the server to know the track's length and
-- the client's achievable speed, i.e. server-side validation.
ALTER TABLE public.leaderboard
  ADD CONSTRAINT leaderboard_best_lap_time_range
  CHECK (best_lap_time > 5 AND best_lap_time < 3600);

-- The UI offers 3/5/7/10 laps; the ceiling leaves room without allowing absurd values.
ALTER TABLE public.leaderboard
  ADD CONSTRAINT leaderboard_total_laps_range
  CHECK (total_laps BETWEEN 1 AND 100);

-- Shape check rather than a whitelist of track identifiers: tracks are added far
-- more often than the schema changes, and coupling the database to the app's track
-- list would mean a migration per track. This still bounds length and character set.
ALTER TABLE public.leaderboard
  ADD CONSTRAINT leaderboard_track_id_format
  CHECK (track_id ~ '^[a-z0-9-]{3,40}$');

-- The original schema capped name length but allowed '' and '   '.
ALTER TABLE public.leaderboard
  ADD CONSTRAINT leaderboard_name_not_blank
  CHECK (char_length(btrim(name)) BETWEEN 1 AND 10);

-- Serves the only read query the game makes:
--   WHERE track_id = $1 ORDER BY best_lap_time ASC LIMIT 10
CREATE INDEX IF NOT EXISTS leaderboard_track_id_best_lap_time_idx
  ON public.leaderboard (track_id, best_lap_time);
