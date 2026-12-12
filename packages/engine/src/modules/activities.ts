// Activities (walks, runs, rides…), body measurements and the daily log (steps, sleep, water, mood).
import { routeStats, routeCuttable, pausedWithin, daySteps, type ActivityType } from "@motus/shared";
import type { Router, Ctx } from "../router";
import type { Sql } from "../db";
import { camel, id, str, intOrNull, numOrNull, bool, isoTime, dateStr, startOfDay, tzOf, secondsBetween } from "../util";
import { uuidv7 } from "../ids";
import { notFound, bad } from "../errors";
import { lockRecords } from "./healthDerive";
import { linkBandSessions, linkFor, releaseOutside } from "./bandMatch";
import { cutHeartRate } from "./health";

const DEFAULT_TYPES: ActivityType[] = [
  { slug: "walk", name: "Walk", icon: "walk", hasDistance: true, hasGps: true, hasSteps: true },
  { slug: "run", name: "Run", icon: "run", hasDistance: true, hasGps: true, hasSteps: true },
  { slug: "hike", name: "Hike", icon: "hike", hasDistance: true, hasGps: true, hasSteps: true },
  { slug: "cycle", name: "Cycle", icon: "cycle", hasDistance: true, hasGps: true },
  { slug: "swim", name: "Swim", icon: "swim", hasDistance: true, hasGps: false },
  { slug: "yoga", name: "Yoga", icon: "yoga", hasDistance: false, hasGps: false },
  { slug: "stretching", name: "Stretching", icon: "stretch", hasDistance: false, hasGps: false },
  { slug: "meditation", name: "Meditation", icon: "meditation", hasDistance: false, hasGps: false },
  { slug: "sport", name: "Sport", icon: "sport", hasDistance: false, hasGps: false },
  { slug: "rowing", name: "Rowing", icon: "row", hasDistance: true, hasGps: false },
  { slug: "elliptical", name: "Elliptical", icon: "activity", hasDistance: true, hasGps: false },
  { slug: "other", name: "Other", icon: "activity", hasDistance: false, hasGps: false },
];

/** GPX and TCX: track points, times and altitude. */
export function parseTrack(text: string): { name: string; type: string; route: number[][] } {
  const route: number[][] = [];
  const name = /<name>([^<]*)<\/name>/.exec(text)?.[1]?.trim() ?? "";
  const gpxType = /<type>([^<]*)<\/type>/.exec(text)?.[1]?.toLowerCase() ?? "";
  if (/<gpx[\s>]/i.test(text)) {
    const re = /<trkpt[^>]*?lat="([-\d.]+)"[^>]*?lon="([-\d.]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
    const re2 = /<trkpt[^>]*?lon="([-\d.]+)"[^>]*?lat="([-\d.]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
    let m: RegExpExecArray | null;
    const push = (lat: string, lon: string, inner = "") => {
      const t = /<time>([^<]+)<\/time>/.exec(inner)?.[1];
      const ele = /<ele>([^<]+)<\/ele>/.exec(inner)?.[1];
      route.push([+lat, +lon, t ? Math.round(new Date(t).getTime() / 1000) : 0, ele != null ? +ele : (undefined as any)]);
    };
    while ((m = re.exec(text))) push(m[1]!, m[2]!, m[3]);
    if (!route.length) while ((m = re2.exec(text))) push(m[2]!, m[1]!, m[3]);
  } else if (/<TrainingCenterDatabase/i.test(text)) {
    const re = /<Trackpoint>([\s\S]*?)<\/Trackpoint>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const inner = m[1]!;
      const lat = /<LatitudeDegrees>([^<]+)</.exec(inner)?.[1], lon = /<LongitudeDegrees>([^<]+)</.exec(inner)?.[1];
      const t = /<Time>([^<]+)</.exec(inner)?.[1], alt = /<AltitudeMeters>([^<]+)</.exec(inner)?.[1];
      if (lat && lon) route.push([+lat, +lon, t ? Math.round(new Date(t).getTime() / 1000) : 0, alt != null ? +alt : (undefined as any)]);
    }
  } else throw bad("Not a GPX or TCX file");
  const sport = /Sport="(\w+)"/.exec(text)?.[1]?.toLowerCase() ?? gpxType;
  const type = /run/.test(sport) ? "run" : /bik|cycl/.test(sport) ? "cycle" : /hik/.test(sport) ? "hike" : "walk";
  return { name, type, route };
}

/** A day's steps: value is what counts; logged is the daily log's own count (typed or from the phone, null when none),
 *  walked what the day's activities add up to, so the log box can show what was entered and the walks under it. */
/** worn: false when Health Connect's count came without a band, watch or ring (036) */
/** typed, synced: the day's own two counts (039), either null; chosen: 'synced' when the person chose the synced one */
export interface StepsDay {
  date: string; kind: "steps"; value: number; source: string | null; logged: number | null; walked: number; worn: boolean;
  typed: number | null; synced: number | null; chosen: string | null;
}

/**
 * Steps per calendar day (the app's calendar: tzMin as for goals), newest first. Never the log's count and the walks added
 * together: a day's count is normally the whole day's, walks included, so adding would count those steps twice.
 * - A count typed in (source "manual"; null on old rows, which could only be typed) is the person's final word for the
 *   day: it replaces the walks' steps, lower or higher, so "I did 1,200 today" reads 1,200 everywhere.
 * - Any other daily source (a phone's step counter) may lag behind a walk just recorded, so the larger of it and the
 *   walks counts; the larger is never short of either.
 * - No count logged: the walks' steps are the day's.
 * toDay is exclusive; null runs to the end.
 */
export async function stepsByDay(q: Sql, fromDay: string, toDay: string | null, tzMin: number): Promise<StepsDay[]> {
  const { rows } = await q.query<{ date: string; logged: string | number | null; walked: string | number; source: string | null; worn: boolean | null;
    typed: string | number | null; synced: string | number | null; chosen: string | null }>(
    `SELECT to_char(coalesce(l.date, a.date), 'YYYY-MM-DD') AS date, l.value AS logged, coalesce(a.steps, 0) AS walked, l.source, l.worn, l.typed, l.synced, l.chosen
     FROM (SELECT date, value, source, worn, typed, synced, chosen FROM daily_logs WHERE kind = 'steps' AND date >= $1::date AND ($2::date IS NULL OR date < $2::date)) l
     FULL JOIN (SELECT (started_at AT TIME ZONE 'UTC' - $3::float8 * interval '1 minute')::date AS date, sum(steps) AS steps FROM activities
       WHERE steps > 0 AND started_at >= $4::timestamptz AND ($5::timestamptz IS NULL OR started_at < $5::timestamptz) GROUP BY 1) a ON a.date = l.date
     ORDER BY 1 DESC`, [fromDay, toDay, tzMin, startOfDay(fromDay, tzMin).toISOString(), toDay ? startOfDay(toDay, tzMin).toISOString() : null]);
  return rows.map((r) => {
    const logged = r.logged == null ? null : Number(r.logged), walked = Number(r.walked);
    const typed = logged != null && (r.source == null || r.source === "manual");
    const { value, from } = daySteps(logged, typed, walked);
    return { date: r.date, kind: "steps", value, source: from === "typed" ? "manual" : from === "walks" ? "activities" : r.source, logged, walked, worn: r.worn !== false,
      typed: r.typed == null ? null : Number(r.typed), synced: r.synced == null ? null : Number(r.synced), chosen: r.chosen };
  });
}

/** A new person's activity types: the defaults, made the first time anything asks for them. */
export async function ensureTypes(ctx: Ctx) {
  const n = Number((await ctx.q.query("SELECT count(*) n FROM activity_types")).rows[0].n);
  if (n) return;
  for (const t of DEFAULT_TYPES)
    await ctx.q.query("INSERT INTO activity_types (id, user_id, slug, name, icon, has_distance, has_gps, has_steps) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",
      [uuidv7(), ctx.userId, t.slug, t.name, t.icon, t.hasDistance, t.hasGps, !!t.hasSteps]);
}

export async function saveActivity(ctx: Ctx, b: any, aid = uuidv7(), isNew = true) {
  const route = Array.isArray(b.route) ? b.route.slice(0, 50000).filter((p: any) => Array.isArray(p) && p.length >= 2)
    // a point without an altitude (often from a browser) comes as null: kept as "no altitude", not 0 m, or the climb jumps
    .map((p: any[]) => (p[3] == null ? p.slice(0, 3) : p.slice(0, 4)).map(Number)) : null;
  const rs = route && route.length > 1 ? routeStats(route) : null;
  const startedAt = isoTime(b.startedAt);
  const durationS = intOrNull(b.durationS, 0, 864000) ?? (b.endedAt ? Math.round((new Date(b.endedAt).getTime() - new Date(startedAt).getTime()) / 1000) : 0);
  const vals = [aid, ctx.userId, str(b.type, 40) || "walk", str(b.name, 120), startedAt, b.endedAt ? isoTime(b.endedAt) : new Date(new Date(startedAt).getTime() + durationS * 1000).toISOString(),
    durationS, intOrNull(b.movingS, 0, 864000) ?? rs?.movingS ?? null, numOrNull(b.distanceM, 0, 1e7) ?? rs?.distanceM ?? null, intOrNull(b.steps, 0, 1e7),
    numOrNull(b.elevationM, 0, 1e5) ?? rs?.elevationM ?? null, intOrNull(b.avgHr, 20, 250), intOrNull(b.calories, 0, 1e5), route ? JSON.stringify(route) : null,
    str(b.notes, 10000), str(b.source, 20) || "manual", b.clientId ? str(b.clientId, 80) : null];
  if (isNew) {
    const { rows } = await ctx.q.query(
      `INSERT INTO activities (id, user_id, type, name, started_at, ended_at, duration_s, moving_s, distance_m, steps, elevation_m, avg_hr, calories, route, notes, source, client_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT (user_id, client_id) WHERE client_id IS NOT NULL DO NOTHING RETURNING id`, vals);
    // sent twice (a double tap or a retry): it's already saved, so point at that one
    if (!rows.length && b.clientId) return (await ctx.q.query("SELECT id FROM activities WHERE client_id = $1", [str(b.clientId, 80)])).rows[0]?.id ?? aid;
  } else {
    // a step count changed by hand is the person's from then on: a band's count never replaces it (/health/ranges).
    // The same count sent back (the form saved with steps untouched) leaves where it came from as it was
    const { rows } = await ctx.q.query(
      `UPDATE activities SET type=$3, name=$4, started_at=$5, ended_at=$6, duration_s=$7, moving_s=$8, distance_m=$9, steps=$10, elevation_m=$11, avg_hr=$12, calories=$13,
         route=coalesce($14, route), notes=$15, steps_source = CASE WHEN steps IS DISTINCT FROM $10 THEN 'manual' ELSE steps_source END,
         -- the person changed it (what it is, its time, its numbers): an imported one is theirs from then on, never taken
         -- into a Motus record (bandMatch), also when moved onto a workout's time. Only this path (the person's save) sets
         -- it, never the import; the form saved untouched leaves it as it was
         edited_at = CASE WHEN type IS DISTINCT FROM $3 OR coalesce(name, '') IS DISTINCT FROM coalesce($4, '') OR coalesce(notes, '') IS DISTINCT FROM coalesce($15, '')
           OR ($14::jsonb IS NOT NULL AND route IS DISTINCT FROM $14::jsonb) OR started_at IS DISTINCT FROM $5::timestamptz OR ended_at IS DISTINCT FROM $6::timestamptz
           OR duration_s IS DISTINCT FROM $7::int OR moving_s IS DISTINCT FROM $8::int OR distance_m IS DISTINCT FROM $9::numeric OR steps IS DISTINCT FROM $10::int
           OR elevation_m IS DISTINCT FROM $11::numeric OR avg_hr IS DISTINCT FROM $12::int OR calories IS DISTINCT FROM $13::int THEN now() ELSE edited_at END
       WHERE id=$1 AND user_id=$2 RETURNING id`, vals.slice(0, 15));
    if (!rows.length) throw notFound("Activity not found");
  }
  return aid;
}

export function activityRoutes(r: Router) {
  r.get("/activity-types", async (ctx) => {
    await ensureTypes(ctx);
    // has_steps is unset on a type written by an app from before it existed (sync or an older backup): decide by slug
    return (await ctx.q.query(`SELECT id, slug, name, icon, has_distance, has_gps, coalesce(has_steps, slug IN ('walk', 'run', 'hike')) AS has_steps
      FROM activity_types ORDER BY slug = 'other', name`)).rows.map((x: any) => camel(x));
  });
  r.post("/activity-types", async (ctx, _p, b) => {
    await ensureTypes(ctx);
    const name = str(b.name, 40).trim();
    if (!name) throw bad("Give it a name");
    let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uuidv7().slice(0, 8);
    if (slug === "workout") slug = "workout-activity"; // "workout" means gym workouts in goals
    if ((await ctx.q.query("SELECT 1 FROM activity_types WHERE slug = $1", [slug])).rows.length) throw bad(`You already have ${name}`);
    await ctx.q.query("INSERT INTO activity_types (id, user_id, slug, name, icon, has_distance, has_gps, has_steps) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [uuidv7(), ctx.userId, slug, name, str(b.icon, 20) || "activity", bool(b.hasDistance, true), bool(b.hasGps), bool(b.hasSteps)]);
    ctx.changed("activity");
    return { slug };
  });
  // renaming keeps the slug, so activities already logged as this type stay with it
  r.put("/activity-types/:slug", async (ctx, p, b) => {
    const name = b.name != null ? str(b.name, 40).trim() : null;
    if (name === "") throw bad("Give it a name");
    const { rows } = await ctx.q.query(`UPDATE activity_types SET name = coalesce($2, name), icon = coalesce($3, icon), has_distance = coalesce($4, has_distance), has_gps = coalesce($5, has_gps),
      has_steps = coalesce($6, has_steps) WHERE slug = $1 RETURNING slug`, [p.slug, name, b.icon ? str(b.icon, 20) : null, b.hasDistance == null ? null : bool(b.hasDistance), b.hasGps == null ? null : bool(b.hasGps),
      b.hasSteps == null ? null : bool(b.hasSteps)]);
    if (!rows.length) throw notFound("Activity type not found");
    ctx.changed("activity");
    return { ok: true };
  });
  r.del("/activity-types/:slug", async (ctx, p) => {
    await ctx.q.query("DELETE FROM activity_types WHERE slug = $1", [p.slug]);
    ctx.changed("activity");
    return { ok: true };
  });

  r.get("/activities", async ({ q }, _p, _b, qs) => {
    const conds: string[] = [], params: unknown[] = [];
    if (qs.from) { params.push(qs.from); conds.push(`started_at >= $${params.length}`); }
    if (qs.to) { params.push(qs.to); conds.push(`started_at < $${params.length}`); }
    if (qs.type) { params.push(qs.type); conds.push(`type = $${params.length}`); }
    const { rows } = await q.query(
      `SELECT id, type, name, started_at, ended_at, duration_s, moving_s, distance_m, steps, elevation_m, avg_hr, max_hr, steps_source, calories, notes, source, route IS NOT NULL AS has_route
       FROM activities ${conds.length ? "WHERE " + conds.join(" AND ") : ""} ORDER BY started_at DESC LIMIT ${Math.min(1000, Number(qs.limit) || 200)}`, params);
    return rows.map((x: any) => camel(x));
  });
  r.get("/activities/:id", async ({ q }, p) => {
    const a = (await q.query("SELECT * FROM activities WHERE id = $1", [id(p.id)])).rows[0];
    if (!a) throw notFound("Activity not found");
    const x = camel<any>(a);
    delete x.userId;
    // the app works out the splits itself (routeSplits), in km or miles, from the route it gets here.
    // The whole row: the heart rate series (hr) too, which the list leaves out to stay light
    return x;
  });
  r.post("/activities", async (ctx, _p, b) => {
    const aid = await saveActivity(ctx, b);
    // the band's session of this activity, already brought in from Health Connect: taken into it (bandMatch)
    await linkFor(ctx, "activity", aid);
    ctx.changed("activity");
    return { id: aid };
  });
  r.put("/activities/:id", async (ctx, p, b) => {
    await saveActivity(ctx, b, id(p.id), false);
    // its new time may no longer hold a band session linked to it (let go: its own activity again), or may now hold one
    // brought in as its own activity
    await releaseOutside(ctx, "activity", id(p.id));
    await linkFor(ctx, "activity", id(p.id));
    ctx.changed("activity");
    return { ok: true };
  });
  // Its start and end changed by the person: a recording left running past the real end (forgot to finish), or a typed
  // time that was wrong. Only the total paused is stored, not when, so the pauses stay as long as they were and the
  // duration follows the new span (pausedWithin: pauses that would fill it all go). Route points recorded outside the new
  // times are dropped and the distance, moving time and climb worked out again from the rest; the heart rate kept is cut
  // to the new times (cutHeartRate). The steps are one total, not when they were taken, so they stay as they were (the
  // app's band sync after this brings the band's count for the new times, where the band has one).
  r.put("/activities/:id/times", async (ctx, p, b) => {
    const aid = id(p.id);
    const a = (await ctx.q.query("SELECT started_at, ended_at, duration_s, moving_s, route, hr, avg_hr FROM activities WHERE id = $1", [aid])).rows[0];
    if (!a) throw notFound("Activity not found");
    const startedAt = isoTime(b.startedAt), endedAt = isoTime(b.endedAt);
    const span = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
    if (span <= 0) throw bad("The end has to be after the start");
    if (span > 864000) throw bad("An activity can't be longer than 10 days");
    const oldSpan = a.ended_at ? secondsBetween(a.started_at, a.ended_at) : a.duration_s;
    const durationS = span - pausedWithin(span, Math.max(0, oldSpan - a.duration_s));
    const vals: unknown[] = [aid], sets = ["edited_at = now()"];
    const put = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    put("started_at", startedAt); put("ended_at", endedAt); put("duration_s", durationS);
    let movingS: number | null = a.moving_s == null ? null : Math.min(a.moving_s, durationS);
    const from = Date.parse(startedAt) / 1000, to = Date.parse(endedAt) / 1000;
    // only a route whose points all have their time can be cut to the new times
    const route: number[][] | null = routeCuttable(a.route) ? a.route : null;
    const kept = route?.filter((pt) => pt[2]! >= from && pt[2]! <= to);
    if (route && kept && kept.length < route.length) {
      const rs = kept.length > 1 ? routeStats(kept) : null;
      movingS = rs ? Math.min(rs.movingS, durationS) : null;
      put("route", kept.length > 1 ? JSON.stringify(kept) : null); put("distance_m", rs?.distanceM ?? null); put("elevation_m", rs?.elevationM ?? null);
    }
    const h = cutHeartRate(a, from, to);
    if (h) { put("hr", h.hr ? JSON.stringify(h.hr) : null); put("max_hr", h.max); put("avg_hr", h.avg); }
    put("moving_s", movingS);
    await ctx.q.query(`UPDATE activities SET ${sets.join(", ")} WHERE id = $1`, vals);
    // its new time may no longer hold a band session linked to it, or may now hold one (as a full save does)
    await releaseOutside(ctx, "activity", aid);
    await linkFor(ctx, "activity", aid);
    ctx.changed("activity");
    return { ok: true };
  });
  r.del("/activities/:id", async (ctx, p) => {
    // an imported one marks its import deleted, which takes the records lock (034, 041): taken first, before the row
    // (lockRecords: every path takes it before row locks)
    await lockRecords(ctx.q, ctx.userId);
    await ctx.q.query("DELETE FROM activities WHERE id = $1", [id(p.id)]);
    ctx.changed("activity");
    return { ok: true };
  });
  // a GPX or TCX file's text
  r.post("/activities/import", async (ctx, _p, b) => {
    const files: { name?: string; text: string }[] = Array.isArray(b.files) ? b.files : [{ text: b.text }];
    const ids: string[] = [];
    for (const f of files.slice(0, 200)) {
      if (typeof f.text !== "string") continue;
      const t = parseTrack(f.text);
      if (t.route.length < 2) continue;
      const start = t.route[0]![2] ? new Date(t.route[0]![2]! * 1000).toISOString() : ctx.now().toISOString();
      const end = t.route.at(-1)![2] ? new Date(t.route.at(-1)![2]! * 1000).toISOString() : start;
      ids.push(await saveActivity(ctx, { type: b.type || t.type, name: t.name || f.name?.replace(/\.(gpx|tcx)$/i, "") || "", startedAt: start, endedAt: end, route: t.route, source: "import", clientId: `import:${start}` }));
      // the band's session of the same walk or run, already brought in from Health Connect: taken into it (bandMatch)
      if (end > start) await linkBandSessions(ctx, start, end);
    }
    ctx.changed("activity");
    return { ids, count: ids.length };
  });

  // body
  r.get("/body", async ({ q }, _p, _b, qs) => {
    const { rows } = await q.query(`SELECT id, kind, value, measured_at, note FROM body_metrics ${qs.kind ? "WHERE kind = $1" : ""} ORDER BY measured_at DESC LIMIT 2000`, qs.kind ? [qs.kind] : []);
    return rows.map((x: any) => camel(x));
  });
  // one entry, or { entries: [...] } for a whole tape session saved together (all or nothing)
  r.post("/body", async (ctx, _p, b) => {
    const list = Array.isArray(b.entries) ? b.entries.slice(0, 100) : [b];
    if (!list.length) throw bad("Enter a value");
    const ids: string[] = [];
    for (const e of list) {
      const v = numOrNull(e?.value, 0, 10000);
      if (v == null) throw bad("Enter a value");
      const bid = uuidv7();
      await ctx.q.query("INSERT INTO body_metrics (id, user_id, kind, value, measured_at, note) VALUES ($1,$2,$3,$4,$5,$6)",
        [bid, ctx.userId, str(e.kind, 40) || "weight", v, isoTime(e.measuredAt ?? b.measuredAt, ctx.now().toISOString()), str(e.note, e.kind === "photo" ? 4_000_000 : 500)]); // a photo's note is its picture
      ids.push(bid);
    }
    ctx.changed("body");
    return Array.isArray(b.entries) ? { ids } : { id: ids[0] };
  });
  r.del("/body/:id", async (ctx, p) => {
    await lockRecords(ctx.q, ctx.userId); // as deleting an activity
    await ctx.q.query("DELETE FROM body_metrics WHERE id = $1", [id(p.id)]);
    ctx.changed("body");
    return { ok: true };
  });

  // daily log: steps, sleep (h), water (ml), mood (1-5); from a band also resting_hr (bpm), spo2 (%) and hrv (ms)
  // steps: a typed count, else the day's recorded activities (stepsByDay); tz: the app's calendar, as for goals
  // Each day's row has both of its values (039): typed and synced, and chosen ('synced' when the person chose the synced
  // one); value is the one the day uses.
  r.get("/daily", async ({ q }, _p, _b, qs) => {
    const from = dateStr(qs.from) ?? "1970-01-01";
    const { rows } = await q.query<{ date: string | Date; kind: string; value: number | string; source: string | null; worn: boolean }>(
      `SELECT date, kind, value, source, worn, typed, synced, chosen FROM daily_logs WHERE date >= $1::date AND kind <> 'steps' ORDER BY date DESC`, [from]);
    // band: Health Connect brought this day's value in (an import log entry not deleted)
    const banded = new Set((await q.query<{ k: string }>(
      `SELECT ${IMPORT_DAILY} || ':' || to_char(h.date, 'YYYY-MM-DD') AS k FROM health_imports h WHERE h.deleted_at IS NULL AND h.date >= $1::date`, [from])).rows.map((x) => x.k));
    const num = (v: unknown) => (v == null ? null : Number(v));
    const all: { date: string | Date; kind: string; typed?: unknown; synced?: unknown; chosen?: string | null }[] = [...rows, ...(await stepsByDay(q, from, null, tzOf(qs)))];
    return all.map((x) => {
      const synced = num(x.synced);
      // waiting: the synced value was chosen on a day whose synced value isn't known (typed over before 039 kept both),
      // so the day keeps its typed value until the band's next read of the day brings the synced one
      return { ...x, typed: num(x.typed), synced, chosen: x.chosen ?? null, band: banded.has(`${x.kind}:${ymdOf(x.date)}`), waiting: x.chosen === "synced" && synced == null };
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  });
  // { date, kind, value }: a typed value (null clears the value the day shows); { date, kind, use: 'typed' | 'synced' }
  // chooses which of the day's values it uses (band: true, from before, is use: 'synced')
  r.put("/daily", async (ctx, _p, b) => {
    const entries = Array.isArray(b.entries) ? b.entries : [b];
    // only answered for a choice of the synced value: false while the day waits for it (its value isn't known yet)
    let restored: boolean | undefined;
    // a value cleared marks its import deleted, which takes the records lock (034, 041): taken first, before any row of
    // the request (lockRecords: every path takes it before row locks)
    // the same reading of an entry as the loop below, so no entry that clears a value can skip the lock
    type Entry = { value?: unknown; use?: unknown; band?: unknown } | null | undefined;
    const useOf = (e: Entry): "synced" | "typed" | null => e?.band === true ? "synced" : e?.use === "synced" || e?.use === "typed" ? e.use : null;
    if (entries.slice(0, 1000).some((e: Entry) => e?.value == null && useOf(e) == null)) await lockRecords(ctx.q, ctx.userId);
    for (const e of entries.slice(0, 1000)) {
      const d = dateStr(e.date), k = str(e.kind, 20);
      if (!d || !k) continue;
      const use = useOf(e);
      if (use) { const ok = await chooseDaily(ctx, d, k, use); if (use === "synced") restored = ok && restored !== false; continue; }
      if (e.value == null) await clearDaily(ctx, d, k);
      else if (e.source === "health_connect") await ctx.q.query(
        `INSERT INTO daily_logs (user_id, date, kind, value, source, synced) VALUES ($1,$2,$3,$4,'health_connect',$4) ON CONFLICT (user_id, date, kind) DO UPDATE SET synced = $4`,
        [ctx.userId, d, k, numOrNull(e.value, 0, 1e7)]);
      else await setTyped(ctx, d, k, numOrNull(e.value, 0, 1e7)!, str(e.source, 20) || "manual");
    }
    // the daily log is not a body measurement: it touches activity, stats, goals and home, not the body log
    ctx.changed("activity");
    return restored === undefined ? { ok: true } : { ok: true, restored };
  });
}

/** The daily log's kind for an import log entry's kind, in SQL (h: health_imports); as DAILY_KIND in health.ts. */
const IMPORT_DAILY = "CASE h.kind WHEN 'sleep' THEN 'sleep_h' WHEN 'water' THEN 'water_ml' WHEN 'distance' THEN 'distance_m' ELSE h.kind END";
const ymdOf = (d: string | Date) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : String(d).slice(0, 10));

/** A typed value for a day: the day uses it from now on (typing makes it the chosen one); the synced value stays stored. */
export async function setTyped(ctx: Ctx, d: string, k: string, v: number, source = "manual") {
  await ctx.q.query(
    `INSERT INTO daily_logs (user_id, date, kind, value, source, typed) VALUES ($1,$2,$3,$4,$5,$4)
     ON CONFLICT (user_id, date, kind) DO UPDATE SET typed = $4, chosen = NULL, source = $5`, [ctx.userId, d, k, v, source]);
}

/**
 * Which of the day's values it uses. The synced one is chosen also while it isn't known (a value typed over the band's
 * before 039 kept both): the day keeps its typed value meanwhile and takes the band's with its next read of that day.
 * True when the day now uses the synced value (or the typed one, for 'typed').
 */
async function chooseDaily(ctx: Ctx, d: string, k: string, use: "typed" | "synced"): Promise<boolean> {
  const r = (await ctx.q.query<{ synced: unknown }>("UPDATE daily_logs SET chosen = $3 WHERE date = $1 AND kind = $2 RETURNING synced", [d, k, use === "synced" ? "synced" : null])).rows[0];
  return use === "typed" ? !!r : r?.synced != null;
}

/** The import log's key for a day's number of this kind (as KEY in 031). */
const importKey = (k: string, d: string) => `${k === "sleep_h" ? "sleep" : k === "distance_m" ? "distance" : k === "water_ml" ? "water" : k}:${d}`;
const importKind = (k: string) => importKey(k, "").slice(0, -1);

/**
 * Clears the value the day shows. A typed one goes and the synced one (if any) takes over; the synced one is removed as
 * deleting it from Imported data does (its import marked deleted, so the next read doesn't bring it back), and the typed
 * one (if any) takes over. A day with nothing left goes.
 */
async function clearDaily(ctx: Ctx, d: string, k: string) {
  const r = (await ctx.q.query<{ source: string; typed: unknown; synced: unknown }>("SELECT source, typed, synced FROM daily_logs WHERE date = $1 AND kind = $2", [d, k])).rows[0];
  if (!r) return;
  if (r.source !== "health_connect") {
    if (r.synced == null) await ctx.q.query("DELETE FROM daily_logs WHERE date = $1 AND kind = $2", [d, k]);
    else await ctx.q.query("UPDATE daily_logs SET typed = NULL, chosen = NULL WHERE date = $1 AND kind = $2", [d, k]);
    return;
  }
  // a row deleted with the band's value in use marks its import deleted itself (034)
  if (r.typed == null) { await ctx.q.query("DELETE FROM daily_logs WHERE date = $1 AND kind = $2", [d, k]); return; }
  // marking the import deleted takes the synced value out (039's motus_health_deleted_clear)
  await ctx.q.query(
    `INSERT INTO health_imports (user_id, key, kind, date, deleted_at) VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (user_id, key) DO UPDATE SET deleted_at = now() WHERE health_imports.deleted_at IS NULL`, [ctx.userId, importKey(k, d), importKind(k), d]);
}
