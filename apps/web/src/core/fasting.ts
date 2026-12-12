// What the quick menu, More and the running-fast bar share with the Fasting page (optional feature "fasting", M-301):
// the fast running now, starting one in the last window, and ending it (early ends ask first).
import { computed, onScopeDispose, readonly, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { DEFAULT_FAST_PLAN, TOPICS, fastPlanName, fastSeconds, fastReached, fastAutoStep, fastStatus, ymd, type Fast, type FastSchedule } from "@motus/shared";
import { useFasts, useSettings, useChange, saveSettings } from "../api/queries";
import { api } from "../api/client";
import { invalidate } from "../api/live";
import { confirm } from "./ask";
import { toast, toastError } from "./toast";
import { useFmt } from "./format";

export const FAST_TOPICS = [...TOPICS.fast];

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
  // with a schedule on, in its window, from its start when inside a scheduled window
  async function startLast(): Promise<boolean> {
    if (startF.busy.value) return false;
    const sc = s.value.fastSchedule, st = fastStatus(sc, list.value, Date.now());
    const plan = sc.on ? sc.plan : last.value?.plan ?? DEFAULT_FAST_PLAN, targetH = sc.on ? sc.targetH : last.value?.targetH ?? 16;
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
    feelFor.value = { ...r, endedAt };
    return true;
  }
  return { on, running, last, loaded, startLast, end, busy: computed(() => startF.busy.value || endF.busy.value) };
}

// One clock for every place that shows a fast's time counting up (the Fasting page, a fast's page, the bar, Home, the
// quick menu): a single timer ticks each second while at least one of them is on screen with `live` true, and stops when
// the last one goes. A place reads the time afresh when it opens and when its fast starts, so it never shows a stale moment.
const fastClock = ref(Date.now());
let fastClockUsers = 0, fastClockTimer: ReturnType<typeof setInterval> | undefined;
export function useFastClock(live: () => boolean) {
  fastClock.value = Date.now();
  let mine = false;
  const use = (on: boolean) => {
    if (on === mine) return;
    mine = on; fastClockUsers += on ? 1 : -1;
    if (on) fastClock.value = Date.now();
    if (on && fastClockUsers === 1) fastClockTimer = setInterval(() => (fastClock.value = Date.now()), 1000);
    if (!fastClockUsers) { clearInterval(fastClockTimer); fastClockTimer = undefined; }
  };
  watch(live, use, { immediate: true });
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

/** "14:05" for a moment today, "Tue 14:05" for another day (today being `now`) */
export const fastWhen = (fmt: ReturnType<typeof useFmt>["value"], ms: number, now = Date.now()) => {
  const d = new Date(ms), t = fmt.time(d.toISOString());
  return d.toDateString() === new Date(now).toDateString() ? t : `${fmt.date(d, { weekday: "short" })} ${t}`;
};

/** The fast just ended here, for the "How did you feel?" step that follows (shown by Overlays). */
export const feelFor = ref<Fast | null>(null);

/** Skip the scheduled fast that starts on `day` (local "YYYY-MM-DD"), or take the skip back: a skipped day logs nothing
 *  and its window isn't shown as due. */
export const setSkip = (s: FastSchedule, day: string, skip: boolean) =>
  saveSettings({ fastSchedule: { skip: skip ? [...new Set([...s.skip, day])] : s.skip.filter((d) => d !== day) } }, { quiet: true });
/** A fast the schedule logged that the person cancels or deletes: its day becomes skipped, so it isn't logged again. */
export const skipIfAuto = (s: FastSchedule, f: Fast) => (f.auto ? setSkip(s, ymd(new Date(f.startedAt)), true) : undefined);

// The schedule's auto-start and auto-end (Fasting → Schedule) while Motus is open: looked at each minute, when the fasts
// or the schedule change, and when the app comes back on screen. With the app closed nothing runs, so on opening a
// window is logged from its scheduled start (whole, when it already ended) and a fast it logged ends at its scheduled
// end, never later. Call once, from a component that stays mounted.
export function useFastAuto(ready: () => boolean) {
  const s = useSettings();
  const on = computed(() => ready() && !!s.value.features.fasting && s.value.fastSchedule.on && s.value.fastSchedule.auto);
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
    if (!step || key === tried) return;
    tried = key;
    try {
      if ("end" in step) await api.put(`/fasts/${step.end.id}`, { endedAt: step.end.endedAt });
      else await api.post("/fasts", { ...step.start, auto: true });
    } catch { /* already done elsewhere: the reload shows what is there */ }
    invalidate(FAST_TOPICS);
  }, { immediate: true });
}
