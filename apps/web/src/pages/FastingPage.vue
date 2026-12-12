<script setup lang="ts">
// Fasting (optional feature "fasting", M-301): the fast running now as a ring filling toward its length, with the time
// so far in the hole and End fast as the one primary button; with none running, the windows to pick from and Start fast.
// Under it this week's fasts and hours, and every past fast with a ring full when it reached its length (as goals do).
// A fast is nutrition, not training: it shows here and in fasting goals, never in workouts, activities or their scores.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { FAST_PLANS, CUSTOM_FAST, FAST_MIN_H, FAST_MAX_H, DEFAULT_FAST_PLAN, fastPlanName, fastSeconds, fastReached, type Fast } from "@motus/shared";
import { useFasts, useSettings, useMe, loaded, useChange } from "../api/queries";
import { api } from "../api/client";
import { confirm } from "../core/ask";
import { toast, toastError } from "../core/toast";
import { useFmt } from "../core/format";
import Icon from "../components/Icon.vue";
import Ring from "../components/Ring.vue";
import ChoiceTiles from "../components/ChoiceTiles.vue";
import NumStep from "../components/NumStep.vue";
import DotLine from "../components/DotLine.vue";
import Menu from "../components/Menu.vue";
import DatePicker from "../components/DatePicker.vue";
import TimePicker from "../components/TimePicker.vue";
import FastTimesSheet from "../components/FastTimesSheet.vue";
import LearnButton from "../components/learn/LearnButton.vue";
import { localYmd } from "../core/format";

const router = useRouter();
const s = useSettings(), me = useMe();
const fmt = useFmt();
const fasts = useFasts();
// switched off in Settings → Features: the page is gone, as every optional feature's is
watch(() => !!me.data.value && !s.value.features.fasting, (off) => { if (off) router.replace("/"); }, { immediate: true });

const list = computed(() => (fasts.data.value ?? []) as Fast[]);
const running = computed(() => list.value.find((f) => !f.endedAt) ?? null);
const past = computed(() => list.value.filter((f) => f.endedAt));

// the clock ticks once a second while a fast runs
const now = ref(Date.now());
let tick: ReturnType<typeof setInterval> | undefined;
watch(running, (r) => { clearInterval(tick); if (r) tick = setInterval(() => (now.value = Date.now()), 1000); }, { immediate: true });
onBeforeUnmount(() => clearInterval(tick));

const sofar = computed(() => (running.value ? fastSeconds(running.value, now.value) : 0));
const pct = computed(() => (running.value ? sofar.value / (running.value.targetH * 3600) : 0));
const reached = computed(() => !!running.value && fastReached(running.value, now.value));
const endsAt = computed(() => (running.value ? new Date(new Date(running.value.startedAt).getTime() + running.value.targetH * 3600000).toISOString() : ""));
// "14:05" today, "Tue 14:05" on another day
const when = (iso: string) => { const d = new Date(iso), t = new Date(); return d.toDateString() === t.toDateString() ? fmt.value.time(iso) : `${fmt.value.date(iso, { weekday: "short" })} ${fmt.value.time(iso)}`; };
// a past fast's times: "1:19 - 18:19", or "from Fri 10:19 - 7:19" when it began on another day than it ended
const span = (f: Fast) => {
  const a = new Date(f.startedAt), b = new Date(f.endedAt!), t = fmt.value.time;
  return a.toDateString() === b.toDateString() ? `${t(f.startedAt)} - ${t(f.endedAt!)}` : `from ${fmt.value.date(a, { weekday: "short" })} ${t(f.startedAt)} - ${t(f.endedAt!)}`;
};
const hms = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

// the window: the last one used, so the everyday fast is one tap
const last = computed(() => list.value[0]);
const plan = ref<string>(last.value?.plan ?? DEFAULT_FAST_PLAN);
const customH = ref<number>(last.value?.plan === CUSTOM_FAST ? last.value.targetH : 16);
const PLAN_OPTS = [...FAST_PLANS.map((p) => ({ value: p.id, label: p.name, hint: p.hint })), { value: CUSTOM_FAST, label: "Custom", hint: "Hours of your own" }];
// started a while ago (after dinner, before opening the app): the time it began
const earlier = ref(false);
const pad = (n: number) => String(n).padStart(2, "0");
const ago = new Date(Date.now() - 2 * 3600000);
const startDay = ref(localYmd(ago)), startTime = ref(`${pad(ago.getHours())}:${pad(ago.getMinutes())}`);
const today = computed(() => localYmd(new Date(now.value)));
const startErr = ref("");
watch([earlier, startDay, startTime, plan], () => (startErr.value = ""));

const TOPICS = ["fasts", "goals", "home"];
const startF = useChange((b: Record<string, unknown>) => api.post("/fasts", b), TOPICS, { quiet: true });
const editF = useChange((id: string, b: Record<string, unknown>) => api.put(`/fasts/${id}`, b), TOPICS, { quiet: true });
const delF = useChange((id: string) => api.del(`/fasts/${id}`), TOPICS);
async function start() {
  startErr.value = "";
  let startedAt: string | undefined;
  if (earlier.value) {
    const d = new Date(`${startDay.value}T${startTime.value}`);
    if (Number.isNaN(d.getTime())) { startErr.value = "Pick a day and a time"; return; }
    if (d.getTime() > Date.now() + 60000) { startErr.value = "The start can't be in the future"; return; }
    startedAt = d.toISOString();
  }
  try { await startF.run({ plan: plan.value, targetH: customH.value, startedAt }); } catch (e) { startErr.value = e instanceof Error ? e.message : String(e); return; }
  now.value = Date.now();
}
// Edit times: the sheet for one fast (running: its start only)
const timesFor = ref<Fast | null>(null);
const saveTimes = async (startedAt: string, endedAt: string | null) => {
  const id = timesFor.value!.id;
  await editF.run(id, timesFor.value!.endedAt ? { startedAt, endedAt } : { startedAt });
  timesFor.value = null;
};
const menuFor = (f: Fast) => [{ label: "Edit times", icon: "edit", run: () => (timesFor.value = f) }, { label: f.endedAt ? "Delete" : "Cancel fast", icon: "trash", danger: true, sep: true, run: () => del(f) }];
async function end() {
  const r = running.value; if (!r) return;
  if (!reached.value && !(await confirm("End this fast early?", { text: `${fmt.value.dur(sofar.value, true)} of ${r.targetH} h so far. It is kept as it is.`, ok: "End fast" }))) return;
  try { await editF.run(r.id, { endedAt: new Date().toISOString() }); } catch (e) { toastError(e); return; }
  toast(reached.value ? "Fast done" : "Fast ended");
}
async function del(f: Fast) {
  if (!(await confirm(f.endedAt ? "Delete this fast?" : "Cancel this fast?", { ok: f.endedAt ? "Delete" : "Cancel fast", no: "Keep", danger: true }))) return;
  await delF.run(f.id);
  toast(f.endedAt ? "Fast deleted" : "Fast cancelled");
}
// the running fast's own page: its heart rate so far, live
const runMenu = computed(() => (running.value ? [{ label: "Heart rate and details", icon: "heart", run: () => router.push(`/fasting/${running.value!.id}`) }, ...menuFor(running.value)] : []));

// this week, Monday or Sunday first as the person counts weeks
const weekStart = computed(() => { const d = new Date(now.value); d.setHours(0, 0, 0, 0); const fd = s.value.firstDay; d.setDate(d.getDate() - ((d.getDay() - fd + 7) % 7)); return d.getTime(); });
const thisWeek = computed(() => past.value.filter((f) => new Date(f.endedAt!).getTime() >= weekStart.value));
const weekHours = computed(() => thisWeek.value.reduce((t, f) => t + fastSeconds(f), 0));
const weekReached = computed(() => thisWeek.value.filter((f) => fastReached(f)).length);
const longest = computed(() => past.value.reduce<Fast | null>((b, f) => (!b || fastSeconds(f) > fastSeconds(b) ? f : b), null));
const more = ref(false);
const shown = computed(() => (more.value ? past.value : past.value.slice(0, 20)));
await loaded(fasts);
</script>

<template>
  <div class="page">
    <div class="ph"><div><h1>Fasting</h1><div class="sub">{{ running ? `${fastPlanName(running.plan, running.targetH)} fast running` : `${thisWeek.length} fast${thisWeek.length === 1 ? "" : "s"} this week` }}</div></div></div>

    <div v-if="running" class="card fa-now">
      <div class="fa-top"><div class="lbl grow"><span class="bi"><Icon name="clock" :size="15" /></span>{{ fastPlanName(running.plan, running.targetH) }} fast</div><LearnButton topic="fasting" /><Menu :items="runMenu" label="Fast options" /></div>
      <span class="fa-ring" role="img" :aria-label="`${fmt.dur(sofar, true)} of ${running.targetH} hours`">
        <Ring aria-hidden="true" :pct="pct" :size="200" :stroke="12" />
        <span class="fa-in" aria-hidden="true"><b class="num">{{ hms(sofar) }}</b><small>{{ reached ? "Length reached" : `${Math.floor(pct * 100)}% of ${running.targetH} h` }}</small></span>
      </span>
      <DotLine class="fa-when" :parts="[`Started ${when(running.startedAt)}`, reached ? `Reached ${when(endsAt)}` : `Ends ${when(endsAt)}`]" />
      <button class="btn lg" :disabled="editF.busy.value" @click="end">End fast</button>
    </div>

    <div v-else class="card">
      <div class="fld"><div class="flbl fa-lh"><span class="grow">Window</span><LearnButton topic="fasting" /></div><ChoiceTiles v-model="plan" :options="PLAN_OPTS" label="Window" min="max(150px, calc(25% - 8px))" /></div>
      <div v-if="plan === CUSTOM_FAST" class="fld"><label>Hours without food</label><NumStep :value="customH" :min="FAST_MIN_H" :max="FAST_MAX_H" unit="h" label="Hours without food" @set="(v) => (customH = v)" /></div>
      <div class="fld"><label>Started</label><div class="seg"><button :class="{ on: !earlier }" @click="earlier = false">Now</button><button :class="{ on: earlier }" @click="earlier = true">Earlier</button></div>
        <div v-if="earlier" class="frow fa-at"><DatePicker v-model="startDay" title="Day" :max="today" /><TimePicker v-model="startTime" title="Start" /></div></div>
      <p v-if="startErr" class="err" role="alert">{{ startErr }}</p>
      <button class="btn lg block" :disabled="startF.busy.value" @click="start">Start fast</button>
    </div>

    <div v-if="past.length" class="grid g4 n3 spt">
      <div class="card stat"><div class="lbl"><span class="bi"><Icon name="calendar" :size="15" /></span>This week</div><div class="val">{{ thisWeek.length }}<small>fast{{ thisWeek.length === 1 ? "" : "s" }}</small></div><div class="sub">{{ weekReached }} reached their length</div></div>
      <div class="card stat"><div class="lbl"><span class="bi"><Icon name="clock" :size="15" /></span>Hours fasted</div><div class="val">{{ fmt.num(weekHours / 3600, 1) }}<small>h</small></div><div class="sub">This week</div></div>
      <div v-if="longest" class="card stat"><div class="lbl"><span class="bi"><Icon name="arrowUp" :size="15" /></span>Longest fast</div><div class="val">{{ fmt.num(fastSeconds(longest) / 3600, 1) }}<small>h</small></div><div class="sub">{{ fmt.date(longest.endedAt, { day: "numeric", month: "short", year: "numeric" }) }}</div></div>
    </div>

    <template v-if="past.length">
      <div class="sh"><h2>Past fasts</h2></div>
      <div class="card flush"><div class="list">
        <div v-for="f in shown" :key="f.id" class="li click" @click="router.push(`/fasting/${f.id}`)">
          <Ring :pct="fastSeconds(f) / (f.targetH * 3600)" :size="34" :stroke="4" :done="fastReached(f)" />
          <div class="grow fa-l"><div class="t">{{ fastPlanName(f.plan, f.targetH) }} fast</div><DotLine class="s" :parts="[fmt.date(f.endedAt, { weekday: 'short', day: 'numeric', month: 'short' }), span(f)]" /></div>
          <b class="num fa-nw">{{ fmt.dur(fastSeconds(f), true) }}</b>
          <Menu :items="menuFor(f)" label="Fast options" />
        </div></div>
        <div v-if="past.length > 20 && !more" class="center spt"><button class="qb" @click="more = true">Show all {{ past.length }}</button></div></div>
    </template>
    <div v-else-if="!running" class="card empty spt"><Icon name="clock" :size="34" /><b>No fasts yet</b>Pick a window and start your first fast. Each one you finish shows here with how long it lasted.</div>
      <FastTimesSheet v-if="timesFor" :start="timesFor.startedAt" :end="timesFor.endedAt" :save="saveTimes" @close="timesFor = null" />
  </div>
</template>

<style scoped>
.fa-now { display: flex; flex-direction: column; align-items: center; gap: var(--hg); }
.fa-top { display: flex; align-items: center; align-self: stretch; }
/* the learn cap isn't the header's last item here: keep its 36px target clear of the ⋮ button's */
.fa-top :deep(.learn) { margin-right: 0; }
/* the window picker's label as a header row, the learn cap at its right */
.fa-lh { display: flex; align-items: center; }
.fa-ring { position: relative; display: grid; }
.fa-in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; }
.fa-in b { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.5px; }
.fa-in small { font-size: var(--fs-sm); color: var(--tx2); }
.fa-when { color: var(--tx2); }
.fa-at { margin-top: 8px; }
.fa-l { min-width: 0; }
.fa-nw { white-space: nowrap; }
</style>
