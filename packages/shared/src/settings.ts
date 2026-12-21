// A person's settings, with defaults. Stored as JSON per user; missing keys fall back to these.
import type { WeightUnit, DistanceUnit, LengthUnit } from "./units";
import { FEATURE_DEFAULTS } from "./features";
import { FAST_SCHEDULE_DEFAULT, cleanFastSchedule, type FastSchedule } from "./fastSchedule";
import { cleanFastWindow, type FastWindow } from "./fasting";
import type { ProgressionMode, RestByKind } from "./types";

/** Settings' Progression as saved (see Settings.progression): a weight step is null until chosen, so its default
 * follows the weight unit (progressionDefaultsOf) instead of a kg default being kept after switching to pounds. */
export interface ProgressionSettings { mode: ProgressionMode; repsMin: number; repsMax: number; stepKg: number | null; stepOneSideKg: number | null; lowerAfter: number }
/** Settings' Progression with the weight steps worked out, what the maths and the screens use. */
export interface ProgressionDefaults extends ProgressionSettings { stepKg: number; stepOneSideKg: number }
import type { RestDefaults } from "./training";
import { cleanIntervalPresets, type IntervalPreset } from "./intervals";
import { SOUND_IDS, soundOfRest, type SoundId } from "./sounds";

/** The workout's sounds (Settings → Workout defaults → Workout sounds): the rest over sound (`cueSound`) and the
 *  countdown sound (`tickSound`), both from the one library every sound choice offers (sounds.ts). The rest over sound
 *  plays when a rest or a timed set ends; the countdown sound is the 10 seconds warning, each 3-2-1 and a timed set's
 *  start (the Android app plays it in the background too, RestCues.java). */
export const WORKOUT_SOUNDS = SOUND_IDS;
export type WorkoutSound = SoundId;
/** The sounds there were while one choice played both the rest over and the countdown (see withDefaults). */
const FIRST_SOUNDS: readonly unknown[] = ["beep", "bell", "soft", "digital", "wood"];
/** The rest over sound for new accounts and for anything unknown: three notes, done. */
export const REST_OVER_SOUND_DEFAULT: WorkoutSound = "success";
/** The countdown sound for new accounts and for anything unknown: short and high, where a phone's speaker is loud. */
export const COUNTDOWN_SOUND_DEFAULT: WorkoutSound = "progressStep";
/** A cue sound and volume as saved anywhere (also a workout's own override), made safe: an id from before the recorded
 *  sounds becomes the nearest of these (sounds.ts), anything else `fallback`. */
export const cleanWorkoutSound = (v: unknown, fallback: WorkoutSound = REST_OVER_SOUND_DEFAULT): WorkoutSound => soundOfRest(v) ?? fallback;
export const cleanCueVolume = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(10, Math.round(v))) : 100);

export interface WorkoutPrefs {
  autoRest: boolean;
  restEndNext: boolean; // when the rest ends, go straight on to the next set instead of showing "Rest over"
  restBetweenSetsS: number;
  restAfterExerciseS: number;
  restByKindS: RestByKind;
  restStretchBetweenS: number; // a stretch's rests (isStretch): back into position, then on to the next stretch
  restStretchAfterS: number;
  sessionNotice: boolean; // the workout in progress as a notification
  countdown: boolean;
  sound: boolean; // every workout sound (rest over, 10 seconds, 3-2-1, timed sets, rep timer); off: none of them
  cueSound: WorkoutSound; // the rest over sound (also a timed set's end)
  tickSound: WorkoutSound; // the countdown sound: 10 seconds, 3-2-1, a timed set's start, the rep timer
  cueVolume: number; // 10-100, % of full level, for every sound the app plays itself
  vibrate: boolean;
  warn10: boolean;
  voice: boolean;
  keepAwake: boolean;
  lockScreen: boolean;
  showWarmups: boolean;
  autoAdvance: boolean;
  showPrevious: boolean;
  showReminders: boolean;
}

export interface Settings {
  units: { system: "metric" | "imperial"; weight: WeightUnit; distance: DistanceUnit; length: LengthUnit };
  firstDay: 0 | 1;
  dateFormat: "dmy" | "mdy" | "ymd";
  clock: "24" | "12";
  workout: WorkoutPrefs;
  /** the weight step of the steppers */
  increments: { kg: number; lb: number };
  /** Progression's defaults for every routine exercise without its own: the mode, the rep range, the weight step (kg)
   * for exercises done both sides together and for one side at a time, and missed workouts in a row before the weight
   * goes down a step (0: never) */
  progression: ProgressionSettings;
  barKg: number;
  platesKg: number[];
  platesLb: number[];
  /** the work week (Sunday = 0); null: from the first day of the week, Sunday to Thursday or Monday to Friday */
  workdays: number[] | null;
  /** blocks: Home's blocks in the order shown, each shown or hidden (Edit home).
   *  hidden: Home suggestions you dismissed ("r:<routine id>" / "m:<muscle group>" → when), kept away for a week
   *  (DISMISS_DAYS); each dismissal also clears the ones past that (dismissalPatch).
   *  goals: the goals pinned to Home as their own blocks, in order, each with or without its streak.
   *  glance: the rings Today at a glance may show (GLANCE_RINGS keys); each still waits for its number */
  home: { blocks: HomeBlock[]; hidden: Record<string, string>; goals: { id: string; streak: boolean }[]; glance: GlanceRing[] };
  /** the order of your goals on the Goals page (Reorder goals); goals not in it follow, newest first */
  goalsOrder: string[];
  features: Record<string, boolean>;
  /** scheduled: planned workout reminders; fasting: "Eating window closes in 30 min" and "Your 16 h fast is done" (both
   *  Android app, native/plannedNotifications.ts and native/fastNotifications.ts); fasting is off until switched on */
  notifications: { scheduled: boolean; fasting: boolean };
  /** Fasting → Schedule (optional feature "fasting"; off until switched on) */
  fastSchedule: FastSchedule;
  /** Settings → Fasting → Your window: the window a new fast starts in; null follows the last fast's */
  fastWindow: FastWindow | null;
  backup: { on: boolean; every: "workout" | "daily" | "weekly"; keep: number; encrypt: boolean };
  updates: { autoCheck: boolean; autoDownload: boolean; wifiOnly: boolean };
  /** maxHr: the max heart rate set by the person (bpm), else null: worked out from birthYear for the heart rate zones */
  profile: { heightCm: number | null; birthYear: number | null; sex: "" | "male" | "female"; maxHr: number | null };
  gyms: { id: string; name: string; equipment: string[] }[];
  activeGym: string | null;
  /** the quick tags offered when writing a note; difficulty has its own row, so none of these say how hard it was */
  noteTags: string[];
  /** the interval timer's saved setups (feature "intervalTimer"); empty: the starting ones are offered */
  intervals: IntervalPreset[];
}

/** The kinds of worn device Health Connect names, so screens say "your watch" or "your ring" (GET /health/device works
 *  out the person's from the days it counted; not a setting, see engine migration 038). */
export const WORN_DEVICES = ["watch", "band", "ring", "chestStrap"] as const;
export type WornDevice = (typeof WORN_DEVICES)[number];
/** A worn device's kind made safe (it comes from the phone and syncs from any device): unknown kinds are null. */
export const cleanWornDevice = (v: unknown): WornDevice | null => (WORN_DEVICES as readonly unknown[]).includes(v) ? (v as WornDevice) : null;

export interface HomeBlock { id: string; on: boolean }
/** Every Home block, in the default order; `on` is whether a new account sees it. Each one, Today too, can be moved and
 *  switched off in Edit home. Blocks tied to a feature, or that only
 *  have something to say now and then (a workout in progress is part of Today; reminders, goals due soon, a program), stay
 *  in this list and simply don't draw while there's nothing to show. Ids added later are appended to a saved order. */
// the score blocks (Health scores, off by default) are on, so switching the feature on brings them in.
// readiness, sleep, heart and activityToday read what a band handed over (Health Connect): on, yet absent from Home and
// Edit home until that kind of data is there. A saved layout gets them at its end.
// fasting (optional feature, M-301): on, so switching the feature on brings the running fast or Start fast to Home.
export const HOME_BLOCKS: HomeBlock[] = [
  { id: "today", on: true }, { id: "fasting", on: true }, { id: "readiness", on: true }, { id: "sleep", on: true }, { id: "week", on: true }, { id: "heart", on: true },
  { id: "pinned", on: true }, { id: "dueSoon", on: true }, { id: "program", on: true },
  { id: "muscles", on: true }, { id: "upnext", on: true }, { id: "previous", on: true }, { id: "goals", on: true },
  { id: "suggest", on: true }, { id: "reminders", on: true }, { id: "activityToday", on: true },
  { id: "scoreSleep", on: true }, { id: "scoreActivity", on: true }, { id: "scoreStrength", on: true },
  { id: "records", on: false }, { id: "feed", on: false }, { id: "daily", on: false }, { id: "achievements", on: false },
  // At a glance (today's numbers as rings) and Your day (the Calendar's card for today): off until picked in Edit home
  { id: "quickStats", on: false }, { id: "calendarDay", on: false },
];
/** Home's blocks made safe (they sync from any device): unknown ids and repeats dropped, missing ones appended with their default. */
export function cleanHomeBlocks(saved: unknown): HomeBlock[] {
  const known = new Map(HOME_BLOCKS.map((x) => [x.id, x.on]));
  const out: HomeBlock[] = [];
  const seen = new Set<string>();
  if (Array.isArray(saved)) {
    for (const x of saved) {
      const item: { id?: unknown; on?: unknown } = x && typeof x === "object" ? x : {};
      const id = item.id;
      if (typeof id !== "string" || !known.has(id) || seen.has(id)) continue;
      seen.add(id);
      // Today had no switch before M-262, so every saved layout has it on and keeps it where it was
      out.push({ id, on: typeof item.on === "boolean" ? item.on : known.get(id)! });
    }
  }
  for (const d of HOME_BLOCKS) if (!seen.has(d.id)) out.push({ ...d });
  return out;
}

/** Every ring Today at a glance can draw, in the order it draws them (M-260, M-324). Each shows only with its feature or reading. */
export const GLANCE_RINGS = [
  "steps", "restingHr", "sleep", "readiness", "activeKcal", "fasting",
  "sleepScore", "activityScore", "strengthScore", "workouts", "load", "hrv", "spo2", "mood", "water",
] as const;
export type GlanceRing = (typeof GLANCE_RINGS)[number];
/** The rings a new account starts with: the first six; the rest are picked in Choose rings so the block isn't crowded. */
export const DEFAULT_GLANCE_RINGS: readonly GlanceRing[] = ["steps", "restingHr", "sleep", "readiness", "activeKcal", "fasting"];
/** The rings picked for Today at a glance made safe (they sync from any device): unknown keys and repeats dropped, kept in
 *  the block's order. Nothing saved means the default rings; an empty list stays empty (every ring switched off on purpose). */
export function cleanGlance(saved: unknown): GlanceRing[] {
  if (!Array.isArray(saved)) return [...DEFAULT_GLANCE_RINGS];
  return GLANCE_RINGS.filter((k) => saved.includes(k));
}

/** The saved goal order made safe (it syncs from any device): ids only, each once. Ids of deleted goals are dropped by orderGoals. */
export function cleanGoalsOrder(saved: unknown): string[] {
  return Array.isArray(saved) ? [...new Set(saved.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))] : [];
}
/** Goals in the saved order: the ones in `order` first, as listed, then the rest as they came (unknown ids are skipped). */
export function orderGoals<T extends { id: string }>(goals: T[], order: string[]): T[] {
  const at = new Map(order.map((id, i) => [id, i]));
  return goals.map((g, i) => ({ g, k: at.get(g.id) ?? order.length + i })).sort((a, b) => a.k - b.k).map((x) => x.g);
}

export const NOTE_TAGS_DEFAULT = ["Form", "Pain", "Setup", "Equipment", "Tempo", "Felt great", "Change next time"];

export const DEFAULT_SETTINGS: Settings = {
  units: { system: "metric", weight: "kg", distance: "km", length: "cm" },
  firstDay: 0,
  dateFormat: "dmy",
  clock: "24",
  workout: {
    autoRest: true, restEndNext: true, restBetweenSetsS: 90, restAfterExerciseS: 150, restByKindS: {}, restStretchBetweenS: 10, restStretchAfterS: 15,
    sessionNotice: true, countdown: true,
    sound: true, cueSound: REST_OVER_SOUND_DEFAULT, tickSound: COUNTDOWN_SOUND_DEFAULT, cueVolume: 100, vibrate: true, warn10: true, voice: false, keepAwake: true, lockScreen: true, showWarmups: true, autoAdvance: true,
    showPrevious: false, showReminders: true,
  },
  increments: { kg: 2.5, lb: 5 },
  progression: { mode: "suggest", repsMin: 6, repsMax: 12, stepKg: null, stepOneSideKg: null, lowerAfter: 3 },
  barKg: 20,
  platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
  platesLb: [45, 35, 25, 10, 5, 2.5],
  workdays: null,
  home: { blocks: HOME_BLOCKS, hidden: {}, goals: [], glance: [...DEFAULT_GLANCE_RINGS] },
  goalsOrder: [],
  features: FEATURE_DEFAULTS,
  notifications: { scheduled: true, fasting: false },
  fastSchedule: FAST_SCHEDULE_DEFAULT,
  fastWindow: null,
  backup: { on: true, every: "daily", keep: 14, encrypt: false },
  updates: { autoCheck: true, autoDownload: true, wifiOnly: false },
  profile: { heightCm: null, birthYear: null, sex: "", maxHr: null },
  gyms: [],
  activeGym: null,
  noteTags: NOTE_TAGS_DEFAULT,
  intervals: [],
};

/** Deep-merges saved settings over the defaults, so new settings get their default value. */
/** The person's rest defaults, for restAfterSet */
export const restDefaultsOf = (w: WorkoutPrefs): RestDefaults => ({ betweenSetsS: w.restBetweenSetsS, afterExerciseS: w.restAfterExerciseS, byKindS: w.restByKindS,
  stretchBetweenS: w.restStretchBetweenS, stretchAfterS: w.restStretchAfterS });

export function withDefaults(saved: unknown): Settings {
  const merge = (d: any, s: any): any => {
    if (Array.isArray(d)) return Array.isArray(s) ? s : d;
    if (d && typeof d === "object") {
      const o: any = { ...d };
      if (s && typeof s === "object") for (const k of Object.keys(s)) o[k] = k in d ? merge(d[k], s[k]) : s[k];
      return o;
    }
    return s === undefined ? d : s;
  };
  const out: Settings = merge(DEFAULT_SETTINGS, saved);
  // synced from any device, so made safe here before a screen or the timer uses them
  out.intervals = cleanIntervalPresets(out.intervals);
  out.goalsOrder = cleanGoalsOrder(out.goalsOrder);
  // the worn device's kind was kept here for one release (an app of that release still sends it): it lives with the days
  // now (GET /health/device), so a copy here is dropped
  delete (out as Settings & { wornDevice?: unknown }).wornDevice;
  // the older Home's section list (and its list of cards before that) belonged to a different set of blocks: dropped, so
  // everyone starts from the new layout
  const { cards: _c, sections: _s, ...home } = out.home as Settings["home"] & { cards?: unknown; sections?: unknown };
  // a dismissal cleared by sending null (dismissalPatch) goes, as does anything else that isn't a time
  const hidden = Object.fromEntries(Object.entries(home.hidden && typeof home.hidden === "object" ? home.hidden : {}).filter((e): e is [string, string] => typeof e[1] === "string"));
  out.home = { ...home, hidden, blocks: cleanHomeBlocks(home.blocks), glance: cleanGlance(home.glance) };
  // "After a workout, update its routine", "Start from what you did last time" and "Last time's numbers come from" are
  // gone: a routine always holds where you are now (its numbers follow each finished workout, then Progression), and
  // structure changes are only ever saved when ticked on the Finish screen, so the old choices mean nothing and are dropped
  // "Ask before skipping an exercise" went too: skipping always asks (skip, do it later or only the sets left), so the
  // switch changed nothing
  const { updateRoutine: _u, prefillFromLast: _pl, prefillScope: _ps, confirmSkip: _cs, ...workout } = out.workout as WorkoutPrefs & { updateRoutine?: unknown; prefillFromLast?: unknown; prefillScope?: unknown; confirmSkip?: unknown };
  // before there were two sounds the one chosen also played the countdown: kept for it until a countdown sound is chosen
  // (only one of the sounds of that time; a ringing rest over sound chosen since never became the countdown by itself)
  const savedTick = (saved as { workout?: { tickSound?: unknown } } | null)?.workout?.tickSound;
  const oldTick = FIRST_SOUNDS.includes(workout.cueSound) ? workout.cueSound : COUNTDOWN_SOUND_DEFAULT;
  out.workout = { ...workout, cueSound: cleanWorkoutSound(workout.cueSound), tickSound: cleanWorkoutSound(savedTick ?? oldTick, COUNTDOWN_SOUND_DEFAULT), cueVolume: cleanCueVolume(workout.cueVolume) };
  // a top-level "sound" from the first version was never used (the cues' sound is workout.cueSound): dropped
  delete (out as Settings & { sound?: unknown }).sound;
  // the old fixed weekly and daily step targets, and the marks that the app had made its own starting goals from them:
  // goals took their place, made only by the person, so nothing reads them any more
  for (const k of ["weeklyGoal", "stepGoal", "goalsSeeded", "stepGoalSeeded"]) delete (out as unknown as Record<string, unknown>)[k];
  // never read, so dropped (M-249): the 1RM formula (every estimate is Epley), the layout (chosen per device, kept on the
  // device: core/device.ts), the notifications nothing sent (goals, updates, inactivity) and the backup's time of day
  // and "with photos" (a backup runs when due and always holds the photos)
  for (const k of ["e1rm", "layout"]) delete (out as unknown as Record<string, unknown>)[k];
  out.notifications = { scheduled: out.notifications.scheduled !== false, fasting: out.notifications.fasting === true };
  out.fastSchedule = cleanFastSchedule(out.fastSchedule);
  out.fastWindow = cleanFastWindow(out.fastWindow);
  const { at: _at, media: _m, ...backup } = out.backup as Settings["backup"] & { at?: unknown; media?: unknown };
  out.backup = backup;
  // the "Progression rules" feature switch went with them: Progression is always there, its mode Off when unwanted
  // (someone who had it switched off and never chose a mode gets Off, so nothing starts moving their weights)
  const savedMode = (saved as { progression?: { mode?: unknown } } | null)?.progression?.mode;
  if (out.features.progression === false && savedMode === undefined) out.progression.mode = "off";
  delete out.features.progression;
  const pm = out.progression.mode;
  const P = out.progression as Partial<ProgressionSettings>, D = DEFAULT_SETTINGS.progression;
  const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d);
  // a step not chosen stays null (never the default saved in its place), so it keeps following the weight unit
  const kg = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100 ? v : null);
  const repsMin = int(P.repsMin, 1, 100, D.repsMin), repsMax = int(P.repsMax, 1, 100, D.repsMax);
  out.progression = {
    mode: pm === "auto" || pm === "off" ? pm : "suggest",
    ...(repsMin <= repsMax ? { repsMin, repsMax } : { repsMin: D.repsMin, repsMax: D.repsMax }),
    stepKg: kg(P.stepKg), stepOneSideKg: kg(P.stepOneSideKg), lowerAfter: int(P.lowerAfter, 0, 10, 3),
  };
  return out;
}

/** Settings' Progression with a step not chosen worked out for the weight unit: 5 kg / 2.5 kg, and in pounds 10 lb / 5 lb
 * so a step lands on real plates. */
export function progressionDefaultsOf(s: Pick<Settings, "progression" | "units">): ProgressionDefaults {
  const lb = s.units.weight === "lb", LB_KG = 0.45359237, p = s.progression;
  return { ...p, stepKg: p.stepKg ?? (lb ? 10 * LB_KG : 5), stepOneSideKg: p.stepOneSideKg ?? (lb ? 5 * LB_KG : 2.5) };
}

/** The work week: chosen in Settings, else Sunday to Thursday when weeks start on Sunday, Monday to Friday otherwise. */
export const workdaysOf = (s: Pick<Settings, "workdays" | "firstDay">): number[] => s.workdays?.length ? s.workdays : s.firstDay === 0 ? [0, 1, 2, 3, 4] : [1, 2, 3, 4, 5];
/** The days of the week a daily goal counts on (Sunday = 0). */
export const goalDaysOf = (days: unknown, s: Pick<Settings, "workdays" | "firstDay">): number[] =>
  days === "workdays" ? workdaysOf(s) : Array.isArray(days) && days.length ? days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6];
