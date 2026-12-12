<script setup lang="ts">
// A fast's phases (M-313), the commonly described stages after the last meal (FAST_PHASES in @motus/shared): the phase
// it is in now (an ended fast: the deepest it reached) with the time in it and when the next starts, then the phases as a
// strip of equal steps, each filling as the fast goes through it (the last, which runs on, fills over 24 h). Tapping a
// step says what happens in it. full (the fast's own page): under the strip every phase as a row with its hours, the
// time spent in it (or when it starts) and, with heart data (hr), the average heart rate during it; tapping a row opens
// its line. The hours are approximate, and the card says so. The parent ticks `now` while a fast runs.
import { computed, ref } from "vue";
import { FAST_PHASES, FAST_PHASE_NOTE, fastPhaseNow, fastPhaseTimes, fastSeconds, type Fast } from "@motus/shared";
import { useFmt } from "../core/format";
import { fastWhen } from "../core/fasting";
import DotLine from "./DotLine.vue";

const p = defineProps<{ fast: Fast; now: number; full?: boolean; hr?: [number, number][] }>();
const fmt = useFmt();
const LAST_FILL = 24 * 3600;
const running = computed(() => !p.fast.endedAt);
const at = computed(() => fastPhaseNow(p.fast, p.now));
const times = computed(() => fastPhaseTimes(fastSeconds(p.fast, p.now)));
const start = computed(() => Date.parse(p.fast.startedAt));
const fill = (t: (typeof times.value)[number]) => Math.min(1, t.spent / ((t.to ?? t.from + LAST_FILL) - t.from));
const range = (t: (typeof times.value)[number]) => (t.to == null ? `${t.from / 3600} h on` : `${t.from / 3600}-${t.to / 3600} h`);
// the average heart rate during each phase the fast went through, from the band's samples
const bpm = computed(() => times.value.map((t) => {
  if (!p.hr?.length || !t.spent) return null;
  const a = start.value / 1000 + t.from, b = a + t.spent;
  const in_ = p.hr.filter(([s, v]) => v > 0 && s >= a && s < b);
  return in_.length ? Math.round(in_.reduce((x, [, v]) => x + v, 0) / in_.length) : null;
}));
const head = computed(() => {
  const n = at.value, F = fmt.value;
  if (!running.value) return [`${F.dur(n.inSec, true)} in it before the fast ended`];
  return [`${F.dur(n.inSec, true)} in it`, n.next ? `${n.next.name} from ${fastWhen(F, n.nextAt!, p.now)}` : "The last phase"];
});
// the phase whose line is open: one at a time, tapped again to close
const open = ref<number | null>(null);
const pick = (i: number) => (open.value = open.value === i ? null : i);
</script>

<template>
  <div class="fph">
    <div class="fph-head">
      <small>{{ running ? "Phase now" : "Deepest phase reached" }}</small>
      <b>{{ at.phase.name }}</b>
      <DotLine class="tiny" :parts="head" />
    </div>
    <div class="fph-strip" role="list">
      <button v-for="(t, i) in times" :key="t.phase.id" type="button" role="listitem" class="fph-step" :class="{ cur: i === at.i, on: open === i, ahead: !t.reached }" :aria-expanded="open === i"
        :aria-label="`${t.phase.name}, ${range(t)}${t.reached ? `, ${fmt.dur(t.spent, true)}` : ''}`" @click="pick(i)">
        <span class="fph-bar"><span :style="{ width: `${fill(t) * 100}%` }" /></span>
        <span class="fph-nm">{{ t.phase.name }}</span>
        <small class="num">{{ t.from / 3600 }} h</small>
      </button>
    </div>
    <p v-if="!full && open != null" class="fph-line"><b>{{ FAST_PHASES[open]!.name }}, {{ range(times[open]!) }}.</b> {{ FAST_PHASES[open]!.line }}</p>
    <div v-if="full" class="fph-rows">
      <button v-for="(t, i) in times" :key="t.phase.id" type="button" class="fph-row" :class="{ ahead: !t.reached }" :aria-expanded="open === i" @click="pick(i)">
        <span class="fph-dot" :class="{ cur: i === at.i, done: t.reached && i !== at.i }" />
        <span class="fph-rl"><span class="t">{{ t.phase.name }}</span><small>{{ range(t) }}</small></span>
        <span class="fph-rv">
          <b v-if="t.reached" class="num">{{ fmt.dur(t.spent, true) }}</b>
          <b v-else-if="running" class="num">{{ fastWhen(fmt, start + t.from * 1000, now) }}</b>
          <b v-else>-</b>
          <small>{{ t.reached ? (bpm[i] != null ? `avg ${bpm[i]} bpm` : i === at.i && running ? "so far" : "in this phase") : running ? "starts" : "not reached" }}</small>
        </span>
        <span v-if="open === i" class="fph-exp">{{ t.phase.line }}</span>
      </button>
    </div>
    <p class="tiny fph-note">{{ FAST_PHASE_NOTE }}</p>
  </div>
</template>

<style scoped>
.fph { display: flex; flex-direction: column; gap: var(--hg); align-self: stretch; min-width: 0; }
.fph-head { display: flex; flex-direction: column; align-items: center; gap: var(--tdy); text-align: center; }
.fph-head small { font-size: var(--fs-xs); color: var(--tx2); }
.fph-head b { font-size: var(--fs-lg); font-weight: 650; }
/* equal steps: a 4-hour phase reads as clearly as the open-ended last one at 360px */
.fph-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--tdy); }
.fph-step { display: flex; flex-direction: column; align-items: center; gap: var(--tdy); min-width: 0; padding: var(--tdy) 0; background: none; border: 0; border-radius: var(--r-sm); font: inherit; color: var(--tx2); cursor: pointer; }
.fph-step.on { background: var(--s2); }
.fph-bar { width: 100%; height: 8px; border-radius: 4px; background: var(--s2); overflow: hidden; }
.fph-step.on .fph-bar { background: var(--ol); }
.fph-bar > span { display: block; height: 100%; background: var(--acc); border-radius: 4px; }
.fph-nm { font-size: var(--fs-xs); line-height: 1.25; text-align: center; overflow-wrap: anywhere; }
.fph-step.cur .fph-nm { color: var(--tx); font-weight: 650; }
.fph-step small { font-size: var(--fs-xs); color: var(--tx2); }
.fph-line { margin: 0; font-size: var(--fs-sm); color: var(--tx2); text-align: center; }
.fph-line b { color: var(--tx); font-weight: 600; }
.fph-note { margin: 0; text-align: center; }
.fph-rows { display: flex; flex-direction: column; border-top: 1px solid var(--ol); }
.fph-row { display: grid; grid-template-columns: auto 1fr auto; align-items: center; column-gap: var(--hg); min-height: var(--lmh); padding: var(--lpy) 0; background: none; border: 0; border-bottom: 1px solid var(--ol); font: inherit; color: inherit; text-align: left; cursor: pointer; }
.fph-row.ahead .t { color: var(--tx2); }
.fph-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--s2); }
.fph-dot.done { background: var(--acc); }
.fph-dot.cur { background: transparent; box-shadow: inset 0 0 0 3px var(--acc); }
.fph-rl, .fph-rv { display: flex; flex-direction: column; min-width: 0; }
.fph-rv { align-items: flex-end; white-space: nowrap; }
.fph-rl small, .fph-rv small { font-size: var(--fs-xs); color: var(--tx2); }
.fph-rv b { font-weight: 600; font-variant-numeric: tabular-nums; }
.fph-exp { grid-column: 2 / -1; margin-top: var(--tdy); font-size: var(--fs-sm); color: var(--tx2); }
</style>
