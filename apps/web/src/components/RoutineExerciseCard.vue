<script setup lang="ts">
// One exercise of a routine, read-only: its planned sets and the editor's sections (rests, timer between reps, progression,
// note), the body on the left (Routines list card rule). The routine page lists these, and so does the running workout's
// Routine popup, so both show the same plan.
import { computed } from "vue";
import { progressionOf, progressionDefaultsOf, oneSideOf, progresses, sideRounds } from "@motus/shared";
import { useSettings } from "../api/queries";
import { mediaUrl } from "../api/client";
import { progParts } from "../core/progression";
import { restSummary } from "../core/plannedRest";
import { isPhone } from "../core/device";
import { useFmt, setSummary } from "../core/format";
import { noteSheet, reminderSheet, exerciseSheet } from "../core/ui";
import Icon from "./Icon.vue";
import MuscleFig from "./MuscleFig.vue";
import DotLine from "./DotLine.vue";
import Menu from "./Menu.vue";
import NoteItem from "./NoteItem.vue";
import PlanSets from "./PlanSets.vue";

// notes: the exercise's notes that show every time (pinned)
const props = defineProps<{ e: any; routineId: string; routineName: string; notes: any[]; workoutId?: string | null }>();
const fmt = useFmt();
const st = useSettings();
// under its name: the editor's header line (superset, then setSummary: "3 sets of 8 · 60 kg"), its parts as separate
// items so the row's gap spaces the dots
const subLine = computed(() => [props.e.superset ? `Superset ${props.e.superset}` : "",
  ...setSummary(props.e.sets, props.e.exercise?.tracking ?? "weight_reps", fmt.value, !!st.value.features.unilateral).split(" · ")].filter(Boolean));
// a left and right round (either order, see sideRounds in shared): no rest between its two sets
const hasSideRounds = computed(() => !!st.value.features.unilateral && sideRounds(props.e.sets).some(Boolean));
// a rest row only where its summary has something to say (any rest planned, per set type too)
const rest = computed(() => restSummary(props.e, fmt.value.clock, st.value.workout, hasSideRounds.value));
// the Progression row: none where it is off, the numbers are fixed, or the exercise has nothing to move
const prog = computed(() => {
  const t = props.e.exercise?.tracking ?? "weight_reps";
  if (props.e.fixed || !progresses(t)) return null;
  const p = progressionOf(props.e.progression, progressionDefaultsOf(st.value), { incrementKg: props.e.exercise?.incrementKg, oneSide: oneSideOf(props.e.sets, props.e.exercise) });
  if (p.mode === "off") return null;
  return progParts(p, props.e.progression, fmt.value.wu_, { assisted: t === "assisted" }).map((x) => ({ text: x.text, cls: x.dim ? "dim" : undefined }));
});
// a figure only where there are muscles to show; without one the card keeps its plain column (Routines list rule)
const hasMuscles = computed(() => !!(props.e.exercise?.primaryMuscles?.length || props.e.exercise?.secondaryMuscles?.length));
// notes and reminders for this exercise of the routine (they show under it during the workout)
const items = computed(() => [
  { label: "Add a note", hint: "Shown with this exercise in your workouts", icon: "note", run: () => (noteSheet.value = { targets: [{ type: "routine_exercise", id: props.e.id, label: `${props.e.exercise.name} in ${props.routineName}` }, { type: "exercise", id: props.e.exerciseId, label: `${props.e.exercise.name}, every time` }], workoutId: props.workoutId ?? null }) },
  { label: "Remind me next time", hint: "Pops up when you reach this exercise", icon: "bell", run: () => (reminderSheet.value = { targetType: "exercise", targetId: props.e.exerciseId, label: props.e.exercise.name, scopeRoutineId: props.routineId, routineName: props.routineName, workoutId: props.workoutId ?? null }) },
]);
</script>

<template>
  <div class="card pex" :class="{ wbody: hasMuscles, sup: e.superset }">
    <!-- the small figure on phone so it doesn't make the header row 112px tall -->
    <MuscleFig :sm="isPhone" :muscles="e.exercise?.primaryMuscles" :helpers="e.exercise?.secondaryMuscles" />
    <div class="grow pexb">
      <div class="li click pexh" @click="exerciseSheet = e.exerciseId">
        <div class="thumb sm"><img v-if="e.exercise?.images?.[0]" :src="mediaUrl(e.exercise.images[0])" alt="" loading="lazy" /><Icon v-else name="dumbbell" :size="18" /></div>
        <div class="grow" style="min-width:0"><div class="t">{{ e.exercise?.name }}</div>
          <DotLine class="tiny" :parts="subLine" />
          <span v-if="e.fixed" class="exchips"><span class="mchip">Fixed numbers</span></span></div>
        <span @click.stop><Menu :items="items" label="Exercise options" /></span>
      </div>
      <PlanSets :ex="e" />
      <!-- the editor's sections in its order (rests, timer between reps, progression, note), read-only: the same headers,
           the values as plain tiles that open nothing -->
      <div v-if="rest.length" class="sect">
        <div class="sect-h"><span class="si"><Icon name="timer" :size="16" /></span><span class="grow"><b>Rest after each set</b><DotLine class="tiny pgl" :parts="rest" /></span></div>
      </div>
      <div v-if="e.repRestS" class="sect">
        <div class="sect-h"><span class="si"><Icon name="clock" :size="16" /></span><span class="grow"><b>Timer between reps</b><span class="tiny">Every {{ e.repRestS }}s</span></span></div>
      </div>
      <div v-if="prog" class="sect">
        <div class="sect-h"><span class="si"><Icon name="arrowUp" :size="16" /></span><span class="grow"><b>Progression</b><DotLine class="tiny pgl" :parts="prog" /></span></div>
      </div>
      <!-- its note and the notes that show every time; no menu here: notes are edited on the routine's Notes tab -->
      <div v-if="e.note || notes.length" class="sect">
        <div class="sect-h"><span class="si"><Icon name="note" :size="16" /></span><span class="grow"><b>Note</b><span v-if="e.note" class="tiny ntx">{{ e.note }}</span></span></div>
        <div v-if="notes.length" class="nlist"><NoteItem v-for="n in notes" :key="n.id" :note="n" /></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pex.sup { border-inline-start: 3px solid var(--acc); }
/* the figure sits level with the exercise's name instead of centring in a tall card (only here; the Routines list keeps its own) */
.pex > .rbody { align-self: flex-start; }
.pexb { min-width: 0; display: flex; flex-direction: column; gap: var(--lpy); }
/* a small inset so the tap tint is the same rounded patch on desktop and phone */
.pexh { border-bottom: 0; padding: var(--tdy); margin: calc(-1 * var(--tdy)); min-height: 0; border-radius: var(--r-sm); }
.pexh .t { font-weight: 600; }
/* the column's gap already sits above a section's line, so its margin is the editor's less that gap: --cpy-1 on both sides of the line at every density */
.pexb > .sect { margin-top: calc(var(--cpy) - 1px - var(--lpy)); }
.ntx { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; }
</style>

<style>
/* phone: the figure and the exercise's header share the first row; the set grid and notes take the card's full width below,
   so the columns never get squeezed beside the figure (the small one here) */
html.phone .pex.wbody { flex-wrap: wrap; row-gap: var(--lpy); }
html.phone .pex.wbody > .pexb { display: contents; }
html.phone .pex.wbody > .pexb > .pexh { flex: 1 1 0; min-width: 0; align-self: center; }
html.phone .pex.wbody > .pexb > :not(.pexh) { flex: 1 1 100%; min-width: 0; }
</style>
