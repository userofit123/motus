// Runs the numbered schema changes once each, in order, recording them in schema_migrations.
import type { Db } from "./db";
import m001 from "./migrations/001_init";
import m002 from "./migrations/002_isolation";
import m003 from "./migrations/003_programs";
import m004 from "./migrations/004_sync";
import m005 from "./migrations/005_rest_by_kind";
import m006 from "./migrations/006_log_index";
import m007 from "./migrations/007_goal_days";
import m008 from "./migrations/008_activity_steps";
import m009 from "./migrations/009_activity_steps_nullable";
import m010 from "./migrations/010_weekly_target_scope";
import m011 from "./migrations/011_workouts_routine_index";
import m012 from "./migrations/012_schedule_monthly";
import m013 from "./migrations/013_set_rep_range";
import m014 from "./migrations/014_reminder_body_plain";
import m015 from "./migrations/015_routine_now";
import m016 from "./migrations/016_history_now";
import m017 from "./migrations/017_set_start";
import m018 from "./migrations/018_set_start_reps";
import m019 from "./migrations/019_exercise_sides";
import m020 from "./migrations/020_routine_set_sides";
import m021 from "./migrations/021_routine_set_side_check";
import m022 from "./migrations/022_progression_rep_range";
import m023 from "./migrations/023_exercise_timed";
import m024 from "./migrations/024_exercise_tracking";
import m025 from "./migrations/025_reminder_deferred";
import m026 from "./migrations/026_unpin_seeded_goals";
import m027 from "./migrations/027_health_imports";
import m028 from "./migrations/028_band_heart_rate";
import m029 from "./migrations/029_sleep_nights";
import m030 from "./migrations/030_hr_days";
import m031 from "./migrations/031_health_deletions_stick";
import m032 from "./migrations/032_own_references";
import m033 from "./migrations/033_goal_names_only";
import m034 from "./migrations/034_health_deletions_marked";
import m035 from "./migrations/035_foreign_rows";
import m036 from "./migrations/036_daily_worn";
import m037 from "./migrations/037_activity_band_fields";
import m038 from "./migrations/038_daily_device";
import m039, { TYPED_AT } from "./migrations/039_daily_both_values";
import m040 from "./migrations/040_health_records";
import m041 from "./migrations/041_health_records_lock";
import m042 from "./migrations/042_health_record_reads";
import m043 from "./migrations/043_health_record_reads_zone";
import m044 from "./migrations/044_health_records_apps";
import m045 from "./migrations/045_health_records_more";
import m046 from "./migrations/046_health_imports_linked";
import m047 from "./migrations/047_band_links_release";
import m048 from "./migrations/048_band_link_pass";
import m049 from "./migrations/049_sync_resets";
import m050 from "./migrations/050_foreign_ids";
import m051 from "./migrations/051_program_no_start";
import m052 from "./migrations/052_program_counts_from";
import m053 from "./migrations/053_program_goal";
import m054 from "./migrations/054_exercise_force_fixes";
import m055 from "./migrations/055_meditation_type";
import m056 from "./migrations/056_fasts";
import m057 from "./migrations/057_fasts_one_running";
import m058 from "./migrations/058_fast_auto";
import m059 from "./migrations/059_fast_feel";
import m060 from "./migrations/060_fast_auto_once";
import m061 from "./migrations/061_calendar_feed";

const MIGRATIONS: [string, string][] = [
  ["001_init", m001],
  ["002_isolation", m002],
  ["003_programs", m003],
  ["004_sync", m004],
  ["005_rest_by_kind", m005],
  ["006_log_index", m006],
  ["007_goal_days", m007],
  ["008_activity_steps", m008],
  ["009_activity_steps_nullable", m009],
  ["010_weekly_target_scope", m010],
  ["011_workouts_routine_index", m011],
  ["012_schedule_monthly", m012],
  ["013_set_rep_range", m013],
  ["014_reminder_body_plain", m014],
  ["015_routine_now", m015],
  ["016_history_now", m016],
  ["017_set_start", m017],
  ["018_set_start_reps", m018],
  ["019_exercise_sides", m019],
  ["020_routine_set_sides", m020],
  ["021_routine_set_side_check", m021],
  ["022_progression_rep_range", m022],
  ["023_exercise_timed", m023],
  ["024_exercise_tracking", m024],
  ["025_reminder_deferred", m025],
  ["026_unpin_seeded_goals", m026],
  ["027_health_imports", m027],
  ["028_band_heart_rate", m028],
  ["029_sleep_nights", m029],
  ["030_hr_days", m030],
  ["031_health_deletions_stick", m031],
  ["032_own_references", m032],
  ["033_goal_names_only", m033],
  ["034_health_deletions_marked", m034],
  ["035_foreign_rows", m035],
  ["036_daily_worn", m036],
  ["037_activity_band_fields", m037],
  ["038_daily_device", m038],
  ["039_daily_both_values", m039],
  ["040_health_records", m040],
  ["041_health_records_lock", m041],
  ["042_health_record_reads", m042],
  ["043_health_record_reads_zone", m043],
  ["044_health_records_apps", m044],
  ["045_health_records_more", m045],
  ["046_health_imports_linked", m046],
  ["047_band_links_release", m047],
  ["048_band_link_pass", m048],
  ["049_sync_resets", m049],
  ["050_foreign_ids", m050],
  ["051_program_no_start", m051],
  ["052_program_counts_from", m052],
  ["053_program_goal", m053],
  ["054_exercise_force_fixes", m054],
  ["055_meditation_type", m055],
  ["056_fasts", m056],
  ["057_fasts_one_running", m057],
  ["058_fast_auto", m058],
  ["059_fast_feel", m059],
  ["060_fast_auto_once", m060],
  ["061_calendar_feed", m061],
];

/**
 * 039 gained daily_logs.typed_at after a development copy had already run it (it was never released without it): such a
 * copy gets the column and the trigger that stamps it here, once. Nothing to do anywhere else.
 */
async function typedAt(db: Db) {
  const has = (await db.admin.query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'daily_logs' AND column_name = 'typed_at'")).rows.length;
  if (!has) await db.tx((q) => q.exec(TYPED_AT));
}

/** `until`: stop after that one (tests run a migration against rows written in the shape before it). */
export async function migrate(db: Db, until?: string): Promise<string[]> {
  await db.admin.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await db.admin.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const ran: string[] = [];
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) {
      if (name === "039_daily_both_values") await typedAt(db);
      if (name === until) break;
      continue;
    }
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
    });
    ran.push(name);
    if (name === until) break;
  }
  return ran;
}
