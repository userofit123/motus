<script setup lang="ts">
// Fasting → Schedule (M-301 round 2, optional feature "fasting"; off until switched on, and fasting works as before
// without it): the window, the time it starts and the days. With it on, Fasting and the Home card always say where you
// are ("Fasting - 5 h left", "Eating - 2 h left"), and Start fast starts from the scheduled time. Auto-start and
// auto-end, off by default since a late snack would make an automatic fast untrue, log each fast by itself from the
// next scheduled start on; one fast can be cancelled or postponed from the Fasting page (M-321).
import { computed, ref } from "vue";
import { SCHEDULE_PLAN_OPTS, SCHEDULE_MAX_H, CUSTOM_FAST, FAST_MIN_H, type FastSchedule } from "@motus/shared";
import { saveSettings, useSettings } from "../api/queries";
import { autoError } from "../core/fasting";
import { useFmt } from "../core/format";
import Sheet from "./Sheet.vue";
import ChoiceTiles from "./ChoiceTiles.vue";
import NumStep from "./NumStep.vue";
import TimePicker from "./TimePicker.vue";

const emit = defineEmits<{ close: [] }>();
const s = useSettings(), fmt = useFmt();
const f = ref<FastSchedule>({ ...s.value.fastSchedule, on: true, days: [...s.value.fastSchedule.days] });
const opts = [...SCHEDULE_PLAN_OPTS.map((p) => ({ value: p.id, label: p.name, hint: p.hint })), { value: CUSTOM_FAST, label: "Custom", hint: "Hours of your own" }];
// the days as the person's week runs, Monday or Sunday first
const days = computed(() => Array.from({ length: 7 }, (_, i) => (i + s.value.firstDay) % 7).map((d) => ({ d, label: fmt.value.date(new Date(2026, 1, 1 + d), { weekday: "short" }) })));
const toggle = (d: number) => (f.value.days = f.value.days.includes(d) ? f.value.days.filter((x) => x !== d) : [...f.value.days, d].sort());
const err = ref("");
async function save(on: boolean) {
  if (on && !f.value.days.length) { err.value = "Pick at least one day"; return; }
  const was = s.value.fastSchedule;
  const preset = SCHEDULE_PLAN_OPTS.find((p) => p.id === f.value.plan);
  // auto takes over from the next scheduled start: switched on now, no window already under way is logged for you
  const since = f.value.auto ? (was.on && was.auto && was.since ? was.since : new Date().toISOString()) : null;
  const targetH = preset ? preset.hours : f.value.targetH;
  // a fast postponed under the old times may no longer fit the new ones: a new start or length puts every fast back on it
  const moved = f.value.start === was.start && targetH === was.targetH ? was.moved : [];
  await saveSettings({ fastSchedule: { ...f.value, on, targetH, since, moved } });
  emit("close");
}
</script>

<template>
  <Sheet title="Fasting schedule" @close="emit('close')">
    <div class="fld"><label>Window</label><ChoiceTiles v-model="f.plan" :options="opts" label="Window" min="max(150px, calc(25% - 8px))" /></div>
    <div v-if="f.plan === CUSTOM_FAST" class="fld"><label>Hours without food</label><NumStep :value="f.targetH" :min="FAST_MIN_H" :max="SCHEDULE_MAX_H" unit="h" label="Hours without food" @set="(v) => (f.targetH = v)" /></div>
    <div class="fld"><label>Fast starts at</label><TimePicker v-model="f.start" title="Fast starts at" /></div>
    <div class="fld"><label>Days</label><div class="chips"><button v-for="x in days" :key="x.d" class="fchip" :class="{ on: f.days.includes(x.d) }" :aria-pressed="f.days.includes(x.d)" @click="toggle(x.d)">{{ x.label }}</button></div></div>
    <label class="tgl"><div class="grow"><div class="t">Start and end fasts for me</div><div class="s">From the next scheduled start, each fast is logged from its start and ends when it reaches its length. This works while Motus is open, and catches up when you open it. Cancel or postpone a fast, or end one early, on the Fasting page.</div></div>
      <span class="tg"><input v-model="f.auto" type="checkbox" /></span></label>
    <p v-if="s.fastSchedule.auto && autoError" class="err" role="alert">The last automatic fast didn't go through: {{ autoError }}</p>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button v-if="s.fastSchedule.on" class="btn o" @click="save(false)">Turn off</button><button v-else class="btn o" @click="emit('close')">Cancel</button><button class="btn" @click="save(true)">Save</button></template>
  </Sheet>
</template>
