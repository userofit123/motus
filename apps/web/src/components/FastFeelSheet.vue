<script setup lang="ts">
// How a fast felt (M-301, optional feature "fasting"): hunger and energy from very low to very high, and a short note.
// Asked right after ending a fast (first: Skip leaves it empty), and opened again from the fast's page to change it.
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
</script>

<template>
  <Sheet title="How did you feel?" @close="emit('close')">
    <div class="fld"><label>Hunger</label><div class="seg block"><button v-for="n in 5" :key="n" :class="{ on: hunger === n }" @click="hunger = hunger === n ? null : n">{{ FEEL_WORDS[n - 1] }}</button></div></div>
    <div class="fld"><label>Energy</label><div class="seg block"><button v-for="n in 5" :key="n" :class="{ on: energy === n }" @click="energy = energy === n ? null : n">{{ FEEL_WORDS[n - 1] }}</button></div></div>
    <div class="fld"><label>Note</label><textarea v-model="note" rows="3" maxlength="1000" placeholder="What helped, what was hard, when hunger came" /></div>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <template #foot><button class="btn o" @click="emit('close')">{{ first ? "Skip" : "Cancel" }}</button><button class="btn" :disabled="saveF.busy.value" @click="save">Save</button></template>
  </Sheet>
</template>
