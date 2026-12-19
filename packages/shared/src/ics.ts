// The Calendar as an iCalendar (.ics) file, for subscribing from Google, Apple or Outlook calendar or downloading once.
// Pure: the server hands it what the Calendar page shows (done workouts and activities, plans not done yet).
// Done sessions are exact moments (UTC). A plan with a time is the wall-clock time in whatever zone the reader's calendar is in
// ("floating"), a plan with none is an all-day event. Every event has a stable UID, so a later copy of the file updates or
// drops events instead of duplicating them.

export interface IcsWorkout { id: string; name: string | null; startedAt: string; durationS: number; sets?: number; status?: string }
export interface IcsActivity { id: string; type: string | null; name: string | null; startedAt: string; durationS: number | null; steps?: number | null }
export interface IcsPlan { scheduleId: string; date: string; name: string; timeOfDay: string | null; remindMin: number | null; activityType?: string | null }
export interface IcsInput { workouts: IcsWorkout[]; activities: IcsActivity[]; planned: IcsPlan[]; typeName: (slug: string) => string; now: Date }

/** How long a plan with a time is shown for: a plan has no length of its own. */
export const PLAN_MINUTES = 60;

const enc = new TextEncoder();
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** A line folded at 75 bytes (not cutting a character), continuation lines starting with a space. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = "", bytes = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) { out.push(cur); cur = " "; bytes = 1; limit = 75; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateOnly = (ymd: string) => ymd.replace(/-/g, "");
const nextDay = (ymd: string) => { const x = new Date(ymd + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const floating = (ymd: string, hm: string, plusMin = 0) => {
  const x = new Date(`${ymd}T${hm}:00Z`); x.setUTCMinutes(x.getUTCMinutes() + plusMin);
  return x.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");
};
const minutes = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };

export function calendarIcs(i: IcsInput): string {
  const L: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Motus//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Motus", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  const stamp = utc(i.now);
  const event = (uid: string, when: string[], summary: string, extra: string[] = []) => L.push("BEGIN:VEVENT", `UID:${uid}@motus`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${esc(summary)}`, ...extra, "END:VEVENT");
  const done = (start: string, secs: number | null) => {
    const s = new Date(start), e = new Date(s.getTime() + Math.max(60, secs ?? 0) * 1000);
    return [`DTSTART:${utc(s)}`, `DTEND:${utc(e)}`];
  };
  for (const w of i.workouts) {
    const bits = [w.durationS ? minutes(w.durationS) : "", w.sets ? `${w.sets} sets` : "", w.status === "in_progress" ? "in progress" : ""].filter(Boolean);
    event(`workout-${w.id}`, done(w.startedAt, w.durationS), w.name || "Workout", [...(bits.length ? [`DESCRIPTION:${esc(bits.join(" · "))}`] : []), "CATEGORIES:Workout"]);
  }
  for (const a of i.activities) {
    const bits = [a.durationS ? minutes(a.durationS) : "", a.steps ? `${a.steps} steps` : ""].filter(Boolean);
    event(`activity-${a.id}`, done(a.startedAt, a.durationS), a.name || (a.type ? i.typeName(a.type) : "Activity"), [...(bits.length ? [`DESCRIPTION:${esc(bits.join(" · "))}`] : []), "CATEGORIES:Activity"]);
  }
  for (const p of i.planned) {
    const t = p.timeOfDay && /^\d{2}:\d{2}$/.test(p.timeOfDay) ? p.timeOfDay : null;
    const when = t ? [`DTSTART:${floating(p.date, t)}`, `DTEND:${floating(p.date, t, PLAN_MINUTES)}`] : [`DTSTART;VALUE=DATE:${dateOnly(p.date)}`, `DTEND;VALUE=DATE:${dateOnly(nextDay(p.date))}`];
    const alarm = t && p.remindMin != null ? ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(p.name)}`, `TRIGGER:-PT${p.remindMin}M`, "END:VALARM"] : [];
    event(`plan-${p.scheduleId}-${p.date}`, when, p.name, ["DESCRIPTION:Planned in Motus", "CATEGORIES:Planned", ...alarm]);
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}

/** How far the file reaches: a year of what was done and a year of plans (repeating plans are listed day by day). */
export const DAYS_BACK = 365, DAYS_AHEAD = 365;
/** Reads one of the engine's answers: the server asks its engine, the apps ask the one on the device. */
export type Get = (path: string, query: Record<string, string>) => Promise<any>;

/** The file for one person: what the Calendar page shows, over the window above. tzMin: minutes behind UTC, as the browser counts them. */
export async function buildCalendarIcs(get: Get, tzMin: number, now = new Date()): Promise<string> {
  const day = (n: number) => new Date(now.getTime() + n * 86400000).toISOString().slice(0, 10);
  const [cal, types] = await Promise.all([get("/calendar", { from: day(-DAYS_BACK), to: day(DAYS_AHEAD), tz: String(tzMin) }), get("/activity-types", {})]);
  const today = new Date(now.getTime() - tzMin * 60000).toISOString().slice(0, 10);
  const names = new Map<string, string>((Array.isArray(types) ? types : []).map((t: any) => [t.slug, t.name]));
  return calendarIcs({
    workouts: cal.workouts.map((w: any) => ({ id: w.id, name: w.name, startedAt: w.startedAt, durationS: w.durationS, sets: w.sets, status: w.status })),
    activities: cal.activities.map((a: any) => ({ id: a.id, type: a.type, name: a.name, startedAt: a.startedAt, durationS: a.durationS, steps: a.steps })),
    // a plan before today (in the reader's own zone) is "Missed" in the app: it is not sent on as an event
    planned: cal.planned.filter((p: any) => p.date >= today),
    typeName: (slug) => names.get(slug) ?? slug.charAt(0).toUpperCase() + slug.slice(1).replace(/_/g, " "),
    now,
  });
}
