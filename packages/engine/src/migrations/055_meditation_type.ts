// Meditation joins the built-in activity types (M-302). New accounts get it from DEFAULT_TYPES (modules/activities.ts);
// this gives it to every account that already has its types, unless it has a type called that already (one it added).
// The id comes from the account's, so every copy that runs this (the server, each app's own) makes the same row and
// their syncs never hold two Meditations. Not logged for sync, as 039: every copy runs it on its own rows.
export default /* sql */ `
SELECT set_config('motus.sync_apply', '1', true);
INSERT INTO activity_types (id, user_id, slug, name, icon, has_distance, has_gps, has_steps)
  SELECT md5(u.user_id::text || ':meditation')::uuid, u.user_id, 'meditation', 'Meditation', 'meditation', false, false, false
  FROM (SELECT DISTINCT user_id FROM activity_types) u
  ON CONFLICT DO NOTHING;
SELECT set_config('motus.sync_apply', '', true);
`;
