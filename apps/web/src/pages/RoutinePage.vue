<script setup lang="ts">
// One routine: what's in it, its notes and reminders, its schedule, and every time it was done.
import { goBack } from "../core/leave";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { restDefaultsOf, usesWeight, usesReps, routineTime, muscleName, musclesWorked, weekMuscleSets, scheduleSummary } from "@motus/shared";
import { useRoutine, useRoutines, useNotes, useReminders, useSchedules, useSettings, usePrograms, loaded } from "../api/queries";
import { api } from "../api/client";
import { useFmt, ago, localYmd } from "../core/format";
import { noteSheet, scheduleSheet } from "../core/ui";
import Icon from "../components/Icon.vue";
import DotLine from "../components/DotLine.vue";
import Menu from "../components/Menu.vue";
import NoteItem from "../components/NoteItem.vue";
import ReminderItem from "../components/ReminderItem.vue";
import LineChart from "../components/LineChart.vue";
import RoutineExerciseCard from "../components/RoutineExerciseCard.vue";
import BodyMap from "../components/BodyMap.vue";
import HeartRate from "../components/HeartRate.vue";
import RoutineCheckCard from "../components/RoutineCheckCard.vue";
import { sessionOf } from "../core/routineCheck";
import { routineCheck, hasLifting, goalOf, DEFAULT_GOAL } from "@motus/shared";
import { useRoutineMenu } from "../core/routineMenu";
import { removeItem } from "../components/home/planActions";
import { useNoteMenu } from "../core/noteMenu";

const route = useRoute(), router = useRouter();
const id = computed(() => String(route.params.id));
const r = useRoutine(id);
const summaries = useRoutines();
const sum = computed(() => summaries.data.value?.find((x) => x.id === id.value));
const notes = useNotes("routine", id);
const rems = useReminders(computed(() => ({ status: "pending" })));
const schedules = useSchedules();
const fmt = useFmt();
const st = useSettings();
const history = useQuery({ queryKey: computed(() => ["workouts", "routine", id.value]), queryFn: () => api.get(`/routines/${id.value}/workouts`) });
const tab = ref("plan");
const routine = computed<any>(() => r.data.value);
const myRems = computed(() => (rems.data.value ?? []).filter((m: any) => (m.targetType === "routine" && m.targetId === id.value) || (m.targetType === "exercise" && routine.value?.exercises.some((e: any) => e.exerciseId === m.targetId) && (!m.scopeRoutineId || m.scopeRoutineId === id.value))));
// only what is still planned: a one-off day that has passed (or a plan that ended) is just the last time it was done
const mySchedules = computed(() => { const today = localYmd(new Date()); return (schedules.data.value ?? []).filter((s: any) => s.routineId === id.value && (s.rule === "once" ? s.startDate.slice(0, 10) >= today : !s.endDate || s.endDate.slice(0, 10) >= today)); });
// the figure's sets (its tips) counted as the Routine check counts them: warm-ups and cardio left out, so the two agree
const muscles = computed(() => weekMuscleSets([sessionOf(routine.value)]));
const worked = computed(() => musclesWorked((routine.value?.exercises ?? []).map((e: any) => ({ primary: e.exercise?.primaryMuscles ?? [], secondary: e.exercise?.secondaryMuscles ?? [] }))));
// the notes that show every time (as in the workout and its preview): the routine's at the top, each exercise's under it
const shown = (type: string, tid: string) => (notes.data.value ?? []).filter((n: any) => n.pinned && n.targetType === type && n.targetId === tid);
// the same wording as the schedule popup's summary, without when it started
const schedLine = (s: any) => { const t = scheduleSummary(s, fmt.value.day, fmt.value.s.firstDay, false); return t.charAt(0).toUpperCase() + t.slice(1); };
// removing one of its plans works as everywhere else (planActions): a repeating one asks first, a one-off one has Undo
const schedRemove = (s: any) => removeItem({ scheduleId: s.id, name: routine.value.name, repeats: s.rule !== "once" });
// the band's heart rate in the sessions it saw (History tab): average and highest over them, the average per session over
// time (a point's tip gives it and opens that workout), and each session row's average
const hrSessions = computed(() => (routine.value?.hr?.sessions ?? []).filter((x: any) => x.avgHr).map((x: any) => ({ x: new Date(x.date).getTime(), y: Math.round(x.avgHr), id: x.workoutId })));
const hrOf = computed(() => new Map<string, number>((routine.value?.hr?.sessions ?? []).filter((x: any) => x.avgHr).map((x: any) => [x.workoutId, Math.round(x.avgHr)])));
// the Routine check (feature): only this routine's own workout (reps, sets per muscle, order, rest), in a program or not; a week's
// checks are a program's, on its own page (M-287)
// its targets follow the goal of the program it is in: the running one first, else the most recent (partOf's order);
// in none, muscle size (DEFAULT_GOAL), and the popup says which
const goalFrom = computed(() => partOf.value[0] ?? null);
const goalNote = computed(() => {
  const x = goalFrom.value;
  // with Programs off the page can't see which programs it is in, so it says why it uses muscle size
  if (!programsOn.value) return `Programs are off in Settings → Features, so this routine has no program goal and is checked against the targets for ${goalOf(DEFAULT_GOAL).lower}.`;
  if (!x) return `This routine isn't in any program, so it has no goal of its own and is checked against the targets for ${goalOf(DEFAULT_GOAL).lower}.`;
  if (partOf.value.length === 1) return `This routine is in the program ${x.name}, and that program's goal sets the targets.`;
  return `This routine is in ${partOf.value.length} programs; the targets follow the goal of ${x.name}, ${x.active && !x.state.finished ? "the one running now" : "the one made most recently"}.`;
});
const check = computed(() => (st.value.features.routineCheck && routine.value ? routineCheck(sessionOf(routine.value, st.value.workout), goalFrom.value?.goal ?? DEFAULT_GOAL) : null));
// a routine with no lifting has nothing to check, so its card stays hidden; one with lifting but nothing to score says why
const lifts = computed(() => !!st.value.features.routineCheck && !!routine.value && hasLifting(sessionOf(routine.value)));
// the programs it is in (Programs feature), any week of them, each opening its page: running ones first, finished last
const programsOn = computed(() => !!st.value.features.programs);
const programs = usePrograms(programsOn);
const rank = (x: { active: boolean; state: { finished?: boolean } }) => (x.state.finished ? 2 : x.active ? 0 : 1);
const partOf = computed(() => (programsOn.value ? (programs.data.value ?? []) : [])
  .filter((x) => x.weeks.some((w) => w.days.includes(id.value))).sort((a, b) => rank(a) - rank(b)));
// its line as the Programs tab's cards say it: how far along and paused when it is, or all its weeks done
const partLine = (x: (typeof partOf.value)[number]) => (x.state.finished ? `All ${x.weeks.length} weeks done`
  : `${x.state.done} of ${x.state.total} workouts done${x.active ? "" : " · paused"}`);
const noteMenu = useNoteMenu();
// a note on one of the routine's exercises says which; notes on the routine itself need no label
const noteWhere = (n: any) => (n.targetType === "routine_exercise" ? routine.value?.exercises.find((e: any) => e.id === n.targetId)?.exercise?.name ?? null : null);
const menuFor = useRoutineMenu();
const menu = computed(() => menuFor({ id: id.value, name: routine.value.name, pinned: !!routine.value.pinned, archived: !!routine.value.archived }, true));
// show the page once its data is in, all at once
// opened from a program's page, Back names that program (as the routine editor's Back does); otherwise Routines
const fromProgram = /^\/programs\/([^/?#]+)/.exec(String(window.history.state?.back ?? ""))?.[1];
const backLabel = computed(() => (fromProgram ? programs.data.value?.find((x) => x.id === fromProgram)?.name : null) ?? "Routines");
await loaded(r, summaries, notes, rems, schedules, history, programs);
</script>

<template>
  <div v-if="routine" class="page">
    <button class="back" @click="goBack(router, '/routines')"><Icon name="left" :size="16" /><span>{{ backLabel }}</span></button>
    <div class="ph">
      <div><h1>{{ routine.name }}</h1><DotLine class="sub" :parts="[`${routine.exercises.length} ${routine.exercises.length === 1 ? 'exercise' : 'exercises'}`, routineTime(sum?.estimateS ?? 0, sum?.usual), sum?.lastDoneAt ? `last done ${ago(sum.lastDoneAt)}` : 'not done yet']" /></div>
      <div class="acts"><Menu :items="menu" /><button class="btn keep" @click="router.push(`/routines/${id}/start`)"><Icon name="play" :size="16" />Start</button></div>
    </div>
    <p v-if="routine.description" class="muted desc">{{ routine.description }}</p>
    <!-- its reminders and the notes that show every time, reminders first as everywhere they show; not on the Notes tab, which lists the notes -->
    <div v-if="tab !== 'notes' && (shown('routine', id).length || myRems.length)" class="nlist spb">
      <ReminderItem v-for="m in myRems" :key="m.id" :reminder="m" :where="m.targetType === 'exercise' ? m.targetName : null" :routine-name="routine.name" when />
      <NoteItem v-for="n in shown('routine', id)" :key="n.id" :note="n" :menu="noteMenu(n, routine.name)" />
    </div>

    <div class="tabs"><button v-for="[k, l] in [['plan', 'Plan'], ['history', `History · ${sum?.timesDone ?? 0}`], ['notes', `Notes · ${notes.data.value?.length ?? 0}`]]" :key="k" :class="{ on: tab === k }" @click="tab = k as string">{{ l }}</button></div>

    <Transition name="sw" mode="out-in">
    <div v-if="tab === 'plan'">
    <!-- above both columns, so the first card stays level with the side column's top -->
    <div class="grid" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start">
      <div class="pexlist">
        <div v-if="!routine.exercises.length" class="card"><div class="empty"><b>No exercises yet</b><button class="btn tonal" @click="router.push(`/routines/${id}/edit`)">Add exercises</button></div></div>
        <!-- each exercise with its planned sets, as in the editor but read-only -->
        <RoutineExerciseCard v-for="e in routine.exercises" :key="e.id" :e="e" :routine-id="id" :routine-name="routine.name" :notes="shown('routine_exercise', e.id)" />
      </div>
      <div class="stack">
        <div class="card"><BodyMap :values="muscles" :highlight="worked.primary" :secondary="worked.secondary" :height="190" legend /><div class="chips" style="margin-top:8px;justify-content:center"><span v-for="m in [...worked.primary, ...worked.secondary]" :key="m" class="mchip">{{ muscleName(m) }}</span></div></div>
        <div class="card">
          <div class="ch"><span class="t grow">Planned</span><button class="qb acc" style="padding:4px 6px" @click="scheduleSheet = { routineId: id }"><Icon name="plus" :size="16" /></button></div>
          <div v-if="!mySchedules.length" class="tiny">Nothing planned. Add days to see it in Up next and the calendar, with a reminder.</div>
          <div v-for="s in mySchedules" :key="s.id" class="li" style="min-height:0;padding:calc(var(--lpy) - 2px) 0"><Icon name="calendar" :size="16" class="muted" /><span class="grow">{{ schedLine(s) }}</span>
            <Menu :items="[{ label: 'Edit', icon: 'edit', run: () => (scheduleSheet = s) }, schedRemove(s)]" /></div>
        </div>
        <!-- the programs it is in, as the Program page lists its recent workouts; nothing when it is in none -->
        <div v-if="partOf.length" class="card">
          <div class="ch"><span class="t">{{ partOf.length === 1 ? 'Part of a program' : 'Part of ' + partOf.length + ' programs' }}</span></div>
          <div class="list"><div v-for="x in partOf" :key="x.id" class="li click" @click="router.push(`/programs/${x.id}`)">
            <div class="grow"><div class="t">{{ x.name }}</div><div class="s">{{ partLine(x) }}</div></div><Icon name="right" class="muted" /></div></div>
        </div>
      </div>
    </div>
    <!-- below both columns: its rows say what to change in full, which the side column is too narrow for -->
    <RoutineCheckCard v-if="check || lifts" class="spt" :check="check" title="Check of this routine" :source="`Scores one workout of this routine against the targets for ${goalOf(goalFrom?.goal ?? DEFAULT_GOAL).lower}`" :goal-note="goalNote" />
    </div>

    <div v-else-if="tab === 'history'">
      <div v-if="(history.data.value?.length ?? 0) > 1" class="grid g2 spb">
        <div class="card"><div class="lbl hgap">Duration (min)</div><LineChart :points="history.data.value.map((w: any) => ({ x: new Date(w.startedAt).getTime(), y: Math.round(w.durationS / 60), id: w.id }))" :height="160" @pick="(wid) => router.push(`/workouts/${wid}`)" /></div>
        <div class="card"><div class="lbl hgap">Volume ({{ fmt.wu }})</div><LineChart :points="history.data.value.map((w: any) => ({ x: new Date(w.startedAt).getTime(), y: fmt.fromKg(w.volumeKg), id: w.id }))" :height="160" :fmt="(v) => fmt.num(v, 0)" @pick="(wid) => router.push(`/workouts/${wid}`)" /></div>
      </div>
      <HeartRate v-if="routine.hr" class="spb" :height="160" :avg="routine.hr.avg" :max="routine.hr.max" :sessions="hrSessions" @pick="(wid) => router.push(`/workouts/${wid}`)" />
      <div class="card">
        <div v-if="!history.data.value?.length" class="empty"><b>Not done yet</b>Each time you do this routine, it's listed here.</div>
        <div class="list"><div v-for="w in history.data.value" :key="w.id" class="li click" @click="router.push(`/workouts/${w.id}`)">
          <div class="grow"><div class="t">{{ fmt.date(w.startedAt, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) }}</div><div class="s">{{ fmt.dur(w.durationS, true) }} · {{ fmt.vol(w.volumeKg) }}{{ w.skipped ? ` · ${w.skipped} skipped` : "" }}{{ hrOf.get(w.id) ? ` · ${hrOf.get(w.id)} bpm` : "" }}</div></div><Icon name="right" class="muted" /></div></div>
      </div>
    </div>

    <div v-else class="card">
      <div class="row hgap"><button class="btn tonal s" @click="noteSheet = { targets: [{ type: 'routine', id, label: routine.name }] }"><Icon name="plus" :size="16" />Note</button></div>
      <div v-if="!notes.data.value?.length" class="empty"><b>No notes yet</b>Write how it went, or what to change next time.</div>
      <div v-if="notes.data.value?.length" class="list">
        <NoteItem v-for="n in notes.data.value" :key="n.id" :note="n" flat :where="noteWhere(n)"
          :menu="noteMenu(n, noteWhere(n) ?? routine.name)" />
      </div>
    </div>

    </Transition>
  </div>
  <div v-else-if="r.isError.value" class="page"><div class="card empty"><b>Routine not found</b><button class="btn tonal" @click="router.push('/routines')">Back to routines</button></div></div>
</template>

<style scoped>
@media (max-width: 860px) { .grid[style*="300px"] { grid-template-columns: 1fr !important; } }
.pexlist { display: flex; flex-direction: column; gap: var(--spg); min-width: 0; }
</style>

