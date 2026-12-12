// The running workout, as one shared object: a local copy that every change updates at once (so typing and ticking never
// wait for the network), with each change sent to the server (or kept for later when offline).
import { computed, effectScope, nextTick, reactive, ref, watch } from "vue";
import { planSetRest, withMissedSetRest, restToKeep, followRest, restDefaultsOf, exerciseComplete, nextSet, dropWeightKg, toKg, type Workout, type WorkoutExercise, type WorkoutSet, type WorkoutPrefs } from "@motus/shared";
import { useActive, useSettings } from "../api/queries";
import { send, endedHere, markEnded, waiting } from "../api/outbox";
import { api } from "../api/client";
import { invalidate, queryClient } from "../api/live";
import { toastError } from "../core/toast";
import { readJson, writeJson } from "../core/prefs";
import { startRest, finishRest, rest, setCues, restActive, adjustRest, planRest, pauseRest, resumeRest } from "./runtime";
import { haptic, enableNotificationActions, showSession, clearSession, isNativeApp, onNoticeAction, type NoticeButton } from "./native";
import { makeFmt, setNo } from "../core/format";
import { choose } from "../core/ask";

// cur: the exercise on screen (look around freely); active: the one being done now, which the action bar works on
const state = reactive<{ w: Workout | null; pending: number; cur: number; active: number }>({ w: null, pending: 0, cur: 0, active: 0 });
// the Summary tab is cur one past the last exercise; kept (motusCur) as "summary" rather than that number, so it
// survives a reload or the workout coming back with more or fewer exercises (a refetch after a change, another device)
const SUMMARY = "summary";
const curKey = () => (state.w && state.cur >= state.w.exercises.length ? SUMMARY : state.cur);
// exercises just added here: the screen goes to the first of them once the server's copy has it (any id not in had)
let goNew: { workoutId: string; had: Set<string> } | null = null;
let wired = false;
let actionsWired = false;
let restWired = false;
// The set this rest follows is already done, so saving the rest leaves its own planned value as it was: without this the
// offer stayed up after being tapped. What was saved (set and length), so the offer hides until the rest changes again;
// one for the app, as the rest is (every screen's copy of useWorkout sees the same)
const keptRest = ref("");
// settled once the active workout has been asked for the first time (and state.w taken from it): a notification tap
// that opened the app waits for this, or Pause and Set done would find no workout yet
let activeLoaded!: () => void;
const activeReady = new Promise<void>((res) => { activeLoaded = res; });

// The watchers below run once for the whole app, in their own scope: made inside the first screen that asked, they
// would stop when that screen closed, and a workout started from elsewhere would then never reach the workout screen
const appScope = effectScope(true);

export function useWorkout() {
  const active = useActive();
  const settings = useSettings();
  if (!wired) {
    wired = true;
    appScope.run(() => {
    const active = useActive(queryClient);
    // take the server's copy whenever nothing of ours is still on its way
    // also when the copy here was dropped (another workout started in its place) while the server's is already the new one
    // After a copy was held back (below), the next answer is taken even when it is the same: the held-back one is then
    // the query's data, and the reload once the change is in comes back equal to it, so it would never be taken,
    // leaving what only the server works out (records, the rests planned for a new kind of set) as before the change.
    // Otherwise only a different answer replaces the copy here (a timed set holds on to its set).
    let heldBack = false;
    watch([() => active.data.value, () => active.dataUpdatedAt.value, () => state.w === null], ([v, , gone], old) => {
      // changes still on their way (or kept on the device until the server can be reached) hold back the server's copy
      // of the same workout, which doesn't have them yet; a different workout (one started in its place) is taken at once
      if ((state.pending > 0 || waiting.value.length > 0) && v?.id === state.w?.id) { heldBack = true; return; }
      if (old && v === old[0] && gone === old[2] && !heldBack) return;
      heldBack = false;
      // finished or cancelled here, but the server hasn't heard yet (offline): it's over all the same
      if (v && endedHere(v.id)) v = null;
      state.w = v ? JSON.parse(JSON.stringify(v)) : null;
      if (v) {
        const firstPending = Math.max(0, v.exercises.findIndex((e: any) => e.status === "pending"));
        const saved = readJson<Record<string, number | typeof SUMMARY>>("motusCur", {})[v.id], act = readJson<Record<string, number>>("motusActive", {})[v.id];
        state.cur = saved === SUMMARY ? v.exercises.length : saved != null && saved < v.exercises.length ? saved : firstPending;
        const added = goNew?.workoutId === v.id ? v.exercises.findIndex((x: WorkoutExercise) => !goNew!.had.has(x.id)) : -1;
        if (added >= 0) { state.cur = added; goNew = null; }
        state.active = act != null && act < v.exercises.length ? act : firstPending;
      }
    }, { immediate: true });
    // after the watcher above has taken the answer (nextTick), also when it failed (offline: whatever is kept here counts)
    watch(() => active.isFetched.value || active.data.value !== undefined, (ok) => { if (ok) void nextTick(activeLoaded); }, { immediate: true });
    // by curKey, not cur: the same number turns from Summary into an exercise when exercises are added
    watch(curKey, (c) => { if (state.w) writeJson("motusCur", { [state.w.id]: c }); });
    watch(() => state.active, (c) => { if (state.w) writeJson("motusActive", { [state.w.id]: c }); });
    // the same as prefs and fmt below, kept here so the notification lives as long as the app
    const appSettings = useSettings();
    const appPrefs = computed<WorkoutPrefs>(() => ({ ...appSettings.value.workout, ...((state.w?.settings ?? {}) as Partial<WorkoutPrefs>) }));
    const appFmt = computed(() => makeFmt(appSettings.value));
    // not for a workout (none open): the account's settings, which the background alarm then reads itself
    // Voice cues need both their switch and the feature: either changing takes effect at once
    watch([appPrefs, () => !!appSettings.value.features.voice], ([p, voiceOn]) => setCues({ sound: p.sound, cueSound: p.cueSound, tickSound: p.tickSound, cueVolume: p.cueVolume, vibrate: p.vibrate, warn10: p.warn10, voice: p.voice && voiceOn, countdown: p.countdown, next: p.restEndNext, lockScreen: p.lockScreen }, !!state.w), { immediate: true });
    // the workout as a notification: what you're on now; in the Android app the rest countdown replaces it while resting
    // (not while the rest is paused, which takes the countdown off). A browser can't run a clock in a notification, so
    // it says when the workout started instead
    const notice = computed(() => {
      const w = state.w;
      if (!w || w.status !== "in_progress" || !appPrefs.value.sessionNotice) return null;
      if (restActive() && rest.pausedLeftS == null && isNativeApp()) return "rest";
      const e = w.exercises[state.active], sets = w.exercises.filter((x) => x.status !== "skipped").flatMap((x) => x.sets).filter((x) => x.kind !== "warmup");
      const work = e?.sets.filter((x) => x.kind !== "warmup") ?? [], cur = e && nextSet(e.sets);
      const setTxt = !e ? "" : !cur ? "all sets done" : cur.kind === "warmup" ? "warm-up set" : `set ${work.indexOf(cur) + 1} of ${work.length}`;
      return {
        title: w.pauseStartedAt ? `${w.name} (paused)` : `${w.name}: workout in progress`,
        body: [e ? `Exercise ${state.active + 1} of ${w.exercises.length}: ${e.exercise.name}, ${setTxt}` : "", `${sets.filter((x) => x.done).length} of ${sets.length} sets done, started ${appFmt.value.time(w.startedAt)}`].filter(Boolean).join("\n"),
        since: w.pauseStartedAt ? null : new Date(w.startedAt).getTime() + (w.pausedS ?? 0) * 1000,
        // ticking from the notification is the optional "Log from the notification"; pausing is always there
        actions: [
          ...(appSettings.value.features.notifLogging && cur && !w.pauseStartedAt ? [{ id: "workout-done", title: "Set done" } as NoticeButton] : []),
          (w.pauseStartedAt ? { id: "workout-resume", title: "Resume" } : { id: "workout-pause", title: "Pause" }) as NoticeButton,
        ],
      };
    });
    let t: ReturnType<typeof setTimeout> | null = null;
    watch(notice, (n) => {
      if (t) clearTimeout(t);
      t = setTimeout(() => { if (n === "rest") return; if (n) showSession(n); else clearSession(); }, 300);
    }, { deep: true, immediate: true });
    // an app-wide copy of everything below, living as long as the app: the notification buttons go to it (first to get
    // there, see actionsWired), so they work on any screen, also straight after a reload
    useWorkout();
    });
  }
  const prefs = computed<WorkoutPrefs>(() => ({ ...settings.value.workout, ...((state.w?.settings ?? {}) as Partial<WorkoutPrefs>) }));
  const fmt = computed(() => makeFmt(settings.value));
  // the weight step in your units (5 lb or 2.5 kg), kept in kg
  const incKg = computed(() => settings.value.units.weight === "lb" ? toKg(settings.value.increments.lb, "lb") : settings.value.increments.kg);
  const tickNext = () => { const e = state.w?.exercises.find((x) => x.status === "pending" && nextSet(x.sets)); if (e) tick(e, e.sets.indexOf(nextSet(e.sets)!)); };
  const restLonger = () => startRest(30, { setId: null, label: "Rest", next: "", workoutId: state.w?.id ?? "" });
  watch(() => settings.value.features.notifLogging, (on) => enableNotificationActions(!!on), { immediate: true });
  // the buttons on the workout's and the rest's notifications (native.ts), registered once; a rest that is over (still
  // saying "Rest over") gets 30 seconds from now (adjustRest), one that runs 30 more, and with none a new one starts; all of them
  // only during a workout. Pause and Resume do nothing when the workout already is so. Each waits for the workout to
  // load (activeReady), for a tap that opened the app.
  if (!actionsWired) {
    actionsWired = true;
    const going = () => state.w?.status === "in_progress";
    onNoticeAction("workout-done", () => { if (going()) tickNext(); }, activeReady);
    onNoticeAction("workout-pause", () => { if (going() && !state.w!.pauseStartedAt) togglePause(); }, activeReady);
    onNoticeAction("workout-resume", () => { if (going() && state.w!.pauseStartedAt) togglePause(); }, activeReady);
    onNoticeAction("rest-more", () => { if (!going()) return; if (!rest.endAt) restLonger(); else adjustRest(30); }, activeReady);
    onNoticeAction("rest-skip", () => finishRest(true), activeReady);
  }

  async function call(method: "post" | "put" | "del", path: string, body?: unknown, refresh = false) {
    state.pending++;
    try { await send(method, path, body); }
    catch (e) {
      // never quietly: say what went wrong, and reload the workout so the screen shows what was really saved
      toastError(e); refresh = true;
    }
    finally {
      state.pending--;
      if (refresh || state.pending === 0) invalidate(["workouts"]);
    }
  }
  const ex = (i = state.cur) => state.w?.exercises[i];

  function restFor(e: WorkoutExercise, si: number) {
    const s = e.sets[si]!;
    const last = si === e.sets.length - 1 || e.sets.slice(si + 1).every((x) => x.done);
    const d = restDefaultsOf(prefs.value);
    // no rest of its own yet (a new kind, "As planned"): the server's rule (planSetRest) with the server's inputs, so the
    // bottom bar shows the new rest at once and the server's copy, when back, agrees
    let secs = s.restPlannedS ?? planSetRest(e.sets, si, e, d, last);
    if (last && e.restAfterS != null) secs = e.restAfterS;
    // superset: no rest until the round is complete
    const nx = state.w!.exercises[state.w!.exercises.indexOf(e) + 1];
    if (e.superset && nx?.superset === e.superset) secs = 0;
    // a set short of its target rests longer, but only a rest there is: inside a left and right round, before a drop
    // set or in a superset the 0 stays, as the bottom bar says (withMissedSetRest). `extra`: that part, so offering to
    // keep the rest leaves it out (restToKeep)
    const extra = settings.value.features.adaptiveRest ? withMissedSetRest(secs, s) - secs : 0;
    secs += extra;
    // no rest before a drop set comes from the server's plan (restPlannedS), which it plans again when a set becomes or
    // stops being a drop set or a drop set is added, so a rest of the set's own or the routine set's own rest stays
    return { secs, last, extra };
  }
  /** What comes after set `si`: `next` as the rest timer shows it ("Set 3 · Bench Press · 80 kg × 8"), `say` as the
   *  voice cue speaks it ("Bench Press, set 3, 8 reps at 80 kilos"; a new exercise starts "Next: "). */
  function describeNext(after: WorkoutExercise, si: number): { next: string; say: string } {
    const w = state.w!;
    const i = w.exercises.indexOf(after);
    const following = after.sets.slice(si + 1).find((x) => !x.done);
    const f = fmt.value;
    const txt = (e: WorkoutExercise, s: WorkoutSet) => [e.exercise.name, f.set(s, e.exercise.tracking)].filter(Boolean).join(" · ");
    // named as the table's badge and the bar name it: warm-ups and drops have no number of their own, sides share one
    const name = (e: WorkoutExercise, s: WorkoutSet) => (s.kind === "warmup" ? "Warm-up set" : `Set ${setNo(e.sets, e.sets.indexOf(s), !!settings.value.features.unilateral)}`);
    const say = (e: WorkoutExercise, s: WorkoutSet) => [e.exercise.name, name(e, s).toLowerCase(), f.spoken(s, e.exercise.tracking)].filter(Boolean).join(", ");
    if (following) return { next: `${name(after, following)} · ${txt(after, following)}`, say: say(after, following) };
    const ne = w.exercises.slice(i + 1).find((e) => e.status === "pending") ?? w.exercises.find((e) => e.status === "pending" && e !== after);
    const ns = ne && nextSet(ne.sets);
    return ne && ns ? { next: `Next: ${txt(ne, ns)}`, say: `Next: ${say(ne, ns)}` } : { next: "Last set done", say: "" };
  }

  /** Make exercise i the one being done; the screen follows unless you were looking at another exercise */
  /** Makes exercise i the one being done. The screen follows when it was showing the one being done, or `from`. */
  function activate(i: number, from?: number) {
    if (i < 0 || !state.w || i >= state.w.exercises.length) return;
    if (state.cur === state.active || state.cur === from) state.cur = i;
    state.active = i;
  }
  async function tick(e: WorkoutExercise, si: number) {
    const s = e.sets[si]!;
    const done = !s.done;
    s.done = done; s.doneAt = done ? new Date().toISOString() : null; s.prefilled = false;
    haptic(done ? "medium" : "light");
    // the rest that was running ends now: it belonged to the set before this one
    if (done && rest.endAt) finishRest(true);
    // warm-ups don't hold an exercise back: done once its working sets are (the server's rule too)
    const allDone = exerciseComplete(e.sets);
    e.status = e.status === "skipped" ? "skipped" : allDone ? "done" : "pending";
    // saved behind the scenes: the rest and the next exercise follow the copy here at once. Waiting for the save left
    // the screen stuck for seconds while the device's copy (PGlite) was still reloading the workout after the weight
    // and reps were typed in, its queries running one at a time
    const saved = call("put", `/workout-sets/${s.id}`, { done, weightKg: s.weightKg, reps: s.reps, durationS: s.durationS, distanceM: s.distanceM, rpe: s.rpe, rir: s.rir, kind: s.kind });
    if (done) afterDone(e, si, s, allDone);
    await saved;
  }
  /** What follows a set ticked done: its rest, and the next exercise (or the superset partner). */
  function afterDone(e: WorkoutExercise, si: number, s: WorkoutSet, allDone: boolean) {
    const { secs, extra } = restFor(e, si);
    const isFinal = state.w!.exercises.every((x) => x.status !== "pending");
    if (prefs.value.autoRest && secs > 0 && !isFinal) startRest(secs, { setId: s.id, extraS: extra, label: allDone ? "Next exercise" : "Rest", ...describeNext(e, si), workoutId: state.w!.id });
    if (allDone && prefs.value.autoAdvance) {
      // the next exercise still to do, by id: the workout may be reloaded from the server before the moment below
      const ws = state.w!.exercises, i = ws.indexOf(e);
      const to = (ws.find((x, j) => j > i && x.status === "pending") ?? ws.find((x) => x.status === "pending"))?.id;
      setTimeout(() => {
        const list = state.w?.exercises ?? [], at = list.findIndex((x) => x.id === to);
        if (at >= 0) activate(at, list.findIndex((x) => x.id === e.id));
      }, 450);
    } else if (e.superset && !allDone) {
      // supersets alternate: after a set, go to the partner exercise
      const partners = state.w!.exercises.map((x, j) => [x, j] as const).filter(([x]) => x.superset === e.superset && x.status === "pending");
      const at = partners.findIndex(([x]) => x === e);
      const nxt = partners[(at + 1) % partners.length];
      if (nxt && nxt[0] !== e) setTimeout(() => activate(nxt[1]), 450);
    }
  }
  /** Makes a change that the planned rests follow, as the server plans them again (replanRests): the sets `pick`s whose
   * planned rest is still what the plan gave them before the change lose it, so restFor works out the new one by the
   * same rule (planSetRest) at once, instead of the old rest showing until the server's copy is back. A rest set on
   * one set (no longer what the plan gives) stays. */
  function followPlan(e: WorkoutExercise, change: () => void, pick: (x: WorkoutSet, i: number) => boolean) {
    const d = restDefaultsOf(prefs.value);
    const planned = e.sets.map((x, i) => x.restPlannedS == null || x.restPlannedS === planSetRest(e.sets, i, e, d));
    change();
    e.sets.forEach((x, i) => { if (planned[i] && pick(x, i)) x.restPlannedS = null; });
  }
  async function editSet(s: WorkoutSet, patch: Partial<WorkoutSet>) {
    const e = state.w?.exercises.find((x) => x.sets.includes(s));
    const kindChanged = "kind" in patch && patch.kind !== s.kind, sideChanged = "side" in patch && (patch.side ?? null) !== (s.side ?? null);
    const apply = () => Object.assign(s, patch, { prefilled: false });
    if (!e || "restPlannedS" in patch || (!kindChanged && !sideChanged)) apply();
    else {
      // a new kind rests as that kind does (whatever its rest was); a new side, or a set becoming or no longer being a
      // drop set, also plans the set before it again (no rest inside a left and right round, none before a drop set)
      const at = e.sets.indexOf(s), drop = kindChanged && (s.kind === "drop") !== (patch.kind === "drop");
      if (kindChanged) s.restPlannedS = null;
      followPlan(e, apply, (x, i) => (i === at && !x.done) || (i === at - 1 && (sideChanged ? !x.done : drop && (!x.done || !s.done))));
    }
    await call("put", `/workout-sets/${s.id}`, patch);
  }
  async function addSet(e: WorkoutExercise) {
    const last = e.sets.at(-1);
    // the id is made here, so the new set can be ticked or changed straight away, even offline
    // a general set (both sides together); left and right ones come from addPair or the set's menu
    const s = { ...(last ?? ({} as any)), id: crypto.randomUUID(), done: false, doneAt: null, kind: last?.kind === "warmup" || last?.kind === "drop" ? "normal" : last?.kind ?? "normal", side: null, position: e.sets.length, prefilled: true, pr: [] };
    // the set that was last now rests between sets, as the server plans it again
    followPlan(e, () => e.sets.push(s), (_x, i) => i === e.sets.length - 2);
    if (e.status === "done") e.status = "pending";
    await call("post", `/workout-exercises/${e.id}/sets`, { id: s.id, kind: s.kind, weightKg: s.weightKg ?? null, reps: s.reps ?? null, durationS: s.durationS ?? null, distanceM: s.distanceM ?? null, restPlannedS: s.restPlannedS ?? null, side: null, prefilled: true }, true);
  }
  /** A left and a right set at the end, shown at once like addSet (ids made here, one send through the outbox), with
   * the numbers of the last set of a side (else the last set), so a pair added after pairs carries on from them.
   * No rest of their own: the plan gives none between the left and the right one. */
  async function addPair(e: WorkoutExercise) {
    const last = [...e.sets].reverse().find((s) => s.side && s.kind !== "warmup" && s.kind !== "drop") ?? e.sets.at(-1);
    const pair = (["L", "R"] as const).map((side, i) => ({ ...(last ?? ({} as any)), id: crypto.randomUUID(), done: false, doneAt: null, kind: "normal", side,
      restPlannedS: null, restActualS: null, position: e.sets.length + i, prefilled: true, pr: [] }) as WorkoutSet);
    // the set that was last now rests between sets, as the server plans it again
    const was = e.sets.length - 1;
    followPlan(e, () => e.sets.push(...pair), (_x, i) => i === was);
    if (e.status === "done") e.status = "pending";
    await call("post", `/workout-exercises/${e.id}/sets`, { sets: pair.map((s) => ({ id: s.id, kind: "normal", side: s.side, weightKg: s.weightKg ?? null, reps: s.reps ?? null,
      durationS: s.durationS ?? null, distanceM: s.distanceM ?? null, restPlannedS: null, prefilled: true })) }, true);
  }
  /** A drop set: straight after this set (or its last drop), about 20% lighter, with no rest before it. */
  async function addDrop(e: WorkoutExercise, from: WorkoutSet) {
    let at = e.sets.indexOf(from) + 1;
    while (e.sets[at]?.kind === "drop") at++;
    const prev = e.sets[at - 1]!;
    const s = { ...prev, id: crypto.randomUUID(), done: false, doneAt: null, kind: "drop", weightKg: dropWeightKg(prev.weightKg, fmt.value.wu), reps: prev.reps, restActualS: null, prefilled: true, pr: [] } as WorkoutSet;
    e.sets.splice(at, 0, s);
    e.sets.forEach((x, i) => (x.position = i));
    if (e.status === "done") e.status = "pending";
    await call("post", `/workout-exercises/${e.id}/sets`, { id: s.id, afterId: prev.id, kind: "drop", weightKg: s.weightKg ?? null, reps: s.reps ?? null, durationS: s.durationS ?? null, distanceM: s.distanceM ?? null, restPlannedS: s.restPlannedS ?? null, side: prev.side ?? null, prefilled: true }, true);
  }
  async function removeSet(e: WorkoutExercise, s: WorkoutSet) {
    // the set before it rests by what now follows it (the rest after the exercise once it is last), as the server does
    const at = e.sets.indexOf(s);
    followPlan(e, () => e.sets.splice(at, 1), (x, i) => i === at - 1 && (!x.done || !e.sets[i + 1]?.done));
    await call("del", `/workout-sets/${s.id}`, undefined, true);
  }
  async function setStatus(e: WorkoutExercise, status: string, reason?: string | null) {
    e.status = status as any; e.skipReason = reason ?? null;
    await call("put", `/workout-exercises/${e.id}`, { status, skipReason: reason ?? null });
  }
  async function reorder(ids: string[]) {
    const w = state.w!;
    const curId = w.exercises[state.cur]?.id, actId = w.exercises[state.active]?.id;
    w.exercises.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    // on the Summary tab (past the last exercise) it stays there
    if (curId) state.cur = Math.max(0, w.exercises.findIndex((x) => x.id === curId));
    state.active = Math.max(0, w.exercises.findIndex((x) => x.id === actId));
    await call("post", `/workouts/${w.id}/reorder`, { ids });
  }
  async function patchExercise(e: WorkoutExercise, patch: Record<string, unknown>, refresh = false) {
    // a new rest between sets or after the exercise counts for the sets still to do, as the server plans them again
    // `keep` is only for the server (keepRest), not a field of the exercise
    const { keep: _keep, ...own } = patch;
    if ("restS" in own || "restAfterS" in own) followPlan(e, () => Object.assign(e, own), (x) => !x.done);
    else Object.assign(e, own);
    await call("put", `/workout-exercises/${e.id}`, patch, refresh);
  }
  async function addExercises(ids: string[]) {
    if (!ids.length || !state.w) return;
    // on purpose to the first one added (also from the Summary tab), see goNew
    const wid = state.w.id;
    goNew = { workoutId: wid, had: new Set(state.w.exercises.map((x) => x.id)) };
    try { for (const id of ids) await api.post(`/workouts/${wid}/exercises`, { exerciseId: id }); }
    catch (e) { goNew = null; throw e; }
    finally { invalidate(["workouts"]); }
  }
  async function removeExercise(e: WorkoutExercise) {
    const i = state.w!.exercises.indexOf(e);
    const actId = state.w!.exercises[state.active]?.id;
    const onSummary = state.cur >= state.w!.exercises.length;
    state.w!.exercises.splice(i, 1);
    state.cur = onSummary ? state.w!.exercises.length : Math.max(0, Math.min(state.cur, state.w!.exercises.length - 1));
    const a = state.w!.exercises.findIndex((x) => x.id === actId);
    state.active = a >= 0 ? a : Math.max(0, state.w!.exercises.findIndex((x) => x.status === "pending"));
    await call("del", `/workout-exercises/${e.id}`, undefined, true);
  }
  /** Skip an exercise: now, later (moved to the end), or just its remaining sets; then on to the next one */
  async function skipExercise(e: WorkoutExercise) {
    const v = await choose(`Skip ${e.exercise.name}?`, [
      { label: "Skip it", value: "skip" }, { label: "Do it later (move to the end)", value: "later" },
      ...(e.sets.some((s) => s.done) ? [{ label: "Skip the remaining sets", value: "rest" }] : []),
    ]);
    if (!v) return;
    const wasActive = state.w!.exercises.indexOf(e) === state.active;
    // the next exercise to do once this one is out of the way
    const onward = () => { const ws = state.w!.exercises; const i = ws.findIndex((x) => x !== e && x.status === "pending"); if (wasActive && i >= 0) activate(i); };
    if (v === "later") { const ids = state.w!.exercises.map((x) => x.id).filter((x) => x !== e.id); ids.push(e.id); await reorder(ids); onward(); return; }
    const reason = await choose("Why? (optional)", [{ label: "Equipment busy", value: "Equipment busy" }, { label: "Pain or injury", value: "Pain or injury" }, { label: "Out of time", value: "Out of time" }, { label: "Don't feel like it", value: "Don't feel like it" }, { label: "No reason", value: "" }]);
    if (v === "rest") { for (const s of e.sets.filter((x) => !x.done)) await removeSet(e, s); await setStatus(e, "partial", reason || null); }
    else await setStatus(e, "skipped", reason || null);
    onward();
  }
  // the rest running now was changed (±15 s…): offer to make it this exercise's rest from now on
  const restSet = () => { for (const e of state.w?.exercises ?? []) { const s = e.sets.find((x) => x.id === rest.setId); if (s) return { e, s }; } return null; };
  const restKey = () => `${rest.setId}:${rest.totalS}`;
  // Where keeping it goes, for the offer's wording: after the last set the rest after the exercise, after a warm-up,
  // drop set or set to failure the rest after that kind of set (`kind`), else the rest between sets; `inRoutine` when it
  // goes to the routine (a kind's rest otherwise goes to Settings, for every exercise). Any set: the rest after a
  // warm-up is as much yours to keep as one after a working set (M-113).
  // The change is measured against what the rest started at (rest.plannedS, moved by the watch below only while the rest
  // runs), not the set's rest now: the 30 s added after a missed set is the app's, and counted as the person's it asked
  // to keep 30 s more after every missed set; and the set's reps edited after the rest ran out changed its rest, offering
  // a change nobody made (M-305). `plannedS` and `keepS` leave that extra out, so the offer reads as the rest it keeps.
  const restKeeps = computed(() => {
    const f = rest.setId && rest.plannedS != null ? restSet() : null; if (!f) return null;
    const i = f.e.sets.indexOf(f.s), after = i === f.e.sets.length - 1;
    const kind = !after && f.s.kind !== "normal" ? (f.s.kind as Exclude<WorkoutSet["kind"], "normal">) : null;
    const secs = rest.plannedS!, extra = rest.extraS;
    return { e: f.e, s: f.s, after, kind, inRoutine: !!state.w?.routineId && !!f.e.routineExerciseId && !f.e.swapped,
      plannedS: secs - extra, extraS: extra, keepS: restToKeep(rest.totalS, secs, extra) };
  });
  const restChanged = computed(() => { const k = restKeeps.value; return k?.keepS != null && keptRest.value !== restKey(); });
  // A rest running after a set follows what that set's rest now comes to: the set made a warm-up, the exercise given a
  // new rest, reps changed with "longer rest after a missed target", while it runs (followRest). By the difference, so a
  // -15 / +15 already pressed stays. Once for the app (the first copy to get here, as with the notification buttons).
  if (!restWired) {
    restWired = true;
    watch(() => {
      const f = rest.setId ? restSet() : null;
      return f ? restFor(f.e, f.e.sets.indexOf(f.s)) : null;
    }, (now) => {
      if (!now) return;
      // a rest saved before the start was kept: measured from what its set's rest comes to now
      if (rest.plannedS == null) { planRest(now.secs, now.extra); return; }
      const { base, addS } = followRest({ secs: rest.plannedS, extra: rest.extraS }, now, restActive());
      if (addS) adjustRest(addS);
      planRest(base.secs, base.extra);
    }, { immediate: true });
  }
  /** Makes the rest running now this exercise's rest from now on: for the sets still to do here, and (`keep`) where the
   * next workout's rest comes from, the routine exercise in a workout from a routine, else the exercise's settings (the
   * server picks, sent through the outbox like any change). After the last set it is the rest after the exercise.
   * Returns what was saved, for the confirmation: the exercise is the one the rest follows, not the one on screen. */
  function keepRest(): { secs: number; after: boolean; kind: string | null; inRoutine: boolean } | null {
    const k = restKeeps.value; if (k?.keepS == null) return null;
    const { e, after, kind, inRoutine } = k;
    const secs = k.keepS;
    // the routine sets' own rests it covers give way to it, as the server does (replanRests), so the screen agrees at once
    const covers = (i: number) => (after ? i === e.sets.length - 1 : i < e.sets.length - 1 && e.sets[i]!.kind === (kind ?? "normal"));
    const dropOwn = () => { if (e.routineSetRests) e.routineSetRests = e.routineSetRests.map((x, i) => (covers(i) ? null : x)); };
    if (kind) {
      // the sets of that kind still to do rest by it now; this workout's rests by kind take it (they win over Settings)
      followPlan(e, () => { dropOwn(); e.restByKind = { ...(e.restByKind ?? {}), [kind]: secs }; }, (x, i) => !x.done && x.kind === kind && i < e.sets.length - 1);
      void call("post", `/workout-exercises/${e.id}/kind-rest`, { kind, restS: secs });
    } else {
      dropOwn();
      void patchExercise(e, { ...(after ? { restAfterS: secs } : { restS: secs }), keep: true });
      for (const x of e.sets) if (!x.done) x.restPlannedS = null;
    }
    // the rest running is the one kept: already that long, so it doesn't follow the new rest (its set's rest, with no
    // planned rest of its own, now comes to it too), else it grew by the change once more and asked to be kept again
    const now = restFor(e, e.sets.indexOf(k.s));
    planRest(now.secs, now.extra);
    keptRest.value = restKey();
    return { secs, after, kind, inRoutine };
  }
  async function patchWorkout(patch: Record<string, unknown>) {
    Object.assign(state.w!, patch);
    await call("put", `/workouts/${state.w!.id}`, patch, true);
  }
  // pausing the workout pauses everything: its clock and a rest that's running
  function togglePause() {
    const p = !state.w!.pauseStartedAt;
    if (p) pauseRest(); else resumeRest();
    // resuming counts the pause into pausedS here too, as the server does: otherwise this copy's clock runs on with the
    // pause in it until the server's copy replaces it, and then drops back by the length of the pause (seen as the time
    // "going down" at the next reload, e.g. after removing an exercise). pausedS stays local: the server works it out.
    if (!p) state.w!.pausedS = (state.w!.pausedS ?? 0) + Math.max(0, Math.round((Date.now() - new Date(state.w!.pauseStartedAt!).getTime()) / 1000));
    patchWorkout({ pause: p, pauseStartedAt: p ? new Date().toISOString() : null });
  }
  return { state, prefs, settings, fmt, incKg, ex, activate, restChanged, restKeeps, keptRest, keepRest, skipExercise, tick, editSet, addSet, addPair, addDrop, removeSet, setStatus, reorder, patchExercise, addExercises, removeExercise, patchWorkout, togglePause, restFor, call, active };
}

/**
 * Starting another workout in place of the running one: call before starting the new one, and the function it returns
 * once that worked. The old one is then over here at once, its rest timer too. Which one is old is taken before the
 * start, because the new one can already be on screen by the time the start answers (the offline copy updates first).
 */
export function replacingWorkout(): () => void {
  const old = state.w?.id;
  return () => {
    if (!old) return;
    markEnded(old);
    if (rest.workoutId === old) finishRest(false);
    if (state.w?.id === old) state.w = null;
  };
}

/**
 * The note sheet for an exercise of the running workout: the same places to choose from wherever the note is started
 * (the Note pill under its sets, its About sheet), each tied to this workout. A note started from the exercise's About
 * sheet used to be the exercise's alone, without "Just today" and without the workout, so it never showed under the
 * exercise when kept on record or with pinned notes switched off (M-274).
 */
export function exerciseNoteSheet(e: WorkoutExercise) {
  const w = state.w;
  return {
    targets: [
      ...(e.routineExerciseId && !e.swapped ? [{ type: "routine_exercise", id: e.routineExerciseId, label: `${e.exercise.name} in ${w?.name || "this routine"}` }] : []),
      { type: "exercise", id: e.exerciseId, label: `${e.exercise.name}, every time` },
      ...(w?.routineId ? [{ type: "routine", id: w.routineId, label: "The whole routine" }] : []),
      { type: "workout_exercise", id: e.id, label: "Just today" },
    ],
    workoutId: w?.id,
  };
}
/** This exercise in the running workout (the one on screen when it is in there twice), or undefined. */
export function runningExercise(exerciseId: string): WorkoutExercise | undefined {
  const w = state.w;
  if (w?.status !== "in_progress") return undefined;
  const cur = w.exercises[state.cur];
  return cur?.exerciseId === exerciseId ? cur : w.exercises.find((x) => x.exerciseId === exerciseId);
}

/**
 * The workout is over (finished or cancelled): every screen drops it now, not when the next reload comes back, so no
 * "workout in progress" bar lingers and Start doesn't find it running.
 */
// what was typed on the Finish screen (rating, notes, body weight, the routine switch): kept here, outside the sheet,
// so closing it to look at an exercise and opening Finish again brings it all back. Dropped with the workout.
// routineChanges: the "Routine changes" switched on (their keys), none to start with; accepted: Progression's "Suggest"
// changes switched on with Apply in "Next time" (by routine exercise id), none to start with: nothing applies unasked
export interface FinishDraft { workoutId: string; rating: number | null; notes: string; bw: number | null; routineChanges: string[]; accepted: string[] }
let draft: FinishDraft | null = null;
export function finishDraft(w: Workout): FinishDraft {
  if (draft?.workoutId !== w.id) draft = reactive({ workoutId: w.id, rating: null, notes: w.notes ?? "", bw: null, routineChanges: [], accepted: [] });
  return draft;
}

export function endWorkout(id: string) {
  if (draft?.workoutId === id) draft = null;
  markEnded(id);
  // its rest goes with it, with the "Rest over" alarm the Android app has scheduled for it
  if (rest.workoutId === id) finishRest(false);
  if (state.w?.id === id) state.w = null;
  queryClient.setQueryData(["workouts", "active"], null);
  invalidate(["*"]);
}
