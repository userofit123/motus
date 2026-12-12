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
      <div class="fps-l"><span class="t">{{ r.phase.name }}</span><b class="num">{{ r.reached ? `Reached in ${r.reached} of ${st.count} ${st.count === 1 ? "fast" : "fasts"}` : "Not reached in any fast" }}</b></div>
      <span class="fps-bar"><span :style="{ width: `${st.count ? (r.reached / st.count) * 100 : 0}%` }" /></span>
      <div class="fps-l"><small>{{ r.phase.fromH ? `Starts ${r.phase.fromH} h into a fast` : "Starts when the fast starts" }}</small><small v-if="r.reached">Average time in this phase: {{ fmt.dur(r.avgSec, true) }}</small></div>
    </div>
    <button v-if="st.longestKetosis" type="button" class="fps-k" @click="router.push(`/fasting/${st.longestKetosis.id}`)">
      <span class="grow">Longest time in {{ FAST_PHASES[KETOSIS_PHASE]!.name.toLowerCase() }} or deeper<small>{{ fmt.date(st.longestKetosis.endedAt, { day: "numeric", month: "short", year: "numeric" }) }}</small></span>
      <b class="num">{{ fmt.dur(st.longestKetosis.sec, true) }}</b><Icon name="right" :size="14" />
    </button>
    <p class="tiny fps-n">Phase hours are approximate and vary from person to person.</p>
  </div>
</template>

<style scoped>
.fps { display: flex; flex-direction: column; gap: var(--hg); }
.fps .lbl { margin: 0; }
/* each phase: its name and how many fasts reached it, a bar for the share, then when it starts and the average time in it;
   the text wraps between whole phrases on a narrow screen */
.fps-r { display: flex; flex-direction: column; gap: var(--tdy); }
.fps-l { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: var(--hg); }
.fps-l:last-child { flex-direction: column; align-items: flex-start; }
.fps-l small { font-size: var(--fs-xs); color: var(--tx2); }
.fps-l b { font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
.fps-r.none .t { color: var(--tx2); }
.fps-bar { height: 8px; border-radius: 4px; background: var(--s2); overflow: hidden; }
.fps-bar > span { display: block; height: 100%; background: var(--acc); border-radius: 4px; }
.fps-k { display: flex; align-items: center; gap: var(--hg); padding: var(--hg) 0 0; border: 0; border-top: 1px solid var(--ol); background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.fps-k .grow { display: flex; flex-direction: column; }
.fps-k small { font-size: var(--fs-xs); color: var(--tx2); }
.fps-k b { font-weight: 600; font-variant-numeric: tabular-nums; }
.fps-n { margin: 0; }
</style>
