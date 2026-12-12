// A scheduled fast is logged once (M-301 round 2): the schedule's auto-start runs on every open device and offline copy,
// so two of them could each log the same window. Its id is made from the person and the scheduled start (modules/
// fasts.ts), so copies that sync meet as one row; this index makes a second auto fast at the same start fail instead
// (turned into a quiet "already logged"). A copy that already holds two keeps the one that says how it felt (hunger,
// energy or a note), else the one with the lowest id.
export default /* sql */ `
DELETE FROM fasts WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY user_id, started_at
      ORDER BY (hunger IS NOT NULL OR energy IS NOT NULL OR note IS NOT NULL) DESC, id) AS n
    FROM fasts WHERE auto) x
  WHERE n > 1);
CREATE UNIQUE INDEX fasts_auto_once ON fasts (user_id, started_at) WHERE auto;
`;
