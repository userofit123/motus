import { describe, expect, it } from "vitest";
import { fastDaySpans } from "./fastDay";

const t = (s: string) => Date.parse(s);
const day1 = [t("2026-03-10T00:00:00Z"), t("2026-03-11T00:00:00Z")] as const;
const day2 = [t("2026-03-11T00:00:00Z"), t("2026-03-12T00:00:00Z")] as const;
const over = { id: "f1", startedAt: "2026-03-10T20:00:00Z", endedAt: "2026-03-11T12:00:00Z" };

describe("fastDaySpans", () => {
  it("shows a fast over midnight on both days, cut at midnight", () => {
    expect(fastDaySpans([over], ...day1)).toEqual([{ id: "f1", a: t("2026-03-10T20:00:00Z"), b: day1[1], running: false }]);
    expect(fastDaySpans([over], ...day2)).toEqual([{ id: "f1", a: day2[0], b: t("2026-03-11T12:00:00Z"), running: false }]);
  });
  it("runs a running fast up to now", () => {
    const run = { id: "f2", startedAt: "2026-03-11T08:00:00Z", endedAt: null };
    expect(fastDaySpans([run], ...day2, t("2026-03-11T15:30:00Z"))).toEqual([{ id: "f2", a: t("2026-03-11T08:00:00Z"), b: t("2026-03-11T15:30:00Z"), running: true }]);
    expect(fastDaySpans([run], ...day1, t("2026-03-11T15:30:00Z"))).toEqual([]);
  });
  it("leaves out fasts on other days and keeps order", () => {
    const later = { id: "f3", startedAt: "2026-03-10T01:00:00Z", endedAt: "2026-03-10T03:00:00Z" };
    expect(fastDaySpans([over, later], ...day1).map((s) => s.id)).toEqual(["f3", "f1"]);
    expect(fastDaySpans([later], ...day2)).toEqual([]);
  });
});
