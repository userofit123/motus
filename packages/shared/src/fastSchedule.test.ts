import { describe, expect, it } from "vitest";
import { FAST_SCHEDULE_DEFAULT, fastWindowRange, cleanFastSchedule, scheduledStarts, postponeFast, fastStatus, fastAutoStep, fastWeek, fastStreak, fastTrends, fastPeriod, type FastSchedule } from "./fastSchedule";
import { cleanFastWindow, nextFastWindow, fastProgress, type Fast } from "./fasting";
import { hms } from "./units";

// times on the device's own clock: 12 Dec 2026 is a Saturday
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const S: FastSchedule = { ...FAST_SCHEDULE_DEFAULT, on: true, start: "20:00", plan: "16:8", targetH: 16 };
const fast = (id: string, a: number, b: number | null, targetH = 16, more: Partial<Fast> = {}): Fast => ({ id, startedAt: iso(a), endedAt: b == null ? null : iso(b), targetH, plan: "16:8", ...more });

describe("fasting schedule", () => {
  it("cleans what was saved: unknown windows, hours past a day, bad days and times, old skips", () => {
    const c = cleanFastSchedule({ on: true, plan: "36h", start: "25:00", days: [1, 1, 9, 3], skip: ["2026-12-11", "2026-11-01", "x"] }, at(12, 9));
    expect(c).toMatchObject({ on: true, plan: "16:8", targetH: 16, start: "20:00", days: [1, 3], skip: ["2026-12-11"], auto: false });
    expect(cleanFastSchedule({ plan: "custom", targetH: 30 }).targetH).toBe(16);
    expect(cleanFastSchedule({ plan: "custom", targetH: 13 }).targetH).toBe(13);
    expect(cleanFastSchedule(undefined).on).toBe(false);
  });
  it("lists the starts on the chosen days, marking skipped ones", () => {
    const s = { ...S, days: [6, 0], skip: ["2026-12-13"] };
    expect(scheduledStarts(s, at(11, 0), at(15, 0))).toEqual([{ at: at(12, 20), h: 16, day: "2026-12-12", skipped: false, movedFrom: null }, { at: at(13, 20), h: 16, day: "2026-12-13", skipped: true, movedFrom: null }]);
  });
  it("postpones a scheduled fast, keeping its length or its end, inside its own window", () => {
    const next = (sc: FastSchedule, now: number) => scheduledStarts(sc, now, now + 86400000 * 8)[0]!;
    const w = next(S, at(12, 18)); // Saturday 20:00 - Sunday 12:00
    // keep the length: 16 h from 22:00, so it ends at 14:00
    expect(postponeFast(S, w, at(12, 22), "length", at(12, 18))).toEqual({ ok: true, move: { day: "2026-12-12", at: iso(at(12, 22)), h: 16 }, h: 16, end: at(13, 14) });
    // keep the end: from 22:00 to 12:00 is 14 h
    expect(postponeFast(S, w, at(12, 22), "end", at(12, 18))).toMatchObject({ ok: true, h: 14, end: at(13, 12) });
    // refused: before now, before its scheduled time, past its end, under 1 h left, or into the next scheduled fast
    expect(postponeFast(S, w, at(12, 17), "length", at(12, 18))).toMatchObject({ ok: false, why: "past" });
    expect(postponeFast({ ...S }, w, at(12, 19), "length", at(12, 10))).toMatchObject({ ok: false, why: "early", at: at(12, 20) });
    expect(postponeFast(S, w, at(13, 12), "end", at(12, 18))).toMatchObject({ ok: false, why: "late", at: at(13, 12) });
    expect(postponeFast(S, w, at(13, 11, 30), "end", at(12, 18))).toMatchObject({ ok: false, why: "short", at: at(13, 11) });
    expect(postponeFast(S, w, at(13, 6), "length", at(12, 18))).toMatchObject({ ok: false, why: "overlap", at: at(13, 20) });
    // the next day skipped: nothing to run into
    expect(postponeFast({ ...S, skip: ["2026-12-13"] }, w, at(13, 6), "length", at(12, 18))).toMatchObject({ ok: true, end: at(13, 22) });
    // saved, the fast moves everywhere: its start, its hours, what it was scheduled for
    const m = { ...S, moved: [{ day: "2026-12-12", at: iso(at(12, 22)), h: 14 }] };
    expect(next(m, at(12, 18))).toEqual({ at: at(12, 22), h: 14, day: "2026-12-12", skipped: false, movedFrom: at(12, 20) });
    expect(fastStatus(m, [], at(12, 21))).toMatchObject({ kind: "eat", until: at(12, 22) });
    expect(fastStatus(m, [], at(12, 23))).toMatchObject({ kind: "fast", from: at(12, 22), until: at(13, 12) });
    // moved back to its scheduled time: no move left
    expect(postponeFast(m, next(m, at(12, 18)), at(12, 20), "length", at(12, 18))).toMatchObject({ ok: true, move: null });
    // a fast moved past midnight still belongs to its day, and the next day's fast is still logged by itself
    const late = { ...S, auto: true, since: iso(at(12, 9)), moved: [{ day: "2026-12-12", at: iso(at(13, 1)), h: 11 }] };
    expect(fastAutoStep(late, [], at(13, 2))).toEqual({ start: { plan: "custom", targetH: 11, startedAt: iso(at(13, 1)), endedAt: null } });
    expect(fastAutoStep(late, [fast("p", at(13, 1), at(13, 12), 11, { auto: true, plan: "custom" })], at(13, 21))).toMatchObject({ start: { plan: "16:8", startedAt: iso(at(13, 20)) } });
    // cleaned: one per day (the last), old and broken ones dropped
    expect(cleanFastSchedule({ moved: [{ day: "2026-12-12", at: iso(at(12, 21)), h: 16 }, { day: "2026-12-12", at: iso(at(12, 22)), h: 16 }, { day: "2026-11-01", at: iso(at(1, 1)), h: 16 }, { day: "2026-12-11", at: "x", h: 16 }] }, at(12, 9)).moved)
      .toEqual([{ day: "2026-12-12", at: iso(at(12, 22)), h: 16 }]);
  });
  it("says fasting or eating, and for how long", () => {
    expect(fastStatus(S, [], at(12, 21))).toMatchObject({ kind: "fast", from: at(12, 20), until: at(13, 12), win: { day: "2026-12-12" } });
    expect(fastStatus(S, [fast("a", at(12, 20), at(13, 12))], at(13, 14))).toMatchObject({ kind: "eat", from: at(13, 12), until: at(13, 20), scheduled: true, win: { day: "2026-12-13" } });
    // ended early: eating from then until the next start
    expect(fastStatus(S, [fast("a", at(12, 20), at(13, 9))], at(13, 10))).toMatchObject({ kind: "eat", from: at(13, 9), until: at(13, 20), scheduled: true });
    // a skipped day: eating on to the start after it
    expect(fastStatus({ ...S, skip: ["2026-12-12"] }, [], at(12, 21))).toMatchObject({ kind: "eat", until: at(13, 20) });
    expect(fastStatus(S, [fast("r", at(12, 20), null)], at(12, 21))).toBeNull();
    // no schedule: the hours the last window leaves to eat
    const off = { ...S, on: false };
    expect(fastStatus(off, [fast("a", at(12, 0), at(12, 16))], at(12, 18))).toEqual({ kind: "eat", from: at(12, 16), until: at(13, 0), scheduled: false, win: null });
    expect(fastStatus(off, [fast("a", at(12, 0), at(12, 16))], at(13, 1))).toBeNull();
    expect(fastStatus(off, [fast("a", at(10, 0), at(11, 12), 36)], at(11, 13))).toBeNull();
  });
  it("logs the latest window since auto went on, ends what it logged, and leaves the person's own fasts alone", () => {
    const s = { ...S, auto: true, since: iso(at(12, 9)) };
    expect(fastAutoStep(s, [], at(12, 21))).toEqual({ start: { plan: "16:8", targetH: 16, startedAt: iso(at(12, 20)), endedAt: null } });
    // closed through the whole window: logged whole
    expect(fastAutoStep(s, [], at(13, 13))).toEqual({ start: { plan: "16:8", targetH: 16, startedAt: iso(at(12, 20)), endedAt: iso(at(13, 12)) } });
    expect(fastAutoStep(s, [fast("a", at(12, 20), null, 16, { auto: true })], at(13, 12, 30))).toEqual({ end: { id: "a", endedAt: iso(at(13, 12)) } });
    expect(fastAutoStep(s, [fast("m", at(12, 20), null)], at(13, 13))).toBeNull();
    expect(fastAutoStep(s, [fast("a", at(12, 20), at(12, 22), 16, { auto: true })], at(12, 23))).toBeNull();
    expect(fastAutoStep({ ...s, skip: ["2026-12-12"] }, [], at(12, 21))).toBeNull();
    expect(fastAutoStep({ ...s, since: iso(at(12, 21)) }, [], at(12, 22))).toBeNull();
    expect(fastAutoStep({ ...s, auto: false }, [], at(12, 21))).toBeNull();
    // the window's own auto fast with its times changed so it no longer reaches into the window: not logged again
    expect(fastAutoStep(s, [fast("a", at(12, 8), at(12, 19), 16, { auto: true })], at(12, 21))).toBeNull();
  });
  it("shows the last days and the days in a row that reached their length", () => {
    const fs = [fast("a", at(9, 20), at(10, 12)), fast("b", at(10, 20), at(11, 12)), fast("c", at(11, 20), at(12, 2))];
    expect(fastWeek(fs, at(12, 9), undefined, 4).map((d) => d.state)).toEqual(["none", "reached", "reached", "short"]);
    expect(fastStreak(fs, at(12, 9))).toBe(2);
    expect(fastStreak([...fs, fast("d", at(12, 20), at(13, 12))], at(13, 13))).toBe(1);
    expect(fastStreak(fs.slice(0, 2), at(11, 13))).toBe(2);
  });
  it("counts the days in a row on a schedule by its days only, stepping over days off and skipped ones", () => {
    const dow = (d: number) => new Date(2026, 11, d).getDay();
    const s2 = { ...S, days: [dow(9), dow(10), dow(12)].sort() };
    const a = fast("a", at(9, 20), at(10, 12)), b = fast("b", at(10, 20), at(11, 12)), e = fast("e", at(12, 20), at(13, 12));
    expect(fastStreak([a, b, e], at(13, 13), s2)).toBe(3);
    expect(fastStreak([a, b, e], at(13, 13))).toBe(1);
    expect(fastStreak([a, e], at(13, 13), s2)).toBe(1);
    expect(fastStreak([a, e], at(13, 13), { ...s2, skip: ["2026-12-10"] })).toBe(2);
    expect(fastStreak([a, b, e], at(13, 13), { ...s2, on: false })).toBe(1);
    // the last 7 days put a fast on the same day as the run does: with the schedule on, the day it started
    expect(fastWeek([a, b], at(11, 13), s2, 3).map((d) => d.state)).toEqual(["reached", "reached", "none"]);
    expect(fastWeek([a, b], at(11, 13), undefined, 3).map((d) => d.state)).toEqual(["none", "reached", "reached"]);
  });
  it("keeps the days in a row while a scheduled fast is under way", () => {
    const S7 = { ...S, days: [0, 1, 2, 3, 4, 5, 6] };
    const a = fast("a", at(9, 20), at(10, 12)), b = fast("b", at(10, 20), at(11, 12));
    // 10:00 on the 12th: the 11th's window (20:00 to 12:00) isn't over, logged and running or not logged at all
    expect(fastStreak([a, b, fast("c", at(11, 20), null)], at(12, 10), S7)).toBe(2);
    expect(fastStreak([a, b], at(12, 10), S7)).toBe(2);
    // a fast started late and still running past its window keeps its day open too
    expect(fastStreak([a, b, fast("c", at(11, 23), null)], at(12, 14), S7)).toBe(2);
    // once the window is over with no fast that reached it, the run is broken
    expect(fastStreak([a, b], at(12, 13), S7)).toBe(0);
  });
  it("splits hours fasted by day and averages the fasts of the period", () => {
    const fs = [fast("a", at(11, 20), at(12, 12), 16, { hunger: 4, energy: 2 }), fast("b", at(12, 13), at(12, 15), 16, { hunger: 2 })];
    const t = fastTrends(fs, at(12, 18), 2);
    expect(t.perDay.map((d) => d.h)).toEqual([4, 14]);
    expect(t).toMatchObject({ count: 2, avgH: 9, reached: 1, hunger: 3, hungerN: 2, energy: 2, energyN: 1 });
    expect(t).toMatchObject({ hungerLo: 2, hungerHi: 4, energyLo: 2, energyHi: 2 });
  });
});

describe("fast trends without data", () => {
  it("has no rating range", () => {
    const t = fastTrends([], Date.now());
    expect([t.hungerLo, t.hungerHi, t.energyLo, t.energyHi]).toEqual([null, null, null, null]);
  });
});

describe("the window a new fast starts in", () => {
  it("keeps a preset or custom hours and drops anything else", () => {
    expect(cleanFastWindow({ plan: "18:6", targetH: 3 })).toEqual({ plan: "18:6", targetH: 18 });
    expect(cleanFastWindow({ plan: "custom", targetH: 15.04 })).toEqual({ plan: "custom", targetH: 15 });
    expect(cleanFastWindow({ plan: "custom", targetH: 200 })).toBeNull();
    expect(cleanFastWindow({ plan: "5:2" })).toBeNull();
    expect(cleanFastWindow(null)).toBeNull();
  });
  it("follows the schedule, then the chosen window, then the last fast, then 16:8", () => {
    const off = { ...FAST_SCHEDULE_DEFAULT, plan: "20:4", targetH: 20 }, on = { ...off, on: true };
    const chosen = { plan: "14:10", targetH: 14 }, last = { plan: "custom", targetH: 15 };
    expect(nextFastWindow(on, chosen, last)).toEqual({ plan: "20:4", targetH: 20, from: "schedule" });
    expect(nextFastWindow(off, chosen, last)).toEqual({ plan: "14:10", targetH: 14, from: "chosen" });
    expect(nextFastWindow(off, null, last)).toEqual({ plan: "custom", targetH: 15, from: "last" });
    expect(nextFastWindow(off, null)).toEqual({ plan: "16:8", targetH: 16, from: "default" });
  });
});

describe("fasting over a stats period", () => {
  const fs = [
    fast("a", at(1, 20), at(2, 12), 16, { hunger: 2, energy: 4 }), // 16 h, reached
    fast("b", at(2, 20), at(3, 12), 16, { hunger: 4 }), // reached
    fast("c", at(3, 20), at(4, 8), 16), // 12 h, ended early
    fast("d", at(5, 20), at(6, 14), 18), // 18 h, reached
    fast("e", at(10, 20), at(11, 12)), // after the period
  ];
  it("counts the fasts that ended in it: hours, longest, reached, how they felt", () => {
    const p = fastPeriod(fs, at(1, 0), at(7, 0), at(12, 9));
    expect(p).toMatchObject({ count: 4, reached: 3, totalH: 62, avgH: 15.5, hunger: 3, hungerN: 2, hungerLo: 2, hungerHi: 4, energy: 4, energyN: 1 });
    expect(p.longest).toEqual({ id: "d", h: 18, endedAt: iso(at(6, 14)) });
    expect(p.each.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("finds the most days in a row you reached your fast, without and with a schedule", () => {
    // without a schedule a fast counts on the day it ended: the 2nd and 3rd in a row, then the 4th ended early
    expect(fastPeriod(fs, at(1, 0), at(7, 0), at(12, 9)).bestRun).toBe(2);
    // with a schedule a fast counts on the day it started: Tuesday 1st, Wednesday 2nd and Saturday 5th are on it, so
    // the early end on Thursday 3rd, off the schedule, doesn't break the run
    const s = { ...S, days: [2, 3, 6] };
    expect(fastPeriod(fs, at(1, 0), at(7, 0), at(12, 9), s).bestRun).toBe(3);
  });
  it("is empty with no fasts, and all time starts at the first fast", () => {
    expect(fastPeriod([], null, null, at(12, 9))).toMatchObject({ count: 0, totalH: 0, avgH: null, longest: null, bestRun: 0, each: [] });
    expect(fastPeriod(fs, null, null, at(12, 9))).toMatchObject({ count: 5, bestRun: 2 });
  });
});

describe("a schedule's window in words", () => {
  const t24 = (h: string) => h;
  it("gives the fast and the eating hours, across midnight too", () => {
    expect(fastWindowRange({ start: "22:00", targetH: 16 }, t24)).toEqual({ fast: "22:00 - 14:00", eat: "14:00 - 22:00" });
    expect(fastWindowRange({ start: "08:00", targetH: 12 }, t24)).toEqual({ fast: "08:00 - 20:00", eat: "20:00 - 08:00" });
    expect(fastWindowRange({ start: "20:30", targetH: 13.5 }, t24)).toEqual({ fast: "20:30 - 10:00", eat: "10:00 - 20:30" });
  });
  it("uses the person's clock", () => {
    const t12 = (h: string) => { const n = Number(h.slice(0, 2)); return `${n % 12 || 12}:${h.slice(3)} ${n < 12 ? "AM" : "PM"}`; };
    expect(fastWindowRange({ start: "22:00", targetH: 16 }, t12)).toEqual({ fast: "10:00 PM - 2:00 PM", eat: "2:00 PM - 10:00 PM" });
  });
});

describe("a fast's progress", () => {
  const f = { startedAt: "2026-12-12T22:00:00.000Z", endedAt: null, targetH: 16 };
  const at = (iso: string) => Date.parse(iso);
  it("counts the time so far and the time left, and when it ends", () => {
    const p = fastProgress(f, at("2026-12-13T10:00:00.000Z"));
    expect(p).toMatchObject({ sofar: 12 * 3600, left: 4 * 3600, over: 0, pct: 0.75, reached: false });
    expect(p.endsAt).toBe(at("2026-12-13T14:00:00.000Z"));
  });
  it("counts the time past its length once reached", () => {
    expect(fastProgress(f, at("2026-12-13T14:45:00.000Z"))).toMatchObject({ left: 0, over: 45 * 60, reached: true });
  });
  it("stands where an ended fast ended", () => {
    expect(fastProgress({ ...f, endedAt: "2026-12-13T08:00:00.000Z" }, at("2026-12-14T00:00:00.000Z"))).toMatchObject({ sofar: 10 * 3600, left: 6 * 3600, reached: false });
  });
  it("takes a custom length in part hours", () => {
    expect(fastProgress({ ...f, targetH: 13.5 }, at("2026-12-12T22:00:00.000Z"))).toMatchObject({ endsAt: at("2026-12-13T11:30:00.000Z"), left: 13.5 * 3600, pct: 0 });
  });
  // the running-fast bar's countdown (M-315): the time left falls by a second each second, the time so far and the time
  // left always add up to the length, and at the length it reads 0 and turns into the time over it
  it("counts down to the second and turns into the time over at the length", () => {
    const end = at("2026-12-13T14:00:00.000Z");
    expect(fastProgress(f, end - 61_000)).toMatchObject({ left: 61, over: 0, reached: false });
    expect(fastProgress(f, end - 60_000)).toMatchObject({ left: 60, over: 0, reached: false });
    const a = fastProgress(f, at("2026-12-13T03:17:41.000Z"));
    expect(a.sofar + a.left).toBe(16 * 3600);
    expect(fastProgress(f, end)).toMatchObject({ left: 0, over: 0, reached: true });
    expect(fastProgress(f, end + 1000)).toMatchObject({ left: 0, over: 1, reached: true });
  });
  it("ends days later for a long fast, past every midnight", () => {
    const p = fastProgress({ ...f, targetH: 72 }, at("2026-12-13T00:05:00.000Z"));
    expect(p.endsAt).toBe(at("2026-12-15T22:00:00.000Z"));
    expect(p.left).toBe(72 * 3600 - 2 * 3600 - 5 * 60);
    expect(hms(p.left)).toBe("69:55:00");
    // left running for days past its length
    expect(hms(fastProgress({ ...f, targetH: 72 }, at("2026-12-17T01:00:00.000Z")).over)).toBe("27:00:00");
    // under an hour still shows the hours, so 45 minutes never reads like 45 hours
    expect(hms(fastProgress(f, at("2026-12-13T14:45:12.000Z")).over)).toBe("0:45:12");
  });
  it("ends at the same moment whatever the clock's time zone or a change to summer time", () => {
    // 29 Mar 2026: Europe's clocks go forward at 01:00 UTC; the length is real hours, so the end is 16 h after the start
    const g = { ...f, startedAt: "2026-03-28T22:00:00.000Z" };
    expect(fastProgress(g, at("2026-03-29T06:00:00.000Z"))).toMatchObject({ endsAt: at("2026-03-29T14:00:00.000Z"), left: 8 * 3600 });
    expect(fastProgress({ ...g, startedAt: "2026-03-29T00:00:00.000+02:00" }, at("2026-03-29T00:00:00.000+02:00")).endsAt).toBe(at("2026-03-29T14:00:00.000Z"));
  });
});
