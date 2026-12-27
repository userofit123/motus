<script setup lang="ts">
// The records of an exercise's sets: which set, then per record its name, the old best → the new one and how much more.
// The one layout for the record badge's sheet (`explain`: a card per record, with what the harder names mean) and the
// workout summaries (compact, the records under each other).
import { usesWeight, type SetRecord, type WorkoutExercise, type WorkoutSet } from "@motus/shared";
import { useFmt, setNo, setLabel, recordName } from "../core/format";
import { useSettings } from "../api/queries";
import Icon from "./Icon.vue";

const props = defineProps<{ e: WorkoutExercise; sets: WorkoutSet[]; explain?: boolean }>();
const fmt = useFmt(), settings = useSettings();
// "Set 2", "Set 2, left", "Set 3, to failure", "Drop set 1": the set's short label in words
const setName = (s: WorkoutSet) => {
  const all = props.e.sets, j = all.findIndex((x) => x.id === s.id), sides = !!settings.value.features.unilateral;
  const side = sides && s.side ? `, ${s.side === "L" ? "left" : "right"}` : "";
  return s.kind === "drop" ? `Drop set ${setLabel(all, j).slice(1)}` : `Set ${setNo(all, j, sides)}${side}${s.kind === "failure" ? ", to failure" : ""}`;
};
// most reps counts only the sets at this weight or more (assisted: with this much help or less), so say so
const at = (r: SetRecord) => {
  const t = props.e.exercise?.tracking;
  if (r.atKg == null || (t && !usesWeight(t))) return "";
  const kg = `${fmt.value.w(r.atKg)} ${fmt.value.wu}`;
  return t === "assisted" ? ` with ${kg} of help or less` : ` at ${kg} or more`;
};
const WHY: Record<string, string> = {
  e1rm: "1RM is the most you could lift for 1 rep. The app works it out from this set's weight and reps.",
  volume: "Volume is the weight times the reps in this set.",
};
// Old, new and the difference in the person's units. The difference is taken from the two numbers as shown, so the three
// always add up; when both would round to the same number they get more decimals
function figures(r: SetRecord) {
  const f = fmt.value, less = r.kind === "weight" && props.e.exercise?.tracking === "assisted";
  const inUnit = (v: number) => r.kind === "distance" ? f.distNum(v) : r.kind === "reps" || r.kind === "duration" ? v : f.fromKg(v);
  const round = (v: number, dp: number) => Math.round(inUnit(v) * 10 ** dp) / 10 ** dp;
  let dp = r.kind === "distance" ? 2 : r.kind === "weight" || r.kind === "e1rm" ? 1 : 0;
  if (r.was != null) while (dp < 3 && round(r.value, dp) === round(r.was, dp)) dp++;
  const show = (v: number) => r.kind === "duration" ? f.clock(v) : r.kind === "reps" ? `${v} ${v === 1 ? "rep" : "reps"}`
    : `${f.num(v, dp)} ${r.kind === "distance" ? f.du : f.wu}`;
  const now = round(r.value, dp);
  if (r.was == null) return { now: show(now), was: "", gain: "" };
  const was = round(r.was, dp), by = Math.abs(now - was);
  const gain = r.kind === "duration" ? `${by < 60 ? `${by} ${by === 1 ? "second" : "seconds"}` : f.clock(by)} longer` : r.kind === "distance" ? `${show(by)} further`
    : r.kind === "reps" ? `${show(by)} more` : `${show(by)} ${less ? "less help" : "more"}`;
  return { now: show(now), was: show(was), gain };
}
// what a name means is said once, at its first set
const explains = (s: WorkoutSet, kind: string) => !!props.explain && props.sets.find((x) => x.pr?.includes(kind))?.id === s.id;
// a set without details (the server hasn't sent them yet) still says which records it broke
const rows = (s: WorkoutSet) => (s.pr ?? []).map((kind) => {
  const r = s.prDetail?.find((x) => x.kind === kind);
  return { kind, name: recordName(kind, props.e.exercise?.tracking) + (r ? at(r) : ""), fig: r && figures(r), why: explains(s, kind) ? WHY[kind] : "" };
});
</script>

<template>
  <div v-for="s in sets" :key="s.id" class="rec-set" :class="{ explain }">
    <div class="rec-of"><span class="mchip">{{ setName(s) }}</span><b>{{ fmt.set(s, e.exercise?.tracking) }}</b></div>
    <dl>
      <div v-for="r in rows(s)" :key="r.kind" class="rec" :class="{ card: explain }">
        <dt>{{ r.name }}</dt>
        <dd v-if="r.fig" class="fig">
          <template v-if="r.fig.was"><span class="was"><span class="sr-only">before </span>{{ r.fig.was }}</span><Icon name="arrowUp" :size="12" class="to" /></template><span class="now"><span class="sr-only">now </span>{{ r.fig.now }}</span>
          <span v-if="r.fig.gain" class="gain pos">{{ r.fig.gain }}</span><span v-else class="gain first">No earlier best</span>
        </dd>
        <dd v-if="r.why" class="why">{{ r.why }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.rec-set + .rec-set { margin-top: var(--spg); }
.rec-of { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: var(--hg); }
.rec-of b { font-weight: 500; font-variant-numeric: tabular-nums; }
dl { margin: 0; display: flex; flex-direction: column; gap: var(--hg); }
dd { margin: 0; }
dt { font-size: var(--fs-sm); color: var(--tx2); }
/* old best, new one and the difference on one line, read left to right; a narrow screen moves only the difference down */
.fig { position: relative; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; margin-top: 2px; font-variant-numeric: tabular-nums; line-height: 1.3; }
.fig span { white-space: nowrap; }
.was { color: var(--tx2); }
.to { flex: none; rotate: 90deg; color: var(--tx2); }
.now { font-size: var(--fs-lg); font-weight: 700; }
.gain { font-size: var(--fs-sm); font-weight: 600; }
.gain.first { font-weight: 400; color: var(--tx2); }
/* the sheet has the room: each record on its own card, its new value the largest thing there */
.explain .rec-of b { font-weight: 600; }
.explain dt { font-size: var(--fs); font-weight: 600; color: var(--tx); }
.explain .fig { margin-top: var(--tdy); }
.explain .was { font-size: var(--fs-lg); }
.explain .now { font-size: 24px; letter-spacing: -.3px; }
.explain .gain { font-size: var(--fs); }
.why { margin-top: var(--tdy); font-size: var(--fs-sm); line-height: 1.45; color: var(--tx2); }
</style>
