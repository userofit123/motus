<script setup lang="ts">
// The record badge of a set (or, without `set`, of all an exercise's sets): touching it says each record in full.
import { computed, ref } from "vue";
import type { WorkoutExercise, WorkoutSet } from "@motus/shared";
import { prBadge, recordName } from "../core/format";
import Sheet from "./Sheet.vue";
import RecordList from "./RecordList.vue";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ e: WorkoutExercise; set?: WorkoutSet }>();
const sets = computed(() => (props.set ? [props.set] : props.e.sets.filter((s) => s.pr?.length)));
const kinds = computed(() => sets.value.flatMap((s) => s.pr ?? []));
const says = computed(() => `${kinds.value.length === 1 ? "Record" : `${kinds.value.length} records`}: ${kinds.value.map((k) => recordName(k, props.e.exercise?.tracking)).join(", ")}. Show details`);
const open = ref(false);
</script>

<template>
  <button v-bind="$attrs" type="button" class="pr prb" aria-haspopup="dialog" :aria-label="says" @click.stop="open = true" @keydown.enter.stop @keydown.space.stop>{{ prBadge(kinds, e.exercise?.tracking) }}</button>
  <Sheet v-if="open" :title="e.exercise?.name" @close="open = false"><RecordList :e="e" :sets="sets" /></Sheet>
</template>

<style scoped>
/* a button that sits exactly as the plain badge did; its touch area (larger than the badge) is invisible and takes no room */
.prb { position: relative; flex: none; border: 0; font-family: inherit; line-height: inherit; vertical-align: middle; cursor: pointer; transition: transform .12s ease-out; }
.prb::after { content: ""; position: absolute; inset: -9px -10px -17px; }
/* under a box: stop at that box and at the row's bottom edge, so a tap on either field stays the field's */
.prb.v3pr::after { inset: -2px -10px -5px; }
/* in "Last time": stay off the text that copies it (beside the badge, or above it on a phone) */
.prev .prb::after { inset-inline-start: -4px; bottom: -9px; }
:global(html.phone .sets .prev .prb::after) { top: -2px; }
.prb:active { transform: scale(.96); }
</style>
