<script setup lang="ts">
// How hungry or how full of energy (1-5, FEEL_WORDS) as a word at body size over a five-step scale from Very low to
// Very high. An average (lo and hi given): the steps between the lowest and highest rating tinted and a dot at the
// average, which can sit between steps. One fast's rating (value only): the steps up to it filled, as a level. No value:
// "-" over an empty scale. Used by the Fasting page's 4-week trends and a fast's own page.
import { computed } from "vue";
import { FEEL_WORDS } from "@motus/shared";

const p = defineProps<{ value: number | null; lo?: number | null; hi?: number | null }>();
const word = (v: number) => FEEL_WORDS[Math.round(v) - 1];
const avg = computed(() => p.lo != null && p.hi != null);
// the dot sits on the middle of its step: 1 at 10%, 3 at 50%, 5 at 90%
const at = computed(() => (p.value == null ? 0 : ((p.value - 0.5) / FEEL_WORDS.length) * 100));
const label = computed(() => (p.value == null ? "Not rated" : avg.value && p.lo !== p.hi ? `${word(p.value)}, from ${word(p.lo!)} to ${word(p.hi!)}` : word(p.value)));
</script>

<template>
  <div class="fs" role="img" :aria-label="label">
    <div class="fs-w" aria-hidden="true">{{ value == null ? "-" : word(value) }}</div>
    <div class="fs-bar" aria-hidden="true">
      <span v-for="(_, i) in FEEL_WORDS" :key="i" class="fs-s" :class="{ in: avg && i + 1 >= lo! && i + 1 <= hi!, on: !avg && value != null && i + 1 <= Math.round(value) }" />
      <span v-if="avg && value != null" class="fs-dot" :style="{ insetInlineStart: `${at}%` }" />
    </div>
    <div class="fs-ends" aria-hidden="true"><span>{{ FEEL_WORDS[0] }}</span><span>{{ FEEL_WORDS[FEEL_WORDS.length - 1] }}</span></div>
  </div>
</template>

<style scoped>
.fs { display: flex; flex-direction: column; gap: var(--tdy); margin-top: 8px; }
.fs-w { font-size: var(--fs-lg); font-weight: 600; }
.fs-bar { position: relative; display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px; margin-top: var(--tdy); }
.fs-s { height: 8px; border-radius: 4px; background: var(--s2); }
.fs-s.in { background: color-mix(in srgb, var(--acc) 40%, var(--s2)); }
.fs-s.on { background: var(--acc); }
.fs-dot { position: absolute; top: 50%; width: 14px; height: 14px; border-radius: 50%; background: var(--acc); box-shadow: 0 0 0 2px var(--s1); transform: translate(-50%, -50%); }
[dir="rtl"] .fs-dot { transform: translate(50%, -50%); }
.fs-ends { display: flex; justify-content: space-between; font-size: var(--fs-xs); color: var(--tx2); }
</style>
