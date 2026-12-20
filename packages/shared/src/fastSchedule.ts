// Fasting round 2 (M-301), optional feature "fasting": the schedule (a window that starts at the same time on chosen
// days, off by default: without it fasting works as before), the fasts it logs by itself, where you are now (fasting or
// eating, and for how long), the last days at a glance with the run of days in a row, and the last 4 weeks' trends.
// Pure: every time is in ms and read on the device's own clock (a schedule's "20:00" is 20:00 wherever the phone is).
import { FAST_PLANS, CUSTOM_FAST, DEFAULT_FAST_PLAN, FAST_MIN_H, fastReached, fastSeconds, type Fast } from "./fasting";
import { fastDaySpans } from "./fastDay";
import { fastPhaseStats } from "./fastPhases";
import { ymd } from "./training";

const HOUR = 3600000, DAY = 24 * HOUR;

/** Fasting → Schedule. days: the days a fast starts (Sunday = 0). auto: fasts log themselves from the start and end at
 *  the scheduled end. since: when auto was switched on; no window before it is logged. skip: the days (local
 *  "YYYY-MM-DD" of the scheduled start) the person skipped, so nothing is logged or counted as due for them. moved: the
 *  scheduled fasts the person postponed (M-321), one per day at most. */
export interface FastSchedule { on: boolean; plan: string; targetH: number; start: string; days: number[]; auto: boolean; since: string | null; skip: string[]; moved: FastMove[] }
/** One scheduled fast postponed (Postpone on the Fasting page, M-321). day: its scheduled day, as `skip` holds it; at: its
 *  new start (ISO); h: its hours, the schedule's when it keeps its length (the end moves along), fewer when it keeps its
 *  end. postponeFast keeps it inside its own window, so it starts less than a day after its scheduled time. */
export interface FastMove { day: string; at: string; h: number }
/** A daily window leaves time to eat: up to 23 h (OMAD). */
export const SCHEDULE_MAX_H = 23;
export const SCHEDULE_PLAN_OPTS = FAST_PLANS.filter((p) => p.hours <= SCHEDULE_MAX_H);
export const FAST_SCHEDULE_DEFAULT: FastSchedule = { on: false, plan: DEFAULT_FAST_PLAN, targetH: 16, start: "20:00", days: [0, 1, 2, 3, 4, 5, 6], auto: false, since: null, skip: [], moved: [] };

/** A schedule as saved (synced from any device), made safe. Skipped and postponed days older than two weeks are dropped. */
export function cleanFastSchedule(v: unknown, now = Date.now()): FastSchedule {
  const o = (v && typeof v === "object" ? v : {}) as Partial<FastSchedule>, D = FAST_SCHEDULE_DEFAULT;
  const preset = SCHEDULE_PLAN_OPTS.find((p) => p.id === o.plan);
  const h = typeof o.targetH === "number" && o.targetH >= 1 && o.targetH <= SCHEDULE_MAX_H ? Math.round(o.targetH * 10) / 10 : D.targetH;
  const days = Array.isArray(o.days) ? [...new Set(o.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : D.days;
  const oldest = ymd(new Date(now - 14 * DAY));
  return {
    on: o.on === true, auto: o.auto === true,
    plan: preset ? preset.id : o.plan === CUSTOM_FAST ? CUSTOM_FAST : D.plan,
    targetH: preset ? preset.hours : o.plan === CUSTOM_FAST ? h : D.targetH,
    start: typeof o.start === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.start) ? o.start : D.start,
    days, since: typeof o.since === "string" && !Number.isNaN(Date.parse(o.since)) ? o.since : null,
    skip: Array.isArray(o.skip) ? o.skip.filter((d): d is string => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && d >= oldest) : [],
    // the last one for a day wins: a fast postponed twice is where it was moved last
    moved: [...new Map((Array.isArray(o.moved) ? o.moved : []).filter((m): m is FastMove => !!m && typeof m.day === "string" && /^\d{4}-\d\d-\d\d$/.test(m.day) && m.day >= oldest
      && typeof m.at === "string" && !Number.isNaN(Date.parse(m.at)) && typeof m.h === "number" && m.h >= FAST_MIN_H && m.h <= SCHEDULE_MAX_H)
      .map((m) => [m.day, { day: m.day, at: new Date(m.at).toISOString(), h: Math.round(m.h * 100) / 100 }] as const)).values()],
  };
}

/** A schedule's window in words for a day: when to fast and when you may eat, e.g. { fast: "22:00 - 14:00", eat: "14:00 - 22:00" }.
 *  `time` turns "HH:MM" into the person's clock (12 or 24 h). A window that crosses midnight just ends on the next day. */
export function fastWindowRange(s: Pick<FastSchedule, "start" | "targetH">, time: (hhmm: string) => string): { fast: string; eat: string } {
  const [hh = 0, mm = 0] = s.start.split(":").map(Number);
  const end = (hh * 60 + mm + Math.round(s.targetH * 60)) % 1440;
  const to = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
  return { fast: `${time(s.start)} - ${time(to)}`, eat: `${time(to)} - ${time(s.start)}` };
}

const midnight = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d; };

/** One scheduled fast: when it starts (ms) and how many hours it lasts, its day as `skip` and `moved` name it, and for a
 *  postponed one the time it was scheduled for (movedFrom, else null). */
export interface ScheduledFast { at: number; h: number; day: string; skipped: boolean; movedFrom: number | null }
/** The scheduled fasts that start from `from` to `to` (ms), oldest first, a postponed one at its new start. */
export function scheduledStarts(s: FastSchedule, from: number, to: number): ScheduledFast[] {
  const out: ScheduledFast[] = [];
  const [hh = 0, mm = 0] = s.start.split(":").map(Number);
  // a postponed fast starts up to a day after its scheduled time, so the day before `from` is looked at too
  for (const d = midnight(from - DAY); d.getTime() <= to; d.setDate(d.getDate() + 1)) {
    if (!s.days.includes(d.getDay())) continue;
    const at = new Date(d); at.setHours(hh, mm, 0, 0);
    const day = ymd(d), mv = s.moved.find((m) => m.day === day), t = mv ? Date.parse(mv.at) : at.getTime();
    if (t >= from && t <= to) out.push({ at: t, h: mv ? mv.h : s.targetH, day, skipped: s.skip.includes(day), movedFrom: mv ? at.getTime() : null });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The day of the scheduled fast postponed to start at `startedAt` (ms), if one was: a fast logged at its new start
 *  belongs to that day, even when the new start falls on the next one. */
export const movedDay = (s: Pick<FastSchedule, "moved">, startedAt: number) => s.moved.find((m) => Date.parse(m.at) === startedAt)?.day;

/** Postpone (M-321): the scheduled fast `w` moved to start at `at` (ms), keeping its length (the end moves along by as
 *  much) or its end (the fast gets shorter). The new start is after now, not before the time the fast was scheduled for,
 *  and before that window's end; kept to its end, the fast still lasts at least 1 h; and it ends before the next
 *  scheduled fast starts. ok: the move to save (null: back at its scheduled time) and where the fast then ends; else
 *  why not, with the time the reason names. */
export type PostponeKeep = "length" | "end";
export type Postponed = { ok: true; move: FastMove | null; h: number; end: number } | { ok: false; why: "past" | "early" | "late" | "short" | "overlap"; at: number };
export function postponeFast(s: FastSchedule, w: ScheduledFast, at: number, keep: PostponeKeep, now: number): Postponed {
  const orig = w.movedFrom ?? w.at, origEnd = orig + s.targetH * HOUR;
  if (at <= now) return { ok: false, why: "past", at: now };
  if (at < orig) return { ok: false, why: "early", at: orig };
  if (at >= origEnd) return { ok: false, why: "late", at: origEnd };
  const h = keep === "length" ? s.targetH : Math.round(((origEnd - at) / HOUR) * 100) / 100;
  if (h < FAST_MIN_H) return { ok: false, why: "short", at: origEnd - FAST_MIN_H * HOUR };
  // kept to its end, it ends there to the minute (h is rounded to the hundredth)
  const end = keep === "end" ? origEnd : at + h * HOUR;
  const next = scheduledStarts(s, orig + 1, end + DAY).find((x) => !x.skipped && x.day !== w.day);
  if (next && next.at < end) return { ok: false, why: "overlap", at: next.at };
  return { ok: true, move: at === orig ? null : { day: w.day, at: new Date(at).toISOString(), h }, h, end };
}

/** Where you are now, for the Fasting page and the Home card while no fast runs: inside a scheduled window ("fast",
 *  until its end), or eating (from the last fast's end until the next scheduled start; without a schedule until the
 *  hours the last fast's window leaves to eat run out, 16:8: 8 h). null: no schedule and no eating window open, or a
 *  fast running (the running fast says it all). */
/** win: the scheduled fast it is about, the one under way ("fast") or the next one ("eat" on a schedule); null without one. */
export type FastStatus = { kind: "fast"; from: number; until: number; win: ScheduledFast } | { kind: "eat"; from: number; until: number; scheduled: boolean; win: ScheduledFast | null };
export function fastStatus(s: FastSchedule, fasts: Pick<Fast, "startedAt" | "endedAt" | "targetH">[], now: number): FastStatus | null {
  if (fasts.some((f) => !f.endedAt)) return null;
  const last = fasts.filter((f) => f.endedAt).reduce<(typeof fasts)[number] | null>((b, f) => (!b || f.endedAt! > b.endedAt! ? f : b), null);
  const lastEnd = last ? Date.parse(last.endedAt!) : null;
  if (s.on && s.days.length) {
    const H = s.targetH * HOUR;
    const cur = scheduledStarts(s, now - H, now).filter((x) => !x.skipped).pop();
    // in the window, unless a fast in it already ended (ended early: eating until the next start)
    if (cur && now < cur.at + cur.h * HOUR && !(lastEnd != null && lastEnd > cur.at)) return { kind: "fast", from: cur.at, until: cur.at + cur.h * HOUR, win: cur };
    const next = scheduledStarts(s, now + 1, now + 8 * DAY).find((x) => !x.skipped);
    if (!next) return null;
    // eating since the last fast ended, or since the last scheduled window closed when no fast was kept in it
    const prev = scheduledStarts(s, now - 8 * DAY, now).filter((x) => !x.skipped).pop();
    const from = lastEnd != null && (!prev || lastEnd >= prev.at) ? lastEnd : prev ? Math.min(prev.at + prev.h * HOUR, now) : now;
    return { kind: "eat", from, until: next.at, scheduled: true, win: next };
  }
  if (!last || last.targetH >= 24) return null;
  const until = lastEnd! + (24 - last.targetH) * HOUR;
  return now < until ? { kind: "eat", from: lastEnd!, until, scheduled: false, win: null } : null;
}

/** What the schedule's auto-start and auto-end do now, if anything: end the fast it logged once its length is reached
 *  (at the scheduled end, however late the app opens), or log the latest window since auto went on that no fast covers
 *  (running, or whole when the app was closed through it). A skipped day, a fast the person started or ended in the
 *  window, and a fast they started themselves are left alone. A fast the schedule logged for the window's day counts
 *  even when its times were changed so it no longer reaches into the window: logging the window again would be refused
 *  (its id comes from the scheduled start, modules/fasts.ts). */
export type FastAutoStep = { end: { id: string; endedAt: string } } | { start: { plan: string; targetH: number; startedAt: string; endedAt: string | null } } | null;
export function fastAutoStep(s: FastSchedule, fasts: Pick<Fast, "id" | "startedAt" | "endedAt" | "targetH" | "auto">[], now: number): FastAutoStep {
  if (!s.on || !s.auto || !s.since) return null;
  const run = fasts.find((f) => !f.endedAt);
  if (run) {
    const end = Date.parse(run.startedAt) + run.targetH * HOUR;
    return run.auto && now >= end ? { end: { id: run.id, endedAt: new Date(end).toISOString() } } : null;
  }
  const w = scheduledStarts(s, Math.max(Date.parse(s.since), now - 2 * DAY), now).filter((x) => !x.skipped).pop();
  if (!w) return null;
  const end = w.at + w.h * HOUR;
  if (fasts.some((f) => (Date.parse(f.startedAt) < Math.min(end, now) && (f.endedAt ? Date.parse(f.endedAt) : Infinity) > w.at)
    || (f.auto && (movedDay(s, Date.parse(f.startedAt)) ?? ymd(new Date(f.startedAt))) === w.day))) return null;
  // a fast postponed to keep its end is shorter than the schedule's window: hours of its own
  return { start: { ...scheduledWindow(s, w), startedAt: new Date(w.at).toISOString(), endedAt: now >= end ? new Date(end).toISOString() : null } };
}

/** The window a fast started in the scheduled fast `w` is timed against: the schedule's, or hours of its own when it was
 *  postponed to keep its end (shorter). */
export const scheduledWindow = (s: Pick<FastSchedule, "plan" | "targetH">, w: Pick<ScheduledFast, "h">) => (w.h === s.targetH ? { plan: s.plan, targetH: s.targetH } : { plan: CUSTOM_FAST, targetH: w.h });

/** The day a finished fast counts on, the same for the last 7 days and the days in a row: with a schedule on, the day
 *  it started (as the schedule and `skip` name a window: the fast from Monday 20:00 to Tuesday 12:00 is Monday's);
 *  without one, the day it ended (the day the fast was done). */
const fastDay = (f: Fast, sched: FastSchedule | null) => (sched && movedDay(sched, Date.parse(f.startedAt))) || ymd(new Date(sched ? f.startedAt : f.endedAt!));
const onSchedule = (s?: FastSchedule) => (s?.on && s.days.length ? s : null);

/** The last `n` days, oldest first, each by the fasts that count on it (fastDay): reached (one reached its length),
 *  short (fasts ended, none reached it) or none. */
export type FastDayState = "reached" | "short" | "none";
export function fastWeek(fasts: Fast[], now: number, s?: FastSchedule, n = 7): { day: string; date: Date; state: FastDayState }[] {
  const sched = onSchedule(s), out: { day: string; date: Date; state: FastDayState }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = midnight(now); d.setDate(d.getDate() - i);
    const day = ymd(d), ended = fasts.filter((f) => f.endedAt && fastDay(f, sched) === day);
    out.push({ day, date: d, state: ended.some((f) => fastReached(f)) ? "reached" : ended.length ? "short" : "none" });
  }
  return out;
}
/** Days in a row with a fast that reached its length (counted on its fastDay), up to today (today still counts as
 *  open: a run up to yesterday goes on until the day is over). With a schedule on, only its days count: a day off the
 *  schedule or skipped is stepped over, neither counted nor breaking the run, and so is a day whose fast is still
 *  under way (its scheduled window not over yet, or a fast started on it still running: yesterday's 20:00 fast at
 *  10:00 today). */
// what the days in a row go by (fastStreak, fastPeriod's best run): the days with a fast that reached its length, the
// days that count (with a schedule only its days, less the skipped ones), and the days whose fast is still under way
function runDays(fasts: Fast[], now: number, s?: FastSchedule) {
  const sched = onSchedule(s);
  const reached = new Set(fasts.filter((f) => f.endedAt && fastReached(f)).map((f) => fastDay(f, sched)));
  const running = new Set(fasts.filter((f) => !f.endedAt).map((f) => (sched && movedDay(sched, Date.parse(f.startedAt))) || ymd(new Date(f.startedAt))));
  const [hh = 0, mm = 0] = (sched?.start ?? "0:0").split(":").map(Number);
  const due = (d: Date) => !sched || (sched.days.includes(d.getDay()) && !sched.skip.includes(ymd(d)));
  const open = (d: Date) => {
    if (!sched) return false;
    const at = new Date(d); at.setHours(hh, mm, 0, 0);
    const mv = sched.moved.find((m) => m.day === ymd(d)), end = mv ? Date.parse(mv.at) + mv.h * HOUR : at.getTime() + sched.targetH * HOUR;
    return end > now || running.has(ymd(d));
  };
  return { reached, due, open };
}
export function fastStreak(fasts: Fast[], now: number, s?: FastSchedule): number {
  const { reached, due, open } = runDays(fasts, now, s);
  // no run reaches past the oldest fast
  const oldest = fasts.reduce((m, f) => Math.min(m, Date.parse(f.startedAt)), now);
  const d = midnight(now);
  if (!reached.has(ymd(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  for (; d.getTime() >= midnight(oldest).getTime(); d.setDate(d.getDate() - 1)) {
    if (!due(d)) continue;
    if (!reached.has(ymd(d))) {
      if (open(d)) continue;
      break;
    }
    n++;
  }
  return n;
}

/** The last `days` days (28: 4 weeks): hours fasted each day (a fast over midnight counts on both days, a running one up
 *  to now), and over the fasts that ended in them the average length, how many reached it, and the average hunger and
 *  energy of those that say how they felt, with how many did (hungerN, energyN) and the lowest and highest given
 *  (hungerLo, hungerHi, energyLo, energyHi; null when none did). */
export function fastTrends(fasts: Fast[], now: number, days = 28) {
  const first = midnight(now); first.setDate(first.getDate() - (days - 1));
  const perDay: { day: string; date: Date; h: number }[] = [];
  for (let i = 0; i < days; i++) {
    const a = new Date(first); a.setDate(a.getDate() + i);
    const b = new Date(a); b.setDate(b.getDate() + 1);
    const h = fastDaySpans(fasts, a.getTime(), b.getTime(), now).reduce((t, x) => t + (x.b - x.a), 0) / HOUR;
    perDay.push({ day: ymd(a), date: a, h });
  }
  return { perDay, ...fastSummary(fasts.filter((f) => f.endedAt && Date.parse(f.endedAt) >= first.getTime())) };
}

/** Over some ended fasts: how many, the average length, how many reached it, the average hunger and energy of those
 *  that say how they felt, with how many did and the lowest and highest given (null when none did), and the phases they
 *  went through (fastPhaseStats, M-313). */
function fastSummary(ended: Fast[]) {
  const avg = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : null);
  const lo = (xs: number[]) => (xs.length ? Math.min(...xs) : null), hi = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
  const hunger = ended.flatMap((f) => (f.hunger ? [f.hunger] : [])), energy = ended.flatMap((f) => (f.energy ? [f.energy] : []));
  return {
    count: ended.length,
    avgH: avg(ended.map((f) => fastSeconds(f) / 3600)),
    reached: ended.filter((f) => fastReached(f)).length,
    hunger: avg(hunger), hungerN: hunger.length, hungerLo: lo(hunger), hungerHi: hi(hunger),
    energy: avg(energy), energyN: energy.length, energyLo: lo(energy), energyHi: hi(energy),
    phases: fastPhaseStats(ended),
  };
}

/** Stats → Fasting over a period (from, to in ms; null: from the first fast, up to now), by the fasts that ended in it:
 *  fastSummary's numbers, the hours fasted in all, the longest fast, the most days in a row you reached your fast (as
 *  fastStreak counts them, a run reaching into the period from before it counted from the period's first day), and
 *  each fast's hours, oldest first, for the chart. */
export function fastPeriod(fasts: Fast[], from: number | null, to: number | null, now: number, s?: FastSchedule) {
  const end = Math.min(to ?? now, now);
  const ended = fasts.filter((f) => { if (!f.endedAt) return false; const t = Date.parse(f.endedAt); return (from == null || t >= from) && t < end; })
    .sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!));
  const longest = ended.reduce<Fast | null>((b, f) => (!b || fastSeconds(f) > fastSeconds(b) ? f : b), null);
  const { reached, due, open } = runDays(fasts, now, s);
  let best = 0, run = 0;
  const d = midnight(from ?? (ended[0] ? Date.parse(ended[0].startedAt) : end));
  for (; d.getTime() < end; d.setDate(d.getDate() + 1)) {
    if (!due(d)) continue;
    if (reached.has(ymd(d))) best = Math.max(best, ++run);
    else if (!open(d)) run = 0;
  }
  return {
    ...fastSummary(ended),
    totalH: ended.reduce((t, f) => t + fastSeconds(f) / 3600, 0),
    longest: longest && { id: longest.id, h: fastSeconds(longest) / 3600, endedAt: longest.endedAt! },
    bestRun: best,
    each: ended.map((f) => ({ id: f.id, endedAt: f.endedAt!, h: fastSeconds(f) / 3600, targetH: f.targetH, plan: f.plan })),
  };
}
