<script setup lang="ts">
// The heart rate in each phase over a Stats period's fasts (M-313), as the server sums it up (useFastPhaseHeart): each
// phase as a row like the Phases reached card's, with a bar from the lowest to the highest reading and a dot at the
// average, all bars on one scale so the phases compare at a glance; the average in bpm and the range beside it. A period
// whose fasts have no band readings says so in one line.
import { computed } from "vue";
import { FAST_PHASES } from "@motus/shared";
import type { PhaseHeart } from "../api/queries";
import Icon from "./Icon.vue";

const p = defineProps<{ hr: { all: PhaseHeart | null; phases: (PhaseHeart & { id: string })[] } }>();
const rows = computed(() => FAST_PHASES.map((phase) => ({ phase, h: p.hr.phases.find((x) => x.id === phase.id) ?? null })));
// the scale: the period's lowest to highest reading, a little room either side so a dot at the end stays whole
const lo = computed(() => (p.hr.all?.min ?? 0) - 3), hi = computed(() => (p.hr.all?.max ?? 1) + 3);
const pos = (v: number) => ((v - lo.value) / (hi.value - lo.value)) * 100;
</script>

<template>
  <div class="card fph-hr">
    <div class="lbl"><span class="bi"><Icon name="heart" :size="15" /></span>Heart rate by phase</div>
    <p v-if="!hr.all" class="tiny fph-hr-n">No heart rate from your band during the fasts in this period.</p>
    <template v-else>
      <div v-for="r in rows" :key="r.phase.id" class="fph-hr-r" :class="{ none: !r.h?.n }">
        <div class="fph-hr-l"><span class="t">{{ r.phase.name }}</span><b v-if="r.h?.n" class="num">Average {{ r.h.avg }} bpm</b><small v-else>No heart rate readings</small></div>
        <span class="fph-hr-bar">
          <template v-if="r.h?.n">
            <span class="rng" :style="{ left: `${pos(r.h.min!)}%`, width: `${pos(r.h.max!) - pos(r.h.min!)}%` }" />
            <span class="avg" :style="{ left: `${pos(r.h.avg!)}%` }" />
          </template>
        </span>
        <div v-if="r.h?.n" class="fph-hr-l"><small>Based on {{ r.h.fasts }} {{ r.h.fasts === 1 ? "fast" : "fasts" }}</small><small class="num">Range {{ r.h.min }}-{{ r.h.max }} bpm</small></div>
      </div>
      <p class="tiny fph-hr-n">The average, and the lowest to highest reading, from your band during {{ hr.all.fasts }} {{ hr.all.fasts === 1 ? "fast" : "fasts" }}.</p>
    </template>
  </div>
</template>

<style scoped>
.fph-hr { display: flex; flex-direction: column; gap: var(--hg); }
.fph-hr .lbl { margin: 0; }
/* the same rows as the Phases reached card, so the two cards line up one above the other */
.fph-hr-r { display: flex; flex-direction: column; gap: var(--tdy); }
.fph-hr-l { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: var(--hg); }
.fph-hr-l:last-child { flex-direction: column; align-items: flex-start; }
.fph-hr-l small { font-size: var(--fs-xs); color: var(--tx2); }
.fph-hr-l b { font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
.fph-hr-r.none .t { color: var(--tx2); }
.fph-hr-bar { position: relative; height: 8px; border-radius: 4px; background: var(--s2); }
.fph-hr-bar .rng { position: absolute; top: 0; bottom: 0; border-radius: 4px; background: color-mix(in srgb, var(--acc) 35%, transparent); }
.fph-hr-bar .avg { position: absolute; top: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; background: var(--acc); box-shadow: 0 0 0 2px var(--s1); }
.fph-hr-n { margin: 0; }
</style>
