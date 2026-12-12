// Health Connect import: daily steps and sleep, weight and exercise sessions from the phone.
import { describe, it, expect, beforeAll } from "vitest";
import { createEngine, type Engine } from "../src/index";
import { pgliteDb } from "../src/adapters/pglite";
import { migrate } from "../src/migrate";
import { withUser } from "../src/db";
import { uuidv7 } from "../src/ids";
import { overrule, applyChanges } from "../src/sync/core";
import { heartRate, plausibleSteps, exerciseHr, readiness, readHrDay } from "../src/modules/health";

let eng: Engine, U: string;
/** An import that changed nothing. */
const NONE = { steps: 0, sleep: 0, sleepNights: 0, restingHr: 0, spo2: 0, hrv: 0, distance: 0, activeKcal: 0, hydration: 0, vo2max: 0, weight: 0, bodyFat: 0, activities: 0, hrDays: 0 };
const NO_NEW = { vo2max: false, hrDay: false, bodyFat: false, hydration: false };
const call = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => {
  const r = await eng.handle({ method, path, body, query, userId: U });
  if (r.status !== 200) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as any;
};
const send = async (status: number, method: string, path: string, body?: unknown) => {
  const r = await eng.handle({ method, path, body, userId: U });
  expect(r.status).toBe(status);
};
const log = async (q: Record<string, string> = {}) => (await call("GET", "/health/imports", undefined, { tz: "0", ...q }));
const entry = async (key: string) => (await log({ limit: "200" })).items.find((x: any) => x.key === key);
const daily = async (kind: string) => (await call("GET", "/daily", undefined, { from: "2026-10-01", tz: "0" })).filter((x: any) => x.kind === kind);
beforeAll(async () => {
  eng = await createEngine(await pgliteDb("memory://"));
  U = uuidv7();
  await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'u')", [U]);
}, 120000);

describe("health connect import", () => {
  it("fills steps and sleep, updates them on the next sync, and keeps a typed value in use beside the synced one", async () => {
    await call("PUT", "/daily", { date: "2026-10-02", kind: "steps", value: 1200 }); // typed by hand
    const r = await call("POST", "/health/import", {
      steps: [{ date: "2026-10-01", value: 8000 }, { date: "2026-10-02", value: 9500 }],
      sleep: [{ date: "2026-10-01", hours: 7.34 }],
    });
    // the typed day's synced value is stored too (039): nothing from the band is skipped
    expect(r).toMatchObject({ steps: 2, sleep: 1 });
    const steps = await daily("steps");
    expect(steps.find((x: any) => x.date === "2026-10-01")).toMatchObject({ value: 8000, source: "health_connect", typed: null, synced: 8000 });
    expect(steps.find((x: any) => x.date === "2026-10-02")).toMatchObject({ value: 1200, source: "manual", typed: 1200, synced: 9500, chosen: null });
    expect(Number((await daily("sleep_h"))[0].value)).toBe(7.3);

    // later in the day the count grew; an unchanged day is not counted as a change
    const again = await call("POST", "/health/import", { steps: [{ date: "2026-10-01", value: 8600 }], sleep: [{ date: "2026-10-01", hours: 7.3 }] });
    expect(again).toMatchObject({ steps: 1, sleep: 0 });
    expect((await daily("steps")).find((x: any) => x.date === "2026-10-01").value).toBe(8600);
  });

  it("adds a weight reading once", async () => {
    const w = { weight: [{ at: "2026-10-03T07:00:00Z", kg: 80.456 }] };
    expect((await call("POST", "/health/import", w)).weight).toBe(1);
    expect((await call("POST", "/health/import", w)).weight).toBe(0);
    const body = await call("GET", "/body", undefined, { kind: "weight" });
    expect(body.map((x: any) => Number(x.value))).toEqual([80.46]);
  });

  it("adds sessions as activities once, keeps edits, and files unknown types under Other", async () => {
    const s = { id: "abc", type: "run", start: "2026-10-04T06:00:00Z", end: "2026-10-04T06:30:00Z", distanceM: 5000, steps: 5200, avgHr: 150, calories: 320 };
    const odd = { id: "def", type: "kitesurf", start: "2026-10-05T10:00:00Z", end: "2026-10-05T11:00:00Z" };
    expect((await call("POST", "/health/import", { sessions: [s, odd] })).activities).toBe(2);
    const list = await call("GET", "/activities", undefined, { from: "2026-10-04" });
    const run = list.find((a: any) => a.type === "run");
    expect(run).toMatchObject({ durationS: 1800, steps: 5200, avgHr: 150, source: "health_connect" });
    expect(list.map((a: any) => a.type).sort()).toEqual(["other", "run"]);

    await call("PUT", `/activities/${run.id}`, { ...run, type: "run", name: "Morning run" });
    expect((await call("POST", "/health/import", { sessions: [s] })).activities).toBe(0);
    expect((await call("GET", `/activities/${run.id}`)).name).toBe("Morning run");
  });

  it("lists what came in, newest first, a page at a time", async () => {
    const all = await log();
    expect(all.items.map((x: any) => x.key)).toEqual([
      "activity:def", "activity:abc", "weight:2026-10-03T07:00:00.000Z", "steps:2026-10-02", "steps:2026-10-01", "sleep:2026-10-01",
    ]);
    expect(all.cursor).toBeNull();
    const steps = all.items.find((x: any) => x.key === "steps:2026-10-01");
    expect(steps).toMatchObject({ date: "2026-10-01", at: null, value: 8600, activity: null, ref: null, edited: false });
    expect(all.items.find((x: any) => x.kind === "sleep").value).toBe(7.3);
    expect(all.items.find((x: any) => x.kind === "weight")).toMatchObject({ date: "2026-10-03", at: "2026-10-03T07:00:00.000Z", value: 80.46, edited: false });
    const run = all.items.find((x: any) => x.key === "activity:abc");
    expect(run).toMatchObject({ date: "2026-10-04", value: null, activity: { type: "run", name: "Morning run", durationS: 1800, distanceM: 5000, steps: 5200, avgHr: 150 } });
    expect(run.ref).toBe(run.activity.id);
    // the typed day (2026-10-02) is listed with the band's number, which the day doesn't use: the typed one says why
    expect(all.items.find((x: any) => x.key === "steps:2026-10-02")).toMatchObject({ value: 9500, typed: 1200, edited: false });

    const p1 = await log({ limit: "2" });
    expect(p1.items.map((x: any) => x.key)).toEqual(["activity:def", "activity:abc"]);
    const p2 = await log({ limit: "2", before: p1.cursor });
    const p3 = await log({ limit: "2", before: p2.cursor });
    expect([...p2.items, ...p3.items].map((x: any) => x.key)).toEqual(all.items.slice(2).map((x: any) => x.key));
    expect(p3.cursor).toBeNull();
  });

  it("keeps a day's steps edited in the log through later syncs", async () => {
    await call("PUT", "/health/imports/steps:2026-10-01", { value: 10000 });
    expect(await entry("steps:2026-10-01")).toMatchObject({ value: 8600, typed: 10000 });
    // the band's later count is kept as the synced value; the day keeps the typed one
    expect((await call("POST", "/health/import", { steps: [{ date: "2026-10-01", value: 9100 }] })).steps).toBe(1);
    expect((await daily("steps")).find((x: any) => x.date === "2026-10-01")).toMatchObject({ value: 10000, source: "manual", synced: 9100 });
    expect(await entry("steps:2026-10-01")).toMatchObject({ value: 9100, typed: 10000 });
    await send(400, "PUT", `/health/imports/${encodeURIComponent("activity:abc")}`, { value: 1 });
    await send(404, "PUT", "/health/imports/steps:1999-01-01", { value: 1 });
  });

  it("edits a weight reading in place", async () => {
    await call("PUT", "/health/imports/weight:2026-10-03T07:00:00.000Z", { value: 79.9 });
    expect((await entry("weight:2026-10-03T07:00:00.000Z")).value).toBe(79.9);
    expect((await call("GET", "/body", undefined, { kind: "weight" })).map((x: any) => Number(x.value))).toEqual([79.9]);
  });

  it("adds a weight reading with a record id once, and links one already logged at that minute", async () => {
    const w = { weight: [{ id: "w1", at: "2026-10-06T07:00:00Z", kg: 81 }] };
    expect((await call("POST", "/health/import", w)).weight).toBe(1);
    expect((await call("POST", "/health/import", w)).weight).toBe(0);
    // the same reading sent again by a newer app, now with its id: not a second entry or a second reading
    expect((await call("POST", "/health/import", { weight: [{ id: "w0", at: "2026-10-03T07:00:30Z", kg: 80.4 }] })).weight).toBe(0);
    expect((await log({ limit: "200" })).items.filter((x: any) => x.kind === "weight").map((x: any) => x.key)).toEqual(["weight:w1", "weight:2026-10-03T07:00:00.000Z"]);
    expect((await call("GET", "/body", undefined, { kind: "weight" })).length).toBe(2);
  });

  it("deletes each kind from the log for good", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2026-10-07", value: 4000 }], sleep: [{ date: "2026-10-07", hours: 6 }], sessions: [{ id: "s7", type: "walk", start: "2026-10-07T06:00:00Z", end: "2026-10-07T06:20:00Z" }] });
    const keys = ["steps:2026-10-07", "sleep:2026-10-07", "weight:w1", "activity:s7"];
    for (const k of keys) expect(await entry(k)).toBeTruthy();
    const act = (await entry("activity:s7")).ref;
    for (const k of keys) await call("DELETE", `/health/imports/${encodeURIComponent(k)}`);
    await send(404, "DELETE", "/health/imports/weight:w1");
    expect((await daily("steps")).some((x: any) => x.date === "2026-10-07")).toBe(false);
    await send(404, "GET", `/activities/${act}`);

    const again = await call("POST", "/health/import", {
      steps: [{ date: "2026-10-07", value: 4500 }], sleep: [{ date: "2026-10-07", hours: 6.5 }],
      weight: [{ id: "w1", at: "2026-10-06T07:00:00Z", kg: 81 }], sessions: [{ id: "s7", type: "walk", start: "2026-10-07T06:00:00Z", end: "2026-10-07T06:20:00Z" }],
    });
    expect(again).toEqual(NONE);
    for (const k of keys) expect(await entry(k)).toBeUndefined();
    expect((await daily("steps")).some((x: any) => x.date === "2026-10-07")).toBe(false);
    expect((await daily("sleep_h")).some((x: any) => x.date === "2026-10-07")).toBe(false);
    expect((await call("GET", "/body", undefined, { kind: "weight" })).length).toBe(1);
  });

  it("doesn't bring back what was deleted elsewhere in the app", async () => {
    const batch = {
      steps: [{ date: "2026-10-08", value: 3000 }], weight: [{ id: "w8", at: "2026-10-08T07:00:00Z", kg: 82 }],
      sessions: [{ id: "s8", type: "run", start: "2026-10-08T06:00:00Z", end: "2026-10-08T06:20:00Z" }],
    };
    expect(await call("POST", "/health/import", batch)).toMatchObject({ steps: 1, weight: 1, activities: 1 });
    await call("PUT", "/daily", { date: "2026-10-08", kind: "steps", value: null });
    await call("DELETE", `/body/${(await entry("weight:w8")).ref}`);
    await call("DELETE", `/activities/${(await entry("activity:s8")).ref}`);
    for (const k of ["steps:2026-10-08", "weight:w8", "activity:s8"]) expect(await entry(k)).toBeUndefined();

    expect(await call("POST", "/health/import", batch)).toEqual(NONE);
    expect((await daily("steps")).some((x: any) => x.date === "2026-10-08")).toBe(false);
    expect((await call("GET", "/body", undefined, { kind: "weight" })).some((x: any) => x.measuredAt.startsWith("2026-10-08"))).toBe(false);
    expect((await call("GET", "/activities", undefined, { from: "2026-10-08" })).some((a: any) => a.startedAt.startsWith("2026-10-08"))).toBe(false);
    const gone = (await eng.db.admin.query("SELECT key FROM health_imports WHERE deleted_at IS NOT NULL ORDER BY key")).rows.map((x: any) => x.key);
    expect(gone).toEqual(expect.arrayContaining(["steps:2026-10-08", "weight:w8", "activity:s8"]));
  });

  it("keeps a deletion when a copy that hadn't heard of it syncs the same key again", () => {
    const row = (deleted: string | null) => ({ user_id: U, key: "steps:2026-10-09", kind: "steps", deleted_at: deleted });
    const c = (deleted: string | null) => ({ tbl: "health_imports", pk: { user_id: U, key: "steps:2026-10-09" }, op: "upsert" as const, at: new Date().toISOString(), row: row(deleted) });
    expect(overrule(c(null), { row: row("2026-10-09T10:00:00Z") })).toBe(false);
    expect(overrule(c("2026-10-09T10:00:00Z"), { row: row(null) })).toBe(true);
    expect(overrule(c(null), { row: row(null) })).toBeNull();
  });

  it("keeps a deleted day's number from coming back through a sync, so the log and the daily log agree", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2026-10-10", value: 5000 }, { date: "2026-10-11", value: 5100 }] });
    await call("DELETE", "/health/imports/steps:2026-10-10");
    const at = new Date().toISOString();
    const day = (date: string, value: number, source: string) =>
      ({ tbl: "daily_logs", pk: { user_id: U, date, kind: "steps" }, op: "upsert" as const, at, row: { user_id: U, date, kind: "steps", value, source } });
    // a phone that hadn't heard of the deletion pushes its copy of the day: not written
    await withUser(eng.db, U, (q) => applyChanges(q, U, [day("2026-10-10", 5000, "health_connect")], { origin: "phone" }));
    expect((await daily("steps")).some((x: any) => x.date === "2026-10-10")).toBe(false);
    expect(await entry("steps:2026-10-10")).toBeUndefined();
    // a number typed for that day is the person's own and is kept
    await withUser(eng.db, U, (q) => applyChanges(q, U, [day("2026-10-10", 1234, "manual")], { origin: "phone" }));
    expect((await daily("steps")).find((x: any) => x.date === "2026-10-10")).toMatchObject({ value: 1234, source: "manual" });
    await call("PUT", "/daily", { date: "2026-10-10", kind: "steps", value: null });

    // a deletion made on another copy arrives: the day's number from Health Connect goes with it
    const imp = (await eng.db.admin.query("SELECT to_jsonb(h) AS r FROM health_imports h WHERE user_id = $1 AND key = 'steps:2026-10-11'", [U])).rows[0].r;
    await withUser(eng.db, U, (q) => applyChanges(q, U, [{ tbl: "health_imports", pk: { user_id: U, key: imp.key }, op: "upsert", at, row: { ...imp, deleted_at: at } }], { apply: true }));
    expect((await daily("steps")).some((x: any) => x.date === "2026-10-11")).toBe(false);
    expect(await entry("steps:2026-10-11")).toBeUndefined();
  });
});

describe("a band's side of what was recorded in Motus", () => {
  const FROM = "2026-11-01T00:00:00Z";
  const T0 = Date.parse("2026-11-02T08:00:00Z") / 1000;
  /** one reading a second for n seconds from the start, 100-159 bpm */
  const series = (start: number, n: number) => Array.from({ length: n }, (_, i) => [start + i, 100 + (i % 60)]);
  const ranges = async () => (await call("GET", "/health/ranges", undefined, { from: FROM })).ranges as any[];
  const walk = async (startedAt: string, minutes: number, extra: Record<string, unknown> = {}) => (await call("POST", "/activities", {
    type: "walk", startedAt, endedAt: new Date(Date.parse(startedAt) + minutes * 60000).toISOString(), source: "gps", ...extra,
  })).id as string;
  const act = (id: string) => call("GET", `/activities/${id}`);
  let gps: string, typed: string, cycle: string, wid: string;

  it("lists the activities and workouts the band may have more for, newest first", async () => {
    gps = await walk("2026-11-02T08:00:00Z", 30, { steps: 3000 });
    typed = await walk("2026-11-03T08:00:00Z", 30, { steps: 2500, source: "manual" }); // logged by hand with a count
    cycle = (await call("POST", "/activities", { type: "cycle", startedAt: "2026-11-04T08:00:00Z", endedAt: "2026-11-04T09:00:00Z", source: "gps" })).id;
    wid = (await call("POST", "/workouts/log", { name: "Legs", startedAt: "2026-11-05T17:00:00Z", endedAt: "2026-11-05T18:00:00Z" })).id;
    await call("POST", "/health/import", { sessions: [{ id: "hc-nov", type: "walk", start: "2026-11-06T08:00:00Z", end: "2026-11-06T08:30:00Z" }] });
    await call("POST", "/activities", { type: "walk", startedAt: "2026-10-20T08:00:00Z", durationS: 600, source: "gps" }); // before from
    const r = await ranges();
    expect(r.map((x) => [x.kind, x.id])).toEqual([["workout", wid], ["activity", cycle], ["activity", typed], ["activity", gps]]);
    expect(r[0]).toMatchObject({ start: "2026-11-05T17:00:00.000Z", end: "2026-11-05T18:00:00.000Z" });
  });

  it("takes the band's steps only when its data covers the whole activity", async () => {
    expect(await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, steps: 3400, covered: false }] })).toEqual({ steps: 0, hr: 0, band: 0 });
    expect(await act(gps)).toMatchObject({ steps: 3000, stepsSource: null, stepsApp: null });
    expect(await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, steps: 3400, covered: true }] })).toEqual({ steps: 1, hr: 0, band: 0 });
    expect(await act(gps)).toMatchObject({ steps: 3400, stepsSource: "band", stepsApp: 3000 });
    // the band's count again, now a little higher: the app's own stays kept aside
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, steps: 3400, covered: true }] })).steps).toBe(0);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, steps: 3450, covered: true }] })).steps).toBe(1);
    expect(await act(gps)).toMatchObject({ steps: 3450, stepsSource: "band", stepsApp: 3000 });
    const listed = (await call("GET", "/activities", undefined, { from: FROM })).find((a: any) => a.id === gps);
    expect(listed).toMatchObject({ stepsSource: "band" });
    expect(listed.hr).toBeUndefined();
  });

  it("never replaces a count typed in, and not a type that doesn't count steps", async () => {
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: typed, steps: 4000, covered: true }] })).steps).toBe(0);
    expect(await act(typed)).toMatchObject({ steps: 2500, stepsSource: null });
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: cycle, steps: 900, covered: true }] })).steps).toBe(0);

    // changed by hand after the band's: the person's from then on
    const a = await act(gps);
    await call("PUT", `/activities/${gps}`, { ...a, steps: 3300 });
    expect(await act(gps)).toMatchObject({ steps: 3300, stepsSource: "manual", stepsApp: 3000 });
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, steps: 3500, covered: true }] })).steps).toBe(0);
    expect((await act(gps)).steps).toBe(3300);
    // saved again with the count untouched: stays as it was
    const other = await walk("2026-11-07T08:00:00Z", 20, { steps: 2000 });
    await call("POST", "/health/ranges", { results: [{ kind: "activity", id: other, steps: 2100, covered: true }] });
    await call("PUT", `/activities/${other}`, { ...(await act(other)), name: "Errands" });
    expect(await act(other)).toMatchObject({ steps: 2100, stepsSource: "band", name: "Errands" });
  });

  it("keeps the app's count when the band's is far from it (a band clock that is off)", async () => {
    expect(plausibleSteps(1000, null)).toBe(true);
    expect(plausibleSteps(5000, 150)).toBe(true);
    expect(plausibleSteps(800, 2000)).toBe(true);
    expect(plausibleSteps(700, 2000)).toBe(false);
    expect(plausibleSteps(5100, 2000)).toBe(false);
    const w = await walk("2026-11-08T08:00:00Z", 30, { steps: 3000 });
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: w, steps: 400, covered: true }] })).steps).toBe(0);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: w, steps: 9000, covered: true }] })).steps).toBe(0);
    expect(await act(w)).toMatchObject({ steps: 3000, stepsSource: null });
    // no count of the app's own: the band's is taken as it is
    const none = await walk("2026-11-08T10:00:00Z", 30);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: none, steps: 400, covered: true }] })).steps).toBe(1);
    expect(await act(none)).toMatchObject({ steps: 400, stepsSource: "band", stepsApp: null });
  });

  it("adds heart rate to an activity, thinned to 600 points, without replacing a typed average", async () => {
    const h = heartRate(series(T0, 1800), T0, T0 + 1800)!;
    expect(h.hr.length).toBe(600);
    expect(h.max).toBe(159);
    expect(h.avg).toBe(130);
    expect(heartRate([[T0, 20], [T0 + 1, 300], [T0 + 2, 90]], T0, T0 + 10)).toBeNull(); // glitches out, one reading left
    expect(heartRate(series(T0 - 4000, 10), T0, T0 + 1800)).toBeNull(); // another time

    const r = await call("POST", "/health/ranges", { results: [{ kind: "activity", id: gps, hr: series(T0, 1800) }] });
    expect(r).toEqual({ steps: 0, hr: 1, band: 0 });
    const a = await act(gps);
    expect(a).toMatchObject({ avgHr: 130, maxHr: 159 });
    expect(a.hr.length).toBe(600);
    expect(a.hr[0][0]).toBeGreaterThanOrEqual(T0);

    const typedHr = await walk("2026-11-09T08:00:00Z", 10, { avgHr: 111 });
    const t = Date.parse("2026-11-09T08:00:00Z") / 1000;
    await call("POST", "/health/ranges", { results: [{ kind: "activity", id: typedHr, hr: [[t, 140], [t + 60, 150]] }] });
    expect(await act(typedHr)).toMatchObject({ avgHr: 111, maxHr: 150, hr: [[t, 140], [t + 60, 150]] });
    expect((await ranges()).some((x) => x.id === gps)).toBe(false); // band steps and heart rate in: nothing more to ask
  });

  it("adds heart rate to a workout", async () => {
    const t = Date.parse("2026-11-05T17:00:00Z") / 1000;
    expect(await call("POST", "/health/ranges", { results: [{ kind: "workout", id: wid, hr: [[t + 10, 90], [t + 600, 150], [t + 1200, 120]] }] })).toEqual({ steps: 0, hr: 1, band: 0 });
    const w = await call("GET", `/workouts/${wid}`);
    expect(w).toMatchObject({ avgHr: 120, maxHr: 150, hr: [[t + 10, 90], [t + 600, 150], [t + 1200, 120]] });
    const listed = (await call("GET", "/workouts", undefined, { from: FROM })).find((x: any) => x.id === wid);
    expect(listed).toMatchObject({ avgHr: 120, maxHr: 150 });
    expect(listed.hr).toBeUndefined();
    expect((await ranges()).some((x) => x.id === wid)).toBe(false);
    await send(400, "POST", "/health/ranges", { results: [{ kind: "workout", id: "nope" }] });
    await send(400, "POST", "/health/ranges", { results: [{ kind: "set", id: wid }] });
  });

  it("keeps asking about a just-finished workout and takes its fuller heart rate, never the same twice nor over a typed average", async () => {
    // ended an hour ago: the read right after it may have had only one reading
    const end = Math.floor(Date.now() / 1000) - 3600, start = end - 1800;
    const iso = (s: number) => new Date(s * 1000).toISOString();
    const recent = (await call("POST", "/workouts/log", { name: "Push", startedAt: iso(start), endedAt: iso(end) })).id;
    const since = { from: iso(start - 86400) };
    const listed = async () => ((await call("GET", "/health/ranges", undefined, since)).ranges as any[]).some((x) => x.id === recent);
    const post = (hr: number[][]) => call("POST", "/health/ranges", { results: [{ kind: "workout", id: recent, hr }] });
    expect(await post([[start + 60, 100], [start + 120, 102]])).toEqual({ steps: 0, hr: 1, band: 0 });
    expect(await call("GET", `/workouts/${recent}`)).toMatchObject({ avgHr: 101, maxHr: 102 });
    expect(await listed()).toBe(true); // not settled yet
    // the watch synced the rest
    const full = [[start + 60, 100], [start + 120, 102], [start + 900, 160], [start + 1500, 130]];
    expect(await post(full)).toEqual({ steps: 0, hr: 1, band: 0 });
    expect(await call("GET", `/workouts/${recent}`)).toMatchObject({ avgHr: 123, maxHr: 160, hr: full });
    // the same readings again: no write
    const at = (await eng.db.admin.query("SELECT updated_at FROM workouts WHERE id = $1", [recent])).rows[0].updated_at;
    expect(await post(full)).toEqual({ steps: 0, hr: 0, band: 0 });
    expect((await eng.db.admin.query("SELECT updated_at FROM workouts WHERE id = $1", [recent])).rows[0].updated_at).toEqual(at);
    // an average typed in (not the band series' mean) stays as more readings arrive
    await eng.db.admin.query("UPDATE workouts SET avg_hr = 95 WHERE id = $1", [recent]);
    expect(await post([...full, [start + 1700, 170]])).toEqual({ steps: 0, hr: 1, band: 0 });
    expect(await call("GET", `/workouts/${recent}`)).toMatchObject({ avgHr: 95, maxHr: 170 });
  });

  it("fills heart rate from any readings inside the activity, whether or not the band covered it", async () => {
    // a walk the band didn't cover (it synced only part of it): no steps taken, but its heart rate is
    const w = await walk("2026-11-10T13:00:00Z", 30, { steps: 2800 });
    const t = Date.parse("2026-11-10T13:00:00Z") / 1000;
    expect((await ranges()).some((x) => x.id === w)).toBe(true);
    const r = await call("POST", "/health/ranges", { results: [{ kind: "activity", id: w, steps: 900, covered: false, hr: [[t + 300, 104], [t + 900, 118], [t + 4000, 70]] }] });
    expect(r).toEqual({ steps: 0, hr: 1, band: 0 });
    expect(await act(w)).toMatchObject({ steps: 2800, stepsSource: null, avgHr: 111, maxHr: 118, hr: [[t + 300, 104], [t + 900, 118]] });
    // the same readings on the next read change nothing
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: w, covered: false, hr: [[t + 300, 104], [t + 900, 118]] }] })).hr).toBe(0);
    // more arrive once the band synced the rest: taken
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: w, covered: false, hr: [[t + 300, 104], [t + 900, 118], [t + 1500, 121]] }] })).hr).toBe(1);
    expect(await act(w)).toMatchObject({ avgHr: 114, maxHr: 121 });

    // a single reading is enough (a band measuring every 10 minutes, a short walk)
    const short = await walk("2026-11-10T16:00:00Z", 8);
    const s = Date.parse("2026-11-10T16:00:00Z") / 1000;
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: short, covered: false, hr: [[s + 240, 97]] }] })).hr).toBe(1);
    expect(await act(short)).toMatchObject({ avgHr: 97, maxHr: 97 });

    // logged by hand with an average typed in: listed until heart rate arrives, and the typed average stays
    const hand = (await call("POST", "/activities", { type: "walk", startedAt: "2026-11-10T18:00:00Z", endedAt: "2026-11-10T18:30:00Z", source: "manual", avgHr: 100 })).id as string;
    const m = Date.parse("2026-11-10T18:00:00Z") / 1000;
    expect((await ranges()).some((x) => x.id === hand)).toBe(true);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: hand, covered: false, hr: [[m + 60, 120], [m + 120, 130]] }] })).hr).toBe(1);
    expect(await act(hand)).toMatchObject({ avgHr: 100, maxHr: 130 });
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: hand, covered: false, hr: [[m + 60, 120], [m + 120, 130], [m + 600, 140]] }] })).hr).toBe(1);
    expect(await act(hand)).toMatchObject({ avgHr: 100, maxHr: 140 });
  });

  it("keeps heart rate and the steps' source when a device on an older app syncs the row without them", async () => {
    const { user_id: _u, steps_source: _s, steps_app: _a, max_hr: _m, hr: _h, ...old } = (await eng.db.admin.query("SELECT to_jsonb(a) AS r FROM activities a WHERE id = $1", [gps])).rows[0].r;
    const r = await eng.handle({ method: "POST", path: "/sync/push", userId: U, body: {
      device: "old-phone", changes: [{ tbl: "activities", pk: { id: gps }, op: "upsert", at: new Date(Date.now() + 60000).toISOString(), row: { ...old, name: "Renamed on the old phone" } }],
    } });
    expect(r.status).toBe(200);
    expect((r.body as any).applied).toBe(1);
    const a = await act(gps);
    expect(a).toMatchObject({ name: "Renamed on the old phone", stepsSource: "manual", stepsApp: 3000, maxHr: 159 });
    expect(a.hr.length).toBe(600);
  });
});

describe("daily resting heart rate, SpO2 and HRV from a band", () => {
  it("imports, lists, keeps typed values, edits and deletes for good", async () => {
    await call("PUT", "/daily", { date: "2026-11-11", kind: "resting_hr", value: 50 }); // typed by hand
    const batch = {
      restingHr: [{ date: "2026-11-10", value: 58 }, { date: "2026-11-11", value: 61 }, { date: "2026-11-12", value: 300 }],
      spo2: [{ date: "2026-11-10", value: 96.44 }], hrv: [{ date: "2026-11-10", value: 42.6 }],
    };
    // the typed day's synced value is stored too (039)
    expect(await call("POST", "/health/import", batch)).toMatchObject({ restingHr: 2, spo2: 1, hrv: 1 });
    const d = await call("GET", "/daily", undefined, { from: "2026-11-01", tz: "0" });
    // a day comes back as text or as a date, depending on the database
    const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
    const at = (kind: string, date: string) => d.find((x: any) => x.kind === kind && day(x.date) === date);
    expect(Number(at("resting_hr", "2026-11-10").value)).toBe(58);
    expect(Number(at("resting_hr", "2026-11-11").value)).toBe(50);
    expect(Number(at("spo2", "2026-11-10").value)).toBe(96.4);
    expect(Number(at("hrv", "2026-11-10").value)).toBe(43);
    expect(await call("POST", "/health/import", batch)).toMatchObject({ restingHr: 0, spo2: 0, hrv: 0 });

    expect(await entry("resting_hr:2026-11-10")).toMatchObject({ kind: "resting_hr", date: "2026-11-10", value: 58, edited: false });
    expect(await entry("spo2:2026-11-10")).toMatchObject({ kind: "spo2", value: 96.4 });
    expect(await entry("hrv:2026-11-10")).toMatchObject({ kind: "hrv", value: 43 });
    expect(await entry("resting_hr:2026-11-11")).toMatchObject({ value: 61, typed: 50 });

    // corrected in the log: typed, used by the day; the band's number stays beside it and keeps updating
    await call("PUT", "/health/imports/resting_hr:2026-11-10", { value: 57 });
    expect(await entry("resting_hr:2026-11-10")).toMatchObject({ value: 58, typed: 57 });
    await send(400, "PUT", "/health/imports/spo2:2026-11-10", { value: 20 });
    expect((await call("POST", "/health/import", { restingHr: [{ date: "2026-11-10", value: 59 }] })).restingHr).toBe(1);
    expect(await entry("resting_hr:2026-11-10")).toMatchObject({ value: 59, typed: 57 });

    await call("DELETE", "/health/imports/hrv:2026-11-10");
    expect((await call("POST", "/health/import", { hrv: [{ date: "2026-11-10", value: 45 }] })).hrv).toBe(0);
    expect(await entry("hrv:2026-11-10")).toBeUndefined();
    expect((await call("GET", "/daily", undefined, { from: "2026-11-01", tz: "0" })).some((x: any) => x.kind === "hrv")).toBe(false);
  });
});

describe("nights of sleep, daily distance and active calories from a band", () => {
  const T = (iso: string) => Date.parse(iso) / 1000;
  /** a reading every 30 s through the night, 50-69 bpm */
  const nightHr = (start: string, n: number) => Array.from({ length: n }, (_, i) => [T(start) + i * 30, 50 + (i % 20)]);
  const n20 = {
    date: "2026-11-20", start: "2026-11-19T23:00:00Z", end: "2026-11-20T07:00:00Z", asleepMin: 450, awakeMin: 30,
    lightMin: 250, deepMin: 90, remMin: 110, hr: nightHr("2026-11-19T23:00:00Z", 900), avgSpo2: 95.66, minSpo2: 89, respRate: 14.2,
  };
  const nights = async (q: Record<string, string>) => (await call("GET", "/health/sleep", undefined, q)).nights as any[];

  it("adds a night with its day's sleep, updates it only when it changed, and lists nights newest first", async () => {
    const r = await call("POST", "/health/import", { sleep: [{ date: "2026-11-20", hours: 7.5 }], sleepNights: [n20] });
    expect(r).toMatchObject({ sleep: 1, sleepNights: 1 });
    expect((await call("POST", "/health/import", { sleep: [{ date: "2026-11-20", hours: 7.5 }], sleepNights: [n20] })).sleepNights).toBe(0);
    expect((await call("POST", "/health/import", { sleepNights: [{ ...n20, deepMin: 95 }] })).sleepNights).toBe(1);

    // the day's sleep typed by hand: the night's detail still comes in, the typed hours stay
    await call("PUT", "/daily", { date: "2026-11-21", kind: "sleep_h", value: 8 });
    // no hours sent alongside: the night's asleep time becomes the day's sleep
    const r2 = await call("POST", "/health/import", { sleepNights: [
      { date: "2026-11-21", start: "2026-11-20T23:30:00Z", end: "2026-11-21T06:30:00Z", asleepMin: 400, awakeMin: 20, avgSpo2: 30, respRate: 99 },
      { date: "2026-11-22", start: "2026-11-21T23:00:00Z", end: "2026-11-22T06:45:00Z", asleepMin: 445, awakeMin: 20, avgHr: 58, minHr: 49 },
      { date: "2026-11-23", start: "2026-11-23T07:00:00Z", end: "2026-11-22T23:00:00Z", asleepMin: 400, awakeMin: 0 }, // backwards: skipped
      { date: "2026-11-24", start: "2026-11-23T23:00:00Z", end: "2026-11-24T07:00:00Z" }, // no asleep time: skipped
    ] });
    expect(r2).toMatchObject({ sleepNights: 2 });
    const d = await daily("sleep_h");
    expect(d.find((x: any) => String(x.date).includes("2026-11-21") || (x.date instanceof Date && x.date.toISOString().startsWith("2026-11-21")))).toBeTruthy();
    expect(await entry("sleep:2026-11-21")).toMatchObject({ kind: "sleep", value: 6.7, typed: 8, edited: false });
    expect(await entry("sleep:2026-11-22")).toMatchObject({ kind: "sleep", value: 7.4, edited: false });

    const all = await nights({ from: "2026-11-01" });
    expect(all.map((x) => x.date)).toEqual(["2026-11-22", "2026-11-21", "2026-11-20"]);
    expect(all[2]).toMatchObject({
      startAt: "2026-11-19T23:00:00.000Z", endAt: "2026-11-20T07:00:00.000Z", asleepMin: 450, awakeMin: 30, lightMin: 250, deepMin: 95, remMin: 110,
      avgHr: 60, minHr: 50, avgSpo2: 95.7, minSpo2: 89, respRate: 14.2, edited: false, sleepH: 7.5,
    });
    expect(all[2].hr).toBeUndefined();
    // out of range values are dropped, not the night; no stages: null
    expect(all[1]).toMatchObject({ lightMin: null, deepMin: null, remMin: null, avgHr: null, avgSpo2: null, respRate: null, edited: true, sleepH: 8 });
    expect(all[0]).toMatchObject({ avgHr: 58, minHr: 49 });
    expect((await nights({ from: "2026-11-20", to: "2026-11-22" })).map((x) => x.date)).toEqual(["2026-11-21", "2026-11-20"]);

    const one = await call("GET", "/health/sleep/2026-11-20");
    expect(one).toMatchObject({ date: "2026-11-20", asleepMin: 450 });
    expect(one.hr.length).toBe(300);
    await send(404, "GET", "/health/sleep/2026-11-24");
  });

  it("fills in a night for a day synced before nights were, once, on a read of the past", async () => {
    // someone else, so this test's nights stay out of the other tests' lists and backups
    const W = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'backfill')", [W]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: W })).body as any;
    // an app from before nights handed over the day's hours only; a later read of the same days sends hours and night
    expect(await as("POST", "/health/import", { sleep: [{ date: "2026-10-05", hours: 7.5 }, { date: "2026-10-06", hours: 6 }] })).toMatchObject({ sleep: 2 });
    await as("PUT", "/daily", { date: "2026-10-06", kind: "sleep_h", value: 6.5 });
    const again = { sleep: [{ date: "2026-10-05", hours: 7.5 }, { date: "2026-10-06", hours: 6 }], sleepNights: [
      { date: "2026-10-05", start: "2026-10-04T23:00:00Z", end: "2026-10-05T07:00:00Z", asleepMin: 450, awakeMin: 30 },
      { date: "2026-10-06", start: "2026-10-05T23:30:00Z", end: "2026-10-06T06:00:00Z", asleepMin: 360, awakeMin: 30 },
    ] };
    expect(await as("POST", "/health/import", again)).toMatchObject({ sleep: 0, sleepNights: 2 });
    expect(await as("POST", "/health/import", again)).toMatchObject({ sleep: 0, sleepNights: 0 });
    // one entry per day in the log, the typed hours kept
    const items = (await as("GET", "/health/imports", undefined, { tz: "0", limit: "200" })).items.filter((x: any) => x.kind === "sleep");
    expect(items.map((x: any) => x.date).sort()).toEqual(["2026-10-05", "2026-10-06"]);
    expect(items.find((x: any) => x.date === "2026-10-06")).toMatchObject({ value: 6, typed: 6.5, edited: false });
    expect((await as("GET", "/health/sleep", undefined, { from: "2026-10-01" })).nights.map((x: any) => x.date)).toEqual(["2026-10-06", "2026-10-05"]);
  });

  it("deletes a night with its day's sleep for good, from the log or elsewhere", async () => {
    await call("DELETE", "/health/imports/sleep:2026-11-20");
    await send(404, "GET", "/health/sleep/2026-11-20");
    expect(await call("POST", "/health/import", { sleep: [{ date: "2026-11-20", hours: 7.5 }], sleepNights: [n20] })).toMatchObject({ sleep: 0, sleepNights: 0 });
    // a copy that hadn't heard of the deletion syncs the night back: it is never written
    await eng.db.admin.query("INSERT INTO sleep_nights (user_id, date, start_at, end_at, asleep_min, awake_min) VALUES ($1, '2026-11-20', $2, $3, 450, 30)", [U, n20.start, n20.end]);
    expect((await eng.db.admin.query("SELECT 1 FROM sleep_nights WHERE user_id = $1 AND date = '2026-11-20'", [U])).rows.length).toBe(0);

    // the day's sleep cleared in the daily log: the night is no longer shown, and the next sync notes the deletion
    await call("PUT", "/daily", { date: "2026-11-22", kind: "sleep_h", value: null });
    expect((await nights({ from: "2026-11-01" })).map((x) => x.date)).toEqual(["2026-11-21"]);
    const again = await call("POST", "/health/import", { sleepNights: [{ date: "2026-11-22", start: "2026-11-21T23:00:00Z", end: "2026-11-22T06:45:00Z", asleepMin: 445, awakeMin: 20 }] });
    expect(again).toMatchObject({ sleep: 0, sleepNights: 0 });
    expect(await entry("sleep:2026-11-22")).toBeUndefined();
    expect((await eng.db.admin.query("SELECT 1 FROM sleep_nights WHERE user_id = $1 AND date = '2026-11-22'", [U])).rows.length).toBe(0);
  });

  it("imports daily distance and active calories like steps: typed days stay, edits and deletions stick", async () => {
    await call("PUT", "/daily", { date: "2026-11-21", kind: "distance_m", value: 3000 }); // typed by hand
    const batch = {
      distance: [{ date: "2026-11-20", value: 6123.4 }, { date: "2026-11-21", value: 7000 }, { date: "2026-11-22", value: 600000 }],
      activeKcal: [{ date: "2026-11-20", value: 412.6 }, { date: "2026-11-22", value: 30000 }],
    };
    expect(await call("POST", "/health/import", batch)).toMatchObject({ distance: 2, activeKcal: 1 });
    expect(await call("POST", "/health/import", batch)).toMatchObject({ distance: 0, activeKcal: 0 });
    const d = await call("GET", "/daily", undefined, { from: "2026-11-01", tz: "0" });
    const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
    const at = (kind: string, date: string) => d.find((x: any) => x.kind === kind && day(x.date) === date);
    expect(Number(at("distance_m", "2026-11-20").value)).toBe(6123);
    expect(Number(at("distance_m", "2026-11-21").value)).toBe(3000);
    expect(Number(at("active_kcal", "2026-11-20").value)).toBe(413);
    expect(at("distance_m", "2026-11-22")).toBeUndefined();

    expect(await entry("distance:2026-11-20")).toMatchObject({ kind: "distance", date: "2026-11-20", value: 6123, edited: false });
    expect(await entry("active_kcal:2026-11-20")).toMatchObject({ kind: "active_kcal", value: 413 });
    expect(await entry("distance:2026-11-21")).toMatchObject({ value: 7000, typed: 3000 });

    await call("PUT", "/health/imports/distance:2026-11-20", { value: 6500 });
    expect(await entry("distance:2026-11-20")).toMatchObject({ value: 6123, typed: 6500 });
    await send(400, "PUT", "/health/imports/active_kcal:2026-11-20", { value: 25000 });
    expect((await call("POST", "/health/import", { distance: [{ date: "2026-11-20", value: 7000 }] })).distance).toBe(1);
    expect(await entry("distance:2026-11-20")).toMatchObject({ value: 7000, typed: 6500 });

    await call("DELETE", "/health/imports/active_kcal:2026-11-20");
    expect((await call("POST", "/health/import", { activeKcal: [{ date: "2026-11-20", value: 450 }] })).activeKcal).toBe(0);
    expect(await entry("active_kcal:2026-11-20")).toBeUndefined();
  });

  it("goes into backups", async () => {
    const x = await call("GET", "/export");
    expect(x.tables.sleep_nights.map((n: any) => n.date instanceof Date ? n.date.toISOString().slice(0, 10) : String(n.date).slice(0, 10))).toEqual(["2026-11-21"]);
    expect(x.tables.sleep_nights[0].user_id).toBeUndefined();
  });

  it("says which kinds of band data there are", async () => {
    expect(await call("GET", "/health/available")).toEqual({ sleep: true, heart: true, distance: true, calories: false, nights: true, restingHr: true, hrv: false, spo2: true, imports: true, steps: true, ...NO_NEW });
    const V = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'v')", [V]);
    const as = async (method: string, path: string, body?: unknown) => (await eng.handle({ method, path, body, userId: V })).body as any;
    expect(await as("GET", "/health/available")).toEqual({ sleep: false, heart: false, distance: false, calories: false, nights: false, restingHr: false, hrv: false, spo2: false, imports: false, steps: false, ...NO_NEW });
    // typed by hand, not from a band
    await as("PUT", "/daily", { date: "2026-11-20", kind: "sleep_h", value: 8 });
    expect((await as("GET", "/health/available")).sleep).toBe(false);
    await as("POST", "/health/import", { activeKcal: [{ date: "2026-11-20", value: 300 }], sleepNights: [n20] });
    expect(await as("GET", "/health/available")).toEqual({ sleep: true, heart: false, distance: false, calories: true, nights: true, restingHr: false, hrv: false, spo2: false, imports: true, steps: false, ...NO_NEW });
    await as("POST", "/health/import", { restingHr: [{ date: "2026-11-24", value: 58 }], spo2: [{ date: "2026-11-24", value: 96 }], hrv: [{ date: "2026-11-24", value: 42 }] });
    expect(await as("GET", "/health/available")).toEqual({ sleep: true, heart: true, distance: false, calories: true, nights: true, restingHr: true, hrv: true, spo2: true, imports: true, steps: false, ...NO_NEW });
    // steps typed by hand count: Stats → Steps shows every day's steps, wherever they came from
    await as("PUT", "/daily", { date: "2026-11-20", kind: "steps", value: 4000 });
    expect((await as("GET", "/health/available")).steps).toBe(true);
    // the other person's nights are not this one's
    expect((await as("GET", "/health/sleep")).nights.map((n: any) => n.date)).toEqual(["2026-11-20"]);
  });
});

describe("body fat, water, VO2 max and a day's heart rate from Health Connect", () => {
  const body = async (kind: string) => (await call("GET", "/body", undefined, { kind })) as any[];
  const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
  const dailyAt = async (kind: string, date: string) => (await call("GET", "/daily", undefined, { from: "2026-12-01", tz: "0" })).find((x: any) => x.kind === kind && dayOf(x.date) === date);

  it("adds a body fat reading once, links one typed at that minute, edits and deletes it for good", async () => {
    const batch = { bodyFat: [{ id: "bf1", at: "2026-12-01T07:00:00Z", pct: 18.46 }, { id: "bf2", at: "2026-12-02T07:00:00Z", pct: 90 }] };
    expect(await call("POST", "/health/import", batch)).toMatchObject({ bodyFat: 1 });
    expect(await call("POST", "/health/import", batch)).toEqual(NONE);
    expect((await body("body_fat")).map((x) => Number(x.value))).toEqual([18.5]);
    expect(await entry("body_fat:bf1")).toMatchObject({ kind: "body_fat", date: "2026-12-01", at: "2026-12-01T07:00:00.000Z", value: 18.5, edited: false });
    // typed at the same minute as a reading sent without an id: one reading, now in the log
    await call("POST", "/body", { kind: "body_fat", value: 19, measuredAt: "2026-12-03T07:00:00Z" });
    expect((await call("POST", "/health/import", { bodyFat: [{ at: "2026-12-03T07:00:20Z", pct: 19.2 }] })).bodyFat).toBe(0);
    expect(await entry("body_fat:2026-12-03T07:00:20.000Z")).toMatchObject({ value: 19 });
    expect((await body("body_fat")).length).toBe(2);
    // a weight at the same minute is another kind of reading
    expect((await call("POST", "/health/import", { weight: [{ id: "w-dec", at: "2026-12-01T07:00:00Z", kg: 80 }] })).weight).toBe(1);

    await call("PUT", "/health/imports/body_fat:bf1", { value: 17.04 });
    expect((await entry("body_fat:bf1")).value).toBe(17);
    await send(400, "PUT", "/health/imports/body_fat:bf1", { value: 80 });
    await call("DELETE", "/health/imports/body_fat:bf1");
    expect(await call("POST", "/health/import", batch)).toEqual(NONE);
    expect(await entry("body_fat:bf1")).toBeUndefined();
    expect((await body("body_fat")).map((x) => Number(x.value))).toEqual([19]);
  });

  it("imports water and VO2 max like steps: typed days stay, edits and deletions stick", async () => {
    await call("PUT", "/daily", { date: "2026-12-02", kind: "water_ml", value: 500 }); // typed by hand
    const batch = {
      hydration: [{ date: "2026-12-01", ml: 1500.4 }, { date: "2026-12-02", ml: 2000 }, { date: "2026-12-03", ml: 30000 }],
      vo2max: [{ date: "2026-12-01", value: 45.26 }, { date: "2026-12-02", value: 5 }],
    };
    expect(await call("POST", "/health/import", batch)).toMatchObject({ hydration: 2, vo2max: 1 });
    expect(await call("POST", "/health/import", batch)).toEqual(NONE);
    expect(await dailyAt("water_ml", "2026-12-01")).toMatchObject({ source: "health_connect" });
    expect(Number((await dailyAt("water_ml", "2026-12-01")).value)).toBe(1500);
    expect(Number((await dailyAt("water_ml", "2026-12-02")).value)).toBe(500);
    expect(await dailyAt("water_ml", "2026-12-03")).toBeUndefined();
    expect(Number((await dailyAt("vo2max", "2026-12-01")).value)).toBe(45.3);
    expect(await entry("water:2026-12-01")).toMatchObject({ kind: "water", value: 1500, edited: false });
    expect(await entry("vo2max:2026-12-01")).toMatchObject({ kind: "vo2max", value: 45.3 });
    expect(await entry("water:2026-12-02")).toMatchObject({ value: 2000, typed: 500 });

    await call("PUT", "/health/imports/vo2max:2026-12-01", { value: 46 });
    expect(await entry("vo2max:2026-12-01")).toMatchObject({ value: 45.3, typed: 46 });
    expect((await call("POST", "/health/import", { vo2max: [{ date: "2026-12-01", value: 47 }] })).vo2max).toBe(1);
    expect(Number((await dailyAt("vo2max", "2026-12-01")).value)).toBe(46);
    await call("DELETE", "/health/imports/water:2026-12-01");
    expect((await call("POST", "/health/import", { hydration: [{ date: "2026-12-01", ml: 1800 }] })).hydration).toBe(0);
    expect(await dailyAt("water_ml", "2026-12-01")).toBeUndefined();
  });

  it("keeps a day's heart rate, written again when it changed, outside the import log", async () => {
    const t = Date.parse("2026-12-01T00:00:00Z") / 1000;
    const hr = Array.from({ length: 1440 }, (_, i) => [t + i * 60, 60 + (i % 40)]);
    expect(readHrDay({ date: "2026-12-01" })).toBeNull();
    expect(readHrDay({ date: "nope", min: 50 })).toBeNull();
    expect(readHrDay({ date: "2026-12-01", hr })).toMatchObject({ min: 60, max: 99, avg: 80 });
    const r = await call("POST", "/health/import", { hrDays: [{ date: "2026-12-01", min: 48, max: 162, avg: 71.4, hr }, { date: "2026-12-02" }] });
    expect(r).toMatchObject({ hrDays: 1 });
    expect((await call("POST", "/health/import", { hrDays: [{ date: "2026-12-01", min: 48, max: 162, avg: 71.4, hr }] })).hrDays).toBe(0);
    expect((await call("POST", "/health/import", { hrDays: [{ date: "2026-12-01", min: 47, max: 162, avg: 71, hr }] })).hrDays).toBe(1);
    expect((await log({ limit: "200" })).items.some((x: any) => x.key.includes("2026-12-01") && x.kind === "hr")).toBe(false);
    const row = (await eng.db.admin.query("SELECT min_hr, max_hr, avg_hr, hr FROM hr_days WHERE user_id = $1", [U])).rows[0];
    expect(row).toMatchObject({ min_hr: 47, max_hr: 162, avg_hr: 71 });
    expect(row.hr.length).toBe(288);
    const x = await call("GET", "/export");
    expect(x.tables.hr_days.length).toBe(1);
    expect(x.tables.hr_days[0].user_id).toBeUndefined();
  });

  it("gives everything for one day, nulls where there is nothing", async () => {
    await call("POST", "/health/import", {
      steps: [{ date: "2026-12-01", value: 9000 }], restingHr: [{ date: "2026-12-01", value: 55 }], hrv: [{ date: "2026-12-01", value: 48 }],
      spo2: [{ date: "2026-12-01", value: 97 }], distance: [{ date: "2026-12-01", value: 6500 }], activeKcal: [{ date: "2026-12-01", value: 420 }],
      sleepNights: [{ date: "2026-12-01", start: "2026-11-30T23:00:00Z", end: "2026-12-01T06:30:00Z", asleepMin: 420, awakeMin: 30, deepMin: 80 }],
    });
    const d = await call("GET", "/health/day/2026-12-01", undefined, { tz: "0" });
    expect(d).toMatchObject({
      date: "2026-12-01", restingHr: 55, hrv: 48, spo2: 97, vo2max: 46, steps: 9000, distanceM: 6500, activeKcal: 420, waterMl: null,
      sleep: { date: "2026-12-01", asleepMin: 420, deepMin: 80, sleepH: 7 }, sleepH: 7, hr: { min: 47, max: 162, avg: 71 },
    });
    expect(d.hr.series.length).toBe(288);
    expect(d.sleep.hr).toBeUndefined();
    expect(await call("GET", "/health/day/2026-12-09", undefined, { tz: "0" })).toEqual({
      date: "2026-12-09", sleep: null, sleepH: null, hr: null, restingHr: null, hrv: null, spo2: null, vo2max: null, steps: null, distanceM: null, activeKcal: null, waterMl: null, worn: true,
    });
    // a day with only its sleep hours (synced before nights came in, or typed) still has its sleep
    await call("POST", "/health/import", { sleep: [{ date: "2026-12-08", hours: 6.5 }] });
    expect(await call("GET", "/health/day/2026-12-08", undefined, { tz: "0" })).toMatchObject({ sleep: null, sleepH: 6.5 });
    await send(400, "GET", "/health/day/nope");
  });

  it("says which of these there are", async () => {
    // the typed day's water from Health Connect counts (kept beside the typed one)
    expect(await call("GET", "/health/available")).toMatchObject({ vo2max: true, hrDay: true, bodyFat: true, hydration: true });
    // deleted from the log: only the typed water is left, which is not from Health Connect
    await call("DELETE", "/health/imports/water:2026-12-02");
    expect(await dailyAt("water_ml", "2026-12-02")).toMatchObject({ value: 500, source: "manual", synced: null });
    expect((await call("GET", "/health/available")).hydration).toBe(false);
    await call("POST", "/health/import", { hydration: [{ date: "2026-12-04", ml: 1200 }] });
    expect((await call("GET", "/health/available")).hydration).toBe(true);
  });
});

describe("readiness", () => {
  const P = (key: "sleep" | "restingHr" | "hrv", value: number, base: number, n = 10) => ({ key, value, history: Array.from({ length: n }, () => base) });

  it("starts at 70 and moves with sleep, resting heart rate and HRV against the person's usual", () => {
    expect(readiness([P("sleep", 7, 7), P("restingHr", 55, 55), P("hrv", 50, 50)])).toMatchObject({ score: 70, label: "Normal" });
    // an hour more sleep, a lower resting rate, a higher HRV: each at its most
    const good = readiness([P("sleep", 8, 7), P("restingHr", 50, 55), P("hrv", 60, 50)]);
    expect(good).toMatchObject({ score: 100, label: "Ready" });
    expect(good.parts).toEqual([
      { key: "sleep", value: 8, baseline: 7, change: 60, effect: "up" },
      { key: "restingHr", value: 50, baseline: 55, change: -9.1, effect: "up" },
      { key: "hrv", value: 60, baseline: 50, change: 20, effect: "up" },
    ]);
    // two hours short and a resting rate 10 % up
    const bad = readiness([P("sleep", 5, 7), P("restingHr", 60.5, 55), P("hrv", 50, 50)]);
    expect(bad).toMatchObject({ score: 30, label: "Take it easy" });
    expect(bad.parts.map((p) => p.effect)).toEqual(["down", "down", "flat"]);
    // the median, so one odd night doesn't move the usual
    expect(readiness([{ key: "sleep", value: 7, history: [7, 7, 7, 7, 7, 7, 2] }, P("hrv", 50, 50)]).parts[0]!.baseline).toBe(7);
  });

  it("needs a week of history per part and two parts for a score", () => {
    expect(readiness([P("sleep", 8, 7, 6), P("hrv", 60, 50)])).toMatchObject({ score: null, label: null });
    expect(readiness([P("sleep", 8, 7, 6), P("hrv", 60, 50)]).parts.map((p) => p.key)).toEqual(["hrv"]);
  });

  it("says which parts are still building their usual, and how far", () => {
    // the developer's case: a month of sleep, a new band's 5 days of resting heart rate, no HRV
    const r = readiness([P("sleep", 7.8, 7.2, 28), P("restingHr", 57, 58, 5)]);
    expect(r).toMatchObject({ score: null, need: 7, building: [{ key: "restingHr", value: 57, days: 5 }] });
    expect(r.parts.map((p) => p.key)).toEqual(["sleep"]);
    // a score with one part still building keeps telling about it
    expect(readiness([P("sleep", 8, 7), P("hrv", 60, 50), P("restingHr", 55, 55, 2)])).toMatchObject({ score: 90, building: [{ key: "restingHr", days: 2 }] });
    expect(readiness([P("sleep", 8, 7), P("hrv", 60, 50)]).building).toEqual([]);
  });

  it("takes the training load as a part, and says in one line why", () => {
    const trend = (week: number, usual: number) => ({ week, usual, ratio: Math.round((week / usual) * 100) / 100, state: null });
    const tired = readiness([P("sleep", 5, 7), P("restingHr", 60.5, 55), P("hrv", 50, 50)]);
    expect(tired.why).toBe("You slept less last night and your resting heart rate looks tired: train lightly today.");
    // a calm day names only the parts in the score: no sleep when the night was left out, the load when it counted
    expect(readiness([P("sleep", 7, 7), P("hrv", 50, 50)]).why).toBe("Your sleep and HRV are close to your usual: train as planned.");
    expect(readiness([P("restingHr", 55, 55), P("hrv", 50, 50)]).why).toBe("Your resting heart rate and HRV are close to your usual: train as planned.");
    expect(readiness([P("sleep", 7, 7), P("restingHr", 55, 55), P("hrv", 50, 50)], trend(720, 600)).why)
      .toBe("Your sleep, resting heart rate, HRV and training are close to your usual: train as planned.");
    // a week within the steady range (0.8-1.3 times the usual) moves nothing
    expect(readiness([P("sleep", 7, 7), P("hrv", 50, 50)], trend(720, 600))).toMatchObject({ score: 70 });
    // a week half again as heavy as usual: 0.2 beyond 1.3, -10
    const heavy = readiness([P("sleep", 7, 7), P("hrv", 50, 50)], trend(900, 600));
    expect(heavy).toMatchObject({ score: 60, label: "Normal", why: "You trained more in the last 7 days: train moderately today." });
    // a Normal day lowered by its body parts reads the same way, never "train as planned" after a reason against it
    expect(readiness([P("sleep", 6.5, 7), P("hrv", 50, 50)]).why).toBe("You slept less last night: train moderately today.");
    // a Ready day (flat parts add points) whose only named cause lowered the score is not "a good day to train hard"
    expect(readiness([P("sleep", 6.75, 7), P("restingHr", 53.4, 55), P("hrv", 52.4, 50)])).toMatchObject({ label: "Ready", why: "You slept less last night: train as planned." });
    expect(heavy.parts.at(-1)).toEqual({ key: "load", value: 900, baseline: 600, change: 50, effect: "down" });
    // opposite directions read with "but"
    expect(readiness([P("sleep", 8, 7), P("hrv", 50, 50)], trend(900, 600)).why).toBe("You slept more last night but trained more in the last 7 days: train as planned.");
    // the heart's parts say what they mean, so "but" sets a good sign against a bad one; Normal keeps the bigger first
    expect(readiness([P("restingHr", 52.25, 55), P("hrv", 40, 50)])).toMatchObject({ score: 70, label: "Normal",
      why: "Your resting heart rate looks rested but your HRV looks tired: train as planned." });
    // in "A but B" the cause that agrees with the advice comes last, even when it moved the score more
    expect(readiness([P("sleep", 8, 7), P("hrv", 50, 50)], trend(840, 600))).toMatchObject({ score: 75, label: "Ready",
      why: "You trained more in the last 7 days but slept more last night: a good day to train hard." });
    expect(readiness([P("sleep", 5, 7), P("restingHr", 56.925, 55), P("hrv", 58, 50)], trend(870, 600))).toMatchObject({ score: 44, label: "Take it easy",
      why: "Your HRV looks rested but you slept less last night: train lightly today." });
    // a lighter week, and a second "you" dropped when both causes start with it
    expect(readiness([P("sleep", 8, 7), P("hrv", 50, 50)], trend(300, 600)).why).toBe("You slept more last night and trained less in the last 7 days: a good day to train hard.");
    // a night from the day before (the band hasn't synced last night yet) is named as such, on the part and in the line
    const old = readiness([{ ...P("sleep", 5, 7), ago: 1 }, P("hrv", 50, 50)]);
    expect(old.why).toBe("You slept less the night before last: train moderately today.");
    expect(old.parts[0]).toMatchObject({ key: "sleep", ago: 1 });
    // two causes from different days, the first one "your ...": the second keeps its "you"
    const mixed = readiness([P("sleep", 6.5, 7), { ...P("restingHr", 60.5, 55), ago: 1 }, P("hrv", 50, 50)]);
    expect(mixed).toMatchObject({ score: 45, label: "Take it easy", why: "Your resting heart rate looks tired and you slept less last night: train lightly today." });
    expect(mixed.parts.map((p) => p.ago)).toEqual([undefined, 1, undefined]);
    // a part still learning its usual from yesterday's reading keeps its day too
    expect(readiness([P("sleep", 8, 7), P("hrv", 60, 50), { ...P("restingHr", 55, 55, 2), ago: 1 }]).building).toEqual([{ key: "restingHr", value: 55, days: 2, ago: 1 }]);
    // the load alone doesn't make a score
    expect(readiness([P("sleep", 7, 7)], trend(900, 600))).toMatchObject({ score: null, why: null });
  });

  it("works out each session's load and the 7:28 comparison once the feature is on", async () => {
    const L = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'load')", [L]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: L })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    expect(await as("GET", "/health/load", undefined, { from: day(6), to: day(0), tz: "0" })).toEqual({ load: null });
    await as("PUT", "/settings", { features: { trainingLoad: true } });
    // a 30-minute walk every other day for four weeks (no heart rate: 2 a minute), then a heavy last week of an hour a day
    for (let i = 0; i < 28; i++) if (i < 7 || i % 2 === 0)
      await eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, 'walk', $3, $4)",
        [uuidv7(), L, day(i) + "T10:00:00Z", i < 7 ? 3600 : 1800]);
    const r = (await as("GET", "/health/load", undefined, { from: day(6), to: day(0), tz: "0" })).load;
    expect(r.sessions.filter((x: any) => x.date >= day(6)).map((x: any) => x.load)).toEqual([120, 120, 120, 120, 120, 120, 120]);
    // the usual: (840 + 10 walks of 60) / 4 weeks
    expect(r.trend).toMatchObject({ week: 840, usual: 360, ratio: 2.33 });
    expect(r.trend.state).toBe("much higher");
  });

  it("scores the week's activity against WHO's minutes and the steps level once Health scores is on", async () => {
    const S = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'scores')", [S]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: S })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    expect(await as("GET", "/health/scores", undefined, { tz: "0" })).toEqual({ scores: null });
    await as("PUT", "/settings", { features: { scores: true } });
    // a 30-minute walk a day without heart rate (moderate: 210 of 150) and 4,000 steps a day (half of 8,000)
    for (let i = 0; i < 7; i++)
      await eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, 'walk', $3, 1800)", [uuidv7(), S, day(i) + "T10:00:00Z"]);
    // an hour of yoga is light effort: it adds no minutes
    await eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, 'yoga', $3, 3600)", [uuidv7(), S, day(1) + "T18:00:00Z"]);
    await as("PUT", "/daily", { entries: Array.from({ length: 7 }, (_, i) => ({ date: day(i), kind: "steps", value: 4000 })) });
    const r = (await as("GET", "/health/scores", undefined, { tz: "0" })).scores;
    expect(r).toMatchObject({ from: day(6), to: day(0), sleep: null, strength: null });
    expect(r.activity.parts.map((p: any) => [p.key, p.value, p.target])).toEqual([["minutes", 210, 150], ["steps", 4000, 8000]]);
    // 60 * 1 + 40 * 0.5
    expect(r.activity).toMatchObject({ score: 80, label: "Good", weakest: "steps" });
  });

  it("counts workouts and walks as active minutes on days with heart rate, their overlap once (M-268)", async () => {
    const S = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'm268')", [S]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: S })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const at = (n: number, hm: string) => `${day(n)}T${hm}:00Z`;
    await as("PUT", "/settings", { features: { scores: true }, profile: { maxHr: 200 } });
    // a band reading every 5 minutes, 08:00-20:00, at 90 bpm (under the moderate line, 128 of 200), as lifting and
    // walking mostly are; two vigorous readings in the workout and two moderate ones outside any session
    const hrDay = async (n: number, odd: Record<string, number> = {}) => {
      const hr: [number, number][] = [];
      for (let t = Date.parse(at(n, "08:00")); t <= Date.parse(at(n, "20:00")); t += 300000)
        hr.push([t / 1000, odd[new Date(t).toISOString().slice(11, 16)] ?? 90]);
      await eng.db.admin.query("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, $2, $3)", [S, day(n), JSON.stringify(hr)]);
    };
    await hrDay(1, { "10:10": 160, "10:15": 160 });
    await hrDay(2, { "15:00": 130, "15:05": 130 });
    await hrDay(3);
    // a 60-minute workout (65 with a 5-minute pause), a walk recorded during it, and a 15-minute walk that evening
    await eng.db.admin.query("INSERT INTO workouts (id, user_id, name, status, started_at, ended_at, paused_s) VALUES ($1, $2, 'Legs', 'completed', $3, $4, 300)",
      [uuidv7(), S, at(1, "10:00"), at(1, "11:05")]);
    const walk = (start: string, s: number) => eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, 'walk', $3, $4)", [uuidv7(), S, start, s]);
    await walk(at(1, "10:30"), 1800);
    await walk(at(1, "18:00"), 900);
    // a 20-minute walk on a day without heart rate
    await walk(at(5, "12:00"), 1200);
    const r = (await as("GET", "/health/scores", undefined, { tz: "0" })).scores;
    // moderate: 65 of the sessions' 75 minutes on heart rate days (10 were vigorous), 10 band minutes, 20 off heart rate
    // days = 95; vigorous 10, counted double: 115
    expect(r.activity.parts[0]).toMatchObject({ key: "minutes", value: 115, target: 150, extra: { moderate: 95, vigorous: 10 } });
  });

  it("counts every recorded activity but stretching, yoga and meditation, and no workout left running or without an end (M-268)", async () => {
    const S = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'm268b')", [S]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: S })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const at = (n: number, hm: string) => `${day(n)}T${hm}:00Z`;
    await as("PUT", "/settings", { features: { scores: true }, profile: { maxHr: 200 } });
    // heart rate on only 2 days, an hour at a moderate 140 each: too few days, so the band's minutes don't count
    for (const n of [1, 2]) {
      const hr: [number, number][] = [];
      for (let t = Date.parse(at(n, "07:00")); t <= Date.parse(at(n, "08:00")); t += 300000) hr.push([t / 1000, 140]);
      await eng.db.admin.query("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, $2, $3)", [S, day(n), JSON.stringify(hr)]);
    }
    const act = (type: string, start: string, s: number) => eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, $3, $4, $5)", [uuidv7(), S, type, start, s]);
    // time-only types count (an hour of sport, half an hour of a type the person added); stretching, yoga and meditation don't
    await act("sport", at(1, "12:00"), 3600);
    await act("padel", at(2, "12:00"), 1800);
    await act("stretching", at(3, "12:00"), 1200);
    await act("yoga", at(3, "18:00"), 1800);
    await act("meditation", at(3, "21:00"), 1200);
    const workout = (start: string, end: string | null) => eng.db.admin.query("INSERT INTO workouts (id, user_id, name, status, started_at, ended_at, paused_s) VALUES ($1, $2, 'W', 'completed', $3, $4, 0)", [uuidv7(), S, start, end]);
    // a 5-hour workout was left running, one without an end has no time: neither counts; a 60-minute one does
    await workout(at(4, "10:00"), at(4, "15:00"));
    await workout(at(4, "17:00"), null);
    await workout(at(5, "10:00"), at(5, "11:00"));
    const r = (await as("GET", "/health/scores", undefined, { tz: "0" })).scores;
    expect(r.activity.parts[0]).toMatchObject({ key: "minutes", value: 150, extra: { moderate: 150, vigorous: 0 } });
  });

  it("splits a band reading at a session's edge and counts a walk past a paused workout's time once (M-268)", async () => {
    const S = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'm268c')", [S]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: S })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const at = (n: number, hm: string) => `${day(n)}T${hm}:00Z`;
    await as("PUT", "/settings", { features: { scores: true }, profile: { maxHr: 200 } });
    const hrDay = async (n: number, odd: Record<string, number> = {}) => {
      const hr: [number, number][] = [];
      for (let t = Date.parse(at(n, "08:00")); t <= Date.parse(at(n, "20:00")); t += 300000)
        hr.push([t / 1000, odd[new Date(t).toISOString().slice(11, 16)] ?? 90]);
      await eng.db.admin.query("INSERT INTO hr_days (user_id, date, hr) VALUES ($1, $2, $3)", [S, day(n), JSON.stringify(hr)]);
    };
    // a moderate reading at 09:55 stands for 09:55-10:00, 2 minutes of it inside the workout; a vigorous one inside
    await hrDay(1, { "09:55": 130, "10:30": 160 });
    await hrDay(2);
    await hrDay(3);
    // a workout 09:58-11:03 with a 5-minute pause counts as 09:58-10:58; a walk 10:50-11:20 runs past it: 82 minutes
    await eng.db.admin.query("INSERT INTO workouts (id, user_id, name, status, started_at, ended_at, paused_s) VALUES ($1, $2, 'Legs', 'completed', $3, $4, 300)",
      [uuidv7(), S, at(1, "09:58"), at(1, "11:03")]);
    await eng.db.admin.query("INSERT INTO activities (id, user_id, type, started_at, duration_s) VALUES ($1, $2, 'walk', $3, 1800)", [uuidv7(), S, at(1, "10:50")]);
    const r = (await as("GET", "/health/scores", undefined, { tz: "0" })).scores;
    // moderate: 3 band minutes outside + 77 of the sessions' 82 (5 vigorous) = 80; vigorous 5, counted double: 90
    expect(r.activity.parts[0]).toMatchObject({ key: "minutes", value: 90, extra: { moderate: 80, vigorous: 5 } });
  });

  it("scores each full night on its own when asked, with its usual times from the week ending with it (M-271)", async () => {
    const S = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'nightscores')", [S]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: S })).body as any;
    const night = (date: string, prev: string, asleepMin = 450) => ({ date, start: `${prev}T23:00:00Z`, end: `${date}T07:00:00Z`, asleepMin, awakeMin: 30 });
    // seven full nights at the same times, 7.5 hours asleep of the 8 tracked, then a 90-minute nap
    await as("POST", "/health/import", { sleepNights: [
      night("2026-03-01", "2026-02-28"), night("2026-03-02", "2026-03-01"), night("2026-03-03", "2026-03-02"), night("2026-03-04", "2026-03-03"),
      night("2026-03-05", "2026-03-04"), night("2026-03-06", "2026-03-05"), night("2026-03-07", "2026-03-06"),
      { date: "2026-03-08", start: "2026-03-08T13:00:00Z", end: "2026-03-08T14:30:00Z", asleepMin: 90, awakeMin: 0 },
    ] });
    const list = async (q: Record<string, string>) => (await as("GET", "/health/sleep", undefined, { tz: "0", ...q })).nights as any[];
    const byDate = (xs: any[]) => Object.fromEntries(xs.map((x) => [x.date, x]));
    // the feature off: no scores, even when asked for
    expect((await list({ from: "2026-03-01", scores: "1" })).some((x) => x.score)).toBe(false);
    await as("PUT", "/settings", { features: { scores: true } });
    // "0" is off, as nothing is
    expect((await list({ from: "2026-03-01", scores: "0" })).some((x) => x.score)).toBe(false);
    expect((await list({ from: "2026-03-01" })).some((x) => x.score)).toBe(false);

    // the list starts on the 5th: its usual times still come from the nights before it (1st-4th), so regularity counts
    const from5 = byDate(await list({ from: "2026-03-05", scores: "1" }));
    expect(from5["2026-03-05"].score).toMatchObject({ score: 100, label: expect.any(String) });
    expect(from5["2026-03-05"].score.parts.find((p: any) => p.key === "regularity")).toMatchObject({ weight: 25, value: 1, extra: { bed: 660, wake: 1140 } });
    // a nap or part of a night has no score
    expect(from5["2026-03-08"].score).toBeUndefined();
    // the 2nd has only the 1st before it: two nights make no usual, so regularity is left out and says how many there were
    const from2 = byDate(await list({ from: "2026-03-02", to: "2026-03-03", scores: "1" }));
    expect(from2["2026-03-02"].score.parts.find((p: any) => p.key === "regularity")).toMatchObject({ weight: 0, value: 2, target: 3 });

    // time asleep changed by hand: the score reads the person's hours, as the night's page shows them
    await as("PUT", "/daily", { date: "2026-03-06", kind: "sleep_h", value: 5 });
    const one = await as("GET", "/health/sleep/2026-03-06", undefined, { scores: "1", tz: "0" });
    expect(one).toMatchObject({ edited: true, sleepH: 5 });
    expect(one.score.parts.find((p: any) => p.key === "duration")).toMatchObject({ value: 0, extra: { asleepMin: 300 } });
    expect(one.score.parts.find((p: any) => p.key === "regularity")).toMatchObject({ weight: 25, value: 1 });
    expect(one.score.weakest).toBe("duration");
    expect((await as("GET", "/health/sleep/2026-03-06", undefined, { tz: "0" })).score).toBeUndefined();

    // under 18 the adult guidelines don't apply: no scores
    await as("PUT", "/settings", { profile: { birthYear: new Date().getFullYear() - 15 } });
    expect((await list({ from: "2026-03-01", scores: "1" })).some((x) => x.score)).toBe(false);
    expect((await as("GET", "/health/sleep/2026-03-06", undefined, { scores: "1", tz: "0" })).score).toBeUndefined();
  });

  it("does not list a part with a full history but a zero usual as building", () => {
    const r = readiness([P("sleep", 8, 7), P("hrv", 60, 50), P("restingHr", 55, 0, 28)]);
    expect(r.building).toEqual([]);
    expect(r.parts.map((p) => p.key)).toEqual(["sleep", "hrv"]);
  });

  it("reads today's values, else yesterday's, against the 28 days before", async () => {
    const W = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'w')", [W]);
    const as = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await eng.handle({ method, path, body, query, userId: W })).body as any;
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    expect(await as("GET", "/health/readiness", undefined, { tz: "0" })).toEqual({ score: null, label: null, why: null, parts: [], building: [], need: 7, date: day(0) });
    const entries = [];
    for (let i = 1; i <= 20; i++) entries.push({ date: day(i), kind: "sleep_h", value: 7 }, { date: day(i + 1), kind: "resting_hr", value: 55 });
    // long before: not part of the usual
    entries.push({ date: day(40), kind: "sleep_h", value: 3 });
    entries.push({ date: day(0), kind: "sleep_h", value: 8 }, { date: day(1), kind: "resting_hr", value: 55 });
    await as("PUT", "/daily", { entries });
    const r = await as("GET", "/health/readiness", undefined, { tz: "0" });
    expect(r).toMatchObject({ score: 80, label: "Ready", date: day(0) });
    expect(r.parts).toEqual([
      { key: "sleep", value: 8, baseline: 7, change: 60, effect: "up" },
      // yesterday's, since today's isn't in yet: the row and the line say "yesterday"
      { key: "restingHr", value: 55, baseline: 55, change: 0, effect: "flat", ago: 1 },
    ]);
  });
});

describe("heart rate in training: per exercise, per routine, in an exercise's history and in reports", () => {
  let wid: string, bench: string, row: string, routineId: string, benchWe: string, rowWe: string;
  const T0 = Date.parse("2027-01-10T17:00:00Z") / 1000;
  const iso = (s: number) => new Date(s * 1000).toISOString();

  it("splits a workout's heart rate by exercise from when each set was ticked", () => {
    // a reading every 10 s: 100 bpm during the first exercise's sets, 140 during the second's
    const hr = Array.from({ length: 180 }, (_, i) => [T0 + i * 10, i * 10 <= 600 ? 100 + (i % 5) : 140]);
    const sets = [{ weId: "a", doneS: T0 + 300 }, { weId: "a", doneS: T0 + 600 }, { weId: "b", doneS: T0 + 900 }, { weId: "b", doneS: T0 + 1200 }];
    expect(exerciseHr(hr, T0, sets)).toEqual([{ workoutExerciseId: "a", avgHr: 102, maxHr: 104 }, { workoutExerciseId: "b", avgHr: 140, maxHr: 140 }]);
    // every set ticked at once (typed in afterwards): nothing per exercise, unless the exercise has its own times
    expect(exerciseHr(hr, T0, sets.map((s) => ({ ...s, doneS: T0 + 1200 })))).toEqual([]);
    expect(exerciseHr(hr, T0, [{ weId: "a", doneS: T0 + 1200 }, { weId: "b", doneS: T0 + 1200 }], new Map([["b", [T0 + 700, T0 + 1000]]]))).toEqual([{ workoutExerciseId: "b", avgHr: 140, maxHr: 140 }]);
    // a long break before a set: only the last 10 minutes count
    expect(exerciseHr([[T0 + 10, 180], [T0 + 3000, 120]], T0, [{ weId: "a", doneS: T0 + 3000 }])).toEqual([{ workoutExerciseId: "a", avgHr: 120, maxHr: 120 }]);
    expect(exerciseHr(null, T0, sets)).toEqual([]);
  });

  it("adds it to the workout's detail, the routine and the exercise's history", async () => {
    bench = (await call("POST", "/exercises", { name: "HR bench" })).id;
    row = (await call("POST", "/exercises", { name: "HR row" })).id;
    routineId = (await call("POST", "/routines", { name: "HR day", exercises: [{ exerciseId: bench, sets: [{ reps: 5 }] }] })).id;
    wid = (await call("POST", "/workouts/log", {
      routineId, startedAt: iso(T0), endedAt: iso(T0 + 1800),
      exercises: [{ exerciseId: bench, sets: [{ reps: 5, weightKg: 60 }, { reps: 5, weightKg: 60 }] }, { exerciseId: row, sets: [{ reps: 8, weightKg: 50 }] }],
    })).id;
    const w0 = await call("GET", `/workouts/${wid}`);
    expect(w0.exerciseHr).toEqual([]);
    [benchWe, rowWe] = w0.exercises.map((e: any) => e.id);
    // as if ticked during the workout
    const sets = w0.exercises.flatMap((e: any) => e.sets.map((s: any) => s.id));
    for (const [i, sid] of sets.entries()) await eng.db.admin.query("UPDATE workout_sets SET done_at = $2 WHERE id = $1", [sid, iso(T0 + 300 * (i + 1))]);
    const hr = Array.from({ length: 180 }, (_, i) => [T0 + i * 10, i * 10 <= 600 ? 110 : 150]);
    await call("POST", "/health/ranges", { results: [{ kind: "workout", id: wid, hr }] });

    const w = await call("GET", `/workouts/${wid}`);
    expect(w.exerciseHr).toEqual([{ workoutExerciseId: benchWe, avgHr: 110, maxHr: 110 }, { workoutExerciseId: rowWe, avgHr: 150, maxHr: 150 }]);

    const h = (await call("GET", `/exercises/${row}/history`)).sessions;
    expect(h[0]).toMatchObject({ workoutId: wid, workoutExerciseId: rowWe, avgHr: 150, maxHr: 150 });

    const r = await call("GET", `/routines/${routineId}`);
    expect(r.hr).toEqual({ avg: w.avgHr, max: 150, sessions: [{ workoutId: wid, date: iso(T0), avgHr: w.avgHr, maxHr: 150 }] });
    const other = (await call("POST", "/routines", { name: "No band" })).id;
    expect((await call("GET", `/routines/${other}`)).hr).toBeNull();
  });

  it("puts sleep, resting heart rate, HRV and workout heart rate in a month's report", async () => {
    await call("PUT", "/daily", { entries: [
      { date: "2027-01-05", kind: "sleep_h", value: 7 }, { date: "2027-01-06", kind: "sleep_h", value: 8 },
      { date: "2027-01-05", kind: "resting_hr", value: 54 }, { date: "2027-01-06", kind: "hrv", value: 41 },
      // a nap or partial record is no night: neither in the average nor in the count
      { date: "2027-01-07", kind: "sleep_h", value: 0.5 },
    ] });
    const s = await call("GET", "/stats", undefined, { from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z", tz: "0" });
    const w = await call("GET", `/workouts/${wid}`);
    expect(s.health).toEqual({ sleepAvgMin: 450, sleepNights: 2, restingHrAvg: 54, hrvAvg: 41, workoutAvgHr: w.avgHr });
    const none = await call("GET", "/stats", undefined, { from: "2027-03-01T00:00:00Z", to: "2027-04-01T00:00:00Z", tz: "0" });
    expect(none.health).toEqual({ sleepAvgMin: null, sleepNights: 0, restingHrAvg: null, hrvAvg: null, workoutAvgHr: null });
  });
});

describe("031 on a daily log out of step with the import log", () => {
  it("drops a day's number from Health Connect and a night that came back under a deleted key, and keeps typed ones", async () => {
    const db = await pgliteDb("memory://");
    await migrate(db, "030_hr_days");
    const q = (sql: string, p: unknown[] = []) => db.admin.query<any>(sql, p);
    const u = uuidv7();
    await q("INSERT INTO users (id, username) VALUES ($1, 'r')", [u]);
    const del = "2026-11-14T13:27:35Z";
    await q(`INSERT INTO health_imports (user_id, key, kind, date, deleted_at) VALUES
      ($1, 'steps:2026-11-09', 'steps', '2026-11-09', $2), ($1, 'resting_hr:2026-11-09', 'resting_hr', '2026-11-09', $2),
      ($1, 'sleep:2026-11-09', 'sleep', '2026-11-09', $2), ($1, 'hrv:2026-11-09', 'hrv', '2026-11-09', $2),
      ($1, 'sleep:2026-11-08', 'sleep', '2026-11-08', $2), ($1, 'steps:2026-11-10', 'steps', '2026-11-10', NULL)`, [u, del]);
    await q(`INSERT INTO daily_logs (user_id, date, kind, value, source) VALUES
      ($1, '2026-11-09', 'steps', 8000, 'health_connect'), ($1, '2026-11-09', 'resting_hr', 55, 'health_connect'),
      ($1, '2026-11-09', 'sleep_h', 7, 'manual'), ($1, '2026-11-10', 'steps', 6000, 'health_connect')`, [u]);
    await q(`INSERT INTO sleep_nights (user_id, date, start_at, end_at, asleep_min, awake_min) VALUES
      ($1, '2026-11-09', '2026-11-08T23:00:00Z', '2026-11-09T07:00:00Z', 420, 20), ($1, '2026-11-08', '2026-11-07T23:00:00Z', '2026-11-08T07:00:00Z', 420, 20)`, [u]);
    await migrate(db);

    // the deletions stand; what a copy synced back under them goes, a typed sleep and a live import stay
    expect((await q("SELECT count(*)::int AS n FROM health_imports WHERE deleted_at IS NOT NULL")).rows[0].n).toBe(5);
    const left = (await q("SELECT kind || ':' || to_char(date, 'YYYY-MM-DD') AS k, source FROM daily_logs ORDER BY 1")).rows;
    expect(left).toEqual([{ k: "sleep_h:2026-11-09", source: "manual" }, { k: "steps:2026-11-10", source: "health_connect" }]);
    expect((await q("SELECT count(*)::int AS n FROM sleep_nights")).rows[0].n).toBe(0);
    // each copy repairs itself: the repair is not sent anywhere, where a delete keyed by day and kind could take a
    // number typed on another copy with it
    expect((await q("SELECT count(*)::int AS n FROM sync_log WHERE op = 'delete'")).rows[0].n).toBe(0);
    // while what the triggers do afterwards is logged and travels as usual
    await q("UPDATE health_imports SET deleted_at = now() WHERE user_id = $1 AND key = 'steps:2026-11-10'", [u]);
    expect((await q("SELECT tbl, op FROM sync_log WHERE op = 'delete'")).rows).toEqual([{ tbl: "daily_logs", op: "delete" }]);
    await db.close();
  });
});

describe("an import log entry is deleted only when the person deleted something", () => {
  const imp = async (key: string) => (await eng.db.admin.query("SELECT deleted_at FROM health_imports WHERE user_id = $1 AND key = $2", [U, key])).rows[0];
  const dayRow = async (date: string, kind = "steps") => (await eng.db.admin.query("SELECT value, source FROM daily_logs WHERE user_id = $1 AND date = $2 AND kind = $3", [U, date, kind])).rows[0];

  it("not on a copy that has the log entry but not yet the day's number", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2027-02-01", value: 7000 }] });
    // what a copy looks like between two pages of a sync: the entry came, the day's number not yet
    await eng.db.admin.query("SELECT set_config('motus.sync_apply', '1', false)");
    await eng.db.admin.query("DELETE FROM daily_logs WHERE user_id = $1 AND date = '2027-02-01' AND kind = 'steps'", [U]);
    await eng.db.admin.query("SELECT set_config('motus.sync_apply', '', false)");
    expect((await call("POST", "/health/import", { steps: [{ date: "2027-02-01", value: 7000 }] })).steps).toBe(1);
    expect((await imp("steps:2027-02-01")).deleted_at).toBeNull();
    expect(await dayRow("2027-02-01")).toMatchObject({ value: 7000, source: "health_connect" });
  });

  it("not when a number typed over the band's is cleared: the band's comes back", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2027-02-02", value: 6000 }] });
    await call("PUT", "/daily", { date: "2027-02-02", kind: "steps", value: 6500 });
    // the band's was kept beside the typed one (039), so it is back at once
    expect(await dayRow("2027-02-02")).toMatchObject({ value: 6500, source: "manual" });
    await call("PUT", "/daily", { date: "2027-02-02", kind: "steps", value: null });
    expect((await imp("steps:2027-02-02")).deleted_at).toBeNull();
    expect(await dayRow("2027-02-02")).toMatchObject({ value: 6000, source: "health_connect" });
    expect((await call("POST", "/health/import", { steps: [{ date: "2027-02-02", value: 6100 }] })).steps).toBe(1);
    expect(await dayRow("2027-02-02")).toMatchObject({ value: 6100, source: "health_connect" });
  });

  it("not for a deletion a sync brings, which carries its own mark if it was one", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2027-02-03", value: 5000 }] });
    const del = { tbl: "daily_logs", pk: { user_id: U, date: "2027-02-03", kind: "steps" }, op: "delete" as const, at: new Date().toISOString() };
    await withUser(eng.db, U, (q) => applyChanges(q, U, [del], { origin: "phone" }));
    expect((await imp("steps:2027-02-03")).deleted_at).toBeNull();
  });

  it("when the band's number is cleared in the daily log, at that moment", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2027-02-04", value: 4000 }] });
    await call("PUT", "/daily", { date: "2027-02-04", kind: "steps", value: null });
    expect((await imp("steps:2027-02-04")).deleted_at).not.toBeNull();
    expect((await call("POST", "/health/import", { steps: [{ date: "2027-02-04", value: 4000 }] })).steps).toBe(0);
  });

  it("tells a device whose pushed day's number was not written under a deleted import to drop it", async () => {
    await call("POST", "/health/import", { steps: [{ date: "2027-02-05", value: 3000 }] });
    await call("DELETE", "/health/imports/steps:2027-02-05");
    const row = { user_id: U, date: "2027-02-05", kind: "steps", value: 3000, source: "health_connect" };
    const res = await call("POST", "/sync/push", { device: "phone", changes: [{ tbl: "daily_logs", pk: { user_id: U, date: "2027-02-05", kind: "steps" }, op: "upsert", at: new Date().toISOString(), row }] });
    expect(res.applied).toBe(0);
    expect(res.rejected).toMatchObject([{ tbl: "daily_logs", op: "delete", row: null }]);
    expect(await dayRow("2027-02-05")).toBeUndefined();
  });
});

describe("readiness from the daily log", () => {
  it("leaves naps and partial records out of last night and the usual", async () => {
    const e = await createEngine(await pgliteDb("memory://"), { mode: "server", now: () => new Date("2026-12-20T09:00:00Z") });
    const u = uuidv7();
    await e.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'r')", [u]);
    const go = async (method: string, path: string, body?: unknown, query?: Record<string, string>) => (await e.handle({ method, path, body, query, userId: u })).body as any;
    const day = (n: number) => new Date(Date.parse("2026-12-20T12:00:00Z") - n * 86400000).toISOString().slice(0, 10);
    // 10 usual nights of 7 h, 4 short records of 0.5 h among them, steady resting heart rate
    const entries = [];
    for (let i = 1; i <= 14; i++) {
      entries.push({ date: day(i), kind: "sleep_h", value: i % 3 === 0 ? 0.5 : 7 }, { date: day(i), kind: "resting_hr", value: 55 });
    }
    await go("PUT", "/daily", { entries: [...entries, { date: day(0), kind: "sleep_h", value: 8 }, { date: day(0), kind: "resting_hr", value: 55 }] });
    const r = await go("GET", "/health/readiness", undefined, { tz: "0" });
    // the usual is 7 h (the short records would have pulled the median down), so 8 h is an hour more
    expect(r.parts.find((p: any) => p.key === "sleep")).toMatchObject({ value: 8, baseline: 7, change: 60 });
    // a short record today is no night: sleep drops out of the score rather than reading as a terrible one
    await go("PUT", "/daily", { date: day(0), kind: "sleep_h", value: 1.5 });
    const short = await go("GET", "/health/readiness", undefined, { tz: "0" });
    expect(short.parts.map((p: any) => p.key)).toEqual(["restingHr"]);
    expect(short.building).toEqual([]);
  }, 120000);
});

describe("a day's steps read again", () => {
  it("lowers a day saved too high when a later read brings a smaller count, in the daily log and the import log", async () => {
    // an older app added the phone's steps in between the band's (M-219); the read after the fix brings the band's alone
    await call("POST", "/health/import", { steps: [{ date: "2026-10-20", value: 9850 }] });
    expect(await call("POST", "/health/import", { steps: [{ date: "2026-10-20", value: 8640 }] })).toMatchObject({ steps: 1 });
    expect((await daily("steps")).find((x: any) => x.date === "2026-10-20")).toMatchObject({ value: 8640, source: "health_connect" });
    expect(await entry("steps:2026-10-20")).toMatchObject({ value: 8640, edited: false });
  });

  it("lowers the 14 Nov case to the band's own total and says when no band counted, keeping a typed day", async () => {
    // 0.1.26 saved Health Connect's total (band 3,656 plus the phone's own counting in between); the band's own comes in
    await call("POST", "/health/import", { steps: [{ date: "2026-11-14", value: 4972, worn: true }], distance: [{ date: "2026-11-14", value: 3900, worn: true }] });
    expect(await call("POST", "/health/import", { steps: [{ date: "2026-11-14", value: 3656, worn: true }], distance: [{ date: "2026-11-14", value: 2700, worn: true }] }))
      .toMatchObject({ steps: 1, distance: 1 });
    expect((await daily("steps")).find((x: any) => x.date === "2026-11-14")).toMatchObject({ value: 3656, source: "health_connect" });
    // a day only the phone counted: Health Connect's total, not from the band
    await call("POST", "/health/import", { steps: [{ date: "2026-11-13", value: 5100, worn: true }] });
    expect(await call("POST", "/health/import", { steps: [{ date: "2026-11-13", value: 5100, worn: false }] })).toMatchObject({ steps: 1 });
    expect((await call("GET", "/health/day/2026-11-13", undefined, { tz: "0" })).worn).toBe(false);
    // typed by hand: a re-read keeps the band's count beside it, and the day keeps the typed one
    await call("PUT", "/daily", { date: "2026-11-12", kind: "steps", value: 7000 });
    expect(await call("POST", "/health/import", { steps: [{ date: "2026-11-12", value: 3000, worn: true }] })).toMatchObject({ steps: 1 });
    expect((await daily("steps")).find((x: any) => x.date === "2026-11-12")).toMatchObject({ value: 7000, typed: 7000, synced: 3000 });
  });
});

describe("an activity's band steps that were the phone's", () => {
  const FROM = "2026-11-10T00:00:00Z";
  const act = (id: string) => call("GET", `/activities/${id}`);
  const walk = async (startedAt: string, extra: Record<string, unknown> = {}) => (await call("POST", "/activities", {
    type: "walk", startedAt, endedAt: new Date(Date.parse(startedAt) + 20 * 60000).toISOString(), source: "gps", ...extra,
  })).id as string;
  const asBand = (id: string, steps: number, app: number | null) =>
    eng.db.admin.query("UPDATE activities SET steps = $2, steps_app = $3, steps_source = 'band' WHERE id = $1", [id, steps, app]);
  const ids = async (q: Record<string, string> = {}) => ((await call("GET", "/health/ranges", undefined, { from: FROM, ...q })).ranges as any[]).map((x) => x.id);

  it("asks about activities that already have band steps only on a recheck", async () => {
    const a = await walk("2026-11-14T10:00:00Z", { steps: 1387 });
    await asBand(a, 1387, 1387);
    await eng.db.admin.query("UPDATE activities SET hr = '[[1,90],[2,95]]' WHERE id = $1", [a]);
    expect(await ids()).not.toContain(a);
    expect(await ids({ recheck: "1" })).toContain(a);
  });

  it("goes back to the app's count when the band's equals the phone's or no band counted, and never sets it again", async () => {
    // an older build took the phone's own counter (the same sensor) for the band: 1387 = 1387
    const same = await walk("2026-11-14T11:00:00Z", { steps: 1387 });
    await asBand(same, 1387, 1387);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: same, steps: 1387, covered: true }] })).steps).toBe(1);
    expect(await act(same)).toMatchObject({ steps: 1387, stepsSource: null, stepsApp: null });
    // the old build sends it again: not taken for the band's
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: same, steps: 1387, covered: true }] })).steps).toBe(0);
    expect(await act(same)).toMatchObject({ stepsSource: null });

    // the new build found no band steps then: back to the app's own count
    const none = await walk("2026-11-14T12:00:00Z", { steps: 1200 });
    await asBand(none, 1500, 1200);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: none, covered: false, bandOnly: true }] })).steps).toBe(1);
    expect(await act(none)).toMatchObject({ steps: 1200, stepsSource: null, stepsApp: null });

    // saved as the band's by an older build (really another app's count), and the band only covered part of it now:
    // back to the app's own count, not left saying "from your band"
    const part = await walk("2026-11-14T12:30:00Z", { steps: 1300 });
    await asBand(part, 1450, 1300);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: part, steps: 600, covered: false, bandOnly: true }] })).steps).toBe(0);
    expect(await act(part)).toMatchObject({ steps: 1450, stepsSource: "band" });
    // a routine sync leaves it (the band's data may since be partly deleted); the one-time recheck puts it back
    expect((await call("POST", "/health/ranges", { recheck: true, results: [{ kind: "activity", id: part, steps: 600, covered: false, bandOnly: true }] })).steps).toBe(1);
    expect(await act(part)).toMatchObject({ steps: 1300, stepsSource: null, stepsApp: null });

    // an older build that read nothing (no bandOnly): may be a read that failed, so the band's stays
    const kept = await walk("2026-11-14T13:00:00Z", { steps: 1000 });
    await asBand(kept, 1100, 1000);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: kept, covered: false }] })).steps).toBe(0);
    expect(await act(kept)).toMatchObject({ steps: 1100, stepsSource: "band", stepsApp: 1000 });
    // the band really counted, differently from the phone: stays the band's
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: kept, steps: 1100, covered: true, bandOnly: true }] })).steps).toBe(0);
    expect(await act(kept)).toMatchObject({ steps: 1100, stepsSource: "band" });

    // a count changed by hand later stays the person's
    const typed = await walk("2026-11-14T14:00:00Z", { steps: 900 });
    await eng.db.admin.query("UPDATE activities SET steps = 950, steps_app = 900, steps_source = 'manual' WHERE id = $1", [typed]);
    expect((await call("POST", "/health/ranges", { results: [{ kind: "activity", id: typed, covered: false, bandOnly: true }] })).steps).toBe(0);
    expect(await act(typed)).toMatchObject({ steps: 950, stepsSource: "manual" });
  });
});

describe("what the band measured during an activity", () => {
  const FROM = "2026-09-01T00:00:00Z";
  const act = (id: string) => call("GET", `/activities/${id}`);
  const ids = async (q: Record<string, string> = {}) => ((await call("GET", "/health/ranges", undefined, { from: FROM, ...q })).ranges as any[]).map((x) => x.id);
  const ranges = (results: unknown[]) => call("POST", "/health/ranges", { results });
  let climb: string, run: string, typed: string;

  it("fills a time only activity's distance, calories and climb from the band, only when it covered the whole time", async () => {
    await call("POST", "/activity-types", { name: "Climbing", hasDistance: false, hasGps: false });
    // ended an hour ago: the band may not have synced yet
    const start = new Date(Date.now() - 2 * 3600000).toISOString(), end = new Date(Date.now() - 3600000).toISOString();
    climb = (await call("POST", "/activities", { type: "climbing", startedAt: start, endedAt: end, source: "manual" })).id;
    // hr already in: an older app isn't asked about it again; one that reads the band's numbers is, once
    await eng.db.admin.query("UPDATE activities SET hr = '[[1,90],[2,95]]' WHERE id = $1", [climb]);
    expect(await ids()).not.toContain(climb);
    expect(await ids({ band: "1" })).toContain(climb);
    // not covered yet: nothing taken, and asked about again
    expect(await ranges([{ kind: "activity", id: climb, covered: false, bandFields: true, distanceM: 300 }])).toMatchObject({ band: 0 });
    expect(await act(climb)).toMatchObject({ bandDistanceM: null, bandAt: null });
    // an older app's answer (no bandFields) takes nothing either
    await ranges([{ kind: "activity", id: climb, covered: true, distanceM: 300 }]);
    expect((await act(climb)).bandAt).toBeNull();
    expect(await ranges([{ kind: "activity", id: climb, covered: true, bandFields: true, distanceM: 812.4, activeKcal: 402.6, elevationM: 145.2, floors: 48 }]))
      .toMatchObject({ band: 1 });
    expect(await act(climb)).toMatchObject({ distanceM: null, elevationM: null, calories: null, bandDistanceM: 812.4, bandKcal: 403, bandElevationM: 145.2, bandFloors: 48 });
    expect(await ids({ band: "1" })).not.toContain(climb);
    // the same again changes nothing, not even when it was taken (an activity still listed for its heart rate comes back
    // on every read); a value that can't be is left out rather than failing the read
    await eng.db.admin.query("UPDATE activities SET band_at = '2026-01-01T00:00:00Z' WHERE id = $1", [climb]);
    expect(await ranges([{ kind: "activity", id: climb, covered: true, bandFields: true, distanceM: 812.4, activeKcal: 402.6, elevationM: 145.2, floors: 48 }])).toMatchObject({ band: 0 });
    expect(new Date((await act(climb)).bandAt).toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(await ranges([{ kind: "activity", id: climb, covered: true, bandFields: true, distanceM: -5, activeKcal: 402.6, elevationM: 145.2, floors: 48 }])).toMatchObject({ band: 1 });
    expect((await act(climb)).bandDistanceM).toBeNull();
  });

  it("never puts the band's numbers over a GPS or typed distance and climb", async () => {
    const route = [[52.5, 13.4, 1757757600, 30], [52.51, 13.41, 1757758800, 60], [52.52, 13.42, 1757760000, 40]];
    run = (await call("POST", "/activities", { type: "run", startedAt: "2026-09-13T10:00:00Z", endedAt: "2026-09-13T10:40:00Z", route, source: "gps" })).id;
    typed = (await call("POST", "/activities", { type: "run", startedAt: "2026-09-14T10:00:00Z", durationS: 1800, distanceM: 5000, source: "manual" })).id;
    const before = await act(run);
    expect(before.distanceM).toBeGreaterThan(0);
    await ranges([{ kind: "activity", id: run, covered: true, bandFields: true, distanceM: 1234, elevationM: 99 },
      { kind: "activity", id: typed, covered: true, bandFields: true, distanceM: 4800, activeKcal: 350 }]);
    expect(await act(run)).toMatchObject({ distanceM: before.distanceM, elevationM: before.elevationM, bandDistanceM: 1234, bandElevationM: 99 });
    expect(await act(typed)).toMatchObject({ distanceM: 5000, calories: null, bandDistanceM: 4800, bandKcal: 350 });
    // editing the activity keeps the band's numbers beside it, and the person's distance stays theirs
    await call("PUT", `/activities/${typed}`, { ...(await act(typed)), distanceM: 5100, route: null });
    expect(await act(typed)).toMatchObject({ distanceM: 5100, bandDistanceM: 4800 });
  });

  it("stops asking about an activity the band never covered once it has settled", async () => {
    const old = (await call("POST", "/activities", { type: "climbing", startedAt: "2026-09-20T10:00:00Z", endedAt: "2026-09-20T11:00:00Z", source: "manual" })).id;
    await eng.db.admin.query("UPDATE activities SET hr = '[[1,90],[2,95]]' WHERE id = $1", [old]);
    expect(await ids({ band: "1" })).toContain(old);
    await ranges([{ kind: "activity", id: old, covered: false, bandFields: true }]);
    expect(await ids({ band: "1" })).not.toContain(old);
    expect(await act(old)).toMatchObject({ bandDistanceM: null });
  });
});

// the worn device's kind (038), on an account of its own so its days stay out of the other tests' lists
describe("the kind of worn device", () => {
  beforeAll(async () => {
    U = uuidv7();
    await eng.db.admin.query("INSERT INTO users (id, username) VALUES ($1, 'worn')", [U]);
  });

  it("works out the kind of worn device from the days it counted, and a read that doesn't know never takes it away", async () => {
    const kind = async () => (await call("GET", "/health/device")).kind;
    const dev = async () => (await eng.db.admin.query("SELECT date::text AS d, device FROM daily_logs WHERE kind = 'steps' AND date >= '2026-09-01' AND date < '2026-10-01' ORDER BY date")).rows;
    const day = (n: number) => `2026-09-${String(n).padStart(2, "0")}`;
    expect(await kind()).toBe(null);
    await call("POST", "/health/import", { steps: [1, 2, 3].map((n) => ({ date: day(n), value: 5000, device: "band" })) });
    expect(await kind()).toBe("band");
    // the same days again without a kind (a gadget that doesn't say, or another phone) or with one this version doesn't
    // know: the days keep theirs, and so does the wording
    await call("POST", "/health/import", { steps: [1, 2, 3].map((n) => ({ date: day(n), value: 5000, device: "unknown" })) });
    await call("POST", "/health/import", { steps: [1, 2, 3].map((n) => ({ date: day(n), value: 5000 })), device: { kind: "unknown" } });
    expect((await dev()).map((r: any) => r.device)).toEqual(["band", "band", "band"]);
    expect(await kind()).toBe("band");
    // one day from another device doesn't flip it; a device that counts most of the newest days takes over
    await call("POST", "/health/import", { steps: [{ date: day(4), value: 4000, device: "watch" }] });
    expect(await kind()).toBe("band");
    await call("POST", "/health/import", { steps: [5, 6, 7].map((n) => ({ date: day(n), value: 4000, device: "watch" })) });
    expect(await kind()).toBe("watch");
    // a day no worn device counted (the phone's own steps) says nothing of the kind
    await call("POST", "/health/import", { steps: [8, 9, 10, 11, 12].map((n) => ({ date: day(n), value: 3000, worn: false, device: "ring" })) });
    expect(await kind()).toBe("watch");
    // a typed day keeps the band's count beside it (039), with the kind that counted it
    await call("PUT", "/daily", { date: day(13), kind: "steps", value: 100 });
    await call("POST", "/health/import", { steps: [{ date: day(13), value: 9000, device: "ring" }] });
    expect((await dev()).find((r: any) => r.d === day(13)).device).toBe("ring");
  });

  it("keeps the kind out of the person's settings: no settings write, no \"Changed settings\" entry", async () => {
    const settingsRows = async () => Number((await eng.db.admin.query("SELECT count(*) AS n FROM sync_log WHERE tbl = 'user_settings'")).rows[0].n);
    const logged = async () => (await call("GET", "/activity-log")).entries.filter((e: any) => e.kind === "settings").length;
    const before = await settingsRows(), loggedBefore = await logged();
    // the release before saved the newest day's kind as a setting from b.device; an app of it still sends that
    await call("POST", "/health/import", { steps: [{ date: "2026-09-20", value: 7000, device: "ring" }], device: { kind: "ring" } });
    await call("POST", "/health/import", { steps: [{ date: "2026-09-21", value: 7000, device: "band" }], device: { kind: "band" } });
    expect(await settingsRows()).toBe(before);
    expect(await logged()).toBe(loggedBefore);
    // a copy of the old setting sent along with a settings change (an app of that release) is dropped, the change kept
    await call("PUT", "/settings", { firstDay: 1, wornDevice: "toaster" });
    const s = (await call("GET", "/me")).settings;
    expect(s.firstDay).toBe(1);
    expect("wornDevice" in s).toBe(false);
    await call("PUT", "/settings", { firstDay: 0 });
  });
});
