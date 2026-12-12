// The phases of a fast (M-313): the stages the body is commonly described as going through after the last meal, with
// rough start times. They are approximate, not measured for the person: when each begins varies from person to person
// and with what they ate and how much they moved before the fast. The times follow the Fasting lesson (the switch to fat
// 12-36 h after the last meal, de Cabo & Mattson 2019), taking the early, conservative end. No medical claims: a phase
// says what the body tends to do, never what it does for this person's health.
import { fastSeconds, type Fast } from "./fasting";

/** One phase: from `fromH` hours into a fast until the next phase's start (the last runs on). line: what happens, in one sentence. */
export interface FastPhase { id: string; name: string; fromH: number; line: string }

export const FAST_PHASES: FastPhase[] = [
  { id: "fed", name: "Digesting", fromH: 0, line: "Your body is using the food from your last meal, so your blood sugar and insulin are up." },
  { id: "early", name: "Early fasting", fromH: 4, line: "The meal is used up: your blood sugar and insulin go down, and your body draws on the sugar stored in your liver." },
  { id: "fat", name: "Fat burning", fromH: 12, line: "The sugar stored in your liver runs low, so your body burns more fat and starts turning some of it into ketones." },
  { id: "ketosis", name: "Ketosis", fromH: 18, line: "Ketones keep rising and fuel more of what your brain and muscles use." },
  { id: "autophagy", name: "Autophagy", fromH: 24, line: "Ketones rise further and your cells clear out more of their worn parts (autophagy). Most of what is known about this comes from animal studies." },
];
/** Said wherever the phases show: the hours are a rough guide. */
export const FAST_PHASE_NOTE = "These hours are approximate. When each phase starts varies from person to person, and with what you ate and how active you were before the fast.";
/** The phase from which "ketosis" stats count (time in it or deeper). */
export const KETOSIS_PHASE = FAST_PHASES.findIndex((p) => p.id === "ketosis");

const startS = (i: number) => FAST_PHASES[i]!.fromH * 3600;
const endS = (i: number) => (i + 1 < FAST_PHASES.length ? startS(i + 1) : Infinity);

/** The phase a fast is in after `sec` seconds (index into FAST_PHASES). */
export const fastPhaseAt = (sec: number) => {
  let i = 0;
  while (i + 1 < FAST_PHASES.length && sec > startS(i + 1)) i++;
  return i;
};

// the last phase runs on: a strip fills its step over this long
const LAST_FILL = 24 * 3600;
/** Seconds spent in each phase by a fast that has lasted `sec` seconds, one per phase (0 for a phase not reached), and
 *  each phase's start and end in seconds from the fast's start (end null for the last, which runs on); fill: how much of
 *  its step a phase strip fills (0-1; the last fills over 24 h). */
export const fastPhaseTimes = (sec: number) =>
  FAST_PHASES.map((p, i) => {
    const from = startS(i), end = endS(i), spent = Math.max(0, Math.min(sec, end) - from);
    return { phase: p, from, to: Number.isFinite(end) ? end : null, spent, reached: i <= fastPhaseAt(sec), fill: Math.min(1, spent / ((Number.isFinite(end) ? end : from + LAST_FILL) - from)) };
  });

/** Where a fast stands in its phases at `now` (an ended fast where it ended): the phase it is in, the seconds in it so far,
 *  and when the next one starts (ms; null past the last). */
export function fastPhaseNow(f: Pick<Fast, "startedAt" | "endedAt">, now: number = Date.now()) {
  const sec = fastSeconds(f, now), i = fastPhaseAt(sec), end = endS(i);
  return { i, phase: FAST_PHASES[i]!, inSec: sec - startS(i), next: FAST_PHASES[i + 1] ?? null, nextAt: Number.isFinite(end) ? Date.parse(f.startedAt) + end * 1000 : null };
}

/** The phases over ended fasts (the Fasting page's 4 weeks, a Stats period): for each phase how many fasts reached it and
 *  the time spent in it, in total and on average over the fasts that reached it; and the longest time one fast spent in
 *  ketosis or deeper (past 18 h), with that fast's end. Running fasts are left out. */
export function fastPhaseStats(fasts: Pick<Fast, "id" | "startedAt" | "endedAt">[]) {
  const ended = fasts.filter((f) => f.endedAt);
  const phases = FAST_PHASES.map((phase) => ({ phase, reached: 0, totalSec: 0, avgSec: 0 }));
  let deepest = -1, longestKetosis: { sec: number; id: string; endedAt: string } | null = null;
  for (const f of ended) {
    const sec = fastSeconds(f);
    fastPhaseTimes(sec).forEach((t, i) => {
      if (!t.reached) return;
      phases[i]!.reached++;
      phases[i]!.totalSec += t.spent;
      deepest = Math.max(deepest, i);
    });
    const keto = Math.max(0, sec - startS(KETOSIS_PHASE));
    if (keto > 0 && (!longestKetosis || keto > longestKetosis.sec)) longestKetosis = { sec: keto, id: f.id, endedAt: f.endedAt! };
  }
  for (const p of phases) p.avgSec = p.reached ? Math.round(p.totalSec / p.reached) : 0;
  return { count: ended.length, phases, deepest, longestKetosis };
}
