// Fasting (M-301): one fast runs at a time, ends with its length kept, and fasting goals count it; a fast is never training.
import { describe, it, expect, beforeAll } from "vitest";
import { createEngine, type Engine } from "../src/index";
import { pgliteDb } from "../src/adapters/pglite";
import { uuidv7 } from "../src/ids";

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
    const g = await call("POST", "/goals", { metric: "fasts", target: 3, period: "week" });
    const h = await call("POST", "/goals", { metric: "fasting_h", target: 20, period: "week" });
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
});
