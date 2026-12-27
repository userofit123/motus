<script setup lang="ts">
// The records of an exercise's sets, said in full: which set, each record's name, its new value and the best it beat.
// The one wording for the record badge's sheet and the workout summaries.
import { usesWeight, type SetRecord, type WorkoutExercise, type WorkoutSet } from "@motus/shared";
import { useFmt, setLabel, recordName } from "../core/format";
import { useSettings } from "../api/queries";

const props = defineProps<{ e: WorkoutExercise; sets: WorkoutSet[] }>();
const fmt = useFmt(), settings = useSettings();
const label = (s: WorkoutSet) => `Set ${setLabel(props.e.sets, props.e.sets.findIndex((x) => x.id === s.id), !!settings.value.features.unilateral)} · ${fmt.value.set(s, props.e.exercise?.tracking)}`;
const amount = (r: SetRecord, v: number) => r.kind === "reps" ? `${v} ${v === 1 ? "rep" : "reps"}` : r.kind === "duration" ? fmt.value.clock(v)
  : r.kind === "distance" ? fmt.value.dist(v) : r.kind === "volume" ? fmt.value.vol(v) : `${fmt.value.w(v)} ${fmt.value.wu}`;
// most reps counts only the sets at this weight or more (assisted: with this much help or less), so say so
const at = (r: SetRecord) => {
  const t = props.e.exercise?.tracking;
  if (r.atKg == null || (t && !usesWeight(t))) return "";
  const kg = `${fmt.value.w(r.atKg)} ${fmt.value.wu}`;
  return t === "assisted" ? ` with ${kg} of help or less` : ` at ${kg} or more`;
};
// a set without details (the server hasn't sent them yet) still says which records it broke
const rows = (s: WorkoutSet) => (s.pr ?? []).map((kind) => {
  const r = s.prDetail?.find((x) => x.kind === kind);
  return { kind, name: recordName(kind, props.e.exercise?.tracking) + (r ? at(r) : ""), now: r ? amount(r, r.value) : "",
    was: r ? (r.was == null ? "No earlier value" : `Before: ${amount(r, r.was)}`) : "" };
});
</script>

<template>
  <div v-for="s in sets" :key="s.id" class="rec-set">
    <div class="lbl">{{ label(s) }}</div>
    <dl>
      <div v-for="r in rows(s)" :key="r.kind" class="rec-row">
        <dt>{{ r.name }}</dt>
        <dd class="now">{{ r.now }}</dd>
        <dd v-if="r.was" class="was tiny">{{ r.was }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.rec-set + .rec-set { margin-top: var(--spg); }
dl { margin: 0; }
.rec-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--cpx); margin-top: var(--tdy); }
dt { font-weight: 600; }
dd { margin: 0; }
.now { font-weight: 700; text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
.was { grid-column: 1 / -1; }
</style>
