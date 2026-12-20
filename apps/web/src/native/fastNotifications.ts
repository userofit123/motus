// Fasting reminders (Settings → Notifications → Fasting, off until switched on; optional feature "fasting", M-301): on
// the Android app they are scheduled on the phone, so they come with Motus closed. "Your 16 h fast is done" when the
// running fast reaches its length (and, with auto-start on, when each scheduled fast does), and "Eating window closes in
// 30 min" before each eating window ends: the next scheduled starts, or without a schedule the end of the hours the last
// window leaves to eat. Scheduled again whenever the fasts, the schedule or the switch change, so a postponed or
// cancelled scheduled fast (M-321) moves or drops its reminders too.
import { computed, watch } from "vue";
import { fastStatus, scheduledStarts, type Fast, type FastSchedule } from "@motus/shared";
import { useFasts, useSettings } from "../api/queries";
import { plannedSupported } from "./plannedNotifications";

const P = (n: string) => (globalThis as any).Capacitor?.Plugins?.[n];
const BASE = 9100; // notification ids 9100-9199 belong to fasting
const HOUR = 3600000, WARN = 30 * 60000;
const hours = (h: number) => `${Math.round(h * 10) / 10} h`;

let queue: Promise<void> = Promise.resolve();
function scheduleFasting(enabled: boolean, fasts: Fast[] | undefined, s: FastSchedule) {
  const ln = P("LocalNotifications");
  if (!ln || (enabled && !fasts)) return;
  queue = queue.then(async () => {
    try {
      const pending = await ln.getPending();
      const ours = (pending.notifications ?? []).filter((n: { id: number }) => n.id >= BASE && n.id < BASE + 100);
      if (ours.length) await ln.cancel({ notifications: ours.map((n: { id: number }) => ({ id: n.id })) });
      if (!enabled || !fasts) return;
      const now = Date.now(), run = fasts.find((f) => !f.endedAt);
      const list: { title: string; body: string; at: number }[] = [];
      const runEnd = run ? Date.parse(run.startedAt) + run.targetH * HOUR : 0;
      if (run) list.push({ title: `Your ${hours(run.targetH)} fast is done`, body: run.auto && s.on && s.auto ? "Motus logs its end when you next open it." : "End it in Motus when you eat.", at: runEnd });
      if (s.on) {
        for (const x of scheduledStarts(s, now, now + 7 * 86400000).filter((x) => !x.skipped && x.at > runEnd)) {
          list.push({ title: "Eating window closes in 30 min", body: "Your next fast starts then.", at: x.at - WARN });
          if (s.auto) list.push({ title: `Your ${hours(x.h)} fast is done`, body: "Motus logs its end when you next open it.", at: x.at + x.h * HOUR });
        }
      } else {
        const st = fastStatus(s, fasts, now);
        if (st?.kind === "eat") list.push({ title: "Eating window closes in 30 min", body: "Finish eating in the next 30 min, then start your next fast.", at: st.until - WARN });
      }
      const notes = list.filter((n) => n.at > now).sort((a, b) => a.at - b.at).slice(0, 100)
        .map((n, i) => ({ id: BASE + i, title: n.title, body: n.body, schedule: { at: new Date(n.at), allowWhileIdle: true }, smallIcon: "ic_stat_motus" }));
      if (notes.length) await ln.schedule({ notifications: notes });
    } catch { /* notifications not allowed: Settings → Notifications says so */ }
  });
}

/** Keeps the phone's fasting reminders in step. on: the switch, or null until the account's settings are in. Call once,
 *  from a component that stays mounted. */
export function useFastReminders(on: () => boolean | null) {
  const s = useSettings();
  const supported = plannedSupported();
  const want = computed(() => (on() == null ? null : on() === true && !!s.value.features.fasting));
  const fasts = useFasts(computed(() => supported && want.value === true));
  watch([want, () => fasts.data.value, () => s.value.fastSchedule], ([yes, list, sched]) => { if (supported && yes != null) scheduleFasting(yes, list as Fast[] | undefined, sched); }, { immediate: true });
}
