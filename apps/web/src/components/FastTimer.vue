<script setup lang="ts">
// The running fast's timer (M-312), the same on the Fasting page and on the fast's own page: the ring fills toward the
// fast's length with the time left in its hole (once reached, the time past it), and under it, as three stats in a row,
// when it started, when it ends (or ended its length) and the time so far. The parent ticks `now` (useFastClock).
// small: the Home card's version (M-313), a smaller ring with the three stats as rows beside it, and the slot (its End
// fast button) under them, so Home reads the fast the same way as the Fasting page in less room.
import { computed } from "vue";
import { fastProgress, type Fast } from "@motus/shared";
import { useFmt } from "../core/format";
import { fastWhen } from "../core/fasting";
import Ring from "./Ring.vue";

const p = defineProps<{ fast: Fast; now: number; small?: boolean }>();
const fmt = useFmt();
const g = computed(() => fastProgress(p.fast, p.now));
const hms = (sec: number) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
const len = computed(() => `${fmt.value.num(p.fast.targetH, 1)} h`);
const label = computed(() => (g.value.reached ? `Fasted ${fmt.value.dur(g.value.sofar, true)}, ${fmt.value.dur(g.value.over, true)} past ${len.value}` : `${fmt.value.dur(g.value.left, true)} left of ${len.value}, ends ${fastWhen(fmt.value, g.value.endsAt, p.now)}`));
</script>

<template>
  <div class="ft" :class="{ 'ft-sm': small }">
    <span class="ft-ring" role="img" :aria-label="label">
      <Ring aria-hidden="true" :pct="Math.min(1, g.pct)" :size="small ? 116 : 200" :stroke="small ? 9 : 12" />
      <span class="ft-in" aria-hidden="true">
        <small>{{ g.reached ? "Length reached" : "Time left" }}</small>
        <b class="num" :class="{ long: (g.reached ? g.over : g.left) >= 36000 }">{{ g.reached ? `+${hms(g.over)}` : hms(g.left) }}</b>
        <small>{{ Math.floor(g.pct * 100) }}% of {{ len }}</small>
      </span>
    </span>
    <div class="ft-side">
      <div class="ft-row" aria-hidden="true">
        <div><small>Started</small><b class="num">{{ fastWhen(fmt, g.startedAt, now) }}</b></div>
        <div><small>{{ g.reached ? "Reached" : "Ends" }}</small><b class="num">{{ fastWhen(fmt, g.endsAt, now) }}</b></div>
        <div><small>So far</small><b class="num">{{ fmt.dur(g.sofar, true) }}</b></div>
      </div>
      <slot />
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
.ft-row b { font-weight: 600; font-variant-numeric: tabular-nums; text-wrap: balance; }
/* the full size has no side column: its row sits straight under the ring */
.ft:not(.ft-sm) .ft-side { display: contents; }
/* small: the ring on the left, the stats as label-left value-right rows beside it with a thin line between, then the slot */
.ft.ft-sm { flex-direction: row; align-items: center; }
.ft.ft-sm .ft-in b { font-size: 21px; letter-spacing: -.3px; }
.ft.ft-sm .ft-in { padding-inline: 12px; box-sizing: border-box; }
.ft.ft-sm .ft-in b.long { font-size: 17px; }
.ft.ft-sm .ft-in small { font-size: 10px; white-space: nowrap; }
.ft-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--hg); align-items: flex-start; }
.ft.ft-sm .ft-row { display: flex; flex-direction: column; max-width: none; }
.ft.ft-sm .ft-row > div { flex-direction: row; justify-content: space-between; align-items: baseline; gap: 8px; padding: calc(var(--tdy) / 2) 0; text-align: start; }
.ft.ft-sm .ft-row > div + div { border-left: 0; border-top: 1px solid var(--ol); }
.ft.ft-sm .ft-row small { font-size: var(--fs-sm); }
.ft.ft-sm .ft-row b { text-align: end; }
</style>
