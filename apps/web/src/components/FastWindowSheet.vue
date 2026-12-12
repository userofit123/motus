<script setup lang="ts">
// One fast's window, changed after it started (a longer fast than usual today, or the wrong one picked): the same tiles
// as Settings → Fasting, for this fast only. Its length and how much of it was reached follow. Opened from the running
// fast's ⋮ on the Fasting page and from a fast's own page.
import { ref } from "vue";
import { FAST_PLAN_OPTS, CUSTOM_FAST, FAST_MIN_H, FAST_MAX_H, type Fast } from "@motus/shared";
import { api } from "../api/client";
import { useChange } from "../api/queries";
import { FAST_TOPICS } from "../core/fasting";
import Sheet from "./Sheet.vue";
import ChoiceTiles from "./ChoiceTiles.vue";
import NumStep from "./NumStep.vue";

const props = defineProps<{ fast: Fast }>();
const emit = defineEmits<{ close: [] }>();
const plan = ref(props.fast.plan), h = ref(props.fast.targetH);
const err = ref("");
const editF = useChange((b: Record<string, unknown>) => api.put(`/fasts/${props.fast.id}`, b), FAST_TOPICS, { quiet: true });
async function save() {
  err.value = "";
  try { await editF.run({ plan: plan.value, targetH: h.value }); emit("close"); }
  catch (e) { err.value = e instanceof Error ? e.message : String(e); }
}
</script>

<template>
  <Sheet title="Change window" @close="emit('close')">
    <div class="fld"><label>Window</label><ChoiceTiles v-model="plan" :options="FAST_PLAN_OPTS" label="Window" min="max(150px, calc(25% - 8px))" /></div>
    <div v-if="plan === CUSTOM_FAST" class="fld"><label>Hours without food</label><NumStep :value="h" :min="FAST_MIN_H" :max="FAST_MAX_H" unit="h" label="Hours without food" @set="(v) => (h = v)" /></div>
    <p class="tiny" style="margin:0">For this fast only. New fasts use the window in Settings → Fasting.</p>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button class="btn o" @click="emit('close')">Cancel</button><button class="btn" :disabled="editF.busy.value" @click="save">Save</button></template>
  </Sheet>
</template>
