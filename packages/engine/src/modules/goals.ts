// Goals: general, per routine, per exercise, per muscle group, per activity and for the body.
// Progress is worked out from the data each time, so editing a past workout moves the goal too.
// Weeks, months and days follow the app's calendar (tz = its getTimezoneOffset(), as for /home and /achievements), not
// the process's: the server runs in UTC and the copy on a device in the person's zone, and both must agree.
import { e1rm, GROUPS, LIFTED_SQL, MUSCLE_SETS_SQL, bodyMeasure, bodyUnit, bodyGoalDirection, goalDaysOf, orderGoals, goalAutoTitle, goalTypes, typesName, GOAL_METRICS, MIN_NIGHT_H, NOT_TRAINING, fastPlanName, duration, type Goal, type GoalProgress, type Settings } from "@motus/shared";
import type { Router, Ctx } from "../router";
import type { Sql } from "../db";
import { camel, id, str, numOrNull, oneOf, dateStr, startOfDay, tzOf, visible } from "../util";
import { uuidv7 } from "../ids";
import { notFound, bad } from "../errors";
import { getSettings } from "./settings";
import { exerciseSessions } from "./library";
import { currentStreak, dayIn, weekIn } from "./achievements";
import { stepsByDay, ensureTypes } from "./activities";

const DAY = 86400000;

interface Window { from: string; to: string; fromDay: string; toDay: string }
/** A daily goal's days as stored: null (every day), "workdays", or the chosen days of the week, as JSON. */
const daysIn = (v: unknown): string | null => v === "workdays" ? JSON.stringify("workdays")
  : Array.isArray(v) && v.length && v.length < 7 ? JSON.stringify([...new Set(v.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()) : null;

// what each goal can measure lives in shared, so the app can read a metric's unit before /goal-metrics has loaded
const METRICS = GOAL_METRICS;

function windowOf(g: Goal, now: Date, s: Settings, tzMin: number, offset = 0): Window {
  const span = (a: string, b: string): Window => ({ from: startOfDay(a, tzMin).toISOString(), to: startOfDay(b, tzMin).toISOString(), fromDay: a, toDay: b });
  const shift = (day: string, days: number) => new Date(new Date(day + "T12:00:00Z").getTime() + days * DAY).toISOString().slice(0, 10);
  if (g.period === "day") {
    // offset 0: the latest of the goal's days up to today; each step back skips the days it doesn't count on
    const on = goalDaysOf(g.days, s), dow = (d: string) => new Date(d + "T12:00:00Z").getUTCDay();
    let day = dayIn(now, tzMin);
    for (let k = 0; k < 7 && !on.includes(dow(day)); k++) day = shift(day, -1);
    for (let n = 0; n < offset; n++) { day = shift(day, -1); for (let k = 0; k < 7 && !on.includes(dow(day)); k++) day = shift(day, -1); }
    return span(day, shift(day, 1));
  }
  if (g.period === "week") {
    const start = shift(weekIn(now, tzMin, s.firstDay), -7 * offset);
    return span(start, shift(start, 7));
  }
  if (g.period === "month") {
    const [y, m] = dayIn(now, tzMin).split("-").map(Number) as [number, number];
    const first = (k: number) => new Date(Date.UTC(y, m - 1 - offset + k, 1)).toISOString().slice(0, 10);
    return span(first(0), first(1));
  }
  // from the day it started to the end of today
  return span(g.startDate, shift(dayIn(now, tzMin), 1));
}

async function valueFor(q: Sql, g: Goal, w: Window, s: Settings, now: Date, tzMin: number): Promise<number> {
  const P = [w.from, w.to];
  // an activity goal's types, null for every one ($3::text[] below)
  const types = goalTypes(g.scopeId).filter((t) => t !== "workout"), anyType = g.scopeId ? types : null;
  const one = async (sql: string, params: unknown[]) => Number((await q.query(sql, params)).rows[0]?.v ?? 0);
  const done = "w.status = 'completed' AND w.started_at >= $1 AND w.started_at < $2";
  switch (g.metric) {
    case "workouts": return one(`SELECT count(*) v FROM workouts w WHERE ${done}`, P);
    case "volume": return one(`SELECT coalesce(sum(${LIFTED_SQL}),0) v FROM workout_sets s JOIN workout_exercises we ON we.id=s.workout_exercise_id JOIN workouts w ON w.id=we.workout_id
      JOIN exercises e ON e.id=we.exercise_id WHERE ${done} AND s.done AND s.kind<>'warmup'`, P);
    // meditation isn't training (NOT_TRAINING), so active minutes and a Training time goal over every activity leave it
    // out; a goal that names it counts it
    case "active_minutes":
      return (await one(`SELECT coalesce(sum(extract(epoch FROM w.ended_at - w.started_at) - w.paused_s),0)/60 v FROM workouts w WHERE ${done}`, P))
        + (await one(`SELECT coalesce(sum(duration_s),0)/60 v FROM activities WHERE started_at >= $1 AND started_at < $2 AND type <> ALL($3::text[])`, [...P, NOT_TRAINING]));
    case "streak_weeks": return currentStreak(q, s, now, tzMin);
    case "routine_count": return one(`SELECT count(*) v FROM workouts w WHERE ${done} AND w.routine_id = $3`, [...P, g.scopeId]);
    case "routine_duration": return one(`SELECT coalesce(min(extract(epoch FROM w.ended_at - w.started_at) - w.paused_s)/60, 0) v FROM workouts w WHERE ${done} AND w.routine_id = $3`, [...P, g.scopeId]);
    case "routine_volume":
      return one(`SELECT coalesce(max(v),0) v FROM (SELECT sum(${LIFTED_SQL}) v FROM workout_sets s JOIN workout_exercises we ON we.id=s.workout_exercise_id JOIN workouts w ON w.id=we.workout_id
        JOIN exercises e ON e.id=we.exercise_id WHERE ${done} AND w.routine_id = $3 AND s.done AND s.kind<>'warmup' GROUP BY w.id) x`, [...P, g.scopeId]);
    case "max_weight": case "e1rm": case "max_reps": case "max_duration": case "exercise_count": {
      const ss = (await exerciseSessions(q, g.scopeId!, 1000)).filter((x) => x.startedAt >= w.from && x.startedAt < w.to);
      if (g.metric === "exercise_count") return ss.length;
      const sets = ss.flatMap((x) => x.sets).filter((x: any) => x.kind !== "warmup");
      if (g.metric === "max_weight") return Math.max(0, ...sets.map((x: any) => x.weightKg ?? 0));
      if (g.metric === "e1rm") return Math.max(0, ...sets.map((x: any) => e1rm(x.weightKg, x.reps) ?? 0));
      if (g.metric === "max_reps") return Math.max(0, ...sets.map((x: any) => x.reps ?? 0));
      return Math.max(0, ...sets.map((x: any) => x.durationS ?? 0));
    }
    case "muscle_sets": case "muscle_sessions": {
      const muscles = GROUPS.find((x) => x.id === g.scopeId)?.muscles ?? [g.scopeId];
      if (g.metric === "muscle_sessions")
        return one(`SELECT count(DISTINCT w.id) v FROM workout_exercises we JOIN workouts w ON w.id=we.workout_id JOIN exercises e ON e.id=we.exercise_id
          WHERE ${done} AND we.status<>'skipped' AND e.primary_muscles && $3::text[]`, [...P, muscles]);
      // each exercise of each workout counted as Stats → Muscles counts it (MUSCLE_SETS_SQL: a left and a right set are 1),
      // then 1 per set where the muscle is a main one of the exercise and 0.5 where it only helps
      return one(`SELECT coalesce(sum(CASE WHEN x.main THEN x.n ELSE x.n * 0.5 END),0) v FROM (
        SELECT e.primary_muscles && $3::text[] AS main, ${MUSCLE_SETS_SQL} AS n FROM workout_sets s JOIN workout_exercises we ON we.id=s.workout_exercise_id
        JOIN workouts w ON w.id=we.workout_id JOIN exercises e ON e.id=we.exercise_id
        WHERE ${done} AND s.done AND s.kind<>'warmup' AND (e.primary_muscles && $3::text[] OR e.secondary_muscles && $3::text[])
        GROUP BY we.id, e.id) x`, [...P, muscles]);
    }
    // only where the type tracks distance, as the app shows it (activityDistance in @motus/shared): a time only type's
    // number left from before its type changed doesn't count
    case "activity_distance": return (await one(`SELECT coalesce(sum(distance_m),0) v FROM activities a WHERE started_at >= $1 AND started_at < $2 AND ($3::text[] IS NULL OR type = ANY($3::text[]))
      AND (a.source = 'health_connect' OR a.route IS NOT NULL OR NOT EXISTS (SELECT 1 FROM activity_types t WHERE t.slug = a.type AND NOT t.has_distance AND NOT t.has_gps))`, [...P, anyType])) / 1000;
    case "sessions": {
      const w = !g.scopeId || goalTypes(g.scopeId).includes("workout") ? await one(`SELECT count(*) v FROM workouts w WHERE ${done}`, P) : 0;
      const a = g.scopeId && !types.length ? 0 : await one(`SELECT count(*) v FROM activities WHERE started_at >= $1 AND started_at < $2 AND ($3::text[] IS NULL AND type <> ALL($4::text[]) OR type = ANY($3::text[]))`, [...P, anyType, NOT_TRAINING]);
      return w + a;
    }
    case "activity_count": return one(`SELECT count(*) v FROM activities WHERE started_at >= $1 AND started_at < $2 AND ($3::text[] IS NULL OR type = ANY($3::text[]))`, [...P, anyType]);
    case "activity_minutes": return (await one(`SELECT coalesce(sum(duration_s),0) v FROM activities WHERE started_at >= $1 AND started_at < $2
      AND ($3::text[] IS NULL AND type <> ALL($4::text[]) OR type = ANY($3::text[]))`, [...P, anyType, NOT_TRAINING])) / 60;
    // steps are kept by calendar day, so they take the window's days rather than its instants; days with none don't count
    case "steps_avg": { const days = await stepsByDay(q, w.fromDay, w.toDay, tzMin); return days.length ? days.reduce((t, d) => t + d.value, 0) / days.length : 0; }
    // sleep is filed under the day woken up on; days without it don't count, as for steps, nor do naps and partial
    // records (under MIN_NIGHT_H), as everywhere sleep is averaged
    case "sleep_h": return one(`SELECT coalesce(avg(value), 0) v FROM daily_logs WHERE kind = 'sleep_h' AND value >= $3 AND date >= $1::date AND date < $2::date`, [w.fromDay, w.toDay, MIN_NIGHT_H]);
    // finished fasts, by the day they ended (a fast over midnight counts on the day it was done)
    case "fasts": return one(`SELECT count(*) v FROM fasts WHERE ended_at >= $1 AND ended_at < $2 AND ended_at - started_at >= target_h * interval '1 hour'`, P);
    case "fasting_h": return one(`SELECT coalesce(sum(extract(epoch FROM ended_at - started_at)), 0) / 3600 v FROM fasts WHERE ended_at >= $1 AND ended_at < $2`, P);
    case "body_weight": return one(`SELECT value v FROM body_metrics WHERE kind='weight' ORDER BY measured_at DESC LIMIT 1`, []);
    case "body_metric": return one(`SELECT value v FROM body_metrics WHERE kind=$1 ORDER BY measured_at DESC LIMIT 1`, [g.scopeId]);
  }
  return 0;
}

/** The body_metrics kind a body goal follows. */
const bodyKind = (g: Pick<Goal, "metric" | "scopeId">) => (g.metric === "body_weight" ? "weight" : g.scopeId ?? "");

async function progressOf(q: Sql, g: Goal, s: Settings, now: Date, tzMin = 0): Promise<GoalProgress> {
  const current = Math.round((await valueFor(q, g, windowOf(g, now, s, tzMin), s, now, tzMin)) * 100) / 100;
  const lower = g.comparator === "<=";
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  let pct: number;
  if (g.scope === "body") {
    // a body goal runs from where you stood when it was set (the last entry before then, else the first after) to the target,
    // both ways: arms 36 → 38 cm at 37 cm is half way, not 97 %
    const set = (g as Goal & { createdAt?: string }).createdAt ?? `${g.startDate}T23:59:59Z`;
    const base = Number((await q.query(
      `SELECT coalesce((SELECT value FROM body_metrics WHERE kind = $1 AND measured_at <= $2 ORDER BY measured_at DESC LIMIT 1),
         (SELECT value FROM body_metrics WHERE kind = $1 ORDER BY measured_at LIMIT 1)) v`, [bodyKind(g), set])).rows[0]?.v ?? current);
    pct = !current ? 0 : lower ? (current <= g.target ? 1 : base > g.target ? clamp((base - current) / (base - g.target)) : 0)
      : (current >= g.target ? 1 : base < g.target ? clamp((current - base) / (g.target - base)) : 0);
  } else if (lower) pct = current && current <= g.target ? 1 : 0; // "finish within": met or not
  else pct = g.target > 0 ? clamp(current / g.target) : 0;
  // nothing logged reads as 0, which must not count as reaching a lower target
  const done = lower ? current > 0 && current <= g.target : current >= g.target;
  const history: { date: string; value: number }[] = [];
  if (g.period !== "once") {
    for (let i = 7; i >= 0; i--) { const w = windowOf(g, now, s, tzMin, i); history.push({ date: w.fromDay, value: Math.round((await valueFor(q, g, w, s, now, tzMin)) * 10) / 10 }); }
  } else if (g.scope === "exercise") {
    const ss = (await exerciseSessions(q, g.scopeId!, 30)).reverse();
    for (const x of ss) {
      const v = g.metric === "e1rm" ? x.e1rm : g.metric === "max_weight" ? x.maxWeightKg : g.metric === "max_reps" ? Math.max(0, ...x.sets.map((y: any) => y.reps ?? 0)) : x.durationS;
      if (v) history.push({ date: x.startedAt.slice(0, 10), value: Math.round(v * 10) / 10 });
    }
  } else if (g.scope === "body") {
    const { rows } = await q.query("SELECT measured_at, value FROM body_metrics WHERE kind = $1 ORDER BY measured_at DESC LIMIT 30", [bodyKind(g)]);
    rows.reverse().forEach((r: any) => history.push({ date: r.measured_at.slice(0, 10), value: Number(r.value) }));
  }
  let pace: string | undefined;
  if (g.period !== "once" && !done && !lower) {
    const left = Math.ceil(g.target - current);
    const today = dayIn(now, tzMin), w = windowOf(g, now, s, tzMin);
    // what is left, with its unit unless the unit is converted for display (kg, km): "30 min more today"
    // sleep in hours and minutes, as everywhere it is shown ("1h 30m more this week")
    const mu = METRICS.find((m) => m.metric === g.metric)?.unit ?? "", amount = mu === "h" ? duration(Math.round((g.target - current) * 60) * 60, true)
      : g.scope === "body" || mu === "kg" || mu === "km" ? `${left}` : `${left} ${mu}`.trim();
    // a daily goal on a day it doesn't count on: the last of its days is shown, and nothing more is due today
    pace = g.period !== "day" ? `${amount} more ${g.period === "week" ? "this week" : "this month"}` : w.fromDay === today ? `${amount} more today` : "Not one of its days";
  } else if (g.deadline && !done) {
    // calendar days left, today included (due today: 1 day left), on the app's calendar
    const days = Math.round((new Date(g.deadline + "T00:00:00Z").getTime() - new Date(dayIn(now, tzMin) + "T00:00:00Z").getTime()) / DAY) + 1;
    pace = days > 0 ? `${days} day${days === 1 ? "" : "s"} left` : "Deadline passed";
  }
  // body goals are in kg, % or cm by measure; the app shows kg and cm in the person's units
  const unit = g.scope === "body" ? bodyUnit(bodyKind(g)) : METRICS.find((m) => m.metric === g.metric)?.unit ?? "";
  const streak = g.period === "once" ? undefined : (await streakOf(q, g, s, now, tzMin, done)).current;
  return { current, pct, done, label: `${current} / ${g.target} ${unit}`.trim(), unit, history, pace, streak };
}

const MAX_PERIODS = 260; // five years of weeks: far enough back for any streak, short enough to stay quick
const metIn = async (q: Sql, g: Goal, s: Settings, now: Date, tzMin: number, offset: number) => (await valueFor(q, g, windowOf(g, now, s, tzMin, offset), s, now, tzMin)) >= g.target;

/**
 * Weeks (or months) in a row reaching a weekly or monthly goal. The current one counts once it's reached; until then the
 * run ending last week still stands. best: the longest run there has been, back to the first thing logged.
 */
async function streakOf(q: Sql, g: Goal, s: Settings, now: Date, tzMin: number, nowDone?: boolean, withBest = false): Promise<{ current: number; best: number }> {
  if (g.period === "once") return { current: 0, best: 0 };
  let current = (nowDone ?? (await metIn(q, g, s, now, tzMin, 0))) ? 1 : 0;
  let i = 1;
  for (; i < MAX_PERIODS && (await metIn(q, g, s, now, tzMin, i)); i++) current++;
  if (!withBest) return { current, best: current };
  // the run above is one of them; before it, walk back to the first thing logged and keep the longest
  const first = (await q.query(`SELECT least((SELECT min(started_at) FROM workouts WHERE status = 'completed'), (SELECT min(started_at) FROM activities),
    (SELECT min(measured_at) FROM body_metrics), (SELECT min(date)::timestamptz FROM daily_logs)) v`)).rows[0]?.v;
  let best = current, run = 0;
  for (i++; i < MAX_PERIODS && first && windowOf(g, now, s, tzMin, i).to > new Date(first).toISOString(); i++) {
    run = (await metIn(q, g, s, now, tzMin, i)) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { current, best };
}

/** What went into a goal's current week, month or (for a one-off goal) everything since it started, newest first. */
async function goalLog(q: Sql, g: Goal, w: Window, tzMin: number): Promise<{ kind: string; id?: string; name: string; at: string; durationS?: number | null; distanceM?: number | null; value?: number | null }[]> {
  const P = [w.from, w.to];
  const done = "w.status = 'completed' AND w.started_at >= $1 AND w.started_at < $2";
  const wk = async (extra = "", params: unknown[] = []) => (await q.query(
    `SELECT w.id, w.name, w.started_at, extract(epoch FROM w.ended_at - w.started_at) - w.paused_s AS dur FROM workouts w WHERE ${done} ${extra} ORDER BY w.started_at DESC LIMIT 60`, [...P, ...params]))
    .rows.map((r: any) => ({ kind: "workout", id: r.id, name: r.name, at: r.started_at, durationS: r.dur == null ? null : Math.round(Number(r.dur)) }));
  // training: every type but those that aren't training (as valueFor counts them), when no type is chosen
  const acts = async (types: string[] | null, training = false) => (await q.query(
    `SELECT id, type, name, started_at, duration_s, distance_m, source, route IS NOT NULL AS has_route FROM activities WHERE started_at >= $1 AND started_at < $2
      AND ($3::text[] IS NULL AND type <> ALL($4::text[]) OR type = ANY($3::text[])) ORDER BY started_at DESC LIMIT 60`, [...P, types, training ? NOT_TRAINING : []]))
    .rows.map((r: any) => ({ kind: "activity", id: r.id, name: r.name ?? "", type: r.type, at: r.started_at, durationS: r.duration_s, distanceM: r.distance_m == null ? null : Number(r.distance_m), source: r.source, hasRoute: r.has_route }));
  const both = (a: any[], b: any[]) => [...a, ...b].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 60);
  const chosen = goalTypes(g.scopeId), types = chosen.filter((t) => t !== "workout");
  switch (g.metric) {
    case "workouts": case "volume": return wk();
    case "active_minutes": return both(await wk(), await acts(null, true));
    case "routine_count": case "routine_duration": case "routine_volume": return wk("AND w.routine_id = $3", [g.scopeId]);
    case "muscle_sets": case "muscle_sessions": {
      const muscles = GROUPS.find((x) => x.id === g.scopeId)?.muscles ?? [g.scopeId];
      return wk(`AND EXISTS (SELECT 1 FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id WHERE we.workout_id = w.id AND we.status <> 'skipped'
        AND (e.primary_muscles && $3::text[] OR e.secondary_muscles && $3::text[]))`, [muscles]);
    }
    case "sessions": return !chosen.length ? both(await wk(), await acts(null, true)) : !types.length ? wk() : chosen.includes("workout") ? both(await wk(), await acts(types)) : acts(types);
    case "activity_distance": case "activity_count": return acts(chosen.length ? types : null);
    case "activity_minutes": return acts(chosen.length ? types : null, true);
    case "max_weight": case "e1rm": case "max_reps": case "max_duration": case "exercise_count":
      return (await exerciseSessions(q, g.scopeId!, 60)).filter((x) => x.startedAt >= w.from && x.startedAt < w.to).map((x) => ({
        kind: "workout", id: x.workoutId, name: x.workoutName, at: x.startedAt,
        value: g.metric === "e1rm" ? x.e1rm : g.metric === "max_weight" ? x.maxWeightKg : g.metric === "max_duration" ? x.durationS : g.metric === "max_reps" ? Math.max(0, ...x.sets.map((y: any) => y.reps ?? 0)) : null }));
    case "steps_avg": return (await stepsByDay(q, w.fromDay, w.toDay, tzMin)).map((r) => ({ kind: "day", name: "Steps", at: r.date, value: r.value }));
    case "sleep_h": return (await q.query(`SELECT to_char(date, 'YYYY-MM-DD') AS date, value FROM daily_logs WHERE kind = 'sleep_h' AND value >= $3 AND date >= $1::date AND date < $2::date ORDER BY date DESC`,
      [w.fromDay, w.toDay, MIN_NIGHT_H])).rows.map((r: any) => ({ kind: "day", name: "Sleep", at: r.date, value: Number(r.value) }));
    // "fasts" lists only the fasts it counts, as its number says; hours fasted lists every finished one
    case "fasts": case "fasting_h": return (await q.query(`SELECT id, plan, target_h, ended_at, extract(epoch FROM ended_at - started_at) AS dur FROM fasts WHERE ended_at >= $1 AND ended_at < $2
        ${g.metric === "fasts" ? "AND ended_at - started_at >= target_h * interval '1 hour'" : ""} ORDER BY ended_at DESC LIMIT 60`, P))
      .rows.map((r: any) => ({ kind: "fast", id: r.id, name: `${fastPlanName(r.plan, Number(r.target_h))} fast`, at: r.ended_at, durationS: Math.round(Number(r.dur)) }));
    case "body_weight": case "body_metric": return (await q.query("SELECT id, measured_at, value FROM body_metrics WHERE kind = $1 ORDER BY measured_at DESC LIMIT 30", [bodyKind(g)]))
      .rows.map((r: any) => ({ kind: "body", id: r.id, name: "", at: r.measured_at, value: Number(r.value) }));
  }
  return [];
}

/**
 * Whether an achieved one-off goal that its current value no longer meets was still reached at some point, by the data as
 * it is now. Most one-off measures already cover everything since the goal started (the heaviest set, the most reps, the
 * quickest run of a routine, sessions in total), so not met now means the data that reached it was changed or deleted.
 * A body measure goes back and forth: any entry since the goal was set (from the one it started at) still reaching the
 * target keeps it. A streak or an average of steps or sleep can slip with time and nothing tells a slip from a typo, so they keep it.
 * A routine or exercise that is gone for good (its workouts lose the link) took the data with it, which is no correction
 * of it, so the goal keeps what it reached. Values are rounded as progress rounds them, so both agree on an entry.
 */
async function stillReached(q: Sql, g: Goal): Promise<boolean> {
  if (g.metric === "streak_weeks" || g.metric === "steps_avg" || g.metric === "sleep_h") return true;
  if (g.scope === "routine" || g.scope === "exercise")
    return !(await q.query(`SELECT 1 FROM ${g.scope === "routine" ? "routines" : "exercises"} WHERE id::text = $1`, [g.scopeId])).rows.length;
  if (g.scope !== "body") return false;
  const set = (g as Goal & { createdAt?: string }).createdAt ?? `${g.startDate}T23:59:59Z`;
  return (await q.query(
    `SELECT 1 FROM body_metrics WHERE kind = $1 AND value > 0 AND (CASE WHEN $3::text = '<=' THEN round(value::numeric, 2) <= $4::numeric ELSE round(value::numeric, 2) >= $4::numeric END)
       AND measured_at >= coalesce((SELECT max(measured_at) FROM body_metrics WHERE kind = $1 AND measured_at <= $2::timestamptz), '-infinity'::timestamptz) LIMIT 1`,
    [bodyKind(g), set, g.comparator, g.target])).rows.length > 0;
}

/**
 * Each goal's title, worked out on every read: the stored title column holds only a name the person gave it (name), the
 * automatic one (summary: "Walk 30 min a day") is built from what the goal measures, by the routine's, exercise's or
 * activity's name as it is now and in your units. title is the one to show: the name, else the summary.
 */
export async function withTitles(q: Sql, s: Settings, rows: Goal[]): Promise<Goal[]> {
  // an activity goal may count several types (goalTypes), each looked up by itself
  const ids = (scope: string) => [...new Set(rows.filter((g) => g.scope === scope && g.scopeId).flatMap((g) => (scope === "activity" ? goalTypes(g.scopeId) : [g.scopeId!])))];
  const names = new Map<string, string>();
  const look = async (scope: string, sql: string) => {
    const list = ids(scope);
    if (list.length) for (const r of (await q.query(sql, [list])).rows) names.set(`${scope}:${r.id}`, r.name);
  };
  await look("routine", "SELECT id::text AS id, name FROM routines WHERE id::text = ANY($1::text[])");
  await look("exercise", "SELECT id::text AS id, name FROM exercises WHERE id::text = ANY($1::text[])");
  await look("activity", "SELECT slug AS id, name FROM activity_types WHERE slug = ANY($1::text[])");
  // gym workouts alone have no name of their own ("3 workouts a week"); among activities they are "Gym workouts"
  const typeName = (t: string, alone: boolean) => (t === "workout" ? (alone ? undefined : "Gym workouts") : names.get(`activity:${t}`) ?? t);
  for (const g of rows) {
    const ts = g.scope === "activity" ? goalTypes(g.scopeId) : [];
    const name = g.scope === "muscle" ? GROUPS.find((x) => x.id === g.scopeId)?.name : g.scope === "body" ? undefined
      : g.scope === "activity" ? (ts.length ? typesName(ts.map((t) => typeName(t, ts.length === 1) ?? "").filter(Boolean)) || undefined : undefined)
      : names.get(`${g.scope}:${g.scopeId}`);
    g.name = (g.title ?? "").trim();
    g.summary = goalAutoTitle({ ...g, target: Number(g.target) }, { name, units: s.units, firstDay: s.firstDay });
    g.title = g.name || g.summary;
  }
  return rows;
}

export async function goalsWithProgress(ctx: Ctx, tzMin: number, where = "status <> 'archived'"): Promise<Goal[]> {
  const s = await getSettings(ctx.q, ctx.userId);
  const rows = await withTitles(ctx.q, s, (await ctx.q.query(`SELECT * FROM goals WHERE ${where} ORDER BY status = 'achieved', created_at DESC`)).rows.map((x: any) => camel<Goal>(x)));
  for (const g of rows) {
    g.target = Number(g.target);
    g.progress = await progressOf(ctx.q, g, s, ctx.now(), tzMin);
    if (g.period !== "once") continue;
    // one-off goals are marked achieved the first time they are met, and re-checked on every read against the data as it
    // is now: a mistyped set or entry that reached the target and was then corrected (or deleted) no longer holds it.
    // A body goal takes the same rule both ways: any entry since it was set that reaches the target achieves it (also after
    // an edit to the target reopened it), and keeps it achieved
    if (g.status === "active" && (g.progress.done || (g.scope === "body" && await stillReached(ctx.q, g)))) {
      if ((await ctx.q.query("UPDATE goals SET status = 'achieved', achieved_at = now() WHERE id = $1 AND status = 'active' RETURNING id", [g.id])).rows.length) ctx.changed("goal");
      g.status = "achieved"; g.achievedAt = ctx.now().toISOString();
    } else if (g.status === "achieved" && !g.progress.done && !(await stillReached(ctx.q, g))) {
      if ((await ctx.q.query("UPDATE goals SET status = 'active', achieved_at = NULL WHERE id = $1 AND status = 'achieved' RETURNING id", [g.id])).rows.length) ctx.changed("goal");
      g.status = "active"; g.achievedAt = null;
    }
  }
  // in the order you set (Reorder goals), achieved ones still after the rest
  return orderGoals(rows, s.goalsOrder).sort((a, b) => Number(a.status === "achieved") - Number(b.status === "achieved"));
}

/**
 * What a goal measures, checked the same way for a new goal and an edit. On an edit (prev) each field the body leaves out
 * keeps its value, and only a changed routine, exercise or muscle group is checked against what this person can see (an old
 * goal whose routine was deleted can still be renamed). A change of kind counts too: a kept scopeId was made for the old
 * kind (a routine's id is no exercise, "walk" no muscle group).
 */
async function goalFields(ctx: Ctx, b: Record<string, unknown>, prev?: Goal) {
  const has = (k: string) => !prev || k in b;
  const m = METRICS.find((x) => x.metric === (has("metric") ? b.metric : prev!.metric));
  if (!m) throw bad("Pick what to measure");
  const target = has("target") ? numOrNull(b.target, 0, 1e9) : Number(prev!.target);
  if (target == null || target <= 0) throw bad("Set a target");
  const raw = has("scopeId") ? b.scopeId : prev!.scopeId;
  // general goals (sleep among them), fasting goals and daily steps point at nothing: a reference left from the kind it was before is dropped, not kept hidden
  let scopeId = raw && m.metric !== "body_weight" && m.scope !== "general" && m.scope !== "fasting" && m.metric !== "steps_avg" ? str(raw, m.scope === "activity" ? 2000 : 80) : null;
  // several activity types are kept once each, joined by commas (goalTypes)
  if (m.scope === "activity" && scopeId) scopeId = [...new Set(scopeId.split(",").map((t) => t.trim()).filter(Boolean))].join(",") || null;
  if (["routine", "exercise", "muscle"].includes(m.scope) && !scopeId) throw bad(`Pick the ${m.scope === "muscle" ? "muscle group" : m.scope}`);
  if (m.metric === "body_metric" && (!bodyMeasure(scopeId ?? "") || scopeId === "weight")) throw bad("Pick what to measure");
  if (!prev || scopeId !== prev.scopeId || m.scope !== prev.scope) {
    if (m.scope === "muscle" && !GROUPS.some((g) => g.id === scopeId)) throw bad("Pick the muscle group");
    if (m.scope === "routine") await visible(ctx.q, "routines", id(scopeId), "routine");
    if (m.scope === "exercise") await visible(ctx.q, "exercises", id(scopeId), "exercise");
  }
  // an activity goal counts everything (null), or gym workouts ("workout", only as sessions) and/or some of this person's
  // activity types; a change of measure counts too, as "workout" has no distance or time of its own
  if (m.scope === "activity" && scopeId && (!prev || scopeId !== prev.scopeId || m.scope !== prev.scope || m.metric !== prev.metric)) {
    const ts = goalTypes(scopeId), types = ts.filter((t) => t !== "workout");
    if (ts.length > types.length && m.metric !== "sessions") throw bad("Pick an activity");
    if (types.length) {
      await ensureTypes(ctx);
      if ((await ctx.q.query("SELECT slug FROM activity_types WHERE slug = ANY($1::text[])", [types])).rows.length !== types.length) throw bad("Pick an activity");
    }
  }
  // only a body goal's direction is the person's choice (someone may want a bigger or a smaller waist); the others are fixed by what they measure
  const kind = bodyKind({ metric: m.metric, scopeId });
  let comparator: ">=" | "<=" = m.comparator ?? ">=";
  if (m.scope === "body") {
    const asked = b.comparator;
    if (asked === ">=" || asked === "<=") comparator = asked;
    // the same body measure keeps the way it was heading
    else if (prev && prev.scope === "body" && bodyKind(prev) === kind) comparator = prev.comparator;
    else {
      // when the app doesn't say, a body goal heads from where you are now towards the target, else the measure's usual way
      const now = (await ctx.q.query("SELECT value v FROM body_metrics WHERE kind = $1 ORDER BY measured_at DESC LIMIT 1", [kind])).rows[0];
      comparator = bodyGoalDirection(kind, target, now ? Number(now.v) : null);
    }
  }
  const period = m.periodic ? oneOf(has("period") ? b.period : prev!.period, ["once", "day", "week", "month"], "week") : "once";
  const days = period === "day" ? daysIn(has("days") ? b.days : prev!.days) : null;
  return { scope: m.scope, metric: m.metric, scopeId, target, comparator, period, days };
}

export function goalRoutes(r: Router) {
  r.get("/goal-metrics", async () => METRICS);
  r.get("/goals", async (ctx, _p, _b, qs) => goalsWithProgress(ctx, tzOf(qs), qs.all === "1" ? "true" : "status <> 'archived'"));
  r.get("/goals/:id", async (ctx, p, _b, qs) => {
    const g = (await goalsWithProgress(ctx, tzOf(qs), `id = '${id(p.id)}'`))[0];
    if (!g) throw notFound("Goal not found");
    return g;
  });
  // one goal in full, for its page: progress, the run of weeks or months reached, the last twelve of them and what went in
  r.get("/goals/:id/detail", async (ctx, p, _b, qs) => {
    const tz = tzOf(qs);
    const g = (await goalsWithProgress(ctx, tz, `id = '${id(p.id)}'`))[0];
    if (!g) throw notFound("Goal not found");
    const s = await getSettings(ctx.q, ctx.userId), now = ctx.now();
    const { current, best } = await streakOf(ctx.q, g, s, now, tz, g.progress?.done, true);
    const periods = [];
    if (g.period !== "once") for (let i = 11; i >= 0; i--) {
      const w = windowOf(g, now, s, tz, i);
      const value = Math.round((await valueFor(ctx.q, g, w, s, now, tz)) * 10) / 10;
      periods.push({ from: w.fromDay, value, met: value >= g.target });
    }
    return { goal: g, streak: current, best, periods, log: await goalLog(ctx.q, g, windowOf(g, now, s, tz), tz) };
  });
  r.post("/goals", async (ctx, _p, b, qs) => {
    const v = await goalFields(ctx, b);
    const gid = uuidv7();
    await ctx.q.query(
      `INSERT INTO goals (id, user_id, title, scope, scope_id, metric, comparator, target, period, start_date, deadline, notes, days) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [gid, ctx.userId, str(b.title, 120), v.scope, v.scopeId, v.metric, v.comparator, v.target, v.period,
        dateStr(b.startDate) ?? dayIn(ctx.now(), tzOf(qs)), dateStr(b.deadline), str(b.notes, 2000), v.days]);
    ctx.changed("goal");
    return { id: gid, comparator: v.comparator };
  });
  // every field the new-goal form sets can be changed later: progress is worked out from the logged data on each read,
  // so nothing recorded goes stale when what the goal measures changes
  r.put("/goals/:id", async (ctx, p, b) => {
    const row = (await ctx.q.query("SELECT * FROM goals WHERE id = $1", [id(p.id)])).rows[0];
    if (!row) throw notFound("Goal not found");
    const prev = camel<Goal>(row);
    const v = await goalFields(ctx, b, prev);
    // a change to what is measured or the target reopens a goal it had marked achieved; it is re-checked on the next read.
    // A target within float error of the old one is no change and keeps the stored one (else 100.0000001 would no longer be
    // met by 100 on the re-check); a step as small as 0.1 lb is a real one.
    const was = Number(prev.target), retargeted = Math.abs(v.target - was) > 1e-6 * Math.max(Math.abs(was), 1e-9);
    const moved = v.metric !== prev.metric || v.scopeId !== prev.scopeId || retargeted || v.comparator !== prev.comparator
      || v.period !== prev.period || v.days !== daysIn(prev.days);
    const status = b.status ? oneOf(b.status, ["active", "achieved", "archived"], "active") : moved && prev.status === "achieved" ? "active" : prev.status;
    const achievedAt = status === "active" ? null : prev.achievedAt;
    await ctx.q.query(
      `UPDATE goals SET title = $2, scope = $3, scope_id = $4, metric = $5, comparator = $6, target = $7, period = $8, days = $9::jsonb, start_date = $10, deadline = $11, notes = $12,
         status = $13, achieved_at = $14 WHERE id = $1`,
      [prev.id, b.title != null ? str(b.title, 120) : prev.title, v.scope, v.scopeId, v.metric, v.comparator, retargeted ? v.target : was, v.period, v.days,
        "startDate" in b ? dateStr(b.startDate) ?? prev.startDate : prev.startDate, "deadline" in b ? dateStr(b.deadline) : prev.deadline,
        b.notes != null ? str(b.notes, 2000) : prev.notes, status, achievedAt]);
    ctx.changed("goal");
    return { ok: true };
  });
  r.del("/goals/:id", async (ctx, p) => {
    await ctx.q.query("DELETE FROM goals WHERE id = $1", [id(p.id)]);
    ctx.changed("goal");
    return { ok: true };
  });
}
