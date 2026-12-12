// Fasting (optional feature "fasting", M-301): each fast the person starts and ends, timed against the length they
// chose (16 h for 16:8). A running fast has no end yet. Synced like any of a person's rows, so a fast started on the
// phone can be ended on the computer. Goals gain a "fasting" kind (fasts that reached their length, hours fasted).
const ME = "NULLIF(current_setting('app.user_id', true), '')::uuid";

export default /* sql */ `
CREATE TABLE fasts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  -- null while the fast runs
  ended_at timestamptz,
  -- the length aimed for, in hours (16 for 16:8)
  target_h numeric NOT NULL CHECK (target_h > 0 AND target_h <= 72),
  -- which window it was (packages/shared/src/fasting.ts FAST_PLANS), or 'custom'
  plan text NOT NULL DEFAULT 'custom',
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX fasts_started ON fasts (user_id, started_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON fasts TO motus_app;
ALTER TABLE fasts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON fasts TO motus_app USING (user_id = ${ME}) WITH CHECK (user_id = ${ME});
CREATE TRIGGER sync_log AFTER INSERT OR UPDATE OR DELETE ON fasts FOR EACH ROW EXECUTE FUNCTION motus_log_change('id');
ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_scope_check;
ALTER TABLE goals ADD CONSTRAINT goals_scope_check CHECK (scope IN ('general','routine','exercise','muscle','activity','body','fasting'));
`;
