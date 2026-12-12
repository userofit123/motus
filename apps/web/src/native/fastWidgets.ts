// Fasting on the phone's home screen (Android app, M-301): the running fast (ring, time so far, End), Start in the next
// fast's window, and this week's fasting goal. The widgets draw what the app hands them here, kept in the app's private storage
// (MotusWidgetsPlugin); they never hold the account's sign-in and never reach the server or the phone's database
// themselves, so they work the same for local and server accounts, offline too. Start and End on a widget open the app,
// which does it here through the same actions as the + sheet (an early end asks first).
// Without the feature, or before the account has loaded, the widgets say to open Motus.
import { computed, onScopeDispose, watch } from "vue";
import { fastPlanName, fastSeconds, nextFastWindow, type Goal } from "@motus/shared";
import { useGoals, useSettings } from "../api/queries";
import { useFastActions } from "../core/fasting";
import { goalValue, goalUnit, goalTarget } from "../core/goals";
import { useFmt } from "../core/format";
import { router } from "../router";

const P = () => (globalThis as any).Capacitor?.Plugins?.MotusWidgets;

/** Keeps the home screen widgets in step with the fasts and goals, and runs Start or End tapped on one. Call once, from a
 *  component that stays mounted. ready: the account's settings have loaded (until then nothing is sent). */
export function useFastWidgets(ready: () => boolean) {
  const plugin = P();
  if (!plugin) return;
  const fa = useFastActions();
  const s = useSettings();
  const fmt = useFmt();
  const goals = useGoals();
  // the first active weekly fasting goal: the goals widget's ring
  const goal = computed(() => ((goals.data.value ?? []) as Goal[]).find((g) => g.scope === "fasting" && g.period === "week" && g.status === "active") ?? null);
  const state = computed(() => {
    if (!ready()) return null;
    if (!fa.on.value) return { on: false };
    const r = fa.running.value, l = fa.last.value, g = goal.value, w = nextFastWindow(s.value.fastSchedule, s.value.fastWindow, l);
    return {
      on: true,
      running: r ? { startedAt: new Date(r.startedAt).getTime(), targetH: r.targetH, window: fastPlanName(r.plan, r.targetH) } : null,
      // the window Start uses and where it comes from (as the app's own Start: core/fasting.ts), for the start widget's line
      next: { window: fastPlanName(w.plan, w.targetH), from: w.from },
      // the last fast's own window and length, for the idle widgets' line
      last: l ? { window: fastPlanName(l.plan, l.targetH), length: l.endedAt ? fmt.value.dur(fastSeconds(l), true) : "" } : null,
      goal: g?.progress ? { title: g.title, pct: Math.min(1, g.progress.pct), done: g.progress.done,
        value: `${goalValue(g, g.progress.current, fmt.value)} ${goalUnit(g, g.progress.current, fmt.value)}`.trim(), target: goalTarget(g, fmt.value) } : null,
    };
  });
  // after a sign-out (no state any more) the widgets are cleared, so they don't keep the old account's data
  let sent = false;
  watch(state, (s) => {
    if (s) { sent = true; plugin.set({ state: JSON.stringify(s) }).catch(() => {}); }
    else if (sent) { sent = false; plugin.set({ state: "null" }).catch(() => {}); }
  }, { immediate: true, deep: true });

  // a widget's Start or End: kept by the plugin until taken, so a tap that opened the app is run once the account is in
  // (a tap elsewhere on a widget opens Fasting, or Goals from the goal widget)
  const act = (a: string | undefined) => {
    // Start with a fast already running (started elsewhere), or End with none: the Fasting page shows how it stands
    if (a === "start" && !fa.running.value) fa.startNext();
    else if (a === "end" && fa.running.value) fa.end();
    else router.push(a === "goals" ? "/goals" : "/fasting");
  };
  let pending: string | undefined;
  const run = () => { if (pending && ready() && fa.loaded.value) { const a = pending; pending = undefined; act(a); } };
  const h = plugin.addListener("action", (e: { action?: string }) => { pending = e?.action; run(); });
  onScopeDispose(() => { Promise.resolve(h).then((x: any) => x?.remove?.()).catch(() => {}); });
  // the tap that opened the app may come before the account and its fasts have loaded: it runs once they have
  watch([ready, () => fa.loaded.value], run);
}
