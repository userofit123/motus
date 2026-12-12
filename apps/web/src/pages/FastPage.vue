<script setup lang="ts">
// One fast's page (M-301, optional feature "fasting"): its window and dates, then its numbers as stat tiles (how long it
// lasted, the length aimed for, how much of it was reached, and the eating window that followed until the next fast),
// then the band's data over its time: the heart rate as a workout's page shows it (SessionHeart), and the nights slept
// inside it with that morning's resting heart rate and HRV. Read from what the band already saved; nothing is stored
// for it. A running fast's page shows the Fasting page's timer (time left, when it ends, time so far) with End fast in
// place of the tiles, and reads the band up to now. Edit times, change window and delete in ⋮.
// How it felt (hunger, energy, a note; asked when it ended) shows under the tiles and is changed with Edit.
// The phases (M-313) under the timer or the tiles: the phase now (ended: the deepest reached), each phase's time and
// its average heart rate from the band.
// A fast is nutrition, not training: nothing here counts toward workouts, activities or their scores.
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { FAST_PLAN_OPTS, fastPlanName, fastSeconds, fastReached, type Fast } from "@motus/shared";
import { useFasts, useSettings, useMe, loaded, useChange } from "../api/queries";
import { api } from "../api/client";
import { goBack } from "../core/leave";
import { FAST_TOPICS, useFastActions, useFastClock, skipIfAuto } from "../core/fasting";
import { confirm } from "../core/ask";
import { toast } from "../core/toast";
import { useFmt } from "../core/format";
import Icon from "../components/Icon.vue";
import Menu from "../components/Menu.vue";
import DotLine from "../components/DotLine.vue";
import FeelScale from "../components/FeelScale.vue";
import FastWindowSheet from "../components/FastWindowSheet.vue";
import FastTimer from "../components/FastTimer.vue";
import FastPhases from "../components/FastPhases.vue";
import SessionHeart from "../components/SessionHeart.vue";
import FastTimesSheet from "../components/FastTimesSheet.vue";
import FastFeelSheet from "../components/FastFeelSheet.vue";

const route = useRoute(), router = useRouter();
const s = useSettings(), me = useMe();
const fmt = useFmt();
const fasts = useFasts();
// End fast ends the one fast running, which is this one while its page shows the timer
const { end, busy: ending } = useFastActions();
watch(() => !!me.data.value && !s.value.features.fasting, (off) => { if (off) router.replace("/"); }, { immediate: true });

const list = computed(() => (fasts.data.value ?? []) as Fast[]);
const inList = computed(() => list.value.find((x) => x.id === route.params.id) ?? null);
// an older fast (past the newest the list holds, e.g. opened from a goal) is read on its own, with the next fast's start
const single = useQuery({
  queryKey: computed(() => ["fasts", route.params.id]),
  queryFn: () => api.get<Fast & { nextStartedAt: string | null }>(`/fasts/${route.params.id}`),
  enabled: computed(() => fasts.isSuccess.value && !inList.value),
  retry: false,
});
const f = computed(() => inList.value ?? single.data.value ?? null);
// the fast that started after this one ended: the eating window between them
const next = computed(() => {
  if (!f.value?.endedAt) return null;
  if (!inList.value) return single.data.value?.nextStartedAt ? { startedAt: single.data.value.nextStartedAt } : null;
  return list.value.filter((x) => x.startedAt >= f.value!.endedAt!).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0] ?? null;
});

// a running fast's clock ticks once a second; the latest one's eating window counts on too
const now = useFastClock(() => !!f.value && (!f.value.endedAt || !next.value));

// the band's heart rate and nights over the fast; a running one is read again every 5 minutes, and whenever band data comes in (health)
type FastHealth = { until: string; hr: [number, number][]; nights: { date: string; sleep: { startAt: string; endAt: string; asleepMin: number } | null; restingHr: number | null; hrv: number | null }[] };
const health = useQuery({
  queryKey: computed(() => ["health", "fast", f.value?.id, f.value?.startedAt, f.value?.endedAt]),
  queryFn: () => api.get<FastHealth>(`/fasts/${f.value!.id}/health`, { tz: new Date().getTimezoneOffset() }),
  enabled: computed(() => !!f.value),
  refetchInterval: computed(() => (f.value && !f.value.endedAt ? 300000 : false)),
});
const fromMs = computed(() => (f.value ? Date.parse(f.value.startedAt) : 0));
const toMs = computed(() => (f.value?.endedAt ? Date.parse(f.value.endedAt) : health.data.value ? Date.parse(health.data.value.until) : 0));
const hr = computed(() => health.data.value?.hr ?? []);
const nights = computed(() => health.data.value?.nights ?? []);

const secs = computed(() => (f.value ? fastSeconds(f.value, now.value) : 0));
const pct = computed(() => (f.value ? Math.floor((secs.value / (f.value.targetH * 3600)) * 100) : 0));
const name = computed(() => (f.value ? `${fastPlanName(f.value.plan, f.value.targetH)} fast` : ""));
const hint = computed(() => FAST_PLAN_OPTS.find((p) => p.value === f.value?.plan)?.hint ?? "");
// "Tue 2 Dec 20:00 - Wed 3 Dec 12:00", or one day's "20:00 - 23:00"; a running one its day (the timer has the times)
const day = (iso: string) => fmt.value.date(iso, { weekday: "short", day: "numeric", month: "short" });
const span = computed(() => {
  const x = f.value; if (!x) return [];
  if (!x.endedAt) return [day(x.startedAt), "Fasting now"];
  return new Date(x.startedAt).toDateString() === new Date(x.endedAt).toDateString()
    ? [day(x.startedAt), `${fmt.value.time(x.startedAt)} - ${fmt.value.time(x.endedAt)}`]
    : [`${day(x.startedAt)} ${fmt.value.time(x.startedAt)} - ${day(x.endedAt)} ${fmt.value.time(x.endedAt)}`];
});

// an ended fast's numbers (a running one shows the timer instead)
type Tile = { key: string; icon: string; label: string; value: string; unit?: string; sub: string; tone?: string };
const tiles = computed<Tile[]>(() => {
  const x = f.value; if (!x?.endedAt) return [];
  const F = fmt.value, done = fastReached(x);
  // the eating window: to the next fast's start; after the latest, so far (live)
  const eat = (next.value ? Date.parse(next.value.startedAt) : now.value) - Date.parse(x.endedAt);
  return [
    { key: "len", icon: "clock", label: "Length", value: F.dur(secs.value, true), sub: "without food" },
    { key: "tgt", icon: "target", label: "Target", value: F.num(x.targetH, 1), unit: "h", sub: hint.value },
    { key: "pct", icon: "check", label: "Reached", value: String(pct.value), unit: "%", sub: done ? "of its length" : "ended early", tone: done ? "pos" : undefined },
    { key: "eat", icon: "timer", label: "Eating window", value: F.dur(Math.max(0, Math.round(eat / 1000)), true), sub: next.value ? `until the next fast, ${new Date(next.value.startedAt).toDateString() === new Date(x.endedAt).toDateString() ? "" : `${day(next.value.startedAt)} `}${F.time(next.value.startedAt)}` : "since it ended, so far" },
  ];
});
const mins = (m: number) => fmt.value.dur(m * 60, true);

const editF = useChange((id: string, b: Record<string, unknown>) => api.put(`/fasts/${id}`, b), FAST_TOPICS, { quiet: true });
const delF = useChange((id: string) => api.del(`/fasts/${id}`), FAST_TOPICS);
const timing = ref(false);
const saveTimes = async (startedAt: string, endedAt: string | null) => { await editF.run(f.value!.id, f.value!.endedAt ? { startedAt, endedAt } : { startedAt }); timing.value = false; };
const win = ref(false);
async function del() {
  const x = f.value!, ended = !!x.endedAt;
  if (!(await confirm(ended ? "Delete this fast?" : "Cancel this fast?", { ok: ended ? "Delete" : "Cancel fast", no: "Keep", danger: true }))) return;
  // the skip first: deleted before it, the schedule could log the same fast again in between
  await skipIfAuto(s.value.fastSchedule, x);
  await delF.run(x.id);
  toast(ended ? "Fast deleted" : "Fast cancelled");
  router.replace("/fasting");
}
const feeling = ref(false);
const felt = computed(() => !!f.value && (f.value.hunger != null || f.value.energy != null || !!f.value.note));
const menu = computed(() => [{ label: "Edit times", icon: "edit", run: () => (timing.value = true) }, { label: "Change window", icon: "clock", run: () => (win.value = true) },
  { label: f.value?.endedAt ? "Delete" : "Cancel fast", icon: "trash", danger: true, sep: true, run: del }]);
await loaded(fasts);
</script>

<template>
  <div v-if="f" class="page">
    <button class="back" @click="goBack(router, '/fasting')"><Icon name="left" :size="16" /><span>Back</span></button>
    <div class="ph"><div><h1>{{ name }}</h1><DotLine class="sub" :parts="span" /></div>
      <div class="acts"><Menu :items="menu" label="Fast options" /></div></div>

    <!-- running: the same timer as the Fasting page, with End fast as the one primary button -->
    <div v-if="!f.endedAt" class="card fp-now">
      <FastTimer :fast="f" :now="now" />
      <button class="btn lg" :disabled="ending" @click="end">End fast</button>
    </div>
    <div v-else class="grid g4 n4">
      <div v-for="t in tiles" :key="t.key" class="card stat"><div class="lbl"><span class="bi"><Icon :name="t.icon" :size="15" /></span>{{ t.label }}</div>
        <div class="val" :class="t.tone">{{ t.value }}<small v-if="t.unit">{{ t.unit }}</small></div><div class="sub">{{ t.sub }}</div></div>
    </div>

    <div class="sh"><h2>Phases</h2></div>
    <div class="card"><FastPhases :fast="f" :now="now" :hr="hr" full /></div>

    <template v-if="f.endedAt">
      <div class="sh"><h2>How you felt</h2><button class="lnk" @click="feeling = true">{{ felt ? "Edit" : "Add" }}</button></div>
      <div v-if="felt" class="grid g4 n2">
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="gauge" :size="15" /></span>Hunger</div><FeelScale :value="f.hunger ?? null" /><div class="sub">when it ended</div></div>
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="bolt" :size="15" /></span>Energy</div><FeelScale :value="f.energy ?? null" /><div class="sub">when it ended</div></div>
      </div>
      <div v-if="f.note" class="card spt fp-note"><span class="bi"><Icon name="note" :size="15" /></span><p>{{ f.note }}</p></div>
      <button v-if="!felt" class="card empty fp-add" @click="feeling = true"><Icon name="smile" :size="28" /><b>How did you feel?</b>Rate your hunger and energy and add a note, so you can see which windows suit you.</button>
    </template>

    <SessionHeart v-if="hr.length && toMs > fromMs" class="spt" :from="fromMs" :to="toMs" :samples="hr" during="during the fast" />
    <template v-if="nights.length">
      <div class="sh"><h2>Nights during the fast</h2></div>
      <div class="card flush"><div class="list">
        <div v-for="n in nights" :key="n.date" class="li click" @click="router.push(`/stats?tab=sleep&day=${n.date}`)">
          <span class="bi sg"><Icon name="moon" :size="18" /></span>
          <div class="grow fp-l"><div class="t">{{ fmt.date(n.date, { weekday: "short", day: "numeric", month: "short" }) }}</div>
            <DotLine class="s" :parts="n.sleep ? [`${mins(n.sleep.asleepMin)} asleep`, `${fmt.time(n.sleep.startAt)} - ${fmt.time(n.sleep.endAt)}`] : ['No sleep record']" /></div>
          <div v-if="n.restingHr != null" class="fp-v"><b class="num">{{ Math.round(n.restingHr) }}</b><small>resting bpm</small></div>
          <div v-if="n.hrv != null" class="fp-v"><b class="num">{{ Math.round(n.hrv) }}</b><small>HRV ms</small></div>
        </div></div></div>
    </template>
    <div v-if="health.isSuccess.value && !hr.length && !nights.length" class="card empty spt"><Icon name="heart" :size="34" /><b>No heart data for this fast</b>
      {{ f.endedAt ? "Nothing came from your band or watch during it. Wear one through your next fast to see your heart rate and the nights you slept here." : "Nothing from your band or watch yet. Your heart rate and the nights you sleep show here as they come in." }}</div>

    <FastFeelSheet v-if="feeling" :fast="f" @close="feeling = false" />
    <FastTimesSheet v-if="timing" :start="f.startedAt" :end="f.endedAt" :save="saveTimes" @close="timing = false" />
    <FastWindowSheet v-if="win" :fast="f" @close="win = false" />
  </div>
  <div v-else-if="!single.isFetching.value" class="page"><div class="empty">This fast is gone. It may have been deleted.<br /><button class="btn tonal spt" @click="router.replace('/fasting')">All fasts</button></div></div>
</template>

<style scoped>
.fp-l { min-width: 0; }
.fp-now { display: flex; flex-direction: column; align-items: center; gap: var(--hg); }
.fp-note { display: flex; gap: var(--hg); align-items: flex-start; }
.fp-note p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.fp-add { width: 100%; font: inherit; color: inherit; cursor: pointer; }
.fp-v { display: flex; flex-direction: column; align-items: flex-end; white-space: nowrap; }
.fp-v small { font-size: var(--fs-sm); color: var(--tx2); }
</style>
