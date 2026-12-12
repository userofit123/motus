// One fast runs at a time (M-301). The start's own check reads before it writes, so two starts at once (a double tap,
// or the phone and the computer together) could both pass it; this index makes the second one fail instead
// (modules/fasts.ts turns that into the usual "already running" answer). A copy that already holds two running fasts
// ends each older one when the next one started, so no time is lost and none overlap.
export default /* sql */ `
UPDATE fasts f SET ended_at = n.next_start
  FROM (SELECT id, lead(started_at) OVER (PARTITION BY user_id ORDER BY started_at, id) AS next_start FROM fasts WHERE ended_at IS NULL) n
  WHERE f.id = n.id AND n.next_start IS NOT NULL;
CREATE UNIQUE INDEX fasts_one_running ON fasts (user_id) WHERE ended_at IS NULL;
`;
