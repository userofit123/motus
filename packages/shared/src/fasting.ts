// Fasting (optional feature "fasting", M-301): a fast is a span of time without food, started and ended by the person,
// timed against a chosen length. It is nutrition, not training: a fast never counts as a workout, an activity, active
// minutes or toward any training or activity score.

/** A fasting window: hours without food, the rest of the day for eating. custom: the person picks the hours. */
export interface FastPlan { id: string; name: string; hours: number; hint: string }

// The common windows, shortest first. Named "fast:eat" in hours, as people know them; the longer ones by their usual names.
export const FAST_PLANS: FastPlan[] = [
  { id: "12:12", name: "12:12", hours: 12, hint: "12 h fast, 12 h to eat" },
  { id: "14:10", name: "14:10", hours: 14, hint: "14 h fast, 10 h to eat" },
  { id: "16:8", name: "16:8", hours: 16, hint: "16 h fast, 8 h to eat" },
  { id: "18:6", name: "18:6", hours: 18, hint: "18 h fast, 6 h to eat" },
  { id: "20:4", name: "20:4", hours: 20, hint: "20 h fast, 4 h to eat" },
  { id: "omad", name: "OMAD", hours: 23, hint: "One meal a day, 23 h fast" },
  { id: "36h", name: "36 h", hours: 36, hint: "A whole day and two nights" },
];
export const CUSTOM_FAST = "custom";
/** The hours a custom fast can be set to: from 1 h up to 3 days (longer fasts need a doctor's eye, not a timer). */
export const FAST_MIN_H = 1, FAST_MAX_H = 72;
/** The window choices as tiles: each preset, then hours of your own. */
export const FAST_PLAN_OPTS = [...FAST_PLANS.map((p) => ({ value: p.id, label: p.name, hint: p.hint })), { value: CUSTOM_FAST, label: "Custom", hint: "Hours of your own" }];
export const DEFAULT_FAST_PLAN = "16:8";

/** A plan's name as shown: "16:8", "OMAD", or "Custom 15 h" for hours of your own. */
export const fastPlanName = (plan: string | null | undefined, hours: number) =>
  FAST_PLANS.find((p) => p.id === plan)?.name ?? `Custom ${Math.round(hours * 10) / 10} h`;

/** One fast as the app reads it: endedAt null while it runs. auto: logged by the schedule (Fasting → Schedule). hunger
 *  and energy (1-5) and note: how it felt, said when it ended or later on its page; null when not given. A note of ""
 *  says "How did you feel?" was answered or skipped with nothing to add, so no device asks again. */
export interface Fast { id: string; startedAt: string; endedAt: string | null; targetH: number; plan: string; auto?: boolean; hunger?: number | null; energy?: number | null; note?: string | null }
/** The answer when the schedule's window is already logged (another device or tab did it first): nothing went wrong. */
export const FAST_AUTO_LOGGED = "This scheduled fast is already logged";
/** How hungry or how full of energy, 1-5, in words (the "How did you feel?" step and the fast's page). */
export const FEEL_WORDS = ["Very low", "Low", "Medium", "High", "Very high"];

/** Seconds a fast has lasted (until now while it runs). */
export const fastSeconds = (f: Pick<Fast, "startedAt" | "endedAt">, now: number = Date.now()) =>
  Math.max(0, Math.round(((f.endedAt ? new Date(f.endedAt).getTime() : now) - new Date(f.startedAt).getTime()) / 1000));
/** A fast reached its length (a running one, so far). */
export const fastReached = (f: Fast, now?: number) => fastSeconds(f, now) >= f.targetH * 3600;
