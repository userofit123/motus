// Numbers, units and dates as the person likes them (Settings → Units & formats).
import { computed } from "vue";
import { fromKg, toKg, fromM, fromCm, toCm, num, clock, duration as dur, agoDays, ymd, usesWeight, usesReps, usesDuration, sideRounds, setRounds, type Settings, type Tracking } from "@motus/shared";
import { useSettings } from "../api/queries";

export function useFmt() {
  const s = useSettings();
  return computed(() => makeFmt(s.value));
}
export function makeFmt(s: Settings) {
  const wu = s.units.weight, du = s.units.distance, lu = s.units.length;
  const locale = s.dateFormat === "mdy" ? "en-US" : s.dateFormat === "ymd" ? "sv-SE" : "en-GB";
  const hour12 = s.clock === "12";
  const w = (kg: number | null | undefined, dp = 1) => (kg == null ? "" : num(fromKg(kg, wu), dp));
  const wu_ = (kg: number | null | undefined, dp = 1) => (kg == null ? "" : `${w(kg, dp)} ${wu}`);
  // one short month everywhere: en-GB writes September "Sept", every other month (and en-US) three letters. Year-month-day
  // is about the order of numbers: month and day names stay English (sv-SE would write "nov." and "tis")
  const loc = (d: Date, o: Intl.DateTimeFormatOptions) => {
    const words = !!o.weekday || (!!o.month && o.month !== "numeric" && o.month !== "2-digit");
    // and no comma after a leading weekday ("Fri 13 Nov 2026" as "Fri 13 Nov"): with a year added en-GB puts one in
    return d.toLocaleDateString(locale === "sv-SE" && words ? "en-GB" : locale, o).replace(/\bSept\b/, "Sep").replace(/^([A-Za-z]+), /, "$1 ");
  };
  const toDate = (d: string | number | Date) => (d instanceof Date ? d : typeof d === "number" ? new Date(d) : new Date(d.length === 10 ? d + "T12:00:00" : d));
  const dist = (m: number | null | undefined, dp = 2) => (m == null ? "" : `${num(fromM(m, du), dp)} ${du}`);
  const vol = (kg: number) => { const v = fromKg(kg, wu); return v >= 10000 ? `${num(v / 1000, 1)}k ${wu}` : `${num(v, 0)} ${wu}`; };
  /** when something was written, as the parts of a dot line: ["Fri 13 Nov", "14:05"], the year only when it isn't this year.
   *  Only when a caller passes `day` (a workout's day) and the moment falls on it is it just ["14:05"], the date being known. */
  const stampParts = (iso: string | null | undefined, day?: string | null): string[] => {
    if (!iso) return [];
    const d = new Date(iso);
    const t = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12 });
    if (day && ymd(d) === ymd(toDate(day))) return [t];
    return [loc(d, { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }), t];
  };
  return {
    s,
    wu, du, lu,
    /** a body measurement kept in cm, in cm or inches */
    len: (cm: number | null | undefined, dp = 1) => (cm == null ? "" : num(fromCm(cm, lu), dp)),
    toCm: (v: number) => toCm(v, lu),
    /** 80 kg → "80" (or "176.4" in lb) */
    w,
    wu_,
    toKg: (v: number) => toKg(v, wu),
    fromKg: (kg: number) => fromKg(kg, wu),
    vol,
    dist,
    distNum: (m: number) => fromM(m, du),
    pace: (s: number, m: number) => { if (!m || !s) return ""; const per = s / fromM(m, du); return `${clock(per)} /${du}`; },
    clock, dur,
    /** one set as done: "80 kg × 8", "12 reps", "1:30", "15 reps in 1:00", "2.5 km in 12:00", "20 kg · 1:00" (what the exercise tracks) */
    set: (x: SetFigures, t: Tracking | null | undefined) => {
      const kg = x.weightKg != null && !!t && usesWeight(t) ? wu_(x.weightKg) : "";
      // reps logged before the exercise stopped being counted in reps still show (a set with no time has nothing else to say)
      const r = x.reps != null && !!t && (usesReps(t) || (!!x.reps && !x.durationS)) ? (kg ? `× ${x.reps}` : `${x.reps} rep${x.reps === 1 ? "" : "s"}`) : "";
      const d = x.distanceM ? dist(x.distanceM) : "";
      // time against reps or distance reads "in": "15 reps in 1:00", "20 kg × 15 in 1:00", "2.5 km in 12:00"; alone it is the plain clock
      const time = x.durationS ? (r || d ? `in ${clock(x.durationS)}` : clock(x.durationS)) : "";
      // a weight without reps after it is joined by a dot: "20 kg · 1:00", "20 kg · 2.5 km in 12:00"
      const rest = [r, d, time].filter(Boolean).join(" ");
      return kg && rest ? (r ? `${kg} ${rest}` : `${kg} · ${rest}`) : kg || rest;
    },
    /** one set as a voice cue says it, in words a speech engine reads right: "8 reps at 80 kilos", "12 reps",
     *  "1 minute 30 seconds", "2.5 kilometres in 12 minutes" (the same figures as set above) */
    spoken: (x: SetFigures, t: Tracking | null | undefined) => {
      // rounded as the screen shows it (weight 1 decimal, distance 2) before choosing "kilo" or "kilos": 0.99 is "1 kilo"
      const plural = (n: number, dp: number, one: string, many = one + "s") => { const r = Math.round(n * 10 ** dp) / 10 ** dp; return `${num(r, dp)} ${r === 1 ? one : many}`; };
      const kg = x.weightKg != null && !!t && usesWeight(t) ? plural(fromKg(x.weightKg, wu), 1, wu === "lb" ? "pound" : "kilo") : "";
      const r = x.reps != null && !!t && (usesReps(t) || (!!x.reps && !x.durationS)) ? plural(x.reps, 0, "rep") : "";
      const d = x.distanceM ? plural(fromM(x.distanceM, du), 2, du === "mi" ? "mile" : "kilometre") : "";
      const m = Math.floor((x.durationS ?? 0) / 60), sec = (x.durationS ?? 0) % 60;
      const time = x.durationS ? [m ? plural(m, 0, "minute") : "", sec ? plural(sec, 0, "second") : ""].filter(Boolean).join(" ") : "";
      const amount = [r || d, r || d ? (time ? `in ${time}` : "") : time].filter(Boolean).join(" ");
      return kg && amount ? `${amount} at ${kg}` : kg || amount;
    },
    /** a date (ISO string, YYYY-MM-DD, time in ms or Date) in your date format: "13 Nov" by default */
    date: (d: string | number | Date | null | undefined, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => (d == null || d === "" ? "" : loc(toDate(d), o)),
    /** a planned day in words: "today", "tomorrow", else "Tue 10 Nov" (with the year when it isn't this year) */
    day: (d: string) => { const t = new Date(); if (d === ymd(t)) return "today"; t.setDate(t.getDate() + 1); if (d === ymd(t)) return "tomorrow"; const x = new Date(d + "T12:00:00"); return loc(x, { weekday: "short", day: "numeric", month: "short", ...(x.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }); },
    dateLong: (iso: string | null | undefined) => (iso ? loc(toDate(iso), { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : ""),
    time: (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12 }) : ""),
    stampParts,
    /** the same as one string for plain text: "Fri 13 Nov · 14:05" */
    stamp: (iso: string | null | undefined, day?: string | null) => stampParts(iso, day).join(" · "),
    ago: (iso: string | null | undefined) => ago(iso),
    /** an achievement's amount in its unit, the same on Home and in Stats: "12.3k kg", "48.5 km", "3h 28m", "4 weeks" */
    ach: (unit: string, v: number) => unit === "kg" ? vol(v) : unit === "m" ? dist(v, v < 10000 ? 1 : 0) : unit === "s" ? dur(v, true) : unit === "weeks" ? `${num(v, 0)} ${v === 1 ? "week" : "weeks"}` : num(v, 0),
    num,
  };
}
export type Fmt = ReturnType<typeof makeFmt>;
/** What fmt.set reads from a set (a logged set, a planned one or a record) */
export interface SetFigures { weightKg: number | null; reps: number | null; durationS: number | null; distanceM: number | null }

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const d = new Date(iso), now = new Date();
  // rounded: a day across a clock change is 23 or 25 hours long
  return agoDays(Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000));
}
/** "12.3k kg" -> its number and its unit, so a tile can set the unit small beside the number */
export const unitOf = (s: string) => { const i = s.lastIndexOf(" "); return i < 0 ? { value: s, unit: "" } : { value: s.slice(0, i), unit: s.slice(i + 1) }; };
/** A date as YYYY-MM-DD on this device's calendar (the shared ymd, under the name the screens use). */
export const localYmd = ymd;
// tomorrow by calendar (not now + 24h, which lands on the wrong day across a clock change)
export const tomorrowYmd = () => { const n = new Date(); return ymd(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1)); };
// the icon for an activity type: its own for the common ones, else the general one (shared by Home and History)
const ACTIVITY_ICONS = ["walk", "run", "cycle", "hike", "swim", "yoga", "meditation"];
/** A finished session's average heart rate as a DotLine part (a heart and "112 bpm"), for list entries' second line
 *  (History, Home, Today); null without one: the band's fills in once it has synced. */
export const hrPart = (x: { kind?: string; avgHr?: number | string | null }) =>
  x.kind !== "planned" && Number(x.avgHr) > 0 ? { text: `${Math.round(Number(x.avgHr))} bpm`, icon: "heart" } : null;
export const activityIcon = (type?: string | null) => (type && ACTIVITY_ICONS.includes(type) ? type : "activity");

/** "62.5 / 80 kg" in your units: goals keep weights in kg and distances in km.
 *  Body goals read "now → target" ("87.5 → 85 cm"), which says where you are and where you're heading either way, without a value judgement. */
export function goalLabel(g: { target: number; scope?: string; progress?: { current: number; label: string; unit?: string } | null }, f: { w: (kg: number) => string; wu: string; distNum: (m: number) => number; du: string; len: (cm: number) => string; lu: string }) {
  const p = g.progress;
  if (!p) return "";
  if (g.scope === "body") {
    const show = (v: number) => (p.unit === "kg" ? f.w(v) : p.unit === "cm" ? f.len(v) : num(v, 1));
    const u = p.unit === "kg" ? f.wu : p.unit === "cm" ? f.lu : p.unit === "%" ? "%" : "";
    const tail = u === "%" ? "%" : ` ${u}`;
    return p.current ? `${show(p.current)} → ${show(g.target)}${tail}` : `Target ${show(g.target)}${tail}`;
  }
  if (p.unit === "kg") return `${f.w(p.current)} / ${f.w(g.target)} ${f.wu}`;
  if (p.unit === "cm") return `${f.len(p.current)} / ${f.len(g.target)} ${f.lu}`;
  // sleep in hours and minutes, as everywhere sleep is shown: "7h 12m / 8h"
  if (p.unit === "h") return `${dur(Math.round(p.current * 60) * 60, true)} / ${dur(Math.round(g.target * 60) * 60, true)}`;
  if (p.unit === "km") return `${num(f.distNum(p.current * 1000), 1)} / ${num(f.distNum(g.target * 1000), 1)} ${f.du}`;
  // counts (steps, times, min, reps...) are whole numbers: the engine's label has no thousands separators
  return `${num(p.current, 0)} / ${num(g.target, 0)} ${p.unit ?? ""}`.trim();
}

/** The kinds a set can be switched to from its ⋮ menu, each with its own icon (a drop set is added, not switched to). */
export const SET_KINDS = [["normal", "Normal", "dumbbell"], ["warmup", "Warm-up", "flame"], ["failure", "To failure", "target"]] as const;

type SetLike = { kind: string; side?: string | null };
/** A working set's number in a list of sets (warm-ups and drops have none of their own). With sides shown (the
 * feature is on), a left and right round (a left set and a right one next to each other, either order, of the same
 * kind: sideRounds) shares a number, "1L" "1R", as general sets beside them count on: 1, 2, 3L, 3R. */
export function setNo(sets: SetLike[], j: number, sides = false) {
  const second = sides ? sideRounds(sets) : [];
  let n = 0;
  for (let i = 0; i <= j && i < sets.length; i++) {
    const x = sets[i]!;
    if (x.kind === "warmup" || x.kind === "drop" || second[i - 1]) continue;
    n++;
  }
  return n;
}
/** "3 sets of 8 + 2 warm-up · 60 kg": an exercise's sets in one line, counted by rounds (setRounds, as the editor's
 *  header adds them up), warm-ups straight after so a cut-off line still shows them; the routine editor's folded cards
 *  and overview and the routine page's exercise cards, so both say the same */
export function setSummary(sets: any[], t: Tracking, f: { clock: (s: number) => string; w: (kg: number) => string; wu: string }, sides: boolean) {
  const work = sets.filter((x: any) => x.kind !== "warmup" && x.kind !== "drop");
  const r = setRounds(sets, sides), drops = sets.length - work.length - r.warm;
  const same = (k: string) => work.length && work.every((x: any) => x[k] === work[0][k]);
  const reps = (x: any) => `${x.reps ?? "-"}`;
  // one entry per round: the second set of a left and right round joins its first ("10/8" when the sides differ)
  const second: boolean[] = sides ? sideRounds(sets) : [];
  const rounds: any[][] = [];
  sets.forEach((x: any, i: number) => {
    if (x.kind === "warmup" || x.kind === "drop") return;
    if (second[i - 1]) rounds[rounds.length - 1]!.push(x); else rounds.push([x]);
  });
  const n = `${r.n} set${r.n === 1 ? "" : "s"}`;
  // "5 sets of 8 per side": every set that counts is for one side; in a mix the part "2 left and right" says it
  const per = r.sides === "left and right" ? " per side" : "";
  let what = "";
  if (usesReps(t)) what = same("reps") && work[0]?.reps != null ? `${n} of ${reps(work[0])}` : rounds.map((g: any[]) => [...new Set(g.map(reps))].join("/")).join(", ");
  else if (usesDuration(t)) what = same("durationS") && work[0]?.durationS ? `${n} of ${f.clock(work[0].durationS)}` : n;
  else what = n;
  const w = usesWeight(t) && same("weightKg") && work[0]?.weightKg != null ? ` · ${f.w(work[0].weightKg)} ${f.wu}` : "";
  const sd = r.sides && !per ? ` · ${r.sides}` : "";
  const head = [what + per, r.warm ? `${r.warm} warm-up` : ""].filter(Boolean).join(" + ");
  return `${head}${w}${sd}${drops ? ` · ${drops} drop${drops === 1 ? "" : "s"}` : ""}`;
}
/** The bar joining a left and right round's badges (sideJoins), as classes on set j's badge cell: `sj-a` on the first side
 * (bar down from its badge), `sj-b` on the second (bar up to its badge), `sj-m` for a row between them (an own-rest row);
 * green (`sj-done`) once the first side is done, as in the workout. Styles in app.css. */
export function sideJoinCls(sets: readonly object[], joins: boolean[], j: number, mid = false) {
  // routine sets have no done state, so it is read only where a set carries one
  const done = (i: number) => { const x = sets[i]; return !!x && "done" in x && !!(x as { done?: boolean }).done; };
  const a = !!joins[j], b = !mid && !!joins[j - 1];
  return { "sj-a": a && !mid, "sj-m": a && mid, "sj-b": b, "sj-done": (a && done(j)) || (b && done(j - 1)) };
}
/** A set's short label in a list of sets: its number, W for a warm-up, F to failure, drops numbered within their set (D1,
 * D2…); with sides shown, L or R after it ("1L"). */
export function setLabel(sets: SetLike[], j: number, sides = false) {
  const k = sets[j]?.kind, side = sides ? sets[j]?.side ?? "" : "";
  // warm-ups keep a plain "W": the side letter is for the sets that count
  if (k === "warmup") return "W";
  if (k === "failure") return "F" + side;
  if (k !== "drop") return String(setNo(sets, j, sides)) + side;
  let n = 1; while (sets[j - n]?.kind === "drop") n++;
  return `D${n}`;
}

/** The badge word for a set's record kind (the workout page and the running workout say the same): which record it is,
 * since "PR" alone doesn't say, e.g. 32 kg x 8 after 48 kg x 6 is the most reps at 32 kg or more ("Rep PR"). */
export const prName = (p: string, tracking?: string) => p === "e1rm" ? "1RM PR" : p === "weight" ? (tracking === "assisted" ? "Least help" : "Heaviest") : p === "reps" ? "Rep PR" : p === "volume" ? "Volume PR" : p === "duration" ? "Time PR" : p === "distance" ? "Distance PR" : "PR";
export const prBadge = (ps: string[], tracking?: string) => (ps.length > 1 ? `${ps.length} PRs` : prName(ps[0] ?? "", tracking));
/** A record's full name, where there is room to say it (the record details). */
export const recordName = (p: string, tracking?: string) => p === "e1rm" ? "Best estimated 1RM" : p === "weight" ? (tracking === "assisted" ? "Least help" : "Heaviest weight") : p === "reps" ? "Most reps" : p === "volume" ? "Most volume in one set" : p === "duration" ? "Longest time" : p === "distance" ? "Longest distance" : "Record";
