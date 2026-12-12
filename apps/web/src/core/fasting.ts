// What the quick menu, More and the running-fast bar share with the Fasting page (optional feature "fasting", M-301):
// the fast running now, starting one in the last window, and ending it (early ends ask first).
import { computed, onScopeDispose, readonly, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { DEFAULT_FAST_PLAN, TOPICS, fastPlanName, fastSeconds, fastReached, type Fast } from "@motus/shared";
import { useFasts, useSettings, useChange } from "../api/queries";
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
  return { on, running: computed(() => list.value.find((f) => !f.endedAt) ?? null), last: computed(() => list.value[0]), loaded: computed(() => on.value && !!fasts.data.value) };
}

export function useFastActions() {
  const { on, running, last, loaded } = useRunningFast();
  const fmt = useFmt();
  const startF = useChange((b: Record<string, unknown>) => api.post("/fasts", b), FAST_TOPICS, { quiet: true });
  const endF = useChange((id: string, b: Record<string, unknown>) => api.put(`/fasts/${id}`, b), FAST_TOPICS, { quiet: true });
  // a second tap while the first is on its way does nothing (the server keeps one fast running either way); a refused
  // start or end reloads the list, so a fast started or ended elsewhere shows at once
  async function startLast(): Promise<boolean> {
    if (startF.busy.value) return false;
    const plan = last.value?.plan ?? DEFAULT_FAST_PLAN, targetH = last.value?.targetH ?? 16;
    try { await startF.run({ plan, targetH }); } catch (e) { invalidate(FAST_TOPICS); toastError(e); return false; }
    toast(`${fastPlanName(plan, targetH)} fast started`);
    return true;
  }
  async function end(): Promise<boolean> {
    if (endF.busy.value) return false;
    const r = running.value; if (!r) return false;
    if (!fastReached(r) && !(await confirm("End this fast early?", { text: `${fmt.value.dur(fastSeconds(r), true)} of ${r.targetH} h so far. It is kept as it is.`, ok: "End fast" }))) return false;
    try { await endF.run(r.id, { endedAt: new Date().toISOString() }); } catch (e) { invalidate(FAST_TOPICS); toastError(e); return false; }
    toast(fastReached(r) ? "Fast done" : "Fast ended");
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
