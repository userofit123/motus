<script setup lang="ts">
// Creating and editing a routine (requirements 5, 6, 11): exercises, sets with targets, rest between sets (per kind of
// set, and per set), after each exercise, supersets, "Keep these numbers fixed", and each exercise's own Progression
// (the open block's Progression row: what applies, faded where it is your default). Two tabs: the
// exercises (folding cards, dragged to reorder) and an overview. Drafts are kept on this device.
// At /workout/plan the same editor plans a one-off workout ("Empty workout" in the + sheet): its one button starts it,
// and it is saved as a routine too only when asked.
import { computed, nextTick, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { plannedRest as plannedRestOf, restForKind, restSummary } from "../core/plannedRest";
import { usesWeight, usesReps, usesDuration, usesDistance, musclesWorked, estimate, dropWeightKg, restDefaultsOf, progressionOf, progressionDefaultsOf, oneSideOf, duration, muscleName, sideRounds, sideJoins, setRounds, toM, fromM, muscleSets, muscleSetCount, refitSet, newSetFor, progresses, type Progression, type Tracking, type RoutineExercise } from "@motus/shared";
import { useRoutine, useRoutines, useFolders, useExercises, useSettings, useTemplates, usePrograms, loaded } from "../api/queries";
import { api, mediaUrl } from "../api/client";
import { invalidate } from "../api/live";
import { useFmt, SET_KINDS, setLabel, setSummary as setSummaryOf, sideJoinCls } from "../core/format";
import { readJson, writeJson } from "../core/prefs";
import { toast, toastError } from "../core/toast";
import { prompt } from "../core/ask";
import { useLeaveGuard, goBack } from "../core/leave";
import { startWorkout } from "../workout/start";
import { exerciseSheet } from "../core/ui";
import { sidesItem } from "../core/sides";
import { trackItem } from "../core/track";
import { startDrag } from "../core/drag";
import { addToProgram } from "../core/programMenu";
import Icon from "../components/Icon.vue";
import Menu from "../components/Menu.vue";
import Collapse from "../components/Collapse.vue";
import ExercisePicker from "../components/ExercisePicker.vue";
import RestPicker from "../components/RestPicker.vue";
import NumStep from "../components/NumStep.vue";
import AppSelect from "../components/AppSelect.vue";
import BodyMap from "../components/BodyMap.vue";
import MuscleFig from "../components/MuscleFig.vue";
import DotLine from "../components/DotLine.vue";
import TemplateList from "../components/TemplateList.vue";
import RadioList from "../components/RadioList.vue";
import Sheet from "../components/Sheet.vue";
import { PROGRESSION_MODES, LOWER_AFTER, MISSED_HINT, PROGRESSION_INTRO, RANGE_HINT, modeLabel, lowerAfterLabel, rangeText, progParts as progPartsOf } from "../core/progression";

const route = useRoute(), router = useRouter();
const planMode = computed(() => route.name === "workout-plan");
const id = computed(() => (planMode.value ? "new" : String(route.params.id)));
const isNew = computed(() => id.value === "new");
// a new routine made from a program's Add routines: saving adds it to that program and goes back to it
const forProgram = isNew.value && !planMode.value && typeof route.query.program === "string" ? route.query.program : null;
// its Back names the program it returns to, as other pages name the page they return to
const programs = usePrograms(!!forProgram);
const programName = computed(() => (forProgram ? programs.data.value?.find((x) => x.id === forProgram)?.name ?? "Back" : null));
const src = useRoutine(id);
const all = useExercises();
const folders = useFolders();
const routines = useRoutines();
const templates = useTemplates();
const s = useSettings();
const fmt = useFmt();
const COLORS = ["#f8b396", "#f47b99", "#9fb0ff", "#80cbc4", "#c5e1a5", "#ffcc80", "#ce93d8", "#b0bec5"];
type RestTarget = { ex: number; set?: number; kind: "between" | "after" | "set" | "rep" | "warmup" | "drop" | "failure" };
// a planned workout keeps its own draft, apart from a new routine's
const draftKey = computed(() => `motusDraft:${planMode.value ? "plan" : id.value}`);
const r = ref<any>(null);
const dirty = ref(false), busy = ref(false), picking = ref<null | { replace?: number }>(null), restFor = ref<null | RestTarget>(null);
const starter = ref(false), starterView = ref<"" | "templates" | "copy">("");
const tab = ref<"exercises" | "overview">("exercises");
// planning a workout: keep it as a routine as well (named like the workout), off unless asked
const asRoutine = ref(false);
const exById = computed(() => new Map((all.data.value ?? []).map((e) => [e.id, e])));

// every exercise and set gets a key of its own on this screen (_k), so open cards and dragging follow the right one
const nk = () => Math.random().toString(36).slice(2, 10);
const keyed = (e: any) => { e._k ??= nk(); e.sets.forEach((x: any) => (x._k ??= nk())); return e; };
const open = ref(new Set<string>());
// fold: every exercise folded (an existing routine opens as an overview); keep: as they were (a draft reloaded after a live
// update, or this routine refetched after a change made elsewhere, e.g. "Track by" from an exercise's ⋮ menu)
function load(data: any, folds: "fold" | "keep" = "fold") {
  const prev = r.value, was = !!prev;
  r.value = JSON.parse(JSON.stringify(data));
  // a refetch comes without screen keys: the same exercise in the same place gets its old key back, so an open card stays open
  if (prev) r.value.exercises.forEach((e: any, i: number) => {
    const o = prev.exercises[i];
    if (e._k || o?.exerciseId !== e.exerciseId) return;
    e._k = o._k;
    e.sets.forEach((x: any, j: number) => (x._k ??= o.sets[j]?._k));
  });
  r.value.exercises.forEach(keyed);
  if (folds === "fold") open.value = new Set();
  else if (!was) open.value = new Set(r.value.exercises.map((e: any) => e._k));
  dirty.value = false;
}
watch([src.data, isNew, planMode], () => {
  // a template or "based on this" picked elsewhere opens here as an unsaved draft, like one picked in the starter below
  const q = route.query;
  if (isNew.value && !planMode.value && (q.template || q.from || q.combine)) {
    const name = typeof q.name === "string" ? q.name : undefined;
    router.replace({ query: {} });
    void startFrom(q.template ? "template" : "copy", String(q.template ?? q.from ?? q.combine), name);
    return;
  }
  const d = readJson<any>(draftKey.value, null);
  const forKey = planMode.value ? "plan" : id.value;
  if (d && d.__for === forKey) { asRoutine.value = !!d.__asRoutine; load(d, "keep"); dirty.value = true; return; }
  // a planned workout opens straight on the exercise list to pick from
  if (planMode.value) { if (!r.value) { load({ name: "Workout", description: "", folderId: null, color: null, exercises: [] }); picking.value = {}; } }
  else if (isNew.value) { load({ name: "", description: "", folderId: null, color: null, exercises: [] }); starter.value = true; }
  // the routine on screen fetched again (its ⋮ menu's "Track by" and "One side at a time" save to the exercise, and the server
  // updates this routine): folding everything here closed the exercise the menu was used in
  else if (src.data.value) load(src.data.value, r.value?.id && r.value.id === src.data.value.id ? "keep" : "fold");
}, { immediate: true });
watch([r, asRoutine], ([v]) => { if (v && dirty.value) writeJson(draftKey.value, { ...v, __for: planMode.value ? "plan" : id.value, __asRoutine: asRoutine.value }); }, { deep: true });
const touch = () => { dirty.value = true; };
const isOpen = (e: any) => open.value.has(e._k);
const toggle = (e: any) => { if (isOpen(e)) open.value.delete(e._k); else open.value.add(e._k); };
// the whole card opens the exercise when closed, the band around its header closes it;
// its own controls (drag handle, picture, name, chevron, ⋮ menu) keep their job
const headClick = (ev: MouseEvent, e: any) => {
  const t = ev.target as Element;
  if (t.closest("button, a, input, select, textarea, .thumb, .mnu, .exb")) return;
  // open: only the header band closes it, so a tap beside the sets never folds the exercise away
  const head = (ev.currentTarget as Element).querySelector(".exh");
  if (isOpen(e) && head && ev.clientY > head.getBoundingClientRect().bottom) return;
  toggle(e);
};
const allOpen = computed(() => !!r.value?.exercises.length && r.value.exercises.every(isOpen));
async function goTo(e: any) {
  tab.value = "exercises"; open.value.add(e._k);
  await nextTick();
  document.querySelector(`[data-k="${e._k}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}
const toggleAll = () => { open.value = new Set(allOpen.value ? [] : r.value.exercises.map((e: any) => e._k)); };

const blankSet = (e: any) => {
  const last = e.sets.at(-1);
  return { ...(last ? { ...last, id: undefined, kind: last.kind === "warmup" || last.kind === "drop" ? "normal" : last.kind, restS: null } : { kind: "normal", ...newSetFor(tr(e)), rpe: null, restS: null }), side: null, _k: nk() };
};
/** A left and a right set, from the last set of a side (else the last set), as in the workout. */
function addPair(e: any) {
  const from = [...e.sets].reverse().find((x: any) => x.side && x.kind !== "warmup" && x.kind !== "drop");
  const base = from ? { ...from, id: undefined, kind: "normal", restS: null } : blankSet(e);
  e.sets.push({ ...base, side: "L", _k: nk() }, { ...base, side: "R", _k: nk() });
  touch();
}
// a set's side, and its drop sets' with it (they are the same side's set going on)
function setSide(e: any, j: number, side: "L" | "R" | null) {
  for (let i = j; i === j || e.sets[i]?.kind === "drop"; i++) e.sets[i].side = side;
  touch();
}
function addExercises(ids: string[]) {
  if (picking.value?.replace != null) {
    const e = r.value.exercises[picking.value.replace];
    e.exerciseId = ids[0]; e.exercise = exById.value.get(ids[0]!);
  } else for (const eid of ids) {
    const ex = exById.value.get(eid);
    const first = newSetFor(ex?.tracking ?? "weight_reps");
    // one side at a time: three rounds of a left and a right set; else three sets
    const sides = sidesOn.value && ex?.unilateral ? ["L", "R"] : [null];
    const e = keyed({ exerciseId: eid, exercise: ex, superset: null, restS: null, restAfterS: null, restByKind: null, repRestS: null, fixed: false, progression: null, note: "",
      sets: [0, 1, 2].flatMap(() => sides.map((side) => ({ kind: "normal", ...first, rpe: null, restS: null, side }))) });
    r.value.exercises.push(e);
    open.value.add(e._k);
  }
  // exercises chosen by hand: the "How do you want to start?" choice is made
  if (ids.length) starter.value = false;
  picking.value = null; touch();
}
const reorder = (a: any[], from: number, to: number) => { a.splice(to, 0, a.splice(from, 1)[0]); if (a === r.value.exercises) tidySupersets(); touch(); };
const move = (i: number, d: number) => { const j = i + d; if (j >= 0 && j < r.value.exercises.length) reorder(r.value.exercises, i, j); };
const removeEx = (i: number) => { r.value.exercises.splice(i, 1); tidySupersets(); touch(); };
const addSet = (e: any) => { e.sets.push(blankSet(e)); touch(); };
// a set's drops go with it
const removeSet = (e: any, j: number) => { e.sets.splice(j, e.sets[j].kind === "drop" ? 1 : 1 + dropsAfter(e, j)); touch(); };
/** A drop set: straight after a set (or its last drop), lighter, no rest in between. */
const dropsAfter = (e: any, j: number) => { let n = 0; while (e.sets[j + 1 + n]?.kind === "drop") n++; return n; };
function addDrop(e: any, j: number) {
  const at = j + 1 + dropsAfter(e, j), from = e.sets[at - 1];
  e.sets.splice(at, 0, { ...from, id: undefined, _k: nk(), kind: "drop", weightKg: dropWeightKg(from.weightKg, fmt.value.wu), restS: null });
  touch();
}
const dragEx = (ev: PointerEvent, i: number) =>
  startDrag(ev, { list: (ev.currentTarget as HTMLElement).closest(".exlist") as HTMLElement, index: i, before: () => (open.value = new Set()), move: (a, b) => reorder(r.value.exercises, a, b) });
const dragSet = (ev: PointerEvent, e: any, j: number) =>
  startDrag(ev, { list: (ev.currentTarget as HTMLElement).closest(".slist") as HTMLElement, index: j, move: (a, b) => reorder(e.sets, a, b) });

// a superset is a run of neighbouring exercises with the same letter
const inSupersetWithNext = (i: number) => { const a = r.value.exercises; return !!a[i]?.superset && a[i].superset === a[i + 1]?.superset; };
const freeTag = () => { const used = new Set(r.value.exercises.map((x: any) => x.superset)); for (let c = 65; c < 91; c++) if (!used.has(String.fromCharCode(c))) return String.fromCharCode(c); return "Z"; };
/** After any change to the list: a superset left with one exercise is no superset, and runs that came apart get their own letters. */
function tidySupersets() {
  const a = r.value.exercises, seen = new Set<string>();
  for (let i = 0; i < a.length;) {
    const tag = a[i].superset; let j = i + 1;
    if (!tag) { i++; continue; }
    while (j < a.length && a[j].superset === tag) j++;
    const run = a.slice(i, j);
    if (run.length < 2) run.forEach((x: any) => (x.superset = null));
    else if (seen.has(tag)) { const t = freeTag(); run.forEach((x: any) => (x.superset = t)); seen.add(t); }
    else seen.add(tag);
    i = j;
  }
}
function superset(i: number) {
  const a = r.value.exercises, cur = a[i], nx = a[i + 1];
  if (!nx) return;
  const tag = cur.superset ?? nx.superset ?? freeTag();
  // joining two supersets: the next one's exercises all take this letter
  const old = nx.superset;
  for (let j = i + 1; j < a.length && (j === i + 1 || (old && a[j].superset === old)); j++) a[j].superset = tag;
  cur.superset = tag; tidySupersets(); touch();
}
const unsuperset = (i: number) => { r.value.exercises[i].superset = null; tidySupersets(); touch(); };
const restDefaults = computed(() => restDefaultsOf(s.value.workout));
// with its exercise, for whether it is a stretch (a stretch rests by the stretch defaults); one just added has only its id
const withEx = (e: any) => (e.exercise ? e : { ...e, exercise: exOf(e) });
const plannedRest = (e: any, x: any, j: number) => plannedRestOf(withEx(e), x, j, restDefaults.value);
const est = computed(() => r.value ? estimate(r.value.exercises.map((e: any) => ({ sets: e.sets.map((x: any, j: number) => ({ ...x, restS: plannedRest(e, x, j) })) }))) : null);
// the routine's sets added up as each card counts its own (setRounds): working sets by rounds, warm-ups apart, "10 sets + 3 warm-up"
const setCount = computed(() => {
  let n = 0, warm = 0;
  for (const e of r.value?.exercises ?? []) { const x = setRounds(e.sets, sidesOn.value); n += x.n; warm += x.warm; }
  return `${n} set${n === 1 ? "" : "s"}${warm ? ` + ${warm} warm-up` : ""}`;
});
const muscles = computed(() => muscleSets((r.value?.exercises ?? []).map((e: any) => { const x = e.exercise ?? exById.value.get(e.exerciseId); return { primary: x?.primaryMuscles ?? [], secondary: x?.secondaryMuscles ?? [], sets: muscleSetCount(e.sets) }; })));
const worked = computed(() => musclesWorked((r.value?.exercises ?? []).map((e: any) => { const x = e.exercise ?? exById.value.get(e.exerciseId); return { primary: x?.primaryMuscles ?? [], secondary: x?.secondaryMuscles ?? [] }; })));
const exOf = (e: any) => exById.value.get(e.exerciseId) ?? e.exercise;
// Left / right sides (optional feature): an exercise done one side at a time starts with left and right sets and gets a
// "Left + right" button; any set of any exercise can be made left, right or both from its menu, beside general sets
const sidesOn = computed(() => !!s.value.features.unilateral);
const trackOn = computed(() => !!s.value.features.timedSets);
const sidedEx = (e: any) => sidesOn.value && !!exOf(e)?.unilateral;
// "/ side" only when every set that counts is for one side; in a mix the L and R badges say it
const perSide = (e: any) => { const w = e.sets.filter((x: any) => x.kind !== "warmup" && x.kind !== "drop"); return sidesOn.value && w.length > 0 && w.every((x: any) => x.side); };
// the set menu's side items: always on a one-sided exercise, else once it has a side set (the exercise menu adds the first)
const sideItems = (e: any) => sidedEx(e) || (sidesOn.value && e.sets.some((x: any) => x.side));
// a left and right round (either order, see sideRounds): no rest between its two sets
const hasSideRounds = (e: any) => sidesOn.value && sideRounds(e.sets).some(Boolean);
// ...and those with no rest planned between the sides: a bar joins the two badges, as in the workout
const joins = (e: any) => (sidesOn.value ? sideJoins(e.sets, (j) => plannedRest(e, e.sets[j], j)) : []);
const exName = (e: any) => exOf(e)?.name ?? "";
const exImg = (e: any) => exOf(e)?.images?.[0];

// "3 sets of 8 · 60 kg", shared with the routine page so both say the same (setSummary in core/format)
const setSummary = (e: any) => setSummaryOf(e.sets, tr(e), fmt.value, sidesOn.value);

// rest after each kind of set; normal sets use the exercise's own rest, the others the person's default for the kind as
// Settings shows it (unset: the between-sets default; a stretch's are the stretch defaults), the same rule as the workout (restAfterSet)
const KIND_REST: [k: "warmup" | "drop" | "failure", label: string][] = [["warmup", "Warm-up sets"], ["drop", "Drop sets"], ["failure", "To-failure sets"]];
type RestKind = "normal" | "warmup" | "drop" | "failure";
const restOf = (e: any, k: RestKind, last = false) => restForKind(withEx(e), k, last, restDefaults.value);
// ...and what it falls back to with nothing set on the exercise: the picker's "Default"
const restDefaultOf = (e: any, k: RestKind, last = false) => restOf({ exercise: exOf(e), restS: null, restAfterS: null, restByKind: null }, k, last);
const workRest = (e: any) => restOf(e, "normal");
const kindRest = (e: any, k: "warmup" | "drop" | "failure") => restOf(e, k);
function restGet(t: RestTarget): number | null {
  const e = r.value.exercises[t.ex];
  if (t.kind === "between") return e.restS;
  if (t.kind === "after") return e.restAfterS;
  if (t.kind === "rep") return e.repRestS;
  if (t.kind === "set") return e.sets[t.set!].restS;
  return e.restByKind?.[t.kind] ?? null;
}
function setRest(v: number | null) {
  const t = restFor.value!; const e = r.value.exercises[t.ex];
  if (t.kind === "between") e.restS = v; else if (t.kind === "after") e.restAfterS = v; else if (t.kind === "rep") e.repRestS = v;
  else if (t.kind === "set") e.sets[t.set!].restS = v;
  else { const m = { ...(e.restByKind ?? {}) }; if (v == null) delete m[t.kind]; else m[t.kind] = v; e.restByKind = Object.keys(m).length ? m : null; }
  restFor.value = null; touch();
}
const restTitle = (t: RestTarget) => ({ between: "Rest after a normal set", after: "Rest after the last set", rep: "Timer between reps", set: `Rest after set ${t.set! + 1}`,
  warmup: "Rest after a warm-up set", drop: "Rest after a drop set", failure: "Rest after a set to failure" })[t.kind];
function restDefault(t: RestTarget) {
  const c = fmt.value.clock, e = r.value.exercises[t.ex];
  if (t.kind === "between") return `Default (${c(restDefaultOf(e, "normal"))})`;
  if (t.kind === "after") return `Default (${c(restDefaultOf(e, "normal", true))})`;
  if (t.kind === "rep") return "Off";
  if (t.kind === "set") return "No custom rest";
  return `Default (${c(restDefaultOf(e, t.kind))})`;
}
const cols = (e: any) => {
  const t = tr(e);
  const n = [usesWeight(t), usesReps(t), usesDuration(t), usesDistance(t), s.value.features.rpe].filter(Boolean).length;
  // a narrow column of its own for the "×" between weight and reps
  const mid = usesWeight(t) && usesReps(t);
  return { gridTemplateColumns: mid ? `40px minmax(0, 1fr) 14px repeat(${n - 1}, minmax(0, 1fr)) 40px` : `40px repeat(${n}, minmax(0, 1fr)) 40px` };
};

async function pickFolder(v: string) {
  if (v !== "__new") { r.value.folderId = v || null; touch(); return; }
  const name = await prompt("New folder", { placeholder: "e.g. Push / Pull / Legs", ok: "Create" });
  if (name) {
    try { r.value.folderId = (await api.post("/folders", { name })).id; invalidate(["routines"]); touch(); } catch (e) { toastError(e); }
  }
}
function fromScratch() { starter.value = false; picking.value = {}; }

// Progression for one exercise (the block's "Progression" row): each field null uses your default (Settings → Workout defaults →
// Progression), so changing the default there moves every exercise without its own. The rep range is part of it: the
// reps move inside it and every set at its top makes the weight go up.
type ProgKey = "mode" | "repsMin" | "repsMax" | "stepKg" | "lowerAfter";
const PROG_KEYS: ProgKey[] = ["mode", "repsMin", "repsMax", "stepKg", "lowerAfter"];
const progFor = ref<{ exerciseId: string; sets: { side?: string | null }[]; progression?: Progression | null } | null>(null);
// what applies to it: its own, else the exercise's own step, else Settings' (one side at a time or both together)
const progOf = (e: any) => progressionOf(e.progression, progressionDefaultsOf(s.value), { incrementKg: exOf(e)?.incrementKg, oneSide: oneSideOf(e.sets, exOf(e)) });
const defaultsOf = (e: any) => progressionOf(null, progressionDefaultsOf(s.value), { incrementKg: exOf(e)?.incrementKg, oneSide: oneSideOf(e.sets, exOf(e)) });
const ownProg = (e: any) => !!e.progression && PROG_KEYS.some((k) => e.progression[k] != null);
function setProg(e: any, patch: Partial<Record<ProgKey, unknown>>) {
  const p = { mode: null, repsMin: null, repsMax: null, stepKg: null, lowerAfter: null, ...(e.progression ?? {}), ...patch };
  e.progression = PROG_KEYS.every((k) => p[k] == null) ? null : p;
  touch();
}
// the section header's plain-words line, the routine page's own (worded in core/progression), defaults faded;
// the header is a button that opens the progression sheet, like the Rest header opens its fold
const progLine = (e: any) => progPartsOf(progOf(e), e.progression, fmt.value.wu_, { assisted: tr(e) === "assisted" });
// its own range: both ends move together, the bottom never above the top
function setRange(e: any, lo: number, hi: number) { setProg(e, { repsMin: Math.min(lo, hi), repsMax: Math.max(lo, hi) }); }
// Progression moves the weight by reps reached, so it's offered only where an exercise has both (and no clock)
const progUsable = (e: any) => progresses(tr(e)) && (!planMode.value || asRoutine.value);
const wNum = (kg: number | null) => (kg == null ? null : Math.round(fmt.value.fromKg(kg) * 100) / 100);
const restLine = (e: any) => restSummary(withEx(e), fmt.value.clock, s.value.workout, hasSideRounds(e));
const wIn = (kg: number | null) => (kg == null ? "" : String(Math.round(fmt.value.fromKg(kg) * 100) / 100));
const wOut = (v: string) => (v === "" ? null : fmt.value.toKg(Number(v)));
const dIn = (m: number | null) => (m == null ? "" : String(Math.round(fromM(m, fmt.value.du) * 100) / 100));
const dOut = (v: string) => (v === "" ? null : toM(Number(v), fmt.value.du));
const nOut = (v: string) => (v === "" ? null : Number(v));

// what the server takes: no looked-up exercise or screen keys
const bodyOf = () => ({ ...r.value, exercises: r.value.exercises.map((e: any) => ({ ...e, exercise: undefined, _k: undefined, sets: e.sets.map((x: any) => ({ ...x, _k: undefined })) })) });
async function save(thenStart = false) {
  if (!r.value.name.trim()) { toast("Give the routine a name", { kind: "err" }); return; }
  busy.value = true;
  try {
    const body = bodyOf();
    let rid = id.value;
    if (isNew.value) rid = (await api.post("/routines", body)).id; else await api.put(`/routines/${rid}`, body);
    localStorage.removeItem(draftKey.value);
    dirty.value = false;
    invalidate(["routines", "home", "calendar"]);
    if (forProgram) {
      // the routine is saved either way; if adding it to the program fails, its own page opens as after any save
      // back to the program the way it came (no second copy of its page); Save and start starts it as part of the
      // program, as the program's own Start does
      try {
        const a = await addToProgram(forProgram, rid, r.value.name.trim(), { saved: true });
        toast(a.text, { ms: a.ms });
        if (thenStart) router.replace(`/routines/${rid}/start?program=${forProgram}${a.deload ? `&deload=${a.deload}` : ""}`);
        else goBack(router, `/programs/${forProgram}`);
      } catch (e) { toastError(e); router.replace(`/routines/${rid}`); }
      return;
    }
    toast("Routine saved");
    router.replace(thenStart ? `/routines/${rid}/start` : `/routines/${rid}`);
  } catch (e) { toastError(e); } finally { busy.value = false; }
}
/** Planning a workout: start it with these exercises and sets; saved as a routine first when asked, and started from it. */
async function startPlanned() {
  const name = r.value.name.trim() || "Workout";
  busy.value = true;
  try {
    const body = { ...bodyOf(), name };
    let w;
    if (asRoutine.value) {
      const rid = (await api.post("/routines", body)).id;
      toast("Routine saved");
      invalidate(["routines", "calendar"]);
      w = await startWorkout({ routineId: rid });
    } else w = await startWorkout({ name, exercises: body.exercises });
    if (!w) return;
    localStorage.removeItem(draftKey.value);
    dirty.value = false;
    invalidate(["workouts", "home"]);
    if (w) router.replace("/workout");
  } catch (e) { toastError(e); } finally { busy.value = false; }
}
// leaving with changes asks first, however it happens (this Back, the phone's, the browser's)
useLeaveGuard(() => dirty.value, { title: planMode.value ? "Discard this workout plan?" : undefined,
  onDiscard: () => { localStorage.removeItem(draftKey.value); dirty.value = false; } });
const cancel = () => goBack(router, planMode.value ? "/" : forProgram ? `/programs/${forProgram}` : "/routines");
// both open as an unsaved draft: nothing is created until Save, so Discard leaves no routine behind
// a copy of several routines (v = their ids joined by commas, from Routines → Combine routines) is one new routine with
// all their exercises in the order given; each routine's supersets keep to their own exercises, with letters of their own
async function startFrom(kind: "template" | "copy", v: string, name?: string) {
  try {
    if (kind === "copy") {
      const ids = v.split(",");
      // a routine that was deleted since it was picked is skipped; one id alone keeps the plain error
      const got = await Promise.all(ids.map((id) => (ids.length > 1 ? api.get(`/routines/${id}`).catch(() => null) : api.get(`/routines/${id}`))));
      const fulls = got.filter((f) => f);
      if (ids.length > 1 && fulls.length < 2) throw new Error("A routine you picked no longer exists, so there is nothing to combine.");
      const full = fulls[0], many = fulls.length > 1;
      // letters are handed out as the editor does (first unused A-Z, then Z), across all the routines
      const used = new Set<string>();
      const nextTag = () => { for (let c = 65; c < 91; c++) { const t = String.fromCharCode(c); if (!used.has(t)) { used.add(t); return t; } } return "Z"; };
      const exercises = fulls.flatMap((f) => {
        const tags = new Map<string, string>();
        return f.exercises.map((e: { superset?: string | null }) => {
          if (many && e.superset && !tags.has(e.superset)) tags.set(e.superset, nextTag());
          return { ...e, id: undefined, superset: many ? (e.superset ? tags.get(e.superset) : null) ?? null : e.superset };
        });
      });
      load({ ...full, id: undefined, name: name || (many ? fulls.map((f) => f.name).join(" + ") : full.name + " (copy)"), ...(many ? { description: "", settings: {} } : {}), basedOnId: many ? undefined : full.id, pinned: false, exercises });
    } else load(await api.get(`/templates/${encodeURIComponent(v)}`));
    dirty.value = true;
    starter.value = false;
  } catch (e) {
    toastError(e);
    // opened with one from elsewhere and it couldn't be read: the usual empty new routine instead
    if (!r.value) { load({ name: "", description: "", folderId: null, color: null, exercises: [] }); starter.value = true; }
  }
}
// in groups: what it is, where it sits in the routine, how its numbers change, then Remove on its own
const exMenu = (e: any, i: number) => [
  { label: "About this exercise", icon: "info", run: () => (exerciseSheet.value = e.exerciseId) },
  { label: "Swap for another exercise", hint: "Keeps these sets, rests and notes", sep: true, icon: "swap", run: () => (picking.value = { replace: i }) },
  { label: "Move up", icon: "up", run: () => move(i, -1), hidden: i === 0 },
  { label: "Move down", icon: "down", run: () => move(i, 1), hidden: i === r.value.exercises.length - 1 },
  { label: "Superset with next", hint: "Do one set of each in turn, resting after the pair", icon: "link", run: () => superset(i), hidden: !s.value.features.supersets || i === r.value.exercises.length - 1 || inSupersetWithNext(i) },
  { label: "Remove from superset", icon: "link", run: () => unsuperset(i), hidden: !e.superset },
  // what it is counted by is the exercise's own way, chosen here too; its sets in every routine start again like a new exercise's
  { ...trackItem(e.exerciseId, tr(e), trackOn.value, (before, after) => retrack(e.exerciseId, before, after)), sep: true },
  // the exercise's own default, here too (it says what new sets start as); any exercise can get a left and a right set
  { ...sidesItem(e.exerciseId, sidedEx(e)), hidden: !sidesOn.value },
  { label: "Add a left + right set", hint: "One set for each side, beside the others", icon: "plus", run: () => addPair(e), hidden: !sidesOn.value || sidedEx(e) },
  { label: "Keep these numbers fixed", hint: "The numbers don't update after workouts and Progression is off", sep: true, icon: "lock", checked: !!e.fixed, run: () => { e.fixed = !e.fixed; touch(); } },
  { label: "Remove from routine", icon: "trash", danger: true, sep: true, run: () => removeEx(i) },
];
// tracked by something else: the server has already converted the saved routine (each set gets what a new exercise's
// sets start with, weight kept while it stays the same kind), so this copy gets the same, for every entry of that
// exercise. Nothing unsaved is added by it, so it doesn't count as an edit: leaving without saving leaves the two the same.
function retrack(exerciseId: string, before: Tracking, after: Tracking) {
  for (const x of r.value.exercises as RoutineExercise[]) {
    if (x.exerciseId !== exerciseId) continue;
    // the server also drops the starting reps once there are no reps (what Progression began from), so this copy does too
    for (const set of x.sets) { Object.assign(set, refitSet(set, before, after)); if (!usesReps(after)) set.startReps = null; }
    if (x.exercise) x.exercise.tracking = after;
  }
}
const setMenu = (e: any, j: number) => e.sets[j].kind === "drop" ? [
  { label: "Add another drop", hint: "Lower the weight again and keep going", icon: "arrowDown", run: () => addDrop(e, j) },
  { label: "Remove drop", icon: "trash", danger: true, sep: true, run: () => removeSet(e, j) },
] : [
  ...(s.value.features.setTypes ? SET_KINDS.map(([k, l, ic]) => ({ label: l, icon: ic, checked: e.sets[j].kind === k, run: () => { e.sets[j].kind = k; touch(); } })) : []),
  ...(s.value.features.setTypes && e.sets[j].kind !== "warmup" ? [{ label: dropsAfter(e, j) ? "Add another drop" : "Add a drop set", hint: "Straight after this set: lower the weight and keep going", icon: "arrowDown", sep: true, run: () => addDrop(e, j) }] : []),
  // any set can be for one side, or both together, whatever the exercise's own setting
  ...(sideItems(e) ? [
    { label: "Both sides", icon: "dumbbell", sep: true, checked: !e.sets[j].side, run: () => setSide(e, j, null) },
    { label: "Left side", icon: "left", checked: e.sets[j].side === "L", run: () => setSide(e, j, "L") },
    { label: "Right side", icon: "right", checked: e.sets[j].side === "R", run: () => setSide(e, j, "R") }] : []),
  { label: e.sets[j].restS != null ? "Change the rest after this set" : "Custom rest after this set", icon: "timer", run: () => (restFor.value = { ex: r.value.exercises.indexOf(e), set: j, kind: "set" }), sep: true },
  { label: "Remove set", icon: "trash", danger: true, sep: true, run: () => removeSet(e, j) },
];
const tr = (e: any) => exById.value.get(e.exerciseId)?.tracking ?? e.exercise?.tracking ?? "weight_reps";
// show the page once its data is in, all at once
await loaded(src, all, folders, routines, templates, programs);
</script>

<template>
  <div v-if="r" class="page">
    <button class="back" @click="cancel"><Icon name="left" :size="16" /><span>{{ programName ?? (isNew && !planMode ? "Routines" : "Back") }}</span></button>
    <div v-if="planMode" class="tiny pl-k">New workout</div>
    <div class="ph">
      <div class="grow"><input v-model="r.name" class="in" :placeholder="planMode ? 'Workout name' : 'Routine name'" style="font-size:24px;font-weight:600;padding:8px 12px;max-width:520px" @input="touch" /></div>
      <div v-if="planMode" class="acts">
        <button class="btn keep" :disabled="busy" @click="startPlanned"><Icon name="play" :size="18" />Start workout</button>
      </div>
      <div v-else class="acts">
        <button class="btn o keep" :disabled="busy" @click="save(false)">Save</button>
        <button class="btn keep" :disabled="busy || !r.exercises.length" @click="save(true)"><Icon name="play" :size="18" />Save and start</button>
      </div>
    </div>

    <div class="tabs">
      <button :class="{ on: tab === 'exercises' }" @click="tab = 'exercises'">Exercises · {{ r.exercises.length }}</button>
      <button :class="{ on: tab === 'overview' }" @click="tab = 'overview'">Overview</button>
      <span class="grow" />
      <span v-if="r.exercises.length" class="tiny tabmeta">{{ setCount }} · about {{ est ? duration(est.totalS, true) : "-" }}</span>
    </div>

    <div v-show="tab === 'exercises'" class="body">
      <div v-if="planMode" class="card plan-opt">
        <label class="tgl"><div class="grow"><div class="t">Also save as a routine</div><div class="s">{{ asRoutine ? `Saved as “${r.name.trim() || "Workout"}” when you start, to do again later` : "Keep this plan to start again later" }}</div></div><span class="tg"><input v-model="asRoutine" type="checkbox" @change="touch" /></span></label>
        <div v-if="asRoutine" class="fld" style="margin:10px 0 0"><label>Folder</label><AppSelect :model-value="r.folderId ?? ''" :options="[{ value: '', label: 'No folder' }, ...(folders.data.value ?? []).map((f: any) => ({ value: f.id, label: f.name })), { value: '__new', label: 'New folder…' }]" title="Folder" @update:model-value="pickFolder" /></div>
      </div>
      <div v-if="starter && isNew && !planMode && !r.exercises.length" class="card starter">
        <div class="row">
          <button v-if="starterView" class="ib sm plain" aria-label="Back" @click="starterView = ''"><Icon name="left" :size="18" /></button>
          <div class="grow"><div class="st-t">{{ starterView === "templates" ? "Templates" : starterView === "copy" ? "Copy one of your routines" : "How do you want to start?" }}</div>
            <div class="tiny">{{ starterView ? "Pick one; you can change everything afterwards." : "You can change everything afterwards." }}</div></div>
          <button class="ib sm plain" aria-label="Close" @click="starter = false"><Icon name="close" :size="16" /></button>
        </div>
        <div v-if="!starterView" class="opt-list" style="margin-top:14px">
          <button class="optb" @click="fromScratch"><span class="oi"><Icon name="plus" /></span><span class="grow"><span class="t">Start from scratch</span><span class="s" style="display:block">Pick your own exercises</span></span><Icon name="right" :size="18" /></button>
          <button class="optb" @click="starterView = 'templates'"><span class="oi"><Icon name="layers" /></span><span class="grow"><span class="t">Use a template</span><span class="s" style="display:block">{{ templates.data.value?.length ?? 0 }} ready-made routines: full body, push / pull / legs, upper / lower…</span></span><Icon name="right" :size="18" /></button>
          <button v-if="routines.data.value?.length" class="optb" @click="starterView = 'copy'"><span class="oi"><Icon name="copy" /></span><span class="grow"><span class="t">Copy one of your routines</span><span class="s" style="display:block">Start from a routine you already have</span></span><Icon name="right" :size="18" /></button>
        </div>
        <TemplateList v-else-if="starterView === 'templates'" @pick="(slug) => startFrom('template', slug)" />
        <!-- your routines, drawn like the Routines list's cards: the muscles each works on the left -->
        <div v-else class="opt-list" style="margin-top:14px">
          <button v-for="x in routines.data.value" :key="x.id" class="optb wbody" @click="startFrom('copy', x.id)">
            <MuscleFig :muscles="x.muscles" :helpers="x.helpers" />
            <div class="grow" style="align-self:center;min-width:0"><div class="t row" style="gap:8px"><span class="dot" :style="{ background: x.color ?? undefined }" /><span class="ellipsis">{{ x.name }}</span></div><div class="s">{{ x.exerciseCount }} exercises · {{ x.setCount }} sets{{ x.warmupCount ? ` + ${x.warmupCount} warm-up` : "" }}</div><div class="s ellipsis">{{ x.exerciseNames.join(" · ") }}</div></div>
            <Icon name="copy" style="align-self:center" />
          </button>
        </div>
      </div>

      <div v-if="r.exercises.length > 1" class="row hgap">
        <span class="tiny grow hint"><Icon name="drag" :size="14" />Drag to reorder</span>
        <button class="qb" style="padding:4px 8px;font-size:12.5px" @click="toggleAll">{{ allOpen ? "Collapse all" : "Expand all" }}</button>
      </div>
      <div class="exlist">
        <div v-for="(e, i) in r.exercises" :key="e._k" data-drag :data-k="e._k" class="card ex" :class="{ sup: e.superset }" @click="headClick($event, e)">
          <div class="exh">
            <button class="ib sm plain dragh" aria-label="Drag to reorder" @pointerdown="dragEx($event, i)"><Icon name="drag" :size="18" /></button>
            <MuscleFig sm :muscles="exOf(e)?.primaryMuscles" :helpers="exOf(e)?.secondaryMuscles" />
            <div class="thumb sm click" @click="exerciseSheet = e.exerciseId"><img v-if="exImg(e)" :src="mediaUrl(exImg(e))" alt="" /><Icon v-else name="dumbbell" :size="18" /></div>
            <button class="exn" :aria-expanded="isOpen(e)" @click="toggle(e)">
              <span class="t">{{ exName(e) }}</span>
              <span class="tiny">{{ e.superset ? `Superset ${e.superset} · ` : "" }}{{ setSummary(e) }}</span>
              <span v-if="e.fixed" class="exchips"><span class="mchip">Fixed numbers</span></span>
            </button>
            <button class="ib sm plain chev" :class="{ on: isOpen(e) }" :aria-label="isOpen(e) ? 'Collapse' : 'Expand'" @click="toggle(e)"><Icon name="down" :size="18" /></button>
            <Menu :items="exMenu(e, i)" />
          </div>

          <Collapse :open="isOpen(e)"><div class="exb">
            <div class="setgrid shead" :style="cols(e)"><span>Set</span>
              <span v-if="usesWeight(tr(e))">{{ fmt.wu }}<span v-if="perSide(e)" class="thside"> / side</span></span><span v-if="usesWeight(tr(e)) && usesReps(tr(e))" class="sx" /><span v-if="usesReps(tr(e))">Reps</span>
              <span v-if="usesDuration(tr(e))">Time</span><span v-if="usesDistance(tr(e))">{{ fmt.du }}</span><span v-if="s.features.rpe">RPE</span><span /></div>
            <div class="slist">
              <div v-for="(x, j) in e.sets" :key="x._k" data-drag class="sitem" :class="{ drop: x.kind === 'drop' }">
                <div class="setgrid" :class="sideJoinCls(e.sets, joins(e), j)" :style="cols(e)">
                  <button class="sk dragh" :class="{ w: x.kind === 'warmup', d: x.kind === 'drop', f: x.kind === 'failure' }" title="Drag to reorder" @pointerdown="dragSet($event, e, j)">{{ setLabel(e.sets, j, sidesOn) }}</button>
                  <input v-if="usesWeight(tr(e))" class="vin" inputmode="decimal" :value="wIn(x.weightKg)" placeholder="-" @change="x.weightKg = wOut(($event.target as HTMLInputElement).value); touch()" />
                  <span v-if="usesWeight(tr(e)) && usesReps(tr(e))" class="sx" aria-hidden="true">×</span>
                  <input v-if="usesReps(tr(e))" class="vin" inputmode="numeric" :value="x.reps ?? ''" placeholder="-" @change="x.reps = nOut(($event.target as HTMLInputElement).value); touch()" />
                  <input v-if="usesDuration(tr(e))" class="vin" inputmode="numeric" :value="x.durationS ?? ''" placeholder="sec" @change="x.durationS = nOut(($event.target as HTMLInputElement).value); touch()" />
                  <input v-if="usesDistance(tr(e))" class="vin" inputmode="decimal" :value="dIn(x.distanceM)" placeholder="-" @change="x.distanceM = dOut(($event.target as HTMLInputElement).value); touch()" />
                  <input v-if="s.features.rpe" class="vin" inputmode="decimal" :value="x.rpe ?? ''" placeholder="-" @change="x.rpe = nOut(($event.target as HTMLInputElement).value); touch()" />
                  <Menu :items="setMenu(e, j)" icon="more" label="Set options" />
                </div>
                <div v-if="x.restS != null" class="setgrid rrow" :class="sideJoinCls(e.sets, joins(e), j, true)" :style="cols(e)">
                  <button class="sk r" title="Custom rest after this set" @click="restFor = { ex: i, set: j, kind: 'set' }">R</button>
                  <button class="rpill" @click="restFor = { ex: i, set: j, kind: 'set' }"><Icon name="timer" :size="14" />{{ x.restS === 0 ? "No rest" : `${fmt.clock(x.restS)} rest` }}</button>
                  <button class="ib sm plain" aria-label="Remove this rest" @click="x.restS = null; touch()"><Icon name="close" :size="14" /></button>
                </div>
              </div>
            </div>
            <div class="row" style="margin-top:6px">
              <!-- a one-sided exercise adds both sides as its main step; the others add one set -->
              <button v-if="sidedEx(e)" class="qb acc" title="Add a left and a right set" @click="addPair(e)"><Icon name="plus" :size="16" />Left + right</button>
              <button class="qb" :class="{ acc: !sidedEx(e) }" @click="addSet(e)"><Icon name="plus" :size="16" />Add set</button>
            </div>

            <details class="fold sect prog">
              <summary class="sect-h"><span class="si"><Icon name="timer" :size="16" /></span><span class="grow"><b>Rest after each set</b><DotLine class="tiny pgl" :parts="restLine(e)" /></span></summary>
              <div class="tiny" style="margin:-2px 0 8px">Faded times are your defaults from Settings.</div>
              <div class="rgrid">
                <button class="rtile" @click="restFor = { ex: i, kind: 'between' }"><span>Normal sets</span><b :class="{ dim: e.restS == null }">{{ fmt.clock(workRest(e)) }}</b></button>
                <template v-if="s.features.setTypes">
                  <button v-for="[k, l] in KIND_REST" :key="k" class="rtile" @click="restFor = { ex: i, kind: k }"><span>{{ l }}</span><b :class="{ dim: e.restByKind?.[k] == null }">{{ fmt.clock(kindRest(e, k)) }}</b></button>
                </template>
                <!-- inside a left and right round you switch sides straight away: shown, not set here -->
                <div v-if="hasSideRounds(e)" class="rtile" title="A left set and its right one are one round: you switch sides straight away"><span>Between sides</span><b>No rest</b></div>
                <button class="rtile" @click="restFor = { ex: i, kind: 'after' }"><span>After the last set</span><b :class="{ dim: e.restAfterS == null }">{{ fmt.clock(restOf(e, "normal", true)) }}</b></button>
              </div>
              <div class="tiny" style="margin-top:6px">For a different rest after one set, use that set's ⋮ menu; it shows as <b>R</b>.</div>
            </details>

            <div class="sect">
              <div class="sect-h"><span class="si"><Icon name="clock" :size="16" /></span><span class="grow"><b>Timer between reps</b><span class="tiny">Beeps every few seconds during a set, for slow or paused reps</span></span>
                <button class="rtile" @click="restFor = { ex: i, kind: 'rep' }"><b :class="{ dim: !e.repRestS }">{{ e.repRestS ? `Every ${e.repRestS}s` : "Off" }}</b></button></div>
            </div>

            <!-- Progression: the header opens the sheet like the Rest header, its line says what applies, faded where it is your default -->
            <div v-if="progUsable(e) && !e.fixed" class="sect">
              <button class="sect-h go" :aria-label="'Progression: ' + progLine(e).map((x: any) => x.text).join(', ')" @click="progFor = e"><span class="si"><Icon name="arrowUp" :size="16" /></span><span class="grow"><b>Progression</b><DotLine class="tiny pgl" :parts="progLine(e).map((x: any) => ({ text: x.text, cls: x.dim ? 'dim' : undefined }))" /></span></button>
            </div>

            <!-- part of the routine like its sets and rests: the page's Save keeps it, and leaving unsaved asks first -->
            <div v-if="!planMode || asRoutine" class="sect">
              <div class="sect-h"><span class="si"><Icon name="note" :size="16" /></span><span class="grow"><b>Note</b><span class="tiny">Shows with this exercise on the routine's page. Saved when you save the routine</span></span></div>
              <input v-model="e.note" class="in" placeholder="Seat height, grip…" style="font-size:13px" @input="touch" />
            </div>
          </div></Collapse>
        </div>
      </div>
      <button class="btn tonal block lg" @click="picking = {}"><Icon name="plus" />Add exercises</button>
    </div>

    <div v-show="tab === 'overview'" class="grid ov" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start">
      <div class="stack">
        <div class="card">
          <div class="row" style="gap:24px;flex-wrap:wrap">
            <div><div class="lbl">Estimated time</div><div class="val" style="font-size:28px">{{ est ? duration(est.totalS, true) : "-" }}</div></div>
            <div><div class="lbl">Working</div><div class="val" style="font-size:20px">{{ est ? duration(est.workS, true) : "-" }}</div></div>
            <div><div class="lbl">Resting</div><div class="val" style="font-size:20px">{{ est ? duration(est.restS, true) : "-" }}</div></div>
          </div>
          <div class="tiny" style="margin-top:6px">{{ r.exercises.length }} exercises · {{ setCount }}</div>
        </div>
        <div class="card">
          <div class="flbl">Exercises</div>
          <div v-if="!r.exercises.length" class="tiny">No exercises yet.</div>
          <div class="list">
            <div v-for="(e, i) in r.exercises" :key="e._k" class="li click" @click="goTo(e)">
              <span class="ovn">{{ i + 1 }}</span>
              <div class="grow"><div class="t">{{ exName(e) }}</div><div class="tiny">{{ setSummary(e) }} · rest {{ fmt.clock(workRest(e)) }}{{ e.superset ? ` · superset ${e.superset}` : "" }}</div></div>
              <Icon name="right" :size="16" />
            </div>
          </div>
        </div>
        <div v-if="!planMode || asRoutine" class="card">
          <div class="fld"><label>Description</label><textarea v-model="r.description" rows="3" placeholder="What this routine is for, how to run it…" @input="touch" /></div>
          <div class="frow">
            <div class="fld"><label>Folder</label><AppSelect :model-value="r.folderId ?? ''" :options="[{ value: '', label: 'No folder' }, ...(folders.data.value ?? []).map((f: any) => ({ value: f.id, label: f.name })), { value: '__new', label: 'New folder…' }]" title="Folder" @update:model-value="pickFolder" /></div>
          </div>
          <div class="fld" style="margin-bottom:0"><label>Colour</label><div class="row wrap" style="gap:6px"><button v-for="c in COLORS" :key="c" class="dot click" :style="{ background: c, width: '24px', height: '24px', border: r.color === c ? '2px solid var(--tx)' : '0' }" @click="r.color = c; touch()" /><button class="qb" style="padding:2px 6px" @click="r.color = null; touch()">None</button></div></div>
        </div>
      </div>
      <div class="card">
        <div class="flbl">Muscles worked</div>
        <BodyMap :values="muscles" :highlight="worked.primary" :secondary="worked.secondary" :height="180" legend />
        <div class="chips" style="margin-top:6px;justify-content:center"><span v-for="m in [...worked.primary, ...worked.secondary]" :key="m" class="mchip">{{ muscleName(m) }}</span></div>
      </div>
    </div>

    <ExercisePicker v-if="picking" :multi="picking.replace == null" :title="picking.replace != null ? 'Swap for' : 'Add exercises'" @close="picking = null" @pick="addExercises" />
    <RestPicker v-if="restFor" :title="restTitle(restFor)" :value="restGet(restFor)" :default-label="restDefault(restFor)"
      :presets="restFor.kind === 'rep' ? [5, 10, 15, 20, 30, 45, 60] : undefined" @close="restFor = null" @pick="setRest" />
    <Sheet v-if="progFor" :title="`Progression · ${exName(progFor)}`" @close="progFor = null">
      <p class="tiny pg-intro">{{ PROGRESSION_INTRO }}.</p>
      <div class="flbl">Mode</div>
      <RadioList :model-value="progFor.progression?.mode ?? null" :options="[{ value: null, label: `Default (${modeLabel(s.progression.mode)})`, hint: 'From Settings → Workout defaults → Progression' }, ...PROGRESSION_MODES]"
        @update:model-value="(v) => setProg(progFor, { mode: v })" />
      <div class="card pg-rows">
        <div class="li"><div class="grow"><div class="t">Rep range</div><div class="s">{{ RANGE_HINT }}</div></div>
          <AppSelect :model-value="progFor.progression?.repsMin != null" :options="[{ value: false, label: `Default (${rangeText(s.progression.repsMin, s.progression.repsMax)})` }, { value: true, label: 'Its own' }]" title="Rep range" style="width:auto"
            @update:model-value="(v) => (v ? setRange(progFor, s.progression.repsMin, s.progression.repsMax) : setProg(progFor, { repsMin: null, repsMax: null }))" /></div>
        <!-- its own range: one row per end with one stepper, like "Its own increase" and Settings' two rows -->
        <template v-if="progFor.progression?.repsMin != null && progFor.progression?.repsMax != null">
          <div class="li"><div class="grow"><div class="t">Its own rep range, bottom</div></div>
            <NumStep :value="progFor.progression.repsMin" :min="1" :max="100" unit="reps" label="bottom of the rep range" @set="(v) => setRange(progFor, v, Math.max(v, progFor!.progression!.repsMax!))" /></div>
          <div class="li"><div class="grow"><div class="t">Its own rep range, top</div></div>
            <NumStep :value="progFor.progression.repsMax" :min="1" :max="100" unit="reps" label="top of the rep range" @set="(v) => setRange(progFor, Math.min(v, progFor!.progression!.repsMin!), v)" /></div>
        </template>
        <div class="li"><div class="grow"><div class="t">Increase by</div><div class="s">How much the weight goes up when you progress</div></div>
          <!-- a picker like "Lower the weight after": the default's label is too long for a two-part toggle on a phone -->
          <AppSelect :model-value="progFor.progression?.stepKg != null" :options="[{ value: false, label: `Default (${fmt.wu_(defaultsOf(progFor).stepKg)})` }, { value: true, label: 'Its own' }]" title="Increase by" style="width:auto"
            @update:model-value="(v) => setProg(progFor, { stepKg: v ? defaultsOf(progFor).stepKg : null })" /></div>
        <div v-if="progFor.progression?.stepKg != null" class="li"><div class="grow"><div class="t">Its own increase</div></div>
          <NumStep :value="wNum(progFor.progression.stepKg)" :step="fmt.wu === 'lb' ? 1 : 0.5" :min="fmt.wu === 'lb' ? 0.5 : 0.25" :max="100" :unit="fmt.wu" label="its own increase" @set="(v) => setProg(progFor, { stepKg: fmt.toKg(v) })" /></div>
        <div class="li"><div class="grow"><div class="t">Lower the weight after</div><div class="s">{{ MISSED_HINT }}</div></div>
          <AppSelect :model-value="progFor.progression?.lowerAfter ?? null" :options="[{ value: null, label: `Default (${lowerAfterLabel(s.progression.lowerAfter)})` }, ...LOWER_AFTER]" title="Lower the weight after" style="width:auto"
            @update:model-value="(v) => setProg(progFor, { lowerAfter: v })" /></div>
      </div>
      <button v-if="ownProg(progFor)" class="btn tonal block pg-reset" @click="setProg(progFor, { mode: null, repsMin: null, repsMax: null, stepKg: null, lowerAfter: null })">Back to default</button>
    </Sheet>
  </div>
</template>

<style scoped>
@media (max-width: 860px) {
  .ov { grid-template-columns: 1fr !important; }
  .ph { flex-wrap: wrap; } .ph .grow { flex-basis: 100%; } .ph .acts { width: 100%; } .ph .acts .btn { flex: 1; justify-content: center; }
}
.tabs { align-items: center; }
.tabmeta { white-space: nowrap; padding-inline: 4px; }
.body { max-width: 860px; }
.starter, .plan-opt { margin-bottom: var(--spg); }
.pl-k { margin-bottom: 2px; }
.pg-intro { margin: 0 0 var(--hg); }
.pg-rows { margin-top: var(--hg); }
.pg-reset { margin-top: var(--hg); }
.st-t { font-size: 17px; font-weight: 600; }

.exlist { display: flex; flex-direction: column; gap: var(--spg); margin-bottom: var(--spg); }
.ex { text-align: start; }
/* not .ss: that is the settings-section class in sections.css, whose padding: 0 !important emptied the card */
.ex.sup { border-inline-start: 3px solid var(--acc); }
.exh { display: flex; align-items: center; gap: 8px; margin: -4px; }
.card.ex { cursor: pointer; }
.card.ex .exb { cursor: auto; }
.exh .dragh { color: var(--tx2); margin-inline-end: -4px; }
.exn { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; border: 0; background: none; color: var(--tx); text-align: start; cursor: pointer; padding: 4px 0; }
.exn .t { font-weight: 600; }
.exn .tiny { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.chev svg { transition: transform .2s; transform: rotate(-90deg); }
html.he .chev svg { transform: rotate(90deg); }
.chev.on svg { transform: none; }
.exb { margin-top: 12px; }

.setgrid > .vin { justify-self: center; }
.sk.r { background: var(--accc); color: var(--onc); cursor: pointer; }
.rrow .rpill { grid-column: 2 / -2; cursor: pointer; }
.rpill:hover { color: var(--tx); border-color: var(--acc); }

/* on the shaded panel a plain .seg would vanish: give it its own outline so it reads as a switch */
.seg.mini { margin: 0; flex: none; background: var(--s1); box-shadow: inset 0 0 0 1px var(--ol); }
.seg.mini button { padding: 6px 14px; font-size: 13px; min-height: 32px; min-width: 44px; }
.hint { display: inline-flex; align-items: center; gap: 4px; }
</style>
