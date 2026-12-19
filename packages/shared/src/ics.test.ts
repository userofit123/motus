import { describe, expect, it } from "vitest";
import { buildCalendarIcs, calendarIcs, fold } from "./ics";

const base = { typeName: (s: string) => s.toUpperCase(), now: new Date("2026-12-18T10:00:00Z"), workouts: [], activities: [], planned: [] };
const events = (t: string) => t.split("BEGIN:VEVENT\r\n").slice(1).map((e) => e.split("END:VEVENT")[0]!);

describe("calendar .ics", () => {
  it("is a calendar with CRLF lines and no events when empty", () => {
    const t = calendarIcs(base);
    expect(t.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(t.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(events(t)).toHaveLength(0);
    expect(t.replace(/\r\n/g, "").includes("\n")).toBe(false);
  });
  it("writes done sessions as exact moments with their length, and a stable UID", () => {
    const t = calendarIcs({ ...base,
      workouts: [{ id: "w1", name: "Leg day, heavy; \\ok", startedAt: "2026-12-17T17:30:00.000Z", durationS: 3600, sets: 18 }],
      activities: [{ id: "a1", type: "walk", name: null, startedAt: "2026-12-17T07:00:00Z", durationS: 1800 }] });
    const [w, a] = events(t);
    expect(w).toContain("UID:workout-w1@motus");
    expect(w).toContain("DTSTART:20261217T173000Z\r\nDTEND:20261217T183000Z");
    expect(w).toContain("SUMMARY:Leg day\\, heavy\\; \\\\ok");
    expect(w).toContain("DESCRIPTION:1 h · 18 sets");
    expect(a).toContain("UID:activity-a1@motus");
    expect(a).toContain("SUMMARY:WALK");
    expect(a).toContain("DTEND:20261217T073000Z");
  });
  it("writes a plan with no time as an all-day event and a timed plan as local time with a reminder", () => {
    const t = calendarIcs({ ...base, planned: [
      { scheduleId: "s1", date: "2026-12-31", name: "Rest walk", timeOfDay: null, remindMin: null },
      { scheduleId: "s2", date: "2026-12-31", name: "Leg day", timeOfDay: "23:30", remindMin: 15 }] });
    const [allDay, timed] = events(t);
    expect(allDay).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101");
    expect(allDay).not.toContain("VALARM");
    expect(timed).toContain("DTSTART:20261231T233000\r\nDTEND:20270101T003000");
    expect(timed).toContain("TRIGGER:-PT15M");
    expect(timed).toContain("UID:plan-s2-2026-12-31@motus");
  });
  it("escapes a semicolon, a comma and a backslash in text", () => {
    const t = calendarIcs({ ...base, workouts: [{ id: "w", name: "a;b", startedAt: "2026-12-17T17:30:00Z", durationS: 60 }] });
    expect(t).toContain("SUMMARY:a\\;b\r\n");
  });
  it("folds long lines at 75 bytes without cutting a character", () => {
    const f = fold("SUMMARY:" + "é".repeat(80));
    for (const l of f.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(f.replace(/\r\n /g, "")).toBe("SUMMARY:" + "é".repeat(80));
  });
  it("builds the file from the engine's own answers, a year each way", async () => {
    const asked: Record<string, string>[] = [];
    const t = await buildCalendarIcs(async (path, q) => {
      asked.push(q);
      return path === "/calendar"
        ? { workouts: [], activities: [{ id: "a", type: "my_type", name: null, startedAt: "2026-12-17T07:00:00Z", durationS: 600 }], planned: [] }
        : [{ slug: "my_type", name: "Padel" }];
    }, -60, new Date("2026-12-18T10:00:00Z"));
    expect(asked[0]).toEqual({ from: "2025-12-18", to: "2027-12-18", tz: "-60" });
    expect(t).toContain("SUMMARY:Padel");
  });
  it("leaves out missed plans (before today in the reader's zone) and keeps today's and later ones", async () => {
    const plan = (id: string, date: string) => ({ scheduleId: id, date, name: "Plan " + id, timeOfDay: null, remindMin: null });
    const get = async (path: string) => path === "/calendar"
      ? { workouts: [], activities: [], planned: [plan("old", "2026-12-17"), plan("today", "2026-12-18"), plan("next", "2026-12-19")] }
      : [];
    const t = await buildCalendarIcs(get, 0, new Date("2026-12-18T10:00:00Z"));
    expect(events(t)).toHaveLength(2);
    expect(t).not.toContain("Plan old");
    expect(t).toContain("Plan today");
    expect(t).toContain("Plan next");
    // 23:30 UTC is already the 19th for someone one hour ahead of UTC (tz -60), so "today" is a day later there
    const t2 = await buildCalendarIcs(get, -60, new Date("2026-12-18T23:30:00Z"));
    expect(events(t2)).toHaveLength(1);
  });
});
