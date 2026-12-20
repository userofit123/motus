// Fasting (optional feature "fasting", M-301): start a fast against a window (16:8, OMAD, hours of your own), end it,
// fix its times afterwards, or delete it. One fast runs at a time. A fast is nutrition, not training: nothing here
// touches workouts, activities or the training and activity scores.
import { FAST_PLANS, CUSTOM_FAST, FAST_MIN_H, FAST_MAX_H, FAST_AUTO_LOGGED, FAST_PHASES, movedDay } from "@motus/shared";
import type { Router } from "../router";
import type { Sql } from "../db";
import { camel, id, oneOf, numOrNull, intOrNull, isoTime, tzOf } from "../util";
import { getSettings } from "./settings";
import { HEALTH_SOURCE } from "./health";
import { uuidv7 } from "../ids";
import { bad, notFound } from "../errors";

const PLAN_IDS = [...FAST_PLANS.map((p) => p.id), CUSTOM_FAST];
// a start or end a little ahead of this clock is a device whose clock runs fast, not a fast set in the future
const SKEW_MS = 5 * 60_000;

/** A preset's own hours; a custom fast's from what was sent, to the hundredth (36 s): a scheduled fast postponed to keep
 *  its end lasts the minutes left to it (M-321), which tenths would move by up to 3 minutes. */
function planHours(plan: string, h: unknown): number {
  const p = FAST_PLANS.find((x) => x.id === plan);
  if (p) return p.hours;
  const n = numOrNull(h, FAST_MIN_H, FAST_MAX_H);
  if (n == null) throw bad(`Pick a length from ${FAST_MIN_H} to ${FAST_MAX_H} hours`);
  return Math.round(n * 100) / 100;
}
const notAhead = (t: string, what: string) => { if (new Date(t).getTime() > Date.now() + SKEW_MS) throw bad(`The ${what} can't be in the future`); return t; };
const one = async (q: Sql, fid: string) => {
  const r = (await q.query("SELECT * FROM fasts WHERE id = $1", [fid])).rows[0];
  if (!r) throw notFound("Fast not found");
  return camel(r);
};

// the index that keeps one fast running (migration 057) refuses a second start that passed the check at the same time
const oneRunning = (why: string) => (e: unknown): never => { if (String((e as Error)?.message).includes("fasts_one_running")) throw bad(why); throw e; };
// a scheduled fast another device or tab logged first (the same id, or migration 060's index): nothing to add
const loggedOnce = (e: unknown): never => { if (/fasts_pkey|fasts_auto_once/.test(String((e as Error)?.message))) throw bad(FAST_AUTO_LOGGED); throw e; };

// two fasts never overlap (a running one reaches to infinity)
async function noOverlap(q: Sql, fid: string, start: string, end: string | null) {
  if ((await q.query("SELECT 1 FROM fasts WHERE id <> $1 AND started_at < coalesce($3::timestamptz,'infinity') AND coalesce(ended_at,'infinity') > $2 LIMIT 1", [fid, start, end])).rows.length) throw bad("This overlaps another fast");
}

export function fastRoutes(r: Router) {
  // newest first: the running one (if any) on top, then the finished ones. `from` and `to` (both, as times): only the
  // fasts that reach into that span, however old (a day on the timeline), so the newest-100 limit never hides them.
  r.get("/fasts", async ({ q }, _p, _b, qs) => {
    const span = qs.from && qs.to ? [isoTime(qs.from), isoTime(qs.to)] : null;
    const limit = Math.min(span ? 5000 : 500, Math.max(1, Number(qs.limit) || 100));
    return (await q.query(`SELECT * FROM fasts ${span ? "WHERE started_at < $3 AND coalesce(ended_at,'infinity') > $2" : ""} ORDER BY (ended_at IS NULL) DESC, started_at DESC LIMIT $1`,
      [limit, ...(span ?? [])])).rows.map((x: any) => camel(x));
  });
  // The heart rate in each phase over the fasts that ended in a period (Stats → Fasting; from and to, else all time), in
  // one query: the band's 5-minute series (hr_days) cut to each fast's time, each reading put in the phase the fast was
  // in then (a phase runs from its start to the next one's, as the fast's own page counts it), 0 bpm left out. Per
  // phase: the average, lowest and highest reading, how many readings and from how many fasts; all: the same over every
  // phase (fasts: how many of the period's fasts had any).
  r.get("/fasts/phase-heart", async ({ q }, _p, _b, qs) => {
    const from = qs.from ? isoTime(qs.from) : new Date(0).toISOString(), to = qs.to ? isoTime(qs.to) : new Date(Date.now() + 86400000).toISOString();
    const starts = FAST_PHASES.slice(1).map((p) => p.fromH * 3600);
    const rows = (await q.query(
      `WITH f AS (SELECT id, started_at, ended_at, extract(epoch FROM started_at) AS a, extract(epoch FROM ended_at) AS b
         FROM fasts WHERE ended_at IS NOT NULL AND ended_at >= $1 AND ended_at < $2),
       s AS (SELECT f.id, (e->>1)::numeric AS v, (SELECT count(*) FROM unnest($3::float8[]) x WHERE x <= (e->>0)::float8 - f.a) AS ph
         FROM f JOIN hr_days h ON h.date BETWEEN (f.started_at - interval '1 day')::date AND (f.ended_at + interval '1 day')::date
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(h.hr) = 'array' THEN h.hr ELSE '[]'::jsonb END) e
         WHERE (e->>0)::float8 >= f.a AND (e->>0)::float8 < f.b AND (e->>1)::float8 > 0)
       SELECT ph, round(avg(v))::int AS avg, round(min(v))::int AS min, round(max(v))::int AS max, count(*)::int AS n, count(DISTINCT id)::int AS fasts
       FROM s GROUP BY GROUPING SETS ((ph), ())`, [from, to, starts])).rows as { ph: unknown; avg: number; min: number; max: number; n: number; fasts: number }[];
    const at = (ph: number | null) => { const x = rows.find((r) => (r.ph == null ? null : Number(r.ph)) === ph); return x?.n ? { avg: x.avg, min: x.min, max: x.max, n: x.n, fasts: x.fasts } : null; };
    return { all: at(null), phases: FAST_PHASES.map((p, i) => ({ id: p.id, ...(at(i) ?? { avg: null, min: null, max: null, n: 0, fasts: 0 }) })) };
  });
  // one fast (an old one the list's newest 100 no longer holds) and when the next one started, for the eating window
  r.get("/fasts/:id", async ({ q }, p) => {
    const f = await one(q, id(p.id));
    const nx = f.endedAt ? (await q.query("SELECT started_at FROM fasts WHERE started_at >= $1 ORDER BY started_at LIMIT 1", [f.endedAt])).rows[0] : null;
    return { ...f, nextStartedAt: nx ? new Date(nx.started_at).toISOString() : null };
  });
  // The band's data over one fast (its page), read from what is already saved; nothing new is stored. The heart rate:
  // the 5-minute series each day keeps (hr_days), cut to the fast's time (a fast over midnight takes from both days).
  // The nights inside it: a night of sleep that overlaps the fast, with that morning's resting heart rate and HRV; a
  // day with those and no night's detail counts when its morning (6:00 on the device's clock, tz) is inside the fast.
  // A running fast is read up to now (until).
  r.get("/fasts/:id/health", async (ctx, p, _b, qs) => {
    const f = await one(ctx.q, id(p.id));
    const a = new Date(f.startedAt).getTime(), b = f.endedAt ? new Date(f.endedAt).getTime() : ctx.now().getTime();
    const tz = tzOf(qs), DAY = 86400000, day = (ms: number) => new Date(ms - tz * 60000).toISOString().slice(0, 10);
    // a day either side: the series' times decide what is inside, so a day filed on another clock still gives its part
    const from = day(a - DAY), to = day(b + DAY);
    const hr = (await ctx.q.query("SELECT hr FROM hr_days WHERE date >= $1::date AND date <= $2::date", [from, to])).rows
      .flatMap((d: any) => ((typeof d.hr === "string" ? JSON.parse(d.hr) : d.hr) ?? []) as [number, number][])
      .filter(([t]) => t * 1000 >= a && t * 1000 < b).sort((x, y) => x[0] - y[0]);
    // a night shows while its day's sleep is there (as /health/sleep); time asleep is the person's own when they changed it
    const slept = new Map((await ctx.q.query(
      `SELECT to_char(n.date, 'YYYY-MM-DD') AS date, n.start_at, n.end_at, n.asleep_min, d.value AS sleep_h, d.source
       FROM sleep_nights n JOIN daily_logs d ON d.user_id = n.user_id AND d.date = n.date AND d.kind = 'sleep_h'
       WHERE n.start_at < $2 AND n.end_at > $1`, [new Date(a).toISOString(), new Date(b).toISOString()])).rows
      .map((x: any) => [x.date as string, { startAt: new Date(x.start_at).toISOString(), endAt: new Date(x.end_at).toISOString(),
        asleepMin: x.source !== HEALTH_SOURCE && Number(x.sleep_h) ? Math.round(Number(x.sleep_h) * 60) : (x.asleep_min as number) }] as const));
    const vals = (await ctx.q.query("SELECT to_char(date, 'YYYY-MM-DD') AS date, kind, value FROM daily_logs WHERE kind IN ('resting_hr', 'hrv') AND date >= $1::date AND date <= $2::date",
      [from, to])).rows as { date: string; kind: string; value: unknown }[];
    const morning = (d: string) => Date.parse(`${d}T06:00:00Z`) + tz * 60000;
    const dates = [...new Set([...slept.keys(), ...vals.map((v) => v.date).filter((d) => !slept.has(d) && morning(d) >= a && morning(d) < b)])].sort();
    const val = (d: string, k: string) => { const v = vals.find((x) => x.date === d && x.kind === k); return v ? Number(v.value) : null; };
    return {
      until: new Date(b).toISOString(), hr,
      nights: dates.map((d) => ({ date: d, sleep: slept.get(d) ?? null, restingHr: val(d, "resting_hr"), hrv: val(d, "hrv") })),
    };
  });
  r.post("/fasts", async (ctx, _p, b, qs) => {
    const RUNNING = "A fast is already running. End it first.";
    const auto = b.auto === true, started = notAhead(isoTime(b.startedAt, new Date().toISOString()), "start");
    // a fast the schedule logs by itself (auto) has the same id on every device and copy: made from the person and its
    // scheduled start, so the copies meet as one row when they sync. A day skipped (on any device) logs nothing: the
    // skip may have come in after this device worked out its step. Its day is the start's on the device's clock (tz), or
    // for a fast postponed to that start (M-321) the day it was scheduled on.
    const fid = auto ? String((await ctx.q.query("SELECT md5($1 || ':fast-auto:' || $2)::uuid::text AS id", [ctx.userId, new Date(started).toISOString()])).rows[0].id) : uuidv7();
    if (auto) {
      if ((await ctx.q.query("SELECT 1 FROM fasts WHERE id = $1", [fid])).rows.length) throw bad(FAST_AUTO_LOGGED);
      const sc = (await getSettings(ctx.q, ctx.userId)).fastSchedule;
      const day = movedDay(sc, Date.parse(started)) ?? new Date(Date.parse(started) - tzOf(qs) * 60000).toISOString().slice(0, 10);
      if (sc.skip.includes(day)) throw bad("You skipped this scheduled fast");
    }
    if ((await ctx.q.query("SELECT 1 FROM fasts WHERE ended_at IS NULL LIMIT 1")).rows.length) throw bad(RUNNING);
    const plan = oneOf(b.plan, PLAN_IDS, CUSTOM_FAST);
    // a whole fast at once: the schedule logging a window the app was closed through (start and end both past)
    const ended = b.endedAt ? notAhead(isoTime(b.endedAt), "end") : null;
    if (ended && ended < started) throw bad("A fast can't end before it starts");
    await noOverlap(ctx.q, fid, started, ended);
    await ctx.q.query("INSERT INTO fasts (id, user_id, started_at, ended_at, target_h, plan, auto) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [fid, ctx.userId, started, ended, planHours(plan, b.targetH), plan, auto]).catch(oneRunning(RUNNING)).catch(loggedOnce);
    ctx.changed("fast");
    return one(ctx.q, fid);
  });
  // a partial edit: end it (endedAt), fix when it started or ended, change its window, or say how it felt (hunger and
  // energy 1-5, a note; null clears one). A blank note is kept as "": asked and answered (or skipped), see Fast.
  r.put("/fasts/:id", async (ctx, p, b) => {
    const f = await one(ctx.q, id(p.id));
    const rate = (v: unknown, cur: number | null) => {
      if (v === undefined) return cur;
      if (v === null) return null;
      const n = intOrNull(v, 1, 5);
      if (n == null) throw bad("Rate hunger and energy from 1 to 5");
      return n;
    };
    const hunger = rate(b.hunger, f.hunger), energy = rate(b.energy, f.energy);
    if (b.note !== undefined && b.note !== null && typeof b.note !== "string") throw bad("Write the note as text");
    const note = b.note === undefined ? f.note : typeof b.note === "string" ? b.note.trim().slice(0, 1000) : null;
    const plan = b.plan !== undefined ? oneOf(b.plan, PLAN_IDS, CUSTOM_FAST) : f.plan;
    const target = b.plan !== undefined || b.targetH !== undefined ? planHours(plan, b.targetH ?? f.targetH) : f.targetH;
    const started = b.startedAt !== undefined ? notAhead(isoTime(b.startedAt), "start") : new Date(f.startedAt).toISOString();
    const ended = b.endedAt === undefined ? (f.endedAt ? new Date(f.endedAt).toISOString() : null) : b.endedAt === null ? null : notAhead(isoTime(b.endedAt), "end");
    if (ended && ended < started) throw bad("A fast can't end before it starts");
    if (!ended && f.endedAt && (await ctx.q.query("SELECT 1 FROM fasts WHERE ended_at IS NULL AND id <> $1 LIMIT 1", [f.id])).rows.length) throw bad("Another fast is running");
    await noOverlap(ctx.q, f.id, started, ended);
    await ctx.q.query("UPDATE fasts SET started_at = $2, ended_at = $3, target_h = $4, plan = $5, hunger = $6, energy = $7, note = $8 WHERE id = $1", [f.id, started, ended, target, plan, hunger, energy, note]).catch(oneRunning("Another fast is running"));
    ctx.changed("fast");
    return one(ctx.q, f.id);
  });
  r.del("/fasts/:id", async (ctx, p) => {
    if (!(await ctx.q.query("DELETE FROM fasts WHERE id = $1 RETURNING id", [id(p.id)])).rows.length) throw notFound("Fast not found");
    ctx.changed("fast");
    return { ok: true };
  });
}
