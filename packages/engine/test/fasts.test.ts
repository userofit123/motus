// Fasting (M-301): one fast runs at a time, ends with its length kept, and fasting goals count it; a fast is never training.
import { describe, it, expect, beforeAll } from "vitest";
import { createEngine, replica, type Engine } from "../src/index";
import { pgliteDb } from "../src/adapters/pglite";
import { uuidv7 } from "../src/ids";
import { migrate } from "../src/migrate";

let eng: Engine, U: string;
const send = (method: string, path: string, body?: unknown) => eng.handle({ method, path, body, userId: U });
const call = async (method: string, path: string, body?: unknown) => {
  const r = await send(method, path, body);
  if (r.status !== 200) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as any;
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
beforeAll(async () => {
  eng = await createEngine(await pgliteDb("memory://"));
  U = uuidv7();
  await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'u')", [U]);
}, 120000);

describe("fasts", () => {
  it("starts one fast at a time, takes a preset's hours and ends it", async () => {
    const f = await call("POST", "/fasts", { plan: "16:8", targetH: 99, startedAt: hoursAgo(40) });
    expect(f.targetH).toBe(16);
    expect(f.endedAt).toBeNull();
    expect((await send("POST", "/fasts", { plan: "omad" })).status).toBe(400);
    const done = await call("PUT", `/fasts/${f.id}`, { endedAt: hoursAgo(23) });
    expect(done.endedAt).not.toBeNull();
    expect((await call("GET", "/fasts"))[0].id).toBe(f.id);
  });
  it("reads one fast on its own, with when the next one started", async () => {
    const [f] = await call("GET", "/fasts");
    const one = await call("GET", `/fasts/${f.id}`);
    expect(one.id).toBe(f.id);
    expect(one.nextStartedAt).toBeNull();
    expect((await send("GET", `/fasts/${uuidv7()}`)).status).toBe(404);
  });
  it("keeps a custom length within 1-72 h and refuses times in the future or an end before the start", async () => {
    expect((await send("POST", "/fasts", { plan: "custom", targetH: 100 })).status).toBe(400);
    expect((await send("POST", "/fasts", { plan: "custom", targetH: 15, startedAt: new Date(Date.now() + 3600000).toISOString() })).status).toBe(400);
    const f = await call("POST", "/fasts", { plan: "custom", targetH: 15, startedAt: hoursAgo(10) });
    expect(f.targetH).toBe(15);
    expect((await send("PUT", `/fasts/${f.id}`, { endedAt: hoursAgo(11) })).status).toBe(400);
    await call("PUT", `/fasts/${f.id}`, { endedAt: new Date().toISOString() });
  });
  it("refuses a fast that overlaps another, when starting or when editing times", async () => {
    // finished so far: 40 h to 23 h ago, and 10 h ago to now
    const [second, first] = await call("GET", "/fasts");
    const starts = await send("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(5) });
    expect(starts.status).toBe(400);
    expect(JSON.stringify(starts.body)).toContain("overlaps another fast");
    expect((await send("PUT", `/fasts/${first.id}`, { endedAt: hoursAgo(9) })).status).toBe(400);
    expect((await send("PUT", `/fasts/${second.id}`, { startedAt: hoursAgo(30) })).status).toBe(400);
    // touching or clear of the others is fine
    expect((await send("PUT", `/fasts/${first.id}`, { endedAt: hoursAgo(12) })).status).toBe(200);
    await call("PUT", `/fasts/${first.id}`, { endedAt: hoursAgo(23) });
    // one ending exactly when the next starts is fine
    expect((await send("PUT", `/fasts/${first.id}`, { endedAt: second.startedAt })).status).toBe(200);
    await call("PUT", `/fasts/${first.id}`, { endedAt: hoursAgo(23) });
  });
  it("counts finished fasts in fasting goals, and never as training", async () => {
    const g = await call("POST", "/goals", { metric: "fasts", target: 3, period: "month" });
    const h = await call("POST", "/goals", { metric: "fasting_h", target: 20, period: "month" });
    // the 17 h 16:8 fast reached its length; the 10 h custom one (15 h aimed for) didn't
    expect((await call("GET", `/goals/${g.id}`)).progress.current).toBe(1);
    expect((await call("GET", `/goals/${h.id}`)).progress.current).toBeCloseTo(27, 0);
    expect((await call("GET", `/goals/${g.id}/detail`)).log.map((x: any) => x.kind)).toEqual(["fast"]);
    const active = await call("POST", "/goals", { metric: "active_minutes", target: 150, period: "week" });
    expect((await call("GET", `/goals/${active.id}`)).progress.current).toBe(0);
  });
  it("deletes a fast", async () => {
    const [f] = await call("GET", "/fasts");
    await call("DELETE", `/fasts/${f.id}`);
    expect((await send("DELETE", `/fasts/${f.id}`)).status).toBe(404);
  });
  it("reads the band's data over a fast: the heart rate cut to its time, and the nights inside it", async () => {
    for (const f of await call("GET", "/fasts")) await call("DELETE", `/fasts/${f.id}`);
    const q = (sql: string, args: unknown[]) => eng.db.admin.query(sql, args);
    // a 16:8 fast over midnight (UTC clock, tz 0): 20:00 on 1 Dec to 12:00 on 2 Dec
    const f = await call("POST", "/fasts", { plan: "16:8", startedAt: "2026-12-01T20:00:00Z" });
    await call("PUT", `/fasts/${f.id}`, { endedAt: "2026-12-02T12:00:00Z" });
    const at = (iso: string) => Date.parse(iso) / 1000;
    await q("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, '2026-12-01', $2), ($1, '2026-12-02', $3)", [U,
      JSON.stringify([[at("2026-12-01T19:55:00Z"), 90], [at("2026-12-01T20:00:00Z"), 70], [at("2026-12-01T23:55:00Z"), 60]]),
      JSON.stringify([[at("2026-12-02T00:00:00Z"), 58], [at("2026-12-02T11:55:00Z"), 75], [at("2026-12-02T12:00:00Z"), 99]])]);
    // the night of 1-2 Dec inside it, the night before outside; resting HR and HRV filed under the day woken up
    await q("INSERT INTO daily_logs (user_id, date, kind, value, source) VALUES ($1, '2026-12-01', 'sleep_h', 7, 'health_connect'), ($1, '2026-12-02', 'sleep_h', 7.5, 'manual'), ($1, '2026-12-01', 'resting_hr', 60, 'health_connect'), ($1, '2026-12-02', 'resting_hr', 52, 'health_connect'), ($1, '2026-12-02', 'hrv', 48, 'health_connect')", [U]);
    await q("INSERT INTO sleep_nights (user_id, date, start_at, end_at, asleep_min, awake_min) VALUES ($1, '2026-12-01', '2026-11-30T23:00:00Z', '2026-12-01T06:00:00Z', 400, 20), ($1, '2026-12-02', '2026-12-01T23:30:00Z', '2026-12-02T07:00:00Z', 420, 30)", [U]);
    const h = await eng.handle({ method: "GET", path: `/fasts/${f.id}/health`, query: { tz: "0" }, userId: U });
    expect(h.status).toBe(200);
    const b = h.body as any;
    expect(b.hr.map((p: [number, number]) => p[1])).toEqual([70, 60, 58, 75]);
    // the person's own 7.5 h of sleep, not the band's 420 minutes
    expect(b.nights).toEqual([{ date: "2026-12-02", sleep: { startAt: "2026-12-01T23:30:00.000Z", endAt: "2026-12-02T07:00:00.000Z", asleepMin: 450 }, restingHr: 52, hrv: 48 }]);
    expect(b.until).toBe("2026-12-02T12:00:00.000Z");
    await call("DELETE", `/fasts/${f.id}`);
  });
  it("sums up the heart rate in each phase over the fasts that ended in a period, in one go", async () => {
    for (const f of await call("GET", "/fasts")) await call("DELETE", `/fasts/${f.id}`);
    const at = (iso: string) => Date.parse(iso) / 1000;
    // a 20 h fast from 18:00 on 3 Dec: digesting to 22:00, early fasting to 06:00, fat burning to 12:00, ketosis after
    const a = await call("POST", "/fasts", { plan: "custom", targetH: 20, startedAt: "2026-12-03T18:00:00Z", endedAt: "2026-12-04T14:00:00Z" });
    // a 13 h fast from 20:00 on 5 Dec: fat burning from 08:00 (its last hour)
    const b = await call("POST", "/fasts", { plan: "custom", targetH: 13, startedAt: "2026-12-05T20:00:00Z", endedAt: "2026-12-06T09:00:00Z" });
    // one that ended before the period: left out
    const old = await call("POST", "/fasts", { plan: "16:8", startedAt: "2026-11-20T20:00:00Z", endedAt: "2026-11-21T12:00:00Z" });
    await eng.db.admin.query("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, '2026-11-21', $2), ($1, '2026-12-03', $3), ($1, '2026-12-04', $4), ($1, '2026-12-06', $5) ON CONFLICT (user_id, date) DO UPDATE SET hr = EXCLUDED.hr", [U,
      JSON.stringify([[at("2026-11-21T08:00:00Z"), 100]]),
      // before the fast, then digesting (from its very start) and a 0 that is no reading
      JSON.stringify([[at("2026-12-03T17:55:00Z"), 120], [at("2026-12-03T18:00:00Z"), 80], [at("2026-12-03T21:55:00Z"), 70], [at("2026-12-03T23:00:00Z"), 0]]),
      // early fasting from 22:00 (as above, at 23:00) - here 05:55; fat burning 06:00-12:00; ketosis 12:00 on; after its end
      JSON.stringify([[at("2026-12-04T05:55:00Z"), 60], [at("2026-12-04T06:00:00Z"), 58], [at("2026-12-04T11:00:00Z"), 62], [at("2026-12-04T13:55:00Z"), 56], [at("2026-12-04T14:00:00Z"), 90]]),
      // the second fast: early fasting, then fat burning in its last hour
      JSON.stringify([[at("2026-12-06T02:00:00Z"), 64], [at("2026-12-06T08:30:00Z"), 50]])]);
    const r = await eng.handle({ method: "GET", path: "/fasts/phase-heart", query: { from: "2026-12-01T00:00:00Z", to: "2026-12-10T00:00:00Z" }, userId: U });
    expect(r.status).toBe(200);
    const h = r.body as any;
    expect(h.phases.map((p: any) => p.id)).toEqual(["fed", "early", "fat", "ketosis", "autophagy"]);
    expect(h.phases[0]).toEqual({ id: "fed", avg: 75, min: 70, max: 80, n: 2, fasts: 1 });
    expect(h.phases[1]).toEqual({ id: "early", avg: 62, min: 60, max: 64, n: 2, fasts: 2 });
    expect(h.phases[2]).toEqual({ id: "fat", avg: 57, min: 50, max: 62, n: 3, fasts: 2 });
    expect(h.phases[3]).toEqual({ id: "ketosis", avg: 56, min: 56, max: 56, n: 1, fasts: 1 });
    expect(h.phases[4]).toEqual({ id: "autophagy", avg: null, min: null, max: null, n: 0, fasts: 0 });
    expect(h.all).toEqual({ avg: 63, min: 50, max: 80, n: 8, fasts: 2 });
    // a period with fasts but no readings: nothing to show
    const none = (await eng.handle({ method: "GET", path: "/fasts/phase-heart", query: { from: "2026-12-07T00:00:00Z", to: "2026-12-10T00:00:00Z" }, userId: U })).body as any;
    expect(none.all).toBeNull();
    expect(none.phases.every((p: any) => p.n === 0)).toBe(true);
    for (const f of [a, b, old]) await call("DELETE", `/fasts/${f.id}`);
    await eng.db.admin.query("DELETE FROM hr_days WHERE user_id = $1", [U]);
  });
  it("reads a running fast up to now, and has nothing to show without band data", async () => {
    const f = await call("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(3) });
    const now = Date.now() / 1000;
    const empty = (await eng.handle({ method: "GET", path: `/fasts/${f.id}/health`, query: { tz: "0" }, userId: U })).body as any;
    expect(empty.hr).toEqual([]);
    expect(empty.nights).toEqual([]);
    // a reading an hour ago is in; one five hours ago, before the fast, is not
    await eng.db.admin.query("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, current_date, $2) ON CONFLICT (user_id, date) DO UPDATE SET hr = EXCLUDED.hr",
      [U, JSON.stringify([[Math.round(now - 5 * 3600), 80], [Math.round(now - 3600), 64]])]);
    const b = (await eng.handle({ method: "GET", path: `/fasts/${f.id}/health`, query: { tz: "0" }, userId: U })).body as any;
    expect(Date.parse(b.until)).toBeGreaterThan(Date.now() - 60000);
    expect(b.hr.map((p: [number, number]) => p[1])).toEqual([64]);
    await call("DELETE", `/fasts/${f.id}`);
  });
  it("starts only one of two starts sent at once (a double tap), and the table refuses a second running fast", async () => {
    const both = await Promise.all([send("POST", "/fasts", { plan: "16:8" }), send("POST", "/fasts", { plan: "16:8" })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(JSON.stringify(both.find((r) => r.status === 400)!.body)).toContain("A fast is already running. End it first.");
    const running = (await call("GET", "/fasts")).filter((f: any) => !f.endedAt);
    expect(running).toHaveLength(1);
    // past the start's own check (two servers' requests at the same moment) the index still says no
    await expect(eng.db.admin.query("INSERT INTO fasts (id, user_id, started_at, target_h) VALUES ($1, $2, now() - interval '1 hour', 16)", [uuidv7(), U]))
      .rejects.toThrow(/fasts_one_running/);
    await call("DELETE", `/fasts/${running[0].id}`);
  });
  it("lists only the fasts that reach into a span when asked for one, however old", async () => {
    const day = (d: number, h: number) => new Date(Date.UTC(2020, 0, d, h)).toISOString();
    const old = await call("POST", "/fasts", { plan: "custom", targetH: 16, startedAt: day(1, 20) });
    await call("PUT", `/fasts/${old.id}`, { endedAt: day(2, 12) });
    const inSpan = (from: string, to: string) => eng.handle({ method: "GET", path: "/fasts", query: { from, to }, userId: U }).then((r) => (r.body as any[]).map((f) => f.id));
    expect(await inSpan(day(2, 0), day(3, 0))).toEqual([old.id]);
    expect(await inSpan(day(1, 0), day(1, 20))).toEqual([]);
    expect(await inSpan(day(2, 12), day(3, 0))).toEqual([]);
    await call("DELETE", `/fasts/${old.id}`);
  });
  it("migration 057 ends an older running fast when the next one started, then keeps one running", async () => {
    const db = await pgliteDb("memory://");
    await migrate(db, "056_fasts");
    const u = uuidv7(), [a, b] = [uuidv7(), uuidv7()];
    await db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'm')", [u]);
    await db.admin.query("INSERT INTO fasts (id, user_id, started_at, target_h) VALUES ($1, $3, '2026-12-01T20:00:00Z', 16), ($2, $3, '2026-12-01T20:00:05Z', 16)", [a, b, u]);
    await migrate(db);
    const rows = (await db.admin.query("SELECT id, ended_at FROM fasts ORDER BY started_at")).rows;
    expect(rows.map((r: any) => [r.id, r.ended_at && new Date(r.ended_at).toISOString()])).toEqual([[a, "2026-12-01T20:00:05.000Z"], [b, null]]);
    await db.close();
  });
  it("logs a whole fast the schedule kept (auto), and keeps how a fast felt", async () => {
    const f = await call("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(70), endedAt: hoursAgo(54), auto: true });
    expect(f.auto).toBe(true);
    expect(f.endedAt).not.toBeNull();
    expect((await send("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(60), endedAt: hoursAgo(50) })).status).toBe(400);
    const felt = await call("PUT", `/fasts/${f.id}`, { hunger: 4, energy: 2, note: "  Hungry at 10  " });
    expect([felt.hunger, felt.energy, felt.note]).toEqual([4, 2, "Hungry at 10"]);
    expect((await send("PUT", `/fasts/${f.id}`, { hunger: 6 })).status).toBe(400);
    // a blank note is kept as "": asked and answered (or skipped), so no other device asks again
    const kept = await call("PUT", `/fasts/${f.id}`, { energy: null, note: "  " });
    expect([kept.hunger, kept.energy, kept.note, kept.auto]).toEqual([4, null, "", true]);
    expect((await call("POST", "/fasts", { plan: "12:12", startedAt: hoursAgo(1) })).auto).toBe(false);
    await call("DELETE", `/fasts/${(await call("GET", "/fasts"))[0].id}`);
    await call("DELETE", `/fasts/${f.id}`);
  });
  it("logs a scheduled fast once with the same id everywhere, and nothing for a skipped day", async () => {
    const start = hoursAgo(30), body = { plan: "16:8", startedAt: start, endedAt: hoursAgo(14), auto: true };
    const f = await call("POST", "/fasts", body);
    // a second device or tab, or the same start sent again: refused quietly, nothing added
    const again = await send("POST", "/fasts", body);
    expect([again.status, (again.body as any).error ?? (again.body as any).message]).toEqual([400, "This scheduled fast is already logged"]);
    expect((await call("GET", "/fasts")).filter((x: any) => x.auto)).toHaveLength(1);
    // the id comes from the person and the start: another copy works out the same one, so a sync meets the same row
    const fid = (await eng.db.admin.query("SELECT md5($1 || ':fast-auto:' || $2)::uuid::text AS id", [U, new Date(start).toISOString()])).rows[0].id;
    expect(f.id).toBe(fid);
    // the table itself refuses a second auto fast at the same start under another id (an older app's copy)
    await expect(eng.db.admin.query("INSERT INTO fasts (id, user_id, started_at, ended_at, target_h, plan, auto) VALUES ($1, $2, $3, $4, 16, '16:8', true)",
      [uuidv7(), U, start, hoursAgo(14)])).rejects.toThrow(/fasts_auto_once/);
    // deleted and skipped: the day's auto fast isn't logged again (tz 0: the day is the start's UTC date)
    await call("DELETE", `/fasts/${f.id}`);
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [start.slice(0, 10)] } });
    const tz0 = (b: unknown) => eng.handle({ method: "POST", path: "/fasts", query: { tz: "0" }, body: b, userId: U });
    const skipped = await tz0(body);
    expect(skipped.status).toBe(400);
    expect(await call("GET", "/fasts")).toEqual([]);
    // a fast started by hand on that day is still fine
    const own = await tz0({ ...body, auto: false });
    expect(own.status).toBe(200);
    await call("DELETE", `/fasts/${(own.body as any).id}`);
    await call("PUT", "/settings", { fastSchedule: { on: false, skip: [] } });
  });
  it("logs a postponed scheduled fast by the day it was scheduled on, with the minutes left to its end (M-321)", async () => {
    // scheduled for a day (UTC, tz 0), postponed past that midnight to keep its end: 10.75 h of its own
    // 01:00 UTC five days ago (clear of the other tests' fasts), scheduled for 22:00 the evening before
    const d = new Date(); d.setUTCHours(1, 0, 0, 0); d.setUTCDate(d.getUTCDate() - 5);
    const start = d.toISOString(), sched = new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 10), next = start.slice(0, 10);
    const tz0 = (b: unknown) => eng.handle({ method: "POST", path: "/fasts", query: { tz: "0" }, body: b, userId: U });
    const body = { plan: "custom", targetH: 10.75, startedAt: start, endedAt: new Date(d.getTime() + 10.75 * 3600000).toISOString(), auto: true };
    // its scheduled day skipped: refused, even though it now starts on the next day
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [sched], moved: [{ day: sched, at: start, h: 10.75 }] } });
    expect((await tz0(body)).status).toBe(400);
    // the day it starts on skipped instead: that is another fast's day, so this one is logged, to the hundredth
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [next], moved: [{ day: sched, at: start, h: 10.75 }] } });
    const r = await tz0(body);
    expect([r.status, (r.body as any).targetH]).toEqual([200, 10.75]);
    await call("DELETE", `/fasts/${(r.body as any).id}`);
    await call("PUT", "/settings", { fastSchedule: { on: false, skip: [], moved: [] } });
  });
  it("keeps a scheduled fast deleted when a copy that logged it before hearing pushes it later", async () => {
    const start = hoursAgo(30), body = { plan: "16:8", startedAt: start, endedAt: hoursAgo(14), auto: true };
    const f = await call("POST", "/fasts", body);
    const row = (await eng.db.admin.query("SELECT to_jsonb(x) AS r FROM fasts x WHERE id = $1", [f.id])).rows[0].r;
    await call("DELETE", `/fasts/${f.id}`);
    // the phone's copy of the same window (same id), changed after the deletion on its clock: refused, the phone gets the deletion
    const push = (r: Record<string, unknown>, at = new Date().toISOString()) =>
      call("POST", "/sync/push", { device: "phone", tz: 0, changes: [{ tbl: "fasts", pk: { id: f.id }, op: "upsert", at, row: r }] });
    const res = await push(row);
    expect([res.applied, res.failed]).toEqual([0, []]);
    expect(res.rejected).toMatchObject([{ tbl: "fasts", op: "delete", row: null }]);
    expect(await call("GET", "/fasts")).toEqual([]);
    // its day skipped (as deleting it in the app does): still refused
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [start.slice(0, 10)] } });
    expect((await push(row)).applied).toBe(0);
    // "Don't skip": the day is off the skip list, so the window may be logged again
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [] } });
    expect((await push(row)).applied).toBe(1);
    await call("DELETE", `/fasts/${f.id}`);
    // never logged here, but its day skipped meanwhile on another device: refused too
    const other = { ...row, id: uuidv7(), started_at: hoursAgo(80), ended_at: hoursAgo(64) };
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [String(other.started_at).slice(0, 10)] } });
    expect((await call("POST", "/sync/push", { device: "phone", tz: 0, changes: [{ tbl: "fasts", pk: { id: other.id }, op: "upsert", at: new Date().toISOString(), row: other }] })).applied).toBe(0);
    await call("PUT", "/settings", { fastSchedule: { on: false, skip: [] } });
    expect(await call("GET", "/fasts")).toEqual([]);
  });
  it("drops a scheduled start sent while a fast started by hand runs here, without an error", async () => {
    const own = await call("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(2) });
    const auto = { id: uuidv7(), user_id: U, started_at: hoursAgo(1), ended_at: null, target_h: 16, plan: "16:8", auto: true, hunger: null, energy: null, note: null };
    const res = await call("POST", "/sync/push", { device: "phone", tz: 0, changes: [{ tbl: "fasts", pk: { id: auto.id }, op: "upsert", at: new Date().toISOString(), row: auto }] });
    expect([res.applied, res.failed, res.rejected.map((x: any) => x.op)]).toEqual([0, [], ["delete"]]);
    expect((await call("GET", "/fasts")).map((x: any) => x.id)).toEqual([own.id]);
    await call("DELETE", `/fasts/${own.id}`);
  });
  it("takes \"Don't skip\" and the scheduled fast it lets back in, sent or pulled together", async () => {
    const start = hoursAgo(30), day = start.slice(0, 10), body = { plan: "16:8", startedAt: start, endedAt: hoursAgo(14), auto: true };
    // the phone sends both at once: its day off the skip list, and the fast logged again after the deletion here
    const f = await call("POST", "/fasts", body);
    const row = (await eng.db.admin.query("SELECT to_jsonb(x) AS r FROM fasts x WHERE id = $1", [f.id])).rows[0].r;
    await call("DELETE", `/fasts/${f.id}`);
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [day] } });
    const at = new Date(Date.now() + 1000).toISOString();
    const settings = { user_id: U, data: { fastSchedule: { on: true, skip: [] } }, updated_at: at };
    const res = await call("POST", "/sync/push", { device: "phone", tz: 0, changes: [
      { tbl: "user_settings", pk: { user_id: U }, op: "upsert", at, row: settings },
      { tbl: "fasts", pk: { id: f.id }, op: "upsert", at, row }] });
    expect([res.applied, res.failed, res.rejected]).toEqual([2, [], []]);
    expect((await call("GET", "/fasts")).map((x: any) => x.id)).toEqual([f.id]);
    // a device that still skips the day pulls both in one go: it keeps the fast, and sends no deletion back
    await call("DELETE", `/fasts/${f.id}`);
    const localDay = new Date(Date.parse(start) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [localDay] } });
    const dev = await createEngine(await pgliteDb("memory://"), { mode: "local", seed: false });
    const cat = await call("GET", "/sync/catalog");
    await replica.loadCatalog(dev.db, cat.stamp, cat.rows);
    const device = (await replica.loadSnapshot(dev.db, await call("GET", "/sync/snapshot"))).device;
    await call("PUT", "/settings", { fastSchedule: { on: true, skip: [] } });
    const g = await call("POST", "/fasts", body);
    const p = await eng.handle({ method: "GET", path: "/sync/pull", query: { since: String((await replica.replicaMeta(dev.db)).cursor), device }, userId: U });
    const changes = (p.body as any).changes;
    expect(changes.map((c: any) => c.tbl).sort()).toEqual(["fasts", "user_settings"]);
    await replica.applyRemote(dev.db, U, changes, (p.body as any).cursor);
    expect((await dev.db.admin.query("SELECT id FROM fasts")).rows.map((x: any) => x.id)).toEqual([g.id]);
    expect((await replica.localChanges(dev.db)).changes.filter((c) => c.tbl === "fasts")).toEqual([]);
    await call("DELETE", `/fasts/${g.id}`);
    await call("PUT", "/settings", { fastSchedule: { on: false, skip: [] } });
  });
  it("takes a fast ended by hand and a scheduled one started after it in one send", async () => {
    const own = await call("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(3) });
    const ended = { ...(await eng.db.admin.query("SELECT to_jsonb(x) AS r FROM fasts x WHERE id = $1", [own.id])).rows[0].r, ended_at: hoursAgo(2) };
    const auto = { id: uuidv7(), user_id: U, started_at: hoursAgo(1), ended_at: null, target_h: 16, plan: "16:8", auto: true, hunger: null, energy: null, note: null };
    const at = new Date(Date.now() + 1000).toISOString();
    const res = await call("POST", "/sync/push", { device: "phone", tz: 0, changes: [
      { tbl: "fasts", pk: { id: own.id }, op: "upsert", at, row: ended },
      { tbl: "fasts", pk: { id: auto.id }, op: "upsert", at, row: auto }] });
    expect([res.applied, res.failed, res.rejected]).toEqual([2, [], []]);
    expect((await call("GET", "/fasts")).filter((x: any) => x.endedAt == null && x.ended_at == null).map((x: any) => x.id)).toEqual([auto.id]);
    for (const id of [own.id, auto.id]) await call("DELETE", `/fasts/${id}`);
  });
  it("refuses a note that isn't text", async () => {
    const f = await call("POST", "/fasts", { plan: "16:8", startedAt: hoursAgo(80), endedAt: hoursAgo(64) });
    expect((await send("PUT", `/fasts/${f.id}`, { note: 42 })).status).toBe(400);
    expect((await send("PUT", `/fasts/${f.id}`, { note: { a: 1 } })).status).toBe(400);
    expect((await call("PUT", `/fasts/${f.id}`, { note: null })).note).toBeNull();
    await call("DELETE", `/fasts/${f.id}`);
  });
});
