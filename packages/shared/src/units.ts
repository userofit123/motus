// Units: data is stored in kg and metres; these convert for display and input.
export type WeightUnit = "kg" | "lb";
export type DistanceUnit = "km" | "mi";
export type LengthUnit = "cm" | "in";

export const KG_PER_LB = 0.45359237;
export const M_PER_MI = 1609.344;
export const CM_PER_IN = 2.54;

export const toKg = (v: number, u: WeightUnit) => (u === "lb" ? v * KG_PER_LB : v);
export const fromKg = (kg: number, u: WeightUnit) => (u === "lb" ? kg / KG_PER_LB : kg);
export const toM = (v: number, u: DistanceUnit) => (u === "mi" ? v * M_PER_MI : v * 1000);
export const fromM = (m: number, u: DistanceUnit) => (u === "mi" ? m / M_PER_MI : m / 1000);
export const toCm = (v: number, u: LengthUnit) => (u === "in" ? v * CM_PER_IN : v);
export const fromCm = (cm: number, u: LengthUnit) => (u === "in" ? cm / CM_PER_IN : cm);

/** A number for display: at most `dp` decimals, no trailing zeros. */
export function num(v: number | null | undefined, dp = 1): string {
  if (v == null || !Number.isFinite(v)) return "";
  const f = 10 ** dp;
  const r = Math.round(v * f) / f;
  return r.toLocaleString("en-US", { maximumFractionDigits: dp, useGrouping: Math.abs(r) >= 1000 });
}

/** The change from an earlier value as a whole percent ("+12%", "-5%"), or "" when there was nothing before to compare with,
 * so Stats and Home show a change the same way. */
export function percentChange(now: number | null | undefined, before: number | null | undefined): string {
  if (!before || now == null) return "";
  const pc = Math.round(((now - before) / before) * 100);
  return pc === 0 ? "±0%" : `${pc > 0 ? "+" : ""}${pc}%`;
}

/** Rounds a weight in the person's unit to the nearest step (2.5 kg / 5 lb plates by default), so 80 kg shown in lb is 176.4 not 176.369... */
export function roundWeight(kg: number, u: WeightUnit, step = u === "kg" ? 0.25 : 0.5): number {
  const v = fromKg(kg, u);
  return Math.round(v / step) * step;
}

/** 0:45, 1:30, 1:02:03 */
export function clock(totalS: number): string {
  const s = Math.max(0, Math.round(totalS));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** 0:00:45, 15:55:59: always with the hours, for a fast's timer (the ring and the running-fast bar), where "45:12" would
 *  read like 45 hours */
export const hms = (totalS: number) => { const s = Math.max(0, Math.round(totalS)); return `${Math.floor(s / 3600)}:${clock(s % 3600).padStart(5, "0")}`; };

/** 45s, 1m 30s, 1h 5m - one compact form for every length of time in the app (timers, estimates, workouts);
 *  `short` leaves the seconds off once there are minutes ("~45m"). */
export function duration(totalS: number, short = false): string {
  const s = Math.max(0, Math.round(totalS));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  if (m) return short || !r ? `${m}m` : `${m}m ${r}s`;
  return short && !r ? "0m" : `${r}s`;
}

/** How long ago, from whole calendar days: "today", "yesterday", "3 days ago", "1 week ago", "2 months ago". Whole weeks,
 *  months and years passed (rounded down), so 13 days reads "1 week ago", never "2 weeks ago" or "last week". One wording
 *  for the app and the engine (Home's suggestions), so a routine's last day reads the same everywhere. */
export function agoDays(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "1 week ago";
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}
