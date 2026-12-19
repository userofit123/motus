// The calendar link (M-316): private, read-only, resettable, and it lists what the Calendar shows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { pgliteDb } from "@motus/engine/pglite";
import { uuidv7, type Db } from "@motus/engine";
import { buildApp } from "../src/app";
import { hashPassword } from "../src/auth";
import { redactFeedUrl } from "../src/calendarFeed";

let app: FastifyInstance, db: Db, dir: string;
const PW = "correct horse";
async function user(name: string) {
  await db.admin.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1,$2,$3,'user')", [uuidv7(), name, await hashPassword(PW)]);
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: name, password: PW, wantToken: true } });
  return { authorization: `Bearer ${r.json().token}` };
}
const send = (h: Record<string, string>, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, headers: h, payload: payload as any });
const lastWeek = () => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "motus-feed-test-"));
  db = await pgliteDb("memory://");
  ({ app } = await buildApp({ db, dataDir: dir }));
}, 120000);
afterAll(async () => { await app.close(); await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("calendar link", () => {
  it("is off until made, then answers without a sign-in, and a reset stops the old link", async () => {
    const h = await user("cal1");
    expect((await send(h, "GET", "/api/calendar-feed")).json().token).toBeNull();
    const a = (await send(h, "POST", "/api/calendar-feed", { tz: -60 })).json().token as string;
    expect(a.length).toBeGreaterThanOrEqual(30);
    expect((await send(h, "GET", "/api/calendar-feed")).json().token).toBe(a);
    const got = await app.inject({ method: "GET", url: `/api/calendar-feed/${a}.ics` });
    expect(got.statusCode).toBe(200);
    expect(got.headers["content-type"]).toContain("text/calendar");
    expect(got.body).toContain("BEGIN:VCALENDAR");
    const b = (await send(h, "POST", "/api/calendar-feed", { tz: -60 })).json().token as string;
    expect(b).not.toBe(a);
    expect((await app.inject({ method: "GET", url: `/api/calendar-feed/${a}.ics` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/calendar-feed/${b}.ics` })).statusCode).toBe(200);
    await send(h, "DELETE", "/api/calendar-feed");
    expect((await app.inject({ method: "GET", url: `/api/calendar-feed/${b}.ics` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/calendar-feed/nonsense.ics" })).statusCode).toBe(404);
  });
  it("keeps the token out of the request log, and slows down guessing", async () => {
    expect(redactFeedUrl("/api/calendar-feed/SECRETTOKEN123.ics?x=1")).toBe("/api/calendar-feed/[link].ics?x=1");
    expect(redactFeedUrl("/api/events")).toBe("/api/events");
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await app.inject({ method: "GET", url: `/api/calendar-feed/${"x".repeat(30 + i)}.ics`, remoteAddress: "9.9.9.9" })).statusCode);
    expect(codes.slice(0, 5)).toEqual([404, 404, 404, 404, 404]);
    expect(codes[6]).toBe(429);
  });
  it("needs a sign-in to make a link", async () => {
    expect((await app.inject({ method: "POST", url: "/api/calendar-feed" })).statusCode).toBe(401);
  });
  it("lists the person's own workouts, activities and plans, and nobody else's", async () => {
    const h = await user("cal2"), other = await user("cal3");
    await send(h, "POST", "/api/workouts/log", { name: "Pull day", startedAt: new Date(Date.now() - 7200000).toISOString(), durationS: 3600, exercises: [] });
    await send(h, "POST", "/api/activities", { type: "walk", startedAt: new Date().toISOString(), durationS: 1200 });
    await send(h, "POST", "/api/schedules", { rule: "once", startDate: tomorrow(), activityType: "run", timeOfDay: "07:30", remindMin: 10 });
    // a plan whose day has passed without being done is "Missed" in the app (the API won't make one in the past, so its day is moved back)
    const missed = await send(h, "POST", "/api/schedules", { rule: "once", startDate: tomorrow(), activityType: "swim", timeOfDay: "08:00" });
    await db.admin.query("UPDATE schedules SET start_date = $1 WHERE id = $2", [lastWeek(), missed.json().id]);
    await send(other, "POST", "/api/workouts/log", { name: "Secret", startedAt: new Date(Date.now() - 7200000).toISOString(), durationS: 600, exercises: [] });
    const tok = (await send(h, "POST", "/api/calendar-feed", { tz: 0 })).json().token;
    const ics = (await app.inject({ method: "GET", url: `/api/calendar-feed/${tok}.ics` })).body;
    expect(ics).toContain("SUMMARY:Pull day");
    expect(ics).toContain("SUMMARY:Walk");
    expect(ics).toContain("CATEGORIES:Planned");
    expect(ics).toContain("T073000");
    expect(ics).not.toContain("Secret");
    expect(ics).not.toContain("T080000");
    expect(ics).not.toContain("SUMMARY:Swim");
  });
});
