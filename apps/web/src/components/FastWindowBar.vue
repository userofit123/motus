<script setup lang="ts">
// A fasting window drawn as a day (M-312): a bar split into the hours without food and the hours to eat, then one row
// for each with its clock times when a schedule sets them ("Fast 22:00 - 14:00 · 16 h"), or only the hours without one.
// On the Fasting page's "Your setup" and in Settings → Fasting's schedule.
import { computed } from "vue";
import { fastWindowRange } from "@motus/shared";
import { useFmt } from "../core/format";

const p = defineProps<{ targetH: number; start?: string | null }>();
const fmt = useFmt();
const eatH = computed(() => Math.max(0, 24 - p.targetH));
const range = computed(() => (p.start ? fastWindowRange({ start: p.start, targetH: p.targetH }, (hm) => fmt.value.time(new Date(`2000-01-01T${hm}`).toISOString())) : null));
const rows = computed(() => [
  { key: "fast", label: "Fast", times: range.value?.fast, h: p.targetH },
  // a fast of a day or longer leaves no eating window in the day
  ...(eatH.value ? [{ key: "eat", label: "Eat", times: range.value?.eat, h: eatH.value }] : []),
]);
</script>

<template>
  <div class="fwb">
    <div class="fwb-bar" aria-hidden="true"><span class="fast" :style="{ flex: targetH }" /><span v-if="eatH" class="eat" :style="{ flex: eatH }" /></div>
    <div v-for="r in rows" :key="r.key" class="fwb-r" :class="r.key">
      <span class="sw" aria-hidden="true" /><span class="fwb-l">{{ r.label }}</span>
      <span class="grow num">{{ r.times }}</span><b class="num">{{ fmt.num(r.h, 1) }} h</b>
    </div>
  </div>
</template>

<style scoped>
.fwb { display: flex; flex-direction: column; gap: var(--tdy); }
.fwb-bar { display: flex; gap: 3px; height: 8px; margin-bottom: var(--tdy); }
.fwb-bar span { border-radius: var(--pill); min-width: 6px; }
.fast .sw, .fwb-bar .fast { background: linear-gradient(90deg, var(--acc), var(--acc2)); }
.eat .sw, .fwb-bar .eat { background: var(--s2); box-shadow: inset 0 0 0 1px var(--ol); }
.fwb-r { display: flex; align-items: center; gap: var(--hg); min-height: 24px; }
.sw { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.fwb-l { width: 40px; color: var(--tx2); }
.fwb-r b { font-weight: 600; white-space: nowrap; }
</style>
