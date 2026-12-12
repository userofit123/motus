<script setup lang="ts">
// When a fast started and ended, changed after the fact (started the evening before, ended later than it was tapped):
// the day and time of each with the app's own pickers. Unlike TimesSheet an end before the start is not "the next day":
// fasts run past a day (36 h), so the end has its own day. A running fast has only its start.
import { computed, ref } from "vue";
import { localYmd } from "../core/format";
import Sheet from "./Sheet.vue";
import DatePicker from "./DatePicker.vue";
import TimePicker from "./TimePicker.vue";

const props = defineProps<{ start: string; end: string | null; save: (startedAt: string, endedAt: string | null) => Promise<unknown> }>();
const emit = defineEmits<{ close: [] }>();
const hm = (d: Date) => d.toTimeString().slice(0, 5);
const s0 = new Date(props.start), e0 = props.end ? new Date(props.end) : null;
const f = ref({ sDay: localYmd(s0), sTime: hm(s0), eDay: e0 ? localYmd(e0) : "", eTime: e0 ? hm(e0) : "" });
const today = localYmd(new Date());
const startAt = computed(() => new Date(`${f.value.sDay}T${f.value.sTime}`));
const endAt = computed(() => (props.end ? new Date(`${f.value.eDay}T${f.value.eTime}`) : null));
const busy = ref(false), err = ref("");
async function save() {
  err.value = "";
  const s = startAt.value, e = endAt.value, t = Date.now() + 60000;
  if (Number.isNaN(s.getTime()) || (e && Number.isNaN(e.getTime()))) { err.value = "Pick a day and a time"; return; }
  if (s.getTime() > t) { err.value = "The start can't be in the future"; return; }
  if (e && e.getTime() > t) { err.value = "The end can't be in the future"; return; }
  if (e && e < s) { err.value = "A fast can't end before it starts"; return; }
  busy.value = true;
  try { await props.save(s.toISOString(), e ? e.toISOString() : null); }
  catch (x) { err.value = x instanceof Error ? x.message : String(x); }
  finally { busy.value = false; }
}
</script>

<template>
  <Sheet title="Edit times" @close="emit('close')">
    <div class="frow"><div class="fld"><label>Started</label><DatePicker v-model="f.sDay" title="Start day" :max="today" /></div><div class="fld"><label>Time</label><TimePicker v-model="f.sTime" title="Start time" /></div></div>
    <div v-if="end" class="frow"><div class="fld"><label>Ended</label><DatePicker v-model="f.eDay" title="End day" :max="today" /></div><div class="fld"><label>Time</label><TimePicker v-model="f.eTime" title="End time" /></div></div>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button class="btn o" @click="emit('close')">Cancel</button><button class="btn" :disabled="busy" @click="save">Save</button></template>
  </Sheet>
</template>
