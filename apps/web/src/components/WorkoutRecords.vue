<script setup lang="ts">
// A workout's records, listed per exercise (the running workout's Summary, Finish and the finished workout). Nothing
// when there are none: the Records tile already says so.
import { computed } from "vue";
import type { WorkoutExercise } from "@motus/shared";
import RecordList from "./RecordList.vue";

const props = defineProps<{ exercises: WorkoutExercise[] }>();
const list = computed(() => props.exercises.map((e) => ({ e, sets: e.sets.filter((s) => s.pr?.length) })).filter((x) => x.sets.length));
</script>

<template>
  <div v-if="list.length">
    <div class="lbl hgap">Records</div>
    <div class="stack">
      <div v-for="x in list" :key="x.e.id" class="card">
        <div class="ex">{{ x.e.exercise?.name }}</div>
        <RecordList :e="x.e" :sets="x.sets" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.ex { font-weight: 600; margin-bottom: var(--tdy); }
</style>
