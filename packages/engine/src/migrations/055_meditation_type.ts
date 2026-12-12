// Meditation joins the built-in activity types (M-302). New accounts get it from DEFAULT_TYPES (modules/activities.ts);
// this gives it to every account that already has its types, unless it has a type called that already (one it added).
// Made where the account lives (the server, or a desktop app's own account) and logged for sync, so a device's copy
// gets it with its next pull, like any change. A device's copy (app_meta 'replica', sync/replica.ts) doesn't make it
// itself: a deletion that reached it before would be undone (the server updated first, the person deleted Meditation,
// the phone updated later), and editing that row on the phone would then send it back to the server.
// The id comes from the account's (as 016), so the row is the same whichever copy holds it.
export default /* sql */ `
INSERT INTO activity_types (id, user_id, slug, name, icon, has_distance, has_gps, has_steps)
  SELECT md5(u.user_id::text || ':meditation')::uuid, u.user_id, 'meditation', 'Meditation', 'meditation', false, false, false
  FROM (SELECT DISTINCT user_id FROM activity_types) u
  WHERE NOT EXISTS (SELECT 1 FROM app_meta WHERE key = 'replica')
  ON CONFLICT DO NOTHING;
`;
