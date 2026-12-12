<script setup lang="ts">
// The running fast's timer (M-312), the same on the Fasting page and on the fast's own page: the ring counts down the
// time left (full at the start, empty at the fast's length, M-313) with that time in its hole; once the length is
// reached it is full again in the "reached" green, with the time past it. Under the ring, as three stats in a row, when
// it started, when it ends (or reached its length) and the time so far. The parent ticks `now` (useFastClock).
// small: the Home card's version (M-313), a smaller ring with the `side` slot beside it (the phase) and a bottom row
// of the three stats with the default slot (End fast) on its right.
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
    <div class="ft-top">
      <span class="ft-ring" role="img" :aria-label="label">
        <Ring aria-hidden="true" :pct="g.reached ? 1 : 1 - g.pct" :color="g.reached ? 'var(--pos)' : undefined" :size="small ? 116 : 200" :stroke="small ? 9 : 12" />
        <span class="ft-in" aria-hidden="true">
          <small>{{ g.reached ? "Length reached" : "Time left" }}</small>
          <b class="num" :class="{ long: (g.reached ? g.over : g.left) >= 36000 }">{{ g.reached ? `+${hms(g.over)}` : hms(g.left) }}</b>
          <small>{{ g.reached ? `${Math.floor(g.pct * 100)}% of ${len}` : `${100 - Math.floor(g.pct * 100)}% left of ${len}` }}</small>
        </span>
      </span>
      <div v-if="$slots.side" class="ft-side"><slot name="side" /></div>
    </div>
    <div class="ft-foot">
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
/* the full size is one centred column: the ring, then the row straight under it */
.ft:not(.ft-sm) :is(.ft-top, .ft-foot) { display: contents; }
/* small: the ring with the side slot beside it, then a bottom row under a thin line: the three stats left-aligned, each
   as wide as its value, and the default slot on the right; on a narrow phone the slot drops under the stats, still right */
.ft.ft-sm { align-items: stretch; gap: 0; }
.ft.ft-sm .ft-in b { font-size: 21px; letter-spacing: -.3px; }
.ft.ft-sm .ft-in { padding-inline: 12px; box-sizing: border-box; }
.ft.ft-sm .ft-in b.long { font-size: 17px; }
.ft.ft-sm .ft-in small { font-size: 10px; white-space: nowrap; }
.ft-top { display: flex; align-items: center; gap: var(--hg); }
.ft-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ft-foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tdy) 12px; margin-top: var(--hg); padding-top: var(--hg); border-top: 1px solid var(--ol); }
.ft.ft-sm .ft-row { display: flex; width: auto; max-width: none; }
.ft.ft-sm .ft-row > div { flex: none; align-items: flex-start; text-align: start; padding-inline: 9px; }
.ft.ft-sm .ft-row > div:first-child { padding-inline-start: 0; }
.ft.ft-sm .ft-row b { white-space: nowrap; }
.ft-foot > :not(.ft-row) { margin-inline-start: auto; }
</style>
