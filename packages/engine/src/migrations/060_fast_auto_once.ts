// A scheduled fast is logged once (M-301 round 2): the schedule's auto-start runs on every open device and offline copy,
// so two of them could each log the same window. Its id is made from the person and the scheduled start (modules/
// fasts.ts), so copies that sync meet as one row; this index makes a second auto fast at the same start fail instead
// (turned into a quiet "already logged"). A copy that already holds two keeps the one logged first.
export default /* sql */ `
DELETE FROM fasts f USING fasts g
  WHERE f.auto AND g.auto AND f.user_id = g.user_id AND f.started_at = g.started_at AND f.id > g.id;
CREATE UNIQUE INDEX fasts_auto_once ON fasts (user_id, started_at) WHERE auto;
`;
