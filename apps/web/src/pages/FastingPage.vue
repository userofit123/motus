<script setup lang="ts">
// Fasting (optional feature "fasting", M-301): the fast running now as a ring filling toward its length, with the time
// so far in the hole and End fast as the one primary button; with none running, Start fast in the window set up in
// Settings → Fasting (now or earlier; one fast's window is changed from its ⋮ once it runs).
// Under it this week's fasts and hours, and every past fast with a ring full when it reached its length (as goals do).
// Round 2: where you are with no fast running (fasting in a scheduled window, or eating, and how long is left), the
// schedule and skipping a day in ⋮, the last 7 days as dots with the days in a row, the last 4 weeks' trends, and body
// weight since the first fast when weight is logged.
// Round 3: Settings → Fasting holds the window, schedule, reminders and goals, opened from the header's Settings
// button; a first-time person (no fasts, no schedule) gets a short card saying what the page is for and how to begin.
// Round 4: no window picker here (one place to set it: Settings); a "Your setup" card sums up what is set there, and
// hunger and energy show as a word over a scale with the 4 weeks' lowest and highest (FeelScale).
// A fast is nutrition, not training: it shows here and in fasting goals, never in workouts, activities or their scores.
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { FEEL_WORDS, nextFastWindow, fastPlanName, fastSeconds, fastReached, fastStatus, fastWeek, fastStreak, fastTrends, scheduledStarts, fromKg, type Fast } from "@motus/shared";
import { useFasts, useSettings, useMe, useBody, useGoals, loaded, useChange } from "../api/queries";
import { api } from "../api/client";
import { confirm } from "../core/ask";
import { toast } from "../core/toast";
import { useFmt } from "../core/format";
import Icon from "../components/Icon.vue";
import Ring from "../components/Ring.vue";
import DotLine from "../components/DotLine.vue";
import Menu from "../components/Menu.vue";
import DatePicker from "../components/DatePicker.vue";
import TimePicker from "../components/TimePicker.vue";
import FastTimesSheet from "../components/FastTimesSheet.vue";
import FastScheduleSheet from "../components/FastScheduleSheet.vue";
import FastWindowSheet from "../components/FastWindowSheet.vue";
import FeelScale from "../components/FeelScale.vue";
import BarChart from "../components/BarChart.vue";
import LineChart from "../components/LineChart.vue";
import LearnButton from "../components/learn/LearnButton.vue";
import { localYmd } from "../core/format";
import { FAST_TOPICS, fastWhen, fastDaysText, useFastActions, useFastClock, setSkip, skipIfAuto } from "../core/fasting";

const router = useRouter();
const s = useSettings(), me = useMe();
const fmt = useFmt();
const fasts = useFasts();
const { end, busy: ending } = useFastActions();
// switched off in Settings → Features: the page is gone, as every optional feature's is
watch(() => !!me.data.value && !s.value.features.fasting, (off) => { if (off) router.replace("/"); }, { immediate: true });

const list = computed(() => (fasts.data.value ?? []) as Fast[]);
const running = computed(() => list.value.find((f) => !f.endedAt) ?? null);
const past = computed(() => list.value.filter((f) => f.endedAt));

// the clock ticks once a second while a fast runs, and while a schedule or an eating window counts down
const sched = computed(() => s.value.fastSchedule);
const now = useFastClock(() => !!running.value || sched.value.on || (!!past.value[0] && Date.now() - Date.parse(past.value[0].endedAt!) < 86400000));
// with no fast running: fasting in a scheduled window, or eating, with the time left
const status = computed(() => fastStatus(sched.value, list.value, now.value));
const stPct = computed(() => (status.value ? Math.min(1, (now.value - status.value.from) / (status.value.until - status.value.from)) : 0));
const stLeft = computed(() => (status.value ? fmt.value.dur(Math.max(0, Math.round((status.value.until - now.value) / 1000)), true) : ""));

const sofar = computed(() => (running.value ? fastSeconds(running.value, now.value) : 0));
const pct = computed(() => (running.value ? sofar.value / (running.value.targetH * 3600) : 0));
const reached = computed(() => !!running.value && fastReached(running.value, now.value));
const endsAt = computed(() => (running.value ? new Date(new Date(running.value.startedAt).getTime() + running.value.targetH * 3600000).toISOString() : ""));
// "14:05" today, "Tue 14:05" on another day
const when = (iso: string) => fastWhen(fmt.value, new Date(iso).getTime());
// a past fast's times: "1:19 - 18:19", or "from Fri 10:19 - 7:19" when it began on another day than it ended
const span = (f: Fast) => {
  const a = new Date(f.startedAt), b = new Date(f.endedAt!), t = fmt.value.time;
  return a.toDateString() === b.toDateString() ? `${t(f.startedAt)} - ${t(f.endedAt!)}` : `from ${fmt.value.date(a, { weekday: "short" })} ${t(f.startedAt)} - ${t(f.endedAt!)}`;
};
const hms = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

// the window a new fast starts in: the schedule's, the one chosen in Settings → Fasting, or the last one used
const last = computed(() => list.value[0]);
const nw = computed(() => nextFastWindow(sched.value, s.value.fastWindow, last.value));
// someone new here (no fasts, no schedule): what the page is for and how to begin
const isNew = computed(() => !list.value.length && !sched.value.on);
// started a while ago (after dinner, before opening the app): the time it began
const earlier = ref(false);
const pad = (n: number) => String(n).padStart(2, "0");
const ago = new Date(Date.now() - 2 * 3600000);
const startDay = ref(localYmd(ago)), startTime = ref(`${pad(ago.getHours())}:${pad(ago.getMinutes())}`);
const today = computed(() => localYmd(new Date(now.value)));
const startErr = ref("");
watch([earlier, startDay, startTime], () => (startErr.value = ""));

const startF = useChange((b: Record<string, unknown>) => api.post("/fasts", b), FAST_TOPICS, { quiet: true });
const editF = useChange((id: string, b: Record<string, unknown>) => api.put(`/fasts/${id}`, b), FAST_TOPICS, { quiet: true });
const delF = useChange((id: string) => api.del(`/fasts/${id}`), FAST_TOPICS);
async function start() {
  startErr.value = "";
  let startedAt: string | undefined;
  if (earlier.value) {
    const d = new Date(`${startDay.value}T${startTime.value}`);
    if (Number.isNaN(d.getTime())) { startErr.value = "Pick a day and a time"; return; }
    if (d.getTime() > Date.now() + 60000) { startErr.value = "The start can't be in the future"; return; }
    startedAt = d.toISOString();
  } else if (status.value?.kind === "fast") startedAt = new Date(status.value.from).toISOString(); // inside a scheduled window: from its start
  try { await startF.run({ plan: nw.value.plan, targetH: nw.value.targetH, startedAt }); } catch (e) { startErr.value = e instanceof Error ? e.message : String(e); }
}
// Edit times: the sheet for one fast (running: its start only)
const timesFor = ref<Fast | null>(null);
const saveTimes = async (startedAt: string, endedAt: string | null) => {
  const id = timesFor.value!.id;
  await editF.run(id, timesFor.value!.endedAt ? { startedAt, endedAt } : { startedAt });
  timesFor.value = null;
};
const menuFor = (f: Fast) => [{ label: "Edit times", icon: "edit", run: () => (timesFor.value = f) }, { label: f.endedAt ? "Delete" : "Cancel fast", icon: "trash", danger: true, sep: true, run: () => del(f) }];
async function del(f: Fast) {
  if (!(await confirm(f.endedAt ? "Delete this fast?" : "Cancel this fast?", { ok: f.endedAt ? "Delete" : "Cancel fast", no: "Keep", danger: true }))) return;
  // the skip first: deleted before it, the schedule could log the same fast again in between
  await skipIfAuto(sched.value, f);
  await delF.run(f.id);
  toast(f.endedAt ? "Fast deleted" : "Fast cancelled");
}
// skipping the scheduled fast under way (none logged yet) or the next one; the schedule itself is set in Settings →
// Fasting, or from the first-time card
const scheduling = ref(false);
const nextSched = computed(() => {
  if (!sched.value.on) return null;
  const H = sched.value.targetH * 3600000, cur = status.value?.kind === "fast" ? status.value.from : null;
  return scheduledStarts(sched.value, cur ?? now.value + 1, now.value + 8 * 86400000).find((x) => !running.value || x.at > Date.parse(running.value.startedAt) + H) ?? null;
});
const pageMenu = computed(() => [...(nextSched.value ? [{ label: nextSched.value.skipped ? `Don't skip the fast at ${when(new Date(nextSched.value.at).toISOString())}` : `Skip the fast at ${when(new Date(nextSched.value.at).toISOString())}`, icon: "skip",
    run: () => setSkip(sched.value, nextSched.value!.day, !nextSched.value!.skipped).then(() => toast(nextSched.value?.skipped ? "Fast skipped" : "Skip undone")) }] : [])]);
// the running fast's own page: its heart rate so far, live
const runMenu = computed(() => (running.value ? [{ label: "Heart rate and details", icon: "heart", run: () => router.push(`/fasting/${running.value!.id}`) },
  { label: "Change window", icon: "clock", run: () => (winFor.value = running.value) }, ...menuFor(running.value)] : []));
const winFor = ref<Fast | null>(null);
// Your setup: what Settings → Fasting holds, in short. The window says where it comes from when nobody chose it there.
const goals = useGoals();
const fastGoals = computed(() => (goals.data.value ?? []).filter((g) => g.scope === "fasting"));
const setup = computed(() => {
  const c = sched.value, w = nw.value, F = fmt.value, g0 = fastGoals.value[0];
  return [
    { icon: "clock", label: "Window", value: `${fastPlanName(w.plan, w.targetH)}${w.from === "last" ? " · last used" : w.from === "default" ? " · not chosen" : ""}` },
    { icon: "calendar", label: "Schedule", value: c.on ? `${F.time(new Date(`2000-01-01T${c.start}`).toISOString())} · ${fastDaysText(F, c.days, s.value.firstDay)}` : "Off" },
    ...(c.on ? [{ icon: "play", label: "Starts and ends", value: c.auto ? "By itself" : "When you tap" }] : []),
    { icon: "bell", label: "Reminders", value: s.value.notifications.fasting ? "On" : "Off" },
    { icon: "target", label: fastGoals.value.length > 1 ? "Goals" : "Goal", value: g0 ? `${g0.title}${fastGoals.value.length > 1 ? ` · ${fastGoals.value.length - 1} more` : ""}` : "None" },
  ];
});

// this week, Monday or Sunday first as the person counts weeks
const weekStart = computed(() => { const d = new Date(now.value); d.setHours(0, 0, 0, 0); const fd = s.value.firstDay; d.setDate(d.getDate() - ((d.getDay() - fd + 7) % 7)); return d.getTime(); });
const thisWeek = computed(() => past.value.filter((f) => new Date(f.endedAt!).getTime() >= weekStart.value));
const weekHours = computed(() => thisWeek.value.reduce((t, f) => t + fastSeconds(f), 0));
const weekReached = computed(() => thisWeek.value.filter((f) => fastReached(f)).length);
const longest = computed(() => past.value.reduce<Fast | null>((b, f) => (!b || fastSeconds(f) > fastSeconds(b) ? f : b), null));
// the last 7 days and the days in a row that reached their length
const week = computed(() => fastWeek(past.value, now.value, sched.value));
// every fast, running ones too: a scheduled fast under way keeps the run going (fastStreak)
const streak = computed(() => fastStreak(list.value, now.value, sched.value));
// the last 4 weeks
const trends = computed(() => fastTrends(list.value, now.value));
// "Average of 3 fasts · lowest Low, highest High"
const rated = (n: number, lo: number | null, hi: number | null) => `Average of ${n} fast${n === 1 ? "" : "s"}${n > 1 && lo !== hi ? ` · lowest ${FEEL_WORDS[lo! - 1]}, highest ${FEEL_WORDS[hi! - 1]}` : ""}`;
const trendBars = computed(() => trends.value.perDay.map((d) => ({ label: String(d.date.getDate()), value: Math.round(d.h * 10) / 10, tip: `${fmt.value.date(d.date, { weekday: "short", day: "numeric", month: "short" })} · ${fmt.value.num(d.h, 1)} h` })));
// body weight since the oldest fast the list holds (the newest 100; the heading names its day), the entry before it as
// where it started, shown once there are two
const bodyQ = useBody("weight");
const firstStart = computed(() => (list.value.length ? Math.min(...list.value.map((f) => Date.parse(f.startedAt))) : null));
const weights = computed(() => {
  const all = ((bodyQ.data.value ?? []) as { value: number; measuredAt: string }[]).map((b) => ({ t: Date.parse(b.measuredAt), kg: Number(b.value) })).sort((a, b) => a.t - b.t);
  if (firstStart.value == null) return [];
  const before = all.filter((b) => b.t < firstStart.value!).pop();
  return [...(before ? [before] : []), ...all.filter((b) => b.t >= firstStart.value!)];
});
const weightPts = computed(() => weights.value.map((b) => ({ x: b.t, y: fromKg(b.kg, s.value.units.weight) })));
// "82.4 kg · -2.1 kg since 3 Dec": the latest weight and the change from where it started
const weightLine = computed(() => {
  const w = weights.value, a = w[0], z = w[w.length - 1];
  if (!a || !z || w.length < 2) return "";
  const d = z.kg - a.kg, F = fmt.value;
  return `${F.wu_(z.kg)} · ${d > 0 ? "+" : d < 0 ? "-" : ""}${F.wu_(Math.abs(d))} since ${F.date(new Date(a.t), { day: "numeric", month: "short" })}`;
});
const more = ref(false);
const shown = computed(() => (more.value ? past.value : past.value.slice(0, 20)));
await loaded(fasts);
</script>

<template>
  <div class="page">
    <div class="ph"><div><h1>Fasting</h1><div class="sub">{{ running ? `${fastPlanName(running.plan, running.targetH)} fast running` : `${thisWeek.length} fast${thisWeek.length === 1 ? "" : "s"} this week` }}</div></div>
      <div class="acts"><button class="btn o keep" @click="router.push('/settings/fasting')"><Icon name="settings" :size="16" />Settings</button><Menu v-if="pageMenu.length" :items="pageMenu" label="Fasting options" /></div></div>

    <div v-if="isNew" class="card fa-new">
      <div class="lbl"><span class="bi"><Icon name="clock" :size="15" /></span>How fasting works</div>
      <p class="fa-p">A fast is time without food. 16:8 means 16 hours without food, then 8 hours to eat.</p>
      <p class="fa-p">Fast at the same time most days? Set a schedule to see how long is left to fast or eat.</p>
      <div class="fa-acts"><button class="btn o" @click="scheduling = true">Set a schedule</button></div>
    </div>

    <div v-if="running" class="card fa-now">
      <div class="fa-top"><div class="lbl grow"><span class="bi"><Icon name="clock" :size="15" /></span>{{ fastPlanName(running.plan, running.targetH) }} fast</div><LearnButton topic="fasting" /><Menu :items="runMenu" label="Fast options" /></div>
      <span class="fa-ring" role="img" :aria-label="`${fmt.dur(sofar, true)} of ${running.targetH} hours`">
        <Ring aria-hidden="true" :pct="pct" :size="200" :stroke="12" />
        <span class="fa-in" aria-hidden="true"><b class="num">{{ hms(sofar) }}</b><small>{{ reached ? "Length reached" : `${Math.floor(pct * 100)}% of ${running.targetH} h` }}</small></span>
      </span>
      <DotLine class="fa-when" :parts="[`Started ${when(running.startedAt)}`, reached ? `Reached ${when(endsAt)}` : `Ends ${when(endsAt)}`]" />
      <button class="btn lg" :disabled="ending" @click="end">End fast</button>
    </div>

    <div v-if="!running && status" class="card fa-st">
      <Ring :pct="stPct" :size="56" :stroke="6" />
      <div class="grow fa-l"><div class="lbl">{{ status.kind === "fast" ? "Fasting" : "Eating window" }}</div><div class="fa-big num">{{ stLeft }}<small>left</small></div>
        <DotLine class="tiny" :parts="status.kind === 'fast' ? [`Scheduled ${when(new Date(status.from).toISOString())} - ${when(new Date(status.until).toISOString())}`] : status.scheduled ? [`Next fast at ${when(new Date(status.until).toISOString())}`] : [`Closes ${when(new Date(status.until).toISOString())}`, `A ${fmt.num(last?.targetH ?? 16, 1)} h fast leaves ${fmt.num(24 - (last?.targetH ?? 16), 1)} h to eat`]" /></div>
    </div>

    <div v-if="!running" class="card">
      <div class="fa-lh"><div class="lbl grow"><span class="bi"><Icon name="clock" :size="15" /></span>{{ fastPlanName(nw.plan, nw.targetH) }} fast</div><LearnButton topic="fasting" /></div>
      <div class="fld"><label>Started</label><div class="seg"><button :class="{ on: !earlier }" @click="earlier = false">{{ status?.kind === "fast" ? `At ${when(new Date(status.from).toISOString())}` : "Now" }}</button><button :class="{ on: earlier }" @click="earlier = true">Earlier</button></div>
        <div v-if="earlier" class="frow fa-at"><DatePicker v-model="startDay" title="Day" :max="today" /><TimePicker v-model="startTime" title="Start" /></div></div>
      <p v-if="startErr" class="err" role="alert">{{ startErr }}</p>
      <button class="btn lg block" :disabled="startF.busy.value" @click="start">Start fast</button>
    </div>

    <template v-if="!isNew">
      <div class="sh"><h2>Your setup</h2><button class="lnk" @click="router.push('/settings/fasting')">Edit</button></div>
      <div class="card"><div class="fa-set">
        <div v-for="x in setup" :key="x.label" class="fa-si"><span class="bi"><Icon :name="x.icon" :size="15" /></span><div class="fa-l"><div class="tiny">{{ x.label }}</div><div class="t">{{ x.value }}</div></div></div>
      </div></div>
    </template>

    <div v-if="past.length" class="grid g4 n3 spt">
      <div class="card stat"><div class="lbl"><span class="bi"><Icon name="calendar" :size="15" /></span>This week</div><div class="val">{{ thisWeek.length }}<small>fast{{ thisWeek.length === 1 ? "" : "s" }}</small></div><div class="sub">{{ weekReached }} reached their length</div></div>
      <div class="card stat"><div class="lbl"><span class="bi"><Icon name="clock" :size="15" /></span>Hours fasted</div><div class="val">{{ fmt.num(weekHours / 3600, 1) }}<small>h</small></div><div class="sub">This week</div></div>
      <div v-if="longest" class="card stat"><div class="lbl"><span class="bi"><Icon name="arrowUp" :size="15" /></span>Longest fast</div><div class="val">{{ fmt.num(fastSeconds(longest) / 3600, 1) }}<small>h</small></div><div class="sub">{{ fmt.date(longest.endedAt, { day: "numeric", month: "short", year: "numeric" }) }}</div></div>
    </div>

    <div v-if="past.length" class="card spt">
      <div class="lbl"><span class="bi"><Icon name="calendar" :size="15" /></span>Last 7 days</div>
      <div class="fa-week">
        <div v-for="d in week" :key="d.day" class="fa-d" :class="d.state"><span class="dot" :title="d.state === 'reached' ? 'Reached its length' : d.state === 'short' ? 'Ended early' : 'No fast'"><Icon v-if="d.state === 'reached'" name="check" :size="14" /></span>
          <small>{{ fmt.date(d.date, { weekday: "narrow" }) }}</small></div>
      </div>
      <!-- the run in words under the dots: a whole sentence doesn't fit the header row at 360px -->
      <div class="tiny fa-sk"><b class="num">{{ streak }}</b>{{ sched.on ? ` scheduled fast${streak === 1 ? "" : "s"} in a row you reached` : ` ${streak === 1 ? "day" : "days"} in a row you reached your fast` }}</div>
    </div>

    <template v-if="trends.count">
      <div class="sh"><h2>Last 4 weeks</h2></div>
      <div class="card"><div class="lbl"><span class="bi"><Icon name="stats" :size="15" /></span>Hours fasted each day</div><BarChart :bars="trendBars" :height="150" :fmt="(v) => `${fmt.num(v, 1)} h`" /></div>
      <div class="grid g4 n4 spt">
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="clock" :size="15" /></span>Average fast</div><div class="val">{{ fmt.num(trends.avgH ?? 0, 1) }}<small>h</small></div><div class="sub">{{ trends.count }} fast{{ trends.count === 1 ? "" : "s" }}</div></div>
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="check" :size="15" /></span>Reached</div><div class="val">{{ Math.round((trends.reached / trends.count) * 100) }}<small>%</small></div><div class="sub">{{ trends.reached }} of {{ trends.count }} reached their length</div></div>
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="gauge" :size="15" /></span>Hunger</div><FeelScale :value="trends.hunger" :lo="trends.hungerLo" :hi="trends.hungerHi" /><div class="sub">{{ trends.hunger == null ? "Rate it when you end a fast" : rated(trends.hungerN, trends.hungerLo, trends.hungerHi) }}</div></div>
        <div class="card stat"><div class="lbl"><span class="bi"><Icon name="bolt" :size="15" /></span>Energy</div><FeelScale :value="trends.energy" :lo="trends.energyLo" :hi="trends.energyHi" /><div class="sub">{{ trends.energy == null ? "Rate it when you end a fast" : rated(trends.energyN, trends.energyLo, trends.energyHi) }}</div></div>
      </div>
    </template>

    <template v-if="weightLine">
      <div class="sh"><h2>Weight since {{ fmt.date(new Date(firstStart!), { day: "numeric", month: "short", year: "numeric" }) }}</h2></div>
      <div class="card"><div class="lbl"><span class="bi"><Icon name="scale" :size="15" /></span>{{ weightLine }}</div>
        <LineChart :points="weightPts" :height="160" :fmt="(v) => fmt.num(v, 1)" :xfmt="(x) => fmt.date(new Date(x), { day: 'numeric', month: 'short' })" /></div>
    </template>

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
    <div v-else-if="!running && !isNew" class="card empty spt"><Icon name="clock" :size="34" /><b>No fasts yet</b>Start your first fast above. Each one you finish shows here with how long it lasted.</div>
    <FastScheduleSheet v-if="scheduling" @close="scheduling = false" />
    <FastWindowSheet v-if="winFor" :fast="winFor" @close="winFor = null" />
    <FastTimesSheet v-if="timesFor" :start="timesFor.startedAt" :end="timesFor.endedAt" :save="saveTimes" @close="timesFor = null" />
  </div>
</template>

<style scoped>
.fa-now { display: flex; flex-direction: column; align-items: center; gap: var(--hg); }
.fa-top { display: flex; align-items: center; align-self: stretch; }
/* the learn cap isn't the header's last item here: keep its 36px target clear of the ⋮ button's */
.fa-top :deep(.learn) { margin-right: 0; }
/* the start card's header: what fast it starts, the learn cap at its right */
.fa-lh { display: flex; align-items: center; margin-bottom: var(--hg); }
/* Your setup: label over value, two columns from a phone up, icons as the stat tiles' */
.fa-set { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: var(--hg); }
.fa-si { display: flex; align-items: center; gap: var(--hg); min-width: 0; }
.fa-si .bi { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; background: var(--s2); color: var(--acc); flex: none; }
.fa-si .t { overflow-wrap: anywhere; }
.fa-ring { position: relative; display: grid; }
.fa-in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--tdy); }
.fa-in b { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.5px; }
.fa-in small { font-size: var(--fs-sm); color: var(--tx2); }
.fa-when { color: var(--tx2); }
.fa-at { margin-top: var(--hg); }
.fa-l { min-width: 0; }
.fa-nw { white-space: nowrap; }
.fa-st { display: flex; align-items: center; gap: var(--hg); margin-bottom: var(--spg); }
.fa-big { font-size: var(--fs-val); font-weight: 650; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }
.fa-big small { font-size: var(--fs-sm); font-weight: 500; color: var(--tx2); margin-left: var(--tdy); letter-spacing: 0; }
.fa-sk { margin-top: var(--hg); text-align: center; }
.fa-sk b { color: var(--tx); }
.fa-week { display: grid; grid-template-columns: repeat(7, 1fr); gap: var(--tdy); margin-top: var(--hg); }
.fa-d { display: flex; flex-direction: column; align-items: center; gap: var(--tdy); }
.fa-d small { font-size: var(--fs-xs); color: var(--tx2); }
.fa-d .dot { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--s2); color: var(--accc); }
.fa-d.reached .dot { background: var(--acc); }
.fa-d.short .dot { background: transparent; box-shadow: inset 0 0 0 2px var(--acc); }
.fa-new { margin-bottom: var(--spg); }
.fa-p { margin: var(--hg) 0 0; color: var(--tx2); }
.fa-acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--hg); margin-top: var(--hg); }
</style>
