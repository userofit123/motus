<script setup lang="ts">
// The running fast's timer (M-312), the same on the Fasting page and on the fast's own page: the ring fills toward the
// fast's length with the time left in its hole (once reached, the time past it), and under it, as three stats in a row,
// when it started, when it ends (or ended its length) and the time so far. The parent ticks `now` (useFastClock).
import { computed } from "vue";
import { fastProgress, type Fast } from "@motus/shared";
import { useFmt } from "../core/format";
import { fastWhen } from "../core/fasting";
import Ring from "./Ring.vue";

const p = defineProps<{ fast: Fast; now: number }>();
const fmt = useFmt();
const g = computed(() => fastProgress(p.fast, p.now));
const hms = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
const len = computed(() => `${fmt.value.num(p.fast.targetH, 1)} h`);
const label = computed(() => (g.value.reached ? `Fasted ${fmt.value.dur(g.value.sofar, true)}, ${fmt.value.dur(g.value.over, true)} past ${len.value}` : `${fmt.value.dur(g.value.left, true)} left of ${len.value}, ends ${fastWhen(fmt.value, g.value.endsAt, p.now)}`));
</script>

<template>
  <div class="ft">
    <span class="ft-ring" role="img" :aria-label="label">
      <Ring aria-hidden="true" :pct="Math.min(1, g.pct)" :size="200" :stroke="12" />
      <span class="ft-in" aria-hidden="true">
        <small>{{ g.reached ? "Length reached" : "Time left" }}</small>
        <b class="num">{{ g.reached ? `+${hms(g.over)}` : hms(g.left) }}</b>
        <small>{{ Math.floor(g.pct * 100) }}% of {{ len }}</small>
      </span>
    </span>
    <div class="ft-row" aria-hidden="true">
      <div><small>Started</small><b class="num">{{ fastWhen(fmt, g.startedAt, now) }}</b></div>
      <div><small>{{ g.reached ? "Reached" : "Ends" }}</small><b class="num">{{ fastWhen(fmt, g.endsAt, now) }}</b></div>
      <div><small>So far</small><b class="num">{{ fmt.dur(g.sofar, true) }}</b></div>
    </div>
  </div>
</template>

<style scoped>
.ft { display: flex; flex-direction: column; align-items: center; gap: var(--hg); align-self: stretch; }
.ft-ring { position: relative; display: grid; }
.ft-in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--tdy); }
.ft-in b { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.5px; }
.ft-in small { font-size: var(--fs-sm); color: var(--tx2); }
/* three equal columns, centred under the ring, a thin line between them; kept close to the ring on a wide screen */
.ft-row { display: grid; grid-template-columns: repeat(3, 1fr); width: 100%; max-width: 480px; }
.ft-row > div { display: flex; flex-direction: column; align-items: center; gap: var(--tdy); min-width: 0; text-align: center; }
.ft-row > div + div { border-left: 1px solid var(--ol); }
.ft-row small { font-size: var(--fs-xs); color: var(--tx2); }
.ft-row b { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
