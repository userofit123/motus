<script setup lang="ts">
// The phases over many fasts (M-313), for the Fasting page's last 4 weeks and a Stats period: each phase as a row with a
// bar for the share of fasts that reached it, how many did, and the average time spent in it by those that did; under
// them the longest time one fast spent in ketosis or deeper, which opens that fast. st: the period's phases as
// fastTrends and fastPeriod give them, so they count the same fasts as the numbers beside them.
import { useRouter } from "vue-router";
import { FAST_PHASES, KETOSIS_PHASE, type fastPhaseStats } from "@motus/shared";
import { useFmt } from "../core/format";
import Icon from "./Icon.vue";

defineProps<{ st: ReturnType<typeof fastPhaseStats> }>();
const router = useRouter();
const fmt = useFmt();
</script>

<template>
  <div class="card fps">
    <div class="lbl"><span class="bi"><Icon name="flame" :size="15" /></span>Phases reached</div>
    <div v-for="r in st.phases" :key="r.phase.id" class="fps-r" :class="{ none: !r.reached }">
      <div class="fps-t"><span class="t">{{ r.phase.name }}</span><small>from {{ r.phase.fromH }} h</small></div>
      <span class="fps-bar"><span :style="{ width: `${st.count ? (r.reached / st.count) * 100 : 0}%` }" /></span>
      <div class="fps-v"><b class="num">{{ r.reached }} of {{ st.count }}</b><small>{{ r.reached ? `avg ${fmt.dur(r.avgSec, true)} in it` : "not reached" }}</small></div>
    </div>
    <button v-if="st.longestKetosis" type="button" class="fps-k" @click="router.push(`/fasting/${st.longestKetosis.id}`)">
      <span class="grow">Longest in {{ FAST_PHASES[KETOSIS_PHASE]!.name.toLowerCase() }} or deeper<small>{{ fmt.date(st.longestKetosis.endedAt, { day: "numeric", month: "short", year: "numeric" }) }}</small></span>
      <b class="num">{{ fmt.dur(st.longestKetosis.sec, true) }}</b><Icon name="right" :size="14" />
    </button>
    <p class="tiny fps-n">Phase hours are approximate and vary from person to person.</p>
  </div>
</template>

<style scoped>
.fps { display: flex; flex-direction: column; gap: var(--hg); }
.fps .lbl { margin: 0; }
/* name, a bar for the share of fasts, the count and average: fixed text columns so every row's bar starts and ends
   in line; the bar takes what is left */
.fps-r { display: grid; grid-template-columns: 7.5em 1fr 7em; align-items: center; column-gap: var(--hg); }
.fps-t, .fps-v { display: flex; flex-direction: column; min-width: 0; }
.fps-v { align-items: flex-end; white-space: nowrap; }
.fps-t small, .fps-v small { font-size: var(--fs-xs); color: var(--tx2); }
.fps-v b { font-weight: 600; font-variant-numeric: tabular-nums; }
.fps-r.none .t { color: var(--tx2); }
.fps-bar { height: 8px; border-radius: 4px; background: var(--s2); overflow: hidden; }
.fps-bar > span { display: block; height: 100%; background: var(--acc); border-radius: 4px; }
.fps-k { display: flex; align-items: center; gap: var(--hg); padding: var(--hg) 0 0; border: 0; border-top: 1px solid var(--ol); background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.fps-k .grow { display: flex; flex-direction: column; }
.fps-k small { font-size: var(--fs-xs); color: var(--tx2); }
.fps-k b { font-weight: 600; font-variant-numeric: tabular-nums; }
.fps-n { margin: 0; }
</style>
