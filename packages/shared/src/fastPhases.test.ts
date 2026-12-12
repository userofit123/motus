import { describe, it, expect } from "vitest";
import { fastPeriod } from "./fastSchedule";
import { FAST_PHASES, fastPhaseAt, fastPhaseTimes, fastPhaseNow, fastPhaseStats, KETOSIS_PHASE } from "./fastPhases";

const H = 3600;
const iso = (ms: number) => new Date(ms).toISOString();
const T0 = Date.parse("2026-12-01T20:00:00Z");
const fast = (id: string, hours: number | null) => ({ id, startedAt: iso(T0), endedAt: hours == null ? null : iso(T0 + hours * H * 1000) });

describe("fast phases", () => {
  it("starts at 0 and runs in order, the ketosis phase at 18 h", () => {
    expect(FAST_PHASES[0]!.fromH).toBe(0);
    for (let i = 1; i < FAST_PHASES.length; i++) expect(FAST_PHASES[i]!.fromH).toBeGreaterThan(FAST_PHASES[i - 1]!.fromH);
    expect(FAST_PHASES[KETOSIS_PHASE]!.fromH).toBe(18);
  });
  it("finds the phase at a time, a phase's start belonging to it", () => {
    expect(fastPhaseAt(0)).toBe(0);
    expect(fastPhaseAt(4 * H - 1)).toBe(0);
    expect(fastPhaseAt(4 * H)).toBe(0);
    expect(fastPhaseAt(4 * H + 1)).toBe(1);
    expect(fastPhaseAt(13 * H)).toBe(2);
    expect(fastPhaseAt(18 * H)).toBe(2);
    expect(fastPhaseAt(72 * H)).toBe(FAST_PHASES.length - 1);
  });
  it("splits a fast's time over the phases", () => {
    const t = fastPhaseTimes(14 * H);
    expect(t.map((x) => x.spent)).toEqual([4 * H, 8 * H, 2 * H, 0, 0]);
    expect(t.map((x) => x.reached)).toEqual([true, true, true, false, false]);
    expect(t.reduce((a, x) => a + x.spent, 0)).toBe(14 * H);
    expect(t[4]!.to).toBeNull();
    expect(t.map((x) => x.fill)).toEqual([1, 1, 2 / 6, 0, 0]);
  });
  it("a short fast never leaves the first phase", () => {
    const t = fastPhaseTimes(2 * H);
    expect(t.map((x) => x.spent)).toEqual([2 * H, 0, 0, 0, 0]);
    expect(t.filter((x) => x.reached)).toHaveLength(1);
  });
  it("exactly at a phase's start has not spent time in it yet", () => {
    expect(fastPhaseTimes(12 * H).map((x) => x.reached)).toEqual([true, true, false, false, false]);
  });
  it("a very long fast keeps counting in the last phase", () => {
    const t = fastPhaseTimes(60 * H);
    expect(t[4]!.spent).toBe(36 * H);
    expect(t.reduce((a, x) => a + x.spent, 0)).toBe(60 * H);
  });
  it("says the phase now, the time in it and when the next starts", () => {
    const f = fast("a", null);
    const n = fastPhaseNow(f, T0 + 13.5 * H * 1000);
    expect(n.phase.id).toBe("fat");
    expect(n.inSec).toBe(1.5 * H);
    expect(n.next?.id).toBe("ketosis");
    expect(n.nextAt).toBe(T0 + 18 * H * 1000);
    const last = fastPhaseNow(f, T0 + 30 * H * 1000);
    expect(last.next).toBeNull();
    expect(last.nextAt).toBeNull();
    expect(last.inSec).toBe(6 * H);
  });
  it("an ended fast stands where it ended", () => {
    expect(fastPhaseNow(fast("a", 16), T0 + 50 * H * 1000).phase.id).toBe("fat");
  });
  it("a fast of exactly a phase's start is still in the phase before", () => {
    expect(fastPhaseNow(fast("a", 12), T0).phase.id).toBe("early");
    expect(fastPhaseStats([fast("a", 12)]).deepest).toBe(1);
  });
  it("adds up the phases over fasts, leaving out a running one", () => {
    const st = fastPhaseStats([fast("a", 16), fast("b", 20), fast("c", 2), fast("d", null)]);
    expect(st.count).toBe(3);
    expect(st.phases.map((p) => p.reached)).toEqual([3, 2, 2, 1, 0]);
    expect(st.phases[0]!.totalSec).toBe(10 * H);
    expect(st.phases[0]!.avgSec).toBe(Math.round((10 * H) / 3));
    expect(st.phases[2]!.totalSec).toBe(10 * H);
    expect(st.phases[2]!.avgSec).toBe(5 * H);
    expect(st.phases[4]!.avgSec).toBe(0);
    expect(st.deepest).toBe(3);
    expect(st.longestKetosis).toEqual({ sec: 2 * H, id: "b", endedAt: iso(T0 + 20 * H * 1000) });
  });
  it("has no ketosis time when no fast got there", () => {
    const st = fastPhaseStats([fast("a", 16)]);
    expect(st.longestKetosis).toBeNull();
    expect(fastPhaseStats([]).deepest).toBe(-1);
  });
});

describe("phases in the Fasting page's and Stats' numbers", () => {
  it("count only the fasts that ended in the period", () => {
    const fs = [fast("a", 20), fast("b", 13)].map((f) => ({ ...f, targetH: 16, plan: "16:8" }));
    const end = T0 + 20 * H * 1000;
    const p = fastPeriod(fs, end - 1000, end + 1000, end + 2000);
    expect(p.phases.count).toBe(1);
    expect(p.phases.phases.map((x) => x.reached)).toEqual([1, 1, 1, 1, 0]);
    expect(fastPeriod(fs, null, null, end + 2000).phases.count).toBe(2);
  });
});
