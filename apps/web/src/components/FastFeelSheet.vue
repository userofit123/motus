<script setup lang="ts">
// How a fast felt (M-301, optional feature "fasting"): hunger and energy from 1 (very low) to 5 (very high), and a short
// note. The five steps are numbers with the scale's ends named under them, so the row fits a 360px phone (five "Very
// high"-long words don't). Asked once after a fast ends (first: Skip, or closing it, saves an empty note so no other
// device asks again; see Fast), and opened again from the fast's page to change it.
// All optional; the Fasting page's trends average what was given.
import { ref } from "vue";
import { FEEL_WORDS, type Fast } from "@motus/shared";
import { useChange } from "../api/queries";
import { api } from "../api/client";
import { FAST_TOPICS } from "../core/fasting";
import Sheet from "./Sheet.vue";

const props = defineProps<{ fast: Fast; first?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const hunger = ref<number | null>(props.fast.hunger ?? null), energy = ref<number | null>(props.fast.energy ?? null), note = ref(props.fast.note ?? "");
const err = ref("");
const saveF = useChange((b: Record<string, unknown>) => api.put(`/fasts/${props.fast.id}`, b), FAST_TOPICS, { quiet: true });
async function save() {
  err.value = "";
  try { await saveF.run({ hunger: hunger.value, energy: energy.value, note: note.value }); emit("close"); }
  catch (e) { err.value = e instanceof Error ? e.message : String(e); }
}
// the sheet closes either way: a skip that didn't save only means another device may ask again
async function skip() {
  if (props.fast.note == null) await saveF.run({ note: "" }).catch(() => {});
  emit("close");
}
const close = () => (props.first ? skip() : emit("close"));
</script>

<template>
  <Sheet title="How did you feel?" @close="close">
    <div class="fld"><label>Hunger</label><div class="seg block ff-seg" role="group" aria-label="Hunger"><button v-for="n in 5" :key="n" :class="{ on: hunger === n }" :aria-pressed="hunger === n" :aria-label="FEEL_WORDS[n - 1]" @click="hunger = hunger === n ? null : n">{{ n }}</button></div>
      <div class="tiny ff-scale" aria-hidden="true"><span>{{ FEEL_WORDS[0] }}</span><span>{{ FEEL_WORDS[4] }}</span></div></div>
    <div class="fld"><label>Energy</label><div class="seg block ff-seg" role="group" aria-label="Energy"><button v-for="n in 5" :key="n" :class="{ on: energy === n }" :aria-pressed="energy === n" :aria-label="FEEL_WORDS[n - 1]" @click="energy = energy === n ? null : n">{{ n }}</button></div>
      <div class="tiny ff-scale" aria-hidden="true"><span>{{ FEEL_WORDS[0] }}</span><span>{{ FEEL_WORDS[4] }}</span></div></div>
    <div class="fld"><label>Note</label><textarea v-model="note" rows="3" maxlength="1000" placeholder="What helped, what was hard, when hunger came" /></div>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button class="btn o" @click="close">{{ first ? "Skip" : "Cancel" }}</button><button class="btn" :disabled="saveF.busy.value" @click="save">Save</button></template>
  </Sheet>
</template>

<style scoped>
/* the scale's ends right under the row, at its outer buttons */
.ff-seg { margin-bottom: var(--tdy); }
.ff-scale { display: flex; justify-content: space-between; }
</style>
