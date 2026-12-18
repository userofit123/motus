// The Calendar as an .ics file (M-316): a private subscription link for Google, Apple or Outlook calendar, and a one-off download.
// The link is /api/calendar-feed/<token>.ics. The token is the only key, so it is long and random, shows to its owner only,
// and resetting or turning it off stops the old link at once. Read-only: it can show the calendar and nothing else.
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { calendarIcs } from "@motus/shared";
import type { Db, Engine } from "@motus/engine";
import { tooManyTries, recordFail } from "./auth";

// how far the file reaches: a year of what was done and a year of plans (repeating plans are listed day by day)
const DAYS_BACK = 365, DAYS_AHEAD = 365;
// a calendar app asks again every few minutes to hours; the same file is kept this long per link so a busy or looping client costs one build a minute
const CACHE_MS = 60_000, CACHE_MAX = 200;
const built = new Map<string, { at: number; text: string }>();

/** The request log must never hold a link's token: /api/calendar-feed/<token>.ics is logged as /api/calendar-feed/[link].ics. */
export const redactFeedUrl = (url: string) => url.replace(/(\/api\/calendar-feed\/)[^/?#]+/, "$1[link].ics");

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The file for one person: what the Calendar page shows, over the window above. tzMin: minutes behind UTC, as the browser counts them. */
export async function feedFor(engine: Engine, userId: string, tzMin: number, now = new Date()): Promise<string> {
  const from = day(new Date(now.getTime() - DAYS_BACK * 86400000)), to = day(new Date(now.getTime() + DAYS_AHEAD * 86400000));
  const call = async (path: string, query: Record<string, string>) => {
    const r = await engine.handle({ method: "GET", path, query, userId });
    if (r.status !== 200) throw new Error(`calendar feed: ${path} ${r.status}`);
    return r.body as any;
  };
  const [cal, types] = await Promise.all([call("/calendar", { from, to, tz: String(tzMin) }), call("/activity-types", {})]);
  const names = new Map<string, string>((Array.isArray(types) ? types : []).map((t: any) => [t.slug, t.name]));
  return calendarIcs({
    workouts: cal.workouts.map((w: any) => ({ id: w.id, name: w.name, startedAt: w.startedAt, durationS: w.durationS, sets: w.sets, status: w.status })),
    activities: cal.activities.map((a: any) => ({ id: a.id, type: a.type, name: a.name, startedAt: a.startedAt, durationS: a.durationS, steps: a.steps })),
    planned: cal.planned,
    typeName: (slug) => names.get(slug) ?? slug.charAt(0).toUpperCase() + slug.slice(1).replace(/_/g, " "),
    now,
  });
}

export function registerCalendarFeed(app: FastifyInstance, db: Db, engine: Engine, need: (req: FastifyRequest, reply: FastifyReply) => boolean) {
  const tzOf = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? Math.round(n) : 0; };
  const sendIcs = (reply: FastifyReply, text: string, download: boolean) => {
    reply.header("content-type", "text/calendar; charset=utf-8").header("cache-control", "private, no-cache");
    if (download) reply.header("content-disposition", 'attachment; filename="motus-calendar.ics"');
    return reply.send(text);
  };

  // is there a link, and which (only its owner asks)
  app.get("/api/calendar-feed", async (req, reply) => {
    if (!need(req, reply)) return;
    return { token: (await db.admin.query("SELECT token FROM calendar_feeds WHERE user_id = $1", [req.user!.id])).rows[0]?.token ?? null };
  });
  // make the link, or replace it with a new one (the old one stops working)
  app.post("/api/calendar-feed", async (req, reply) => {
    if (!need(req, reply)) return;
    const token = crypto.randomBytes(24).toString("base64url");
    await db.admin.query(
      "INSERT INTO calendar_feeds (user_id, token, tz_min) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET token = $2, tz_min = $3, created_at = now()",
      [req.user!.id, token, tzOf((req.body as any)?.tz)]);
    return { token };
  });
  app.delete("/api/calendar-feed", async (req, reply) => {
    if (!need(req, reply)) return;
    await db.admin.query("DELETE FROM calendar_feeds WHERE user_id = $1", [req.user!.id]);
    return { ok: true };
  });
  // the one-off download: signed in, no link needed
  app.get("/api/calendar.ics", async (req, reply) => {
    if (!need(req, reply)) return;
    return sendIcs(reply, await feedFor(engine, req.user!.id, tzOf((req.query as any)?.tz)), false);
  });
  // what a calendar app fetches: no sign-in, the token is the key
  app.get("/api/calendar-feed/:file", async (req, reply) => {
    const who = [`feed:${req.ip}`];
    if (tooManyTries(who)) return reply.code(429).send({ error: "Too many tries. Wait a few minutes." });
    const m = /^([A-Za-z0-9_-]{20,80})\.ics$/.exec((req.params as any).file);
    const row = m && (await db.admin.query(
      "SELECT f.user_id, f.tz_min FROM calendar_feeds f JOIN users u ON u.id = f.user_id WHERE f.token = $1 AND u.disabled_at IS NULL", [m[1]])).rows[0];
    if (!row) { recordFail(who); return reply.code(404).send({ error: "This calendar link doesn't work any more" }); }
    const hit = built.get(m![1]!);
    if (hit && Date.now() - hit.at < CACHE_MS) return sendIcs(reply, hit.text, false);
    const text = await feedFor(engine, row.user_id, row.tz_min);
    if (built.size >= CACHE_MAX) built.delete(built.keys().next().value!);
    built.set(m![1]!, { at: Date.now(), text });
    return sendIcs(reply, text, false);
  });
}
