<script setup lang="ts">
// Postpone a scheduled fast (M-321, Fasting page): a new start with the app's own day and time pickers, and what happens
// to its end. Keep the length (default): the whole fast still happens and the end moves along by as much, e.g. 22:00 to
// 23:00 ends at 15:00 instead of 14:00. Keep the end time: the eating time after it stays where it was and the fast gets
// shorter. Only this one fast moves; the schedule stays as it is. postponeFast decides what is allowed.
import { computed, ref } from "vue";
import { postponeFast, type PostponeKeep, type ScheduledFast } from "@motus/shared";
import { useSettings } from "../api/queries";
import { fastWhen, setMove } from "../core/fasting";
import { localYmd, useFmt } from "../core/format";
import { toast, toastError } from "../core/toast";
import Sheet from "./Sheet.vue";
import ChoiceTiles from "./ChoiceTiles.vue";
import DatePicker from "./DatePicker.vue";
import TimePicker from "./TimePicker.vue";

const props = defineProps<{ win: ScheduledFast }>();
const emit = defineEmits<{ close: [] }>();
const s = useSettings(), fmt = useFmt();
const sc = computed(() => s.value.fastSchedule);
const HOUR = 3600000;
const when = (ms: number) => fastWhen(fmt.value, ms);
const hours = (h: number) => `${fmt.value.num(h, h % 1 ? 1 : 0)} h`;
const orig = props.win.movedFrom ?? props.win.at;
// a fast postponed before opens where it was moved to; else an hour after its start (or after now, once it is due),
// on the next 5 minutes
const first = new Date(props.win.movedFrom != null ? props.win.at : Math.ceil((Math.max(orig, Date.now()) + HOUR) / 300000) * 300000);
const day = ref(localYmd(first)), time = ref(first.toTimeString().slice(0, 5));
const keep = ref<PostponeKeep>(props.win.h < sc.value.targetH ? "end" : "length");
const at = computed(() => new Date(`${day.value}T${time.value}`).getTime());
// each choice's end and length for the start picked, so the tiles say what each would do
const len = computed(() => postponeFast(sc.value, props.win, at.value, "length", Date.now()));
const end = computed(() => postponeFast(sc.value, props.win, at.value, "end", Date.now()));
// the end, then the length, on one line: the tiles sit side by side from 408px of sheet (a computer), one under the
// other on a phone, so a 12 h clock and a length like 13.8 h never wrap
const hint = (r: typeof len.value, h: number, e: number) => `Ends ${when(r.ok ? r.end : e)} · ${hours(r.ok ? r.h : h)}`;
const opts = computed(() => [
  { value: "length", label: "Keep the length", hint: hint(len.value, sc.value.targetH, at.value + sc.value.targetH * HOUR) },
  { value: "end", label: "Keep the end time", hint: hint(end.value, Math.max(0, (orig + sc.value.targetH * HOUR - at.value) / HOUR), orig + sc.value.targetH * HOUR) },
]);
const today = localYmd(new Date());
const err = ref(""), busy = ref(false);
function why(r: Extract<ReturnType<typeof postponeFast>, { ok: false }>) {
  const t = when(r.at);
  return {
    past: "Pick a time later than now",
    early: `Pick a time after ${t}, when this fast is scheduled to start`,
    late: `Pick a time before ${t}, when this fast was going to end`,
    short: `Keeping the end time leaves less than 1 h to fast. Pick a time before ${t}, or keep the length.`,
    overlap: `This fast would run into your next one at ${t}. Pick an earlier time, or keep the end time.`,
  }[r.why];
}
async function save() {
  err.value = "";
  if (Number.isNaN(at.value)) { err.value = "Pick a day and a time"; return; }
  const r = postponeFast(sc.value, props.win, at.value, keep.value, Date.now());
  if (!r.ok) { err.value = why(r); return; }
  const was = sc.value.moved.find((m) => m.day === props.win.day) ?? null;
  busy.value = true;
  try { await setMove(sc.value, props.win.day, r.move); }
  catch (e) { err.value = e instanceof Error ? e.message : String(e); busy.value = false; return; }
  emit("close");
  toast(r.move ? `Fast postponed to ${when(at.value)}` : "Fast back at its scheduled time", { action: { label: "Undo", run: () => setMove(s.value.fastSchedule, props.win.day, was).catch(toastError) } });
}
</script>

<template>
  <Sheet title="Postpone fast" @close="emit('close')">
    <p class="tiny hgap">Scheduled {{ when(orig) }} - {{ when(orig + sc.targetH * HOUR) }}. Only this fast moves; your schedule stays the same.</p>
    <div class="frow"><div class="fld"><label>New start</label><DatePicker v-model="day" title="New start day" :min="today" /></div><div class="fld"><label>Time</label><TimePicker v-model="time" title="New start time" /></div></div>
    <div class="fld"><label>When it ends</label><ChoiceTiles v-model="keep" :options="opts" label="When it ends" min="max(200px, calc(50% - 8px))" /></div>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button class="btn o" @click="emit('close')">Cancel</button><button class="btn" :disabled="busy" @click="save">Postpone</button></template>
  </Sheet>
</template>
