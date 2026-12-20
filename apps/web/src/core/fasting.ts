// What the quick menu, More and the running-fast bar share with the Fasting page (optional feature "fasting", M-301):
// the fast running now, starting one in the last window, and ending it (early ends ask first).
import { computed, onScopeDispose, readonly, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { FAST_AUTO_LOGGED, FEEL_WORDS, TOPICS, fastPlanName, fastSeconds, fastReached, fastAutoStep, fastStatus, nextFastWindow, scheduledWindow, ymd, type Fast, type FastMove, type FastSchedule } from "@motus/shared";
import { useFasts, useSettings, useChange, saveSettings } from "../api/queries";
import { api } from "../api/client";
import { invalidate } from "../api/live";
import { sync } from "../api/replica";
import { readStr, writeStr } from "./prefs";
import { confirm } from "./ask";
import { toast, toastError } from "./toast";
import { useFmt } from "./format";

export const FAST_TOPICS = [...TOPICS.fast];
/** Under an average hunger or energy (FeelScale): how many fasts were rated, and the lowest to the highest rating. */
export const feelRated = (n: number, lo: number | null, hi: number | null) => `${n} fast${n === 1 ? "" : "s"}${n > 1 && lo !== hi ? ` · ${FEEL_WORDS[lo! - 1]} to ${FEEL_WORDS[hi! - 1]}` : ""}`;

// The fast under way, read only while the feature is on; `last`: the newest fast, whose window the next one repeats.
export function useRunningFast() {
  const s = useSettings();
  const on = computed(() => !!s.value.features.fasting);
  const fasts = useFasts(on);
  const list = computed(() => (on.value ? (fasts.data.value ?? []) as Fast[] : []));
  return { on, list, running: computed(() => list.value.find((f) => !f.endedAt) ?? null), last: computed(() => list.value[0]), loaded: computed(() => on.value && !!fasts.data.value) };
}

export function useFastActions() {
  const { on, list, running, last, loaded } = useRunningFast();
  const s = useSettings();
  const fmt = useFmt();
  const startF = useChange((b: Record<string, unknown>) => api.post("/fasts", b), FAST_TOPICS, { quiet: true });
  const endF = useChange((id: string, b: Record<string, unknown>) => api.put(`/fasts/${id}`, b), FAST_TOPICS, { quiet: true });
  // a second tap while the first is on its way does nothing (the server keeps one fast running either way); a refused
  // start or end reloads the list, so a fast started or ended elsewhere shows at once
  // in the next fast's window (the schedule's, the one chosen in Settings → Fasting, or the last one), from the
  // scheduled start when inside a scheduled window (in that window's hours: fewer when it was postponed to keep its end)
  async function startNext(): Promise<boolean> {
    if (startF.busy.value) return false;
    const sc = s.value.fastSchedule, st = fastStatus(sc, list.value, Date.now());
    const nw = nextFastWindow(sc, s.value.fastWindow, last.value), { plan, targetH } = st?.kind === "fast" ? scheduledWindow(sc, st.win) : nw;
    const startedAt = st?.kind === "fast" ? new Date(st.from).toISOString() : undefined;
    try { await startF.run({ plan, targetH, startedAt }); } catch (e) { invalidate(FAST_TOPICS); toastError(e); return false; }
    toast(`${fastPlanName(plan, targetH)} fast started`);
    return true;
  }
  async function end(): Promise<boolean> {
    if (endF.busy.value) return false;
    const r = running.value; if (!r) return false;
    if (!fastReached(r) && !(await confirm("End this fast early?", { text: `${fmt.value.dur(fastSeconds(r), true)} of ${r.targetH} h so far. It is kept as it is.`, ok: "End fast" }))) return false;
    const endedAt = new Date().toISOString();
    try { await endF.run(r.id, { endedAt }); } catch (e) { invalidate(FAST_TOPICS); toastError(e); return false; }
    toast(fastReached(r) ? "Fast done" : "Fast ended");
    return true;
  }
  return { on, list, running, last, loaded, startNext, end, busy: computed(() => startF.busy.value || endF.busy.value) };
}

// One clock for every place that shows a fast's time counting up (the Fasting page, a fast's page, the bar, Home, the
// quick menu): a single timer ticks each second while at least one of them is on screen with `live` true, and stops when
// the last one goes. A place reads the time afresh when it opens and when its fast starts, so it never shows a stale moment.
// `live` gets the time now, so a countdown can stop the clock when it runs out (looked at again each tick).
const fastClock = ref(Date.now());
let fastClockUsers = 0, fastClockTimer: ReturnType<typeof setInterval> | undefined;
export function useFastClock(live: (now: number) => boolean) {
  fastClock.value = Date.now();
  let mine = false;
  const use = (on: boolean) => {
    if (on === mine) return;
    mine = on; fastClockUsers += on ? 1 : -1;
    if (on) fastClock.value = Date.now();
    if (on && fastClockUsers === 1) fastClockTimer = setInterval(() => (fastClock.value = Date.now()), 1000);
    if (!fastClockUsers) { clearInterval(fastClockTimer); fastClockTimer = undefined; }
  };
  watch(() => live(Math.max(fastClock.value, Date.now())), use, { immediate: true });
  onScopeDispose(() => use(false));
  return readonly(fastClock);
}

// The bar for a fast under way, on every page but its own (the Fasting page, or that fast's page). The shells count it
// among the bars the page leaves room for.
export function useFastBar() {
  const { running } = useRunningFast();
  const route = useRoute();
  const show = computed(() => !!running.value && route.name !== "fasting" && !(route.name === "fast" && route.params.id === running.value.id));
  return { running, show };
}

/** A schedule's days in words, the week from the person's first day: "Every day" or "Mon, Wed, Fri" (Settings → Fasting
 *  and the Fasting page's setup card). 1 Feb 2026 is a Sunday, so day x of the week is the (1 + x)th. */
export const fastDaysText = (fmt: ReturnType<typeof useFmt>["value"], days: number[], firstDay: number) =>
  days.length === 7 ? "Every day" : Array.from({ length: 7 }, (_, i) => (i + firstDay) % 7).filter((x) => days.includes(x)).map((x) => fmt.date(new Date(2026, 1, 1 + x), { weekday: "short" })).join(", ");
/** "14:05" for a moment today, "Tue 14:05" for another day (today being `now`) */
export const fastWhen = (fmt: ReturnType<typeof useFmt>["value"], ms: number, now = Date.now()) => {
  const d = new Date(ms), t = fmt.time(d.toISOString());
  return d.toDateString() === new Date(now).toDateString() ? t : `${fmt.date(d, { weekday: "short" })} ${t}`;
};

/** "Next fast 22:00" and "until 14:00" (with the day when it ends on another), and "Postponed from 20:00" for a fast
 *  that was: for the Fasting page and Home */
export const nextFastParts = (fmt: ReturnType<typeof useFmt>["value"], start: number, targetH: number, now = Date.now(), movedFrom: number | null = null) =>
  [`Next fast ${fastWhen(fmt, start, now)}`, `until ${fastWhen(fmt, start + targetH * 3600000, now)}`, ...(movedFrom == null ? [] : [`Postponed from ${fastWhen(fmt, movedFrom, now)}`])];

/** The fast to ask "How did you feel?" about (shown by Overlays): see useFastFeelStep. */
export const feelFor = ref<Fast | null>(null);
// when the newest fast asked about ended (or, before any, when this device first looked): kept on the device
const FELT_UP_TO = "motusFastFeltUpTo";
/** Asks once how the newest fast felt when it ended since the step was last shown and says nothing yet (note null:
 *  never answered or skipped on any device, see Fast), however it ended: End fast here, the schedule's auto-end, the
 *  widget, the notification, or another device. On a device with its own copy, not before a sync has brought in an
 *  answer given elsewhere. Call once, from a component that stays mounted. */
export function useFastFeelStep() {
  const { list, loaded } = useRunningFast();
  watch([loaded, list, () => !sync.on || sync.caughtUp], ([, , caught]) => {
    if (!loaded.value || !caught || feelFor.value) return;
    const seen = readStr(FELT_UP_TO);
    // a device's first look: fasts that ended before it aren't asked about
    if (!seen) { writeStr(FELT_UP_TO, new Date().toISOString()); return; }
    const newest = list.value.filter((f) => f.endedAt).reduce<Fast | null>((b, f) => (!b || Date.parse(f.endedAt!) > Date.parse(b.endedAt!) ? f : b), null);
    if (!newest || Date.parse(newest.endedAt!) <= Date.parse(seen)) return;
    writeStr(FELT_UP_TO, new Date(newest.endedAt!).toISOString());
    if (newest.hunger == null && newest.energy == null && newest.note == null) feelFor.value = newest;
  }, { immediate: true });
}

/** Skip the scheduled fast that starts on `day` (local "YYYY-MM-DD"), or take the skip back: a skipped day logs nothing
 *  and its window isn't shown as due. */
export const setSkip = (s: FastSchedule, day: string, skip: boolean) =>
  saveSettings({ fastSchedule: { skip: skip ? [...new Set([...s.skip, day])] : s.skip.filter((d) => d !== day) } }, { quiet: true });
/** Postpone the scheduled fast of `day` (local "YYYY-MM-DD") to `move`, or put it back at its scheduled time (null). */
export const setMove = (s: FastSchedule, day: string, move: FastMove | null) =>
  saveSettings({ fastSchedule: { moved: [...s.moved.filter((m) => m.day !== day), ...(move ? [move] : [])] } }, { quiet: true });
/** A fast the schedule logged that the person cancels or deletes: its day becomes skipped, so it isn't logged again. */
export const skipIfAuto = (s: FastSchedule, f: Fast) => (f.auto ? setSkip(s, ymd(new Date(f.startedAt)), true) : undefined);

/** Why the schedule's last automatic start or end didn't go through, shown in the schedule sheet; empty once one does,
 *  or once there is nothing to do (another device did it). */
export const autoError = ref("");

// The schedule's auto-start and auto-end (Fasting → Schedule) while Motus is open: looked at each minute, when the fasts
// or the schedule change, and when the app comes back on screen. With the app closed nothing runs, so on opening a
// window is logged from its scheduled start (whole, when it already ended) and a fast it logged ends at its scheduled
// end, never later. On a device with its own copy, not before a sync since opening or coming back on screen has brought
// in what other devices did meanwhile (a fast they logged, a day they skipped; api/replica.ts caughtUp); the same window
// logged twice is one fast anyway (its id comes from the scheduled start, modules/fasts.ts). Call once, from a component
// that stays mounted.
export function useFastAuto(ready: () => boolean) {
  const s = useSettings();
  const on = computed(() => ready() && (!sync.on || sync.caughtUp) && !!s.value.features.fasting && s.value.fastSchedule.on && s.value.fastSchedule.auto);
  const fasts = useFasts(on);
  const tick = ref(Date.now());
  // one try per step and minute: a step refused (another device did it first) waits for the list or the next minute
  let tried = "", timer: ReturnType<typeof setInterval> | undefined;
  const again = () => { tried = ""; tick.value = Date.now(); };
  const vis = () => { if (document.visibilityState === "visible") again(); };
  watch(on, (yes) => { clearInterval(timer); timer = yes ? setInterval(again, 60000) : undefined; }, { immediate: true });
  document.addEventListener("visibilitychange", vis);
  onScopeDispose(() => { clearInterval(timer); document.removeEventListener("visibilitychange", vis); });
  watch([on, () => fasts.data.value, tick, () => s.value.fastSchedule], async () => {
    if (!on.value || !fasts.data.value || fasts.isFetching.value) return;
    const step = fastAutoStep(s.value.fastSchedule, fasts.data.value, Date.now());
    const key = JSON.stringify(step);
    if (!step) { autoError.value = ""; return; }
    if (key === tried) return;
    tried = key;
    // the skip list holds the start's day on this device's clock: the engine reads it with this offset
    try {
      if ("end" in step) await api.put(`/fasts/${step.end.id}`, { endedAt: step.end.endedAt });
      else await api.post(`/fasts?tz=${new Date(step.start.startedAt).getTimezoneOffset()}`, { ...step.start, auto: true });
      autoError.value = "";
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // logged already by another device or tab: done, nothing to show
      autoError.value = msg === FAST_AUTO_LOGGED ? "" : msg;
    }
    invalidate(FAST_TOPICS);
  }, { immediate: true });
}
