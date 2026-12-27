<script setup lang="ts">
// The record badge of a set (or, without `set`, of all an exercise's sets): touching it says each record in full.
import { computed, ref } from "vue";
import type { WorkoutExercise, WorkoutSet } from "@motus/shared";
import { prBadge, recordName } from "../core/format";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";
import RecordList from "./RecordList.vue";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ e: WorkoutExercise; set?: WorkoutSet }>();
const sets = computed(() => (props.set ? [props.set] : props.e.sets.filter((s) => s.pr?.length)));
const kinds = computed(() => sets.value.flatMap((s) => s.pr ?? []));
const says = computed(() => `${kinds.value.length === 1 ? "Record" : `${kinds.value.length} records`}: ${kinds.value.map((k) => recordName(k, props.e.exercise?.tracking)).join(", ")}. Show details`);
const title = computed(() => kinds.value.length === 1 ? "New personal record" : `${kinds.value.length} new personal records`);
const open = ref(false);
</script>

<template>
  <button v-bind="$attrs" type="button" class="pr prb" aria-haspopup="dialog" :aria-label="says" @click.stop="open = true" @keydown.enter.stop @keydown.space.stop>{{ prBadge(kinds, e.exercise?.tracking) }}</button>
  <Sheet v-if="open" :title="`${title}: ${e.exercise?.name ?? ''}`" @close="open = false">
    <template #head>
      <div class="prh grow"><span class="bi sg"><Icon name="trophy" :size="18" /></span>
        <div class="grow"><b>{{ title }}</b><div class="prh-ex">{{ e.exercise?.name }}</div></div></div>
    </template>
    <p class="prh-why">A personal record (PR) means you beat your best so far on this exercise.</p>
    <RecordList :e="e" :sets="sets" explain />
  </Sheet>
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
/* the sheet's head starts at the same left edge as the cards under it (a phone's sheet pads its head 6px more) */
.prh { display: flex; align-items: center; gap: var(--hg); min-width: 0; margin-inline-start: calc(var(--shx) - var(--cpx) - 6px); }
.prh .bi { background: var(--acc); color: var(--on); }
.prh-ex { font-size: var(--fs-sm); color: var(--tx2); margin-top: 2px; overflow-wrap: anywhere; }
.prh-why { margin: 0 0 var(--spg); font-size: var(--fs-sm); line-height: 1.45; color: var(--tx2); }
</style>
