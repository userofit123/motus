import type { Fast } from "./fasting";

/** The part of a fast that falls inside one day (ms). A fast over midnight has a part on each day; a running one ends at now. */
export interface FastSpan { id: string; a: number; b: number; running: boolean }

/** The parts of these fasts inside [from, to), by start: the Fasted row of the day timeline. */
export function fastDaySpans(fasts: Pick<Fast, "id" | "startedAt" | "endedAt">[], from: number, to: number, now: number = Date.now()): FastSpan[] {
  const out: FastSpan[] = [];
  for (const f of fasts) {
    const a = Math.max(Date.parse(f.startedAt), from), b = Math.min(f.endedAt ? Date.parse(f.endedAt) : now, to);
    if (b > a) out.push({ id: f.id, a, b, running: !f.endedAt });
  }
  return out.sort((x, y) => x.a - y.a);
}
