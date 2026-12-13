<script setup lang="ts">
// The running workout's routine, read-only, in a popup over the workout: each exercise's planned sets, rests, rep range
// and Progression, as its page shows them, so checking the plan doesn't mean minimising the workout (M-314).
// focus: the routine exercise to scroll to (opened from that exercise's menu); null opens at the top.
import { computed, nextTick, ref, watch } from "vue";
import { routineTime } from "@motus/shared";
import { useRoutine, useRoutines, useNotes } from "../api/queries";
import Sheet from "../components/Sheet.vue";
import DotLine from "../components/DotLine.vue";
import RoutineExerciseCard from "../components/RoutineExerciseCard.vue";
import { ApiError } from "../api/client";
import { useWorkout } from "./useWorkout";

const props = defineProps<{ routineId: string; focus?: string | null }>();
defineEmits<{ close: [] }>();
const W = useWorkout();
const r = useRoutine(computed(() => props.routineId));
const routine = computed<any>(() => r.data.value);
const summaries = useRoutines();
const sum = computed(() => summaries.data.value?.find((x) => x.id === props.routineId));
const notes = useNotes("routine", computed(() => props.routineId));
// the notes that show every time, under each exercise as on the routine's page
const shown = (eid: string) => (notes.data.value ?? []).filter((n: any) => n.pinned && n.targetType === "routine_exercise" && n.targetId === eid);
// opened from one exercise: that exercise's card at the top, once the routine is in
const list = ref<HTMLElement | null>(null);
// (only the first time: a live update while reading must not move the list)
let placed = false;
watch(routine, async (x) => {
  if (!x || !props.focus || placed) return;
  placed = true;
  await nextTick();
  list.value?.querySelector(`[data-re="${props.focus}"]`)?.scrollIntoView({ block: "start" });
}, { immediate: true });
</script>

<template>
  <Sheet :title="routine?.name ?? 'Routine'" size="wide" @close="$emit('close')">
    <div v-if="routine" ref="list" class="rsh">
      <DotLine class="tiny" :parts="[`${routine.exercises.length} ${routine.exercises.length === 1 ? 'exercise' : 'exercises'}`, routineTime(sum?.estimateS ?? 0, sum?.usual)]" />
      <p v-if="routine.description" class="muted rsh-desc">{{ routine.description }}</p>
      <RoutineExerciseCard v-for="e in routine.exercises" :key="e.id" :data-re="e.id" :e="e" :routine-id="routineId" :routine-name="routine.name" :notes="shown(e.id)" :workout-id="W.state.w?.id" />
    </div>
    <div v-else-if="r.isError.value && r.error.value instanceof ApiError && r.error.value.status === 404" class="empty"><b>Routine not found</b>It may have been deleted since this workout started.</div>
    <div v-else-if="r.isError.value" class="empty"><b>Couldn't load the routine</b>{{ (r.error.value as Error | null)?.message }}<br /><button class="btn tonal" @click="r.refetch()">Try again</button></div>
    <div v-else class="empty">Loading…</div>
  </Sheet>
</template>

<style scoped>
/* the cards as the routine's page lists them: a block gap between each */
.rsh { display: flex; flex-direction: column; gap: var(--spg); min-width: 0; }
.rsh-desc { margin: 0; white-space: pre-wrap; }
</style>
