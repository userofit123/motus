<script setup lang="ts">
// Settings (requirement 15), in sections: a list on the left on a computer, one screen per section on a phone.
import { goBack } from "../core/leave";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { READY_FEATURES, EQUIPMENT, NOTE_TAGS_DEFAULT, workdaysOf, weekdayOrder, fromKg, toKg, progressionDefaultsOf, type Settings } from "@motus/shared";
import { WEEKDAYS } from "../core/goals";
import { useMe, useSettings, useHealthAvailable, saveSettings, loaded } from "../api/queries";
import { session, signOut } from "../core/session";
import { isPhone, layoutChoice, setLayout } from "../core/device";
import { appearanceOpen } from "../core/ui";
import { prompt } from "../core/ask";
import { toast } from "../core/toast";
import { askNotificationPermission, notificationState, isNativeApp, type NotificationState } from "../workout/native";
import Icon from "../components/Icon.vue";
import RestPicker from "../components/RestPicker.vue";
import AppSelect from "../components/AppSelect.vue";
import NumStep from "../components/NumStep.vue";
import RadioList from "../components/RadioList.vue";
import { PROGRESSION_MODES, LOWER_AFTER, MISSED_HINT, PROGRESSION_INTRO, RANGE_BOTTOM_HINT, RANGE_TOP_HINT } from "../core/progression";
import PrefRow from "../components/PrefRow.vue";
import { prefGroups, featurePatch } from "../core/workoutPrefs";
import { previewVoice } from "../workout/runtime";
import VoiceRows from "../components/VoiceRows.vue";
import ChoiceTiles from "../components/ChoiceTiles.vue";
import Menu from "../components/Menu.vue";
import BackupSection from "../components/settings/BackupSection.vue";
import ActivityTypesSection from "../components/settings/ActivityTypesSection.vue";
import AccountSection from "../components/settings/AccountSection.vue";
import DataSection from "../components/settings/DataSection.vue";
import AdminSection from "../components/settings/AdminSection.vue";
import AppVersionsSection from "../components/settings/AppVersionsSection.vue";
import ChangelogSection from "../components/settings/ChangelogSection.vue";
import AccountsSection from "../components/settings/AccountsSection.vue";
import CalendarSection from "../components/settings/CalendarSection.vue";
import IntegrationsSection from "../components/settings/IntegrationsSection.vue";
import ActivityLogSection from "../components/settings/ActivityLogSection.vue";
import HealthImportsSection from "../components/settings/HealthImportsSection.vue";
import FastingSection from "../components/settings/FastingSection.vue";
import { native } from "../core/device";

const route = useRoute(), router = useRouter();
const me = useMe();
const s = useSettings();
// imported data stays reachable (Integrations) when Health Connect is off here, e.g. in a browser
const avail = useHealthAvailable();
const sec = computed(() => String(route.params.section || (isPhone.value ? "" : "account")));
// the sections in groups, so the list reads as a few short ones: [key, name, icon, what's in it]
type Section = [key: string, name: string, icon: string, hint: string];
// what Integrations holds, named after the features that are on
const integrationsHint = computed(() => [s.value.features.healthConnect && "Health Connect", s.value.features.apiTokens && "API tokens", s.value.features.mcp && "Ask Claude", !s.value.features.healthConnect && avail.data.value?.imports && "Imported data"].filter(Boolean).join(", "));
const GROUPS = computed<[string, Section[]][]>(() => [
  ["You", [["account", "Account", "user", "Name, password, devices, sync"],
    // the apps keep several servers and on-device accounts; in a browser the server is the site, so this only names it
    (globalThis as any).motusNative?.accounts ? ["accounts", "Servers & accounts", "server", "Switch, add or remove a server"] : ["accounts", "Server", "server", location.host]]],
  ["Training", [["workout", "Workout defaults", "dumbbell", "Rest times, sets, timer, sounds, progression"], ["activities", "Activity types", "walk", "Walk, run, ride and your own"],
    // fasting is set up in one place while it is on
    ...(s.value.features.fasting ? [["fasting", "Fasting", "clock", "Fasting window, schedule, reminders"] as Section] : []), ["features", "Features", "sparkle", "Switch extras on or off"]]],
  ["App", [["units", "Units & formats", "scale", "kg or lb, dates, work week"], ["appearance", "Appearance", "palette", "Colours, style, layout"], ["notifications", "Notifications", "bell", s.value.features.fasting ? "Planned workouts, fasting" : "Planned workouts"]]],
  ["Your data", [["backup", "Backup & restore", "download", "A copy of everything"], ["data", "Export & import", "upload", "Motus files, CSV, other apps"], ["log", "Activity log", "history", "Everything you changed"], ["calendar", "Calendar", "calendar", "Add it to your calendar app"],
    // what comes in from outside (Health Connect) or goes out (API tokens, Ask Claude) is your data too
    ...(s.value.features.apiTokens || s.value.features.mcp || s.value.features.healthConnect || avail.data.value?.imports ? [["integrations", "Integrations", "link", integrationsHint.value] as Section] : [])]],
  ["About", [["versions", "App & versions", "refresh", "Installed version, downloads"], ["changelog", "What's new", "sparkle", "Release notes"],
    ...(session.user?.role === "admin" ? [["admin", "Server admin", "server", "People, invites, sign-ups"] as Section] : []), ["about", "About Motus", "info", "Version, credits"]]],
]);
const SECTIONS = computed(() => GROUPS.value.flatMap(([, xs]) => xs));
// screens inside a section, reached from a row there: [the section they belong to, their name]
const SUBS: Record<string, [parent: string, name: string]> = { health: ["integrations", "Imported data"] };
const sub = computed(() => SUBS[sec.value]);
const title = computed(() => sub.value?.[1] ?? SECTIONS.value.find((x) => x[0] === sec.value)?.[1] ?? (sec.value === "integrations" ? "Integrations" : undefined));
const parentName = computed(() => (sub.value ? SECTIONS.value.find((x) => x[0] === sub.value![0])?.[1] ?? "Settings" : "Settings"));
const go = (k: string) => router.push(`/settings/${k}`);
const DAY_OPTS = computed(() => weekdayOrder(s.value.firstDay).map((d) => ({ value: d, label: WEEKDAYS[d]!.slice(0, 3) })));
const set = (patch: Record<string, unknown>) => saveSettings(patch);
// Voice cues switched on here are ready to hear at once (featurePatch turns on their setting and Play sounds; Play sounds
// switched on unasked is said), and an example is spoken now, as by their own switch, so you know straight away whether
// this device can speak them
function setFeature(id: string, on: boolean) {
  const soundWasOff = !s.value.workout.sound;
  void set(featurePatch(id, on));
  // fasting just switched on: its own settings (window, schedule) are one tap away
  if (id === "fasting" && on) toast("Fasting is on. Pick your fasting window and schedule?", { action: { label: "Set up", run: () => go("fasting") }, ms: 6000 });
  if (id !== "voice" || !on) return;
  if (soundWasOff) toast("Voice cues and Play sounds are on: the voice comes after the rest over sound", { ms: 6000 });
  previewVoice(s.value.workout);
}
// Progression's steps are kept in kg and shown in your weight unit
const wIn = (kg: number) => Math.round(fromKg(kg, s.value.units.weight) * 100) / 100;
const kgOf = (v: number) => toKg(v, s.value.units.weight);
// the weight steps in use: a step not chosen shows the weight unit's default
const steps = computed(() => progressionDefaultsOf(s.value));
const w = computed(() => s.value.workout);

// units
function system(v: "metric" | "imperial") { set({ units: v === "metric" ? { system: v, weight: "kg", distance: "km", length: "cm" } : { system: v, weight: "lb", distance: "mi", length: "in" } }); }
const sec2 = (v: number) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
// the four rests set as m:ss; a stretch has its own pair (back into position, then on to the next stretch)
type RestKey = "restBetweenSetsS" | "restAfterExerciseS" | "restStretchBetweenS" | "restStretchAfterS";
const REST_TITLE: Record<RestKey, string> = { restBetweenSetsS: "Rest between sets", restAfterExerciseS: "Rest after an exercise",
  restStretchBetweenS: "Rest between sets", restStretchAfterS: "Rest after a stretch" };
async function editRest(k: RestKey) {
  const v = await prompt(REST_TITLE[k], { value: sec2(w.value[k]), placeholder: "m:ss" });
  if (!v) return; const m = /^(\d+):(\d{1,2})$/.exec(v.trim()); const secs = m ? +m[1]! * 60 + +m[2]! : Number(v);
  if (Number.isFinite(secs)) set({ workout: { [k]: secs } });
}
// rest after warm-up, drop and to-failure sets; unset follows "Rest between sets"
const KIND_REST: [k: "warmup" | "drop" | "failure", label: string][] = [["warmup", "Rest after a warm-up set"], ["drop", "Rest after a drop set"], ["failure", "Rest after a set to failure"]];
const kindRest = ref<null | "warmup" | "drop" | "failure">(null);
function pickKindRest(v: number | null) { set({ workout: { restByKindS: { [kindRest.value!]: v } } }); kindRest.value = null; }
async function editPlates() {
  const k = s.value.units.weight === "kg" ? "platesKg" : "platesLb";
  const v = await prompt("Your plates", { value: (s.value[k] as number[]).join(", "), text: `In ${s.value.units.weight}, separated by commas.` });
  if (v) set({ [k]: v.split(/[ ,]+/).map(Number).filter((x) => x > 0) });
}
// the switches, in the same groups, order and words as the Workout settings popup (core/workoutPrefs.ts)
const prefs = computed(() => prefGroups(s.value));
// quick tags for notes: the list replaces as a whole (lists aren't merged), so every change sends all of it
const tagsOf = () => s.value.noteTags ?? [];
function setTags(list: string[], msg: string) { set({ noteTags: list }); toast(msg); }
async function addNoteTag() {
  const t = (await prompt("New tag", { placeholder: "e.g. Grip", ok: "Add" }))?.trim().slice(0, 40); if (!t) return;
  if (tagsOf().some((x) => x.toLowerCase() === t.toLowerCase())) return toast(`"${t}" is already there`);
  setTags([...tagsOf(), t], `Tag "${t}" added`);
}
async function renameNoteTag(i: number) {
  const t = (await prompt("Rename tag", { value: tagsOf()[i], ok: "Save" }))?.trim().slice(0, 40); if (!t || t === tagsOf()[i]) return;
  setTags(tagsOf().map((x, k) => (k === i ? t : x)), "Tag renamed");
}
function moveNoteTag(i: number, d: number) { const l = [...tagsOf()]; [l[i], l[i + d]] = [l[i + d]!, l[i]!]; setTags(l, "Tags reordered"); }
const removeNoteTag = (i: number) => setTags(tagsOf().filter((_, k) => k !== i), `Tag "${tagsOf()[i]}" removed`);
// gym profiles
async function addGym() {
  const name = await prompt("Gym name", { placeholder: "e.g. Home, Work gym" }); if (!name) return;
  set({ gyms: [...s.value.gyms, { id: crypto.randomUUID(), name, equipment: [...EQUIPMENT] }], activeGym: s.value.activeGym ?? undefined });
}
const setEquip = (g: any, equipment: string[]) => set({ gyms: s.value.gyms.map((x) => (x.id === g.id ? { ...x, equipment } : x)) });
const EQUIP_OPTS = EQUIPMENT.map((q) => ({ value: q, label: q.replace(/\b\w/g, (c) => c.toUpperCase()) }));
const delGym = (g: any) => set({ gyms: s.value.gyms.filter((x) => x.id !== g.id), activeGym: s.value.activeGym === g.id ? null : s.value.activeGym });
const groups = computed(() => { const m = new Map<string, typeof READY_FEATURES>(); for (const f of READY_FEATURES) m.set(f.group, [...(m.get(f.group) ?? []), f]); return [...m]; });
// only the notifications the app actually sends are offered
const NOTIF = computed<[keyof Settings["notifications"], string, string][]>(() => [["scheduled", "Planned workouts", "Before a routine's scheduled time, in the Android app"],
  ...(s.value.features.fasting ? [["fasting", "Fasting", "When a fast reaches its length and 30 min before your eating window closes, in the Android app"] as [keyof Settings["notifications"], string, string]] : [])]);
// asked of Android in the app (its web view has no browser notifications, which used to read as "Not available here"),
// of the browser otherwise
const notifPerm = ref<NotificationState | null>(null);
// on a phone, the system's own permission screen can come up over the app; coming back, show what was chosen there
const readPerm = () => { void notificationState().then((v) => (notifPerm.value = v)); };
readPerm();
async function allowNotifications() { try { await askNotificationPermission(); } finally { readPerm(); } }
onMounted(() => { addEventListener("focus", readPerm); document.addEventListener("visibilitychange", readPerm); });
onBeforeUnmount(() => { removeEventListener("focus", readPerm); document.removeEventListener("visibilitychange", readPerm); });
// show the page once its data is in, all at once
await loaded(me);
</script>

<template>
  <div class="page">
    <div class="ph"><div><button v-if="isPhone && sec" class="back" @click="goBack(router, sub ? `/settings/${sub[0]}` : '/settings')"><Icon name="left" :size="16" /><span>{{ parentName }}</span></button><h1>{{ isPhone && sec ? title : "Settings" }}</h1></div></div>
    <div :class="isPhone ? '' : 'grid'" :style="isPhone ? undefined : { gridTemplateColumns: '220px minmax(0,1fr)', alignItems: 'start' }">
      <!-- phone: the groups as short lists, each row saying what's inside -->
      <div v-if="isPhone && !sec">
        <template v-for="([g, xs], gi) in GROUPS" :key="g">
          <div class="sh" :class="{ first: gi === 0 }"><h2>{{ g }}</h2></div>
          <div class="card flush">
            <div v-for="[k, l, ic, h] in xs" :key="k" class="li click" @click="go(k)"><span class="bi sg"><Icon :name="ic" :size="17" /></span><div class="grow"><div class="t">{{ l }}</div><div class="s">{{ h }}</div></div><Icon name="right" :size="16" class="muted" /></div>
          </div>
        </template>
        <div class="card flush spt"><div class="li click" @click="signOut()"><span class="bi sg"><Icon name="logout" :size="17" /></span><span class="grow t">Sign out</span></div></div>
      </div>
      <!-- computer: the same groups down the side -->
      <!-- a div, not <nav>: the app's <nav> styles are the side rail's -->
      <div v-else-if="!isPhone" class="card snav" role="navigation" aria-label="Settings sections">
        <template v-for="[g, xs] in GROUPS" :key="g">
          <div class="sng">{{ g }}</div>
          <button v-for="[k, l, ic] in xs" :key="k" type="button" class="sni" :class="{ on: sec === k || sub?.[0] === k }" :aria-current="sec === k ? 'page' : undefined" @click="go(k)"><Icon :name="ic" :size="17" /><span>{{ l }}</span></button>
        </template>
      </div>

      <Transition name="sw" mode="out-in"><div v-if="sec" :key="sec" class="stack">
        <AccountSection v-if="sec === 'account'" />
        <template v-else-if="sec === 'units'">
          <div class="card">
            <div class="fld"><label>Measurement system</label><div class="seg block"><button :class="{ on: s.units.system === 'metric' }" @click="system('metric')">Metric</button><button :class="{ on: s.units.system === 'imperial' }" @click="system('imperial')">Imperial</button></div></div>
            <div class="frow">
              <div class="fld"><label>Weight</label><AppSelect :model-value="s.units.weight" :options="['kg', 'lb']" title="Weight" @update:model-value="(v) => set({ units: { weight: v } })" /></div>
              <div class="fld"><label>Distance</label><AppSelect :model-value="s.units.distance" :options="[{ value: 'km', label: 'km' }, { value: 'mi', label: 'miles' }]" title="Distance" @update:model-value="(v) => set({ units: { distance: v } })" /></div>
              <div class="fld"><label>Body measurements</label><AppSelect :model-value="s.units.length" :options="[{ value: 'cm', label: 'cm' }, { value: 'in', label: 'inches' }]" title="Body measurements" @update:model-value="(v) => set({ units: { length: v } })" /></div>
            </div>
            <p class="tiny">Your data is stored in kg and metres, so switching never changes what you logged.</p>
          </div>
          <div class="card">
            <div class="frow">
              <div class="fld"><label>First day of the week</label><AppSelect :model-value="s.firstDay" :options="[{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }]" title="First day of the week" @update:model-value="(v) => set({ firstDay: v })" /></div>
              <div class="fld"><label>Dates</label><AppSelect :model-value="s.dateFormat" :options="[{ value: 'dmy', label: '31 Dec 2026' }, { value: 'mdy', label: 'Dec 31, 2026' }, { value: 'ymd', label: '2026-12-31' }]" title="Dates" @update:model-value="(v) => set({ dateFormat: v })" /></div>
              <div class="fld"><label>Clock</label><AppSelect :model-value="s.clock" :options="[{ value: '24', label: '24-hour' }, { value: '12', label: '12-hour' }]" title="Clock" @update:model-value="(v) => set({ clock: v })" /></div>
            </div>
            <!-- for goals that count on workdays; until chosen it follows the first day of the week -->
            <div class="fld" style="margin-bottom:0"><label>Work week</label><ChoiceTiles :model-value="workdaysOf(s)" :options="DAY_OPTS" multiple compact min="56px" label="Work week" @update:model-value="(v) => set({ workdays: [...v].sort() })" />
              <p class="tiny" style="margin-top:6px">{{ s.workdays?.length ? "Your choice." : `From the first day of the week: ${s.firstDay === 0 ? "Sunday to Thursday" : "Monday to Friday"}.` }} Used by goals that count on workdays.
                <button v-if="s.workdays?.length" class="lnk inl" @click="set({ workdays: null })">Follow the first day again</button></p></div>
          </div>
        </template>

        <template v-else-if="sec === 'workout'">
          <p class="muted" style="margin:0">How every workout starts out. A routine or an exercise can set its own rest, numbers, timer and progression; these apply wherever it doesn't.</p>
          <div class="sh"><h2>Rest</h2></div>
          <div class="card">
            <div class="li"><div class="grow"><div class="t">{{ REST_TITLE.restBetweenSetsS }}</div><div class="s">When an exercise has no rest of its own</div></div><button class="qb acc" @click="editRest('restBetweenSetsS')">{{ sec2(w.restBetweenSetsS) }}</button></div>
            <div class="li"><div class="grow"><div class="t">{{ REST_TITLE.restAfterExerciseS }}</div><div class="s">The longer break before the next exercise</div></div><button class="qb acc" @click="editRest('restAfterExerciseS')">{{ sec2(w.restAfterExerciseS) }}</button></div>
            <template v-if="s.features.setTypes">
              <div v-for="[k, l] in KIND_REST" :key="k" class="li"><div class="grow"><div class="t">{{ l }}</div><div class="s">{{ w.restByKindS?.[k] == null ? "Same as between sets" : "When a routine doesn't set its own" }}</div></div>
                <button class="qb acc" @click="kindRest = k">{{ w.restByKindS?.[k] == null ? sec2(w.restBetweenSetsS) : sec2(w.restByKindS[k]!) }}</button></div>
            </template>
          </div>
          <div class="sh"><h2>Rest for stretches</h2></div>
          <div class="card">
            <div class="li"><div class="grow"><div class="t">{{ REST_TITLE.restStretchBetweenS }}</div><div class="s">When a stretch has no rest of its own</div></div><button class="qb acc" @click="editRest('restStretchBetweenS')">{{ sec2(w.restStretchBetweenS) }}</button></div>
            <div class="li"><div class="grow"><div class="t">{{ REST_TITLE.restStretchAfterS }}</div><div class="s">The break before the next exercise</div></div><button class="qb acc" @click="editRest('restStretchAfterS')">{{ sec2(w.restStretchAfterS) }}</button></div>
          </div>
          <template v-for="g in prefs" :key="g.id">
            <div class="sh"><h2>{{ g.title }}</h2></div>
            <div class="card"><template v-for="r in g.rows" :key="r.key"><PrefRow :row="r" :value="w[r.key]" :prefs="w" @set="set({ workout: { [r.key]: $event } })" />
              <!-- what speaks Voice cues on this device and whether it works, right under their switch while it's on -->
              <VoiceRows v-if="r.key === 'voice' && w.voice && w.sound" :prefs="w" /></template></div>
          </template>
          <div class="sh"><h2>Progression</h2></div>
          <div class="card">
            <p class="tiny prog-intro">{{ PROGRESSION_INTRO }}.<br />An exercise can have its own progression in the routine's editor.</p>
            <RadioList :model-value="s.progression.mode" :options="PROGRESSION_MODES" @update:model-value="(v) => set({ progression: { mode: v } })" />
            <!-- one row per end of the range, each with one stepper like the increase rows: two steppers side by side
                 don't fit beside a label on a phone -->
            <div class="li"><div class="grow"><div class="t">Rep range, bottom</div><div class="s">{{ RANGE_BOTTOM_HINT }}</div></div>
              <NumStep :value="s.progression.repsMin" :min="1" :max="100" unit="reps" label="bottom of the rep range" @set="(v) => set({ progression: { repsMin: v, repsMax: Math.max(v, s.progression.repsMax) } })" /></div>
            <div class="li"><div class="grow"><div class="t">Rep range, top</div><div class="s">{{ RANGE_TOP_HINT }}</div></div>
              <NumStep :value="s.progression.repsMax" :min="1" :max="100" unit="reps" label="top of the rep range" @set="(v) => set({ progression: { repsMax: v, repsMin: Math.min(v, s.progression.repsMin) } })" /></div>
            <div class="li"><div class="grow"><div class="t">Increase by, both sides together</div><div class="s">How much the weight goes up when you progress: barbell, machine, both arms or legs at once</div></div>
              <NumStep :value="wIn(steps.stepKg)" :step="s.units.weight === 'lb' ? 1 : 0.5" :min="s.units.weight === 'lb' ? 0.5 : 0.25" :max="100" :unit="s.units.weight" label="increase by, both sides together" @set="(v) => set({ progression: { stepKg: kgOf(v) } })" /></div>
            <div class="li"><div class="grow"><div class="t">Increase by, one side at a time</div><div class="s">How much the weight goes up when you progress: exercises with left and right sets, or one-sided ones</div></div>
              <NumStep :value="wIn(steps.stepOneSideKg)" :step="s.units.weight === 'lb' ? 1 : 0.5" :min="s.units.weight === 'lb' ? 0.5 : 0.25" :max="100" :unit="s.units.weight" label="increase by, one side at a time" @set="(v) => set({ progression: { stepOneSideKg: kgOf(v) } })" /></div>
            <div class="li"><div class="grow"><div class="t">Lower the weight after</div><div class="s">{{ MISSED_HINT }}</div></div>
              <AppSelect :model-value="s.progression.lowerAfter" :options="LOWER_AFTER" title="Lower the weight after" style="width:auto" @update:model-value="(v) => set({ progression: { lowerAfter: v } })" /></div>
          </div>
          <div class="sh"><h2>Weights</h2></div>
          <div class="card">
            <div class="li"><div class="grow"><div class="t">Weight step</div><div class="s">How much - and + change the weight</div></div>
              <NumStep :value="s.increments[s.units.weight]" :step="s.units.weight === 'lb' ? 1 : 0.5" :min="s.units.weight === 'lb' ? 0.5 : 0.25" :max="100" :unit="s.units.weight" label="weight step" @set="(v) => set({ increments: { [s.units.weight]: v } })" /></div>
            <div v-if="s.features.plates || s.features.warmupCalc" class="li"><div class="grow"><div class="t">Bar weight</div></div>
              <NumStep :value="s.units.weight === 'lb' ? Math.round(wIn(s.barKg)) : wIn(s.barKg)" :step="s.units.weight === 'lb' ? 1 : 0.5" :min="1" :max="100" :unit="s.units.weight" label="bar weight" @set="(v) => set({ barKg: kgOf(v) })" /></div>
            <div v-if="s.features.plates" class="li"><div class="grow"><div class="t">Your plates</div><div class="s">{{ (s.units.weight === "kg" ? s.platesKg : s.platesLb).join(", ") }} {{ s.units.weight }}</div></div><button class="qb acc" @click="editPlates">Edit</button></div>
          </div>
          <div class="sh"><h2>Note tags</h2><button class="lnk" @click="addNoteTag">Add</button></div>
          <div class="card">
            <p class="tiny" style="margin:0 0 6px">Offered as quick tags when you write a note. Notes you already tagged keep their tags.</p>
            <div v-for="(t, i) in s.noteTags" :key="t" class="li"><span class="grow">{{ t }}</span>
              <Menu :label="`${t} options`" :items="[{ label: 'Rename', icon: 'edit', run: () => renameNoteTag(i) }, { label: 'Move up', icon: 'up', sep: true, hidden: i === 0, run: () => moveNoteTag(i, -1) }, { label: 'Move down', icon: 'down', hidden: i === s.noteTags.length - 1, run: () => moveNoteTag(i, 1) }, { label: 'Remove', icon: 'trash', danger: true, sep: true, run: () => removeNoteTag(i) }]" /></div>
            <div v-if="!s.noteTags.length" class="li"><span class="grow tiny">No tags. Add your own, or bring back the starting ones.</span><button class="qb acc" @click="setTags([...NOTE_TAGS_DEFAULT], 'Starting tags restored')">Restore</button></div>
          </div>
          <template v-if="s.features.gyms">
            <div class="sh"><h2>Gyms</h2><button class="lnk" @click="addGym">Add</button></div>
            <div v-if="!s.gyms.length" class="card tiny">Add the places you train and what equipment each has; adding exercises then shows what's there.</div>
            <div v-for="g in s.gyms" :key="g.id" class="card">
              <div class="row hgap"><b class="grow">{{ g.name }}</b><button class="btn s" :class="{ o: s.activeGym !== g.id }" @click="set({ activeGym: g.id })">{{ s.activeGym === g.id ? "Here now" : "I'm here" }}</button><button class="qb danger" @click="delGym(g)">Remove</button></div>
              <ChoiceTiles :model-value="g.equipment" :options="EQUIP_OPTS" multiple compact :label="`Equipment at ${g.name}`" @update:model-value="(v) => setEquip(g, v)" />
            </div>
          </template>
        </template>

        <template v-else-if="sec === 'features'">
          <p class="muted" style="margin:0">Motus shows only what you use. Switch on what you want; switched off, a feature is gone from every screen.</p>
          <template v-for="[g, fs] in groups" :key="g"><div class="sh"><h2>{{ g }}</h2></div>
            <div class="card"><label v-for="f in fs" :key="f.id" class="tgl"><div class="grow"><div class="t">{{ f.name }}</div><div class="s">{{ f.desc }}</div></div><span class="tg"><input type="checkbox" :checked="!!s.features[f.id]" @change="setFeature(f.id, ($event.target as HTMLInputElement).checked)" /></span></label></div></template>
        </template>

        <template v-else-if="sec === 'appearance'">
          <div class="card">
            <div class="li"><div class="grow"><div class="t">Colours, background, style and layout</div><div class="s">The Appearance panel</div></div><button class="btn s" data-theme-open @click.stop="appearanceOpen = true">Open</button></div>
            <div class="li"><div class="grow"><div class="t">Layout</div><div class="s">Phone or computer layout, or choose by screen size</div></div>
              <AppSelect :model-value="layoutChoice" :options="[{ value: 'auto', label: 'Automatic' }, { value: 'desktop', label: 'Computer' }, { value: 'phone', label: 'Phone' }]" title="Layout" style="width:auto" @update:model-value="setLayout" /></div>
          </div>
        </template>

        <template v-else-if="sec === 'notifications'">
          <div class="card">
            <div class="li"><div class="grow"><div class="t">Notifications on this device</div><div class="s">{{ notifPerm === "granted" ? "Allowed: workouts, rests, activities and the interval timer show while they run" : notifPerm === "denied" ? (isNativeApp() ? "Blocked: allow them for Motus in the phone's settings" : "Blocked in your browser settings") : notifPerm === "unsupported" ? (isNativeApp() ? "Couldn't check notifications. Try again or check the phone's settings for Motus" : "This browser can't show notifications") : notifPerm === "prompt" ? "Not allowed yet" : "-" }}</div></div><button v-if="notifPerm === 'prompt'" class="btn s" @click="allowNotifications">Allow</button></div>
            <label v-for="[k, l, d] in NOTIF" :key="k" class="tgl"><div class="grow"><div class="t">{{ l }}</div><div v-if="d" class="s">{{ d }}</div></div><span class="tg"><input type="checkbox" :checked="s.notifications[k]" @change="set({ notifications: { [k]: ($event.target as HTMLInputElement).checked } })" /></span></label>
          </div>
          <p class="tiny">Sounds and vibration when a rest ends are in <button class="lnk inl" @click="go('workout')">Workout defaults</button>.</p>
        </template>

        <ActivityTypesSection v-else-if="sec === 'activities'" />
        <BackupSection v-else-if="sec === 'backup'" />
        <DataSection v-else-if="sec === 'data'" />
        <ActivityLogSection v-else-if="sec === 'log'" />
        <AppVersionsSection v-else-if="sec === 'versions'" />
        <ChangelogSection v-else-if="sec === 'changelog'" />
        <AccountsSection v-else-if="sec === 'accounts'" />
        <CalendarSection v-else-if="sec === 'calendar'" />
        <IntegrationsSection v-else-if="sec === 'integrations'" />
        <HealthImportsSection v-else-if="sec === 'health'" />
        <FastingSection v-else-if="sec === 'fasting'" />
        <AdminSection v-else-if="sec === 'admin'" />

        <template v-else-if="sec === 'about'">
          <div class="card">
            <div class="li"><div class="grow"><div class="t">Motus</div><div class="s">Version {{ session.version }} · API level {{ session.apiLevel }}</div></div></div>
            <div class="li"><div class="grow"><div class="t">Exercise library</div><div class="s">free-exercise-db by yuhonas, released to the public domain (Unlicense)</div></div></div>
            <div class="li"><div class="grow"><div class="t">Look and feel</div><div class="s">From Money Manager. Fonts: Inter and Nunito (SIL Open Font License)</div></div></div>
            <div class="li"><div class="grow"><div class="t">Voice cues</div><div class="s">Flite by Carnegie Mellon University, Motus's own voice for devices without one (BSD-style license)</div></div></div>
            <div class="li"><div class="grow"><div class="t">Source</div><div class="s">github.com/userofit123/motus</div></div></div>
          </div>
        </template>
      </div></Transition>
    </div>
    <RestPicker v-if="kindRest" :title="KIND_REST.find((x) => x[0] === kindRest)![1]" :value="w.restByKindS?.[kindRest] ?? null" :default-label="`Same as between sets (${sec2(w.restBetweenSetsS)})`" @close="kindRest = null" @pick="pickKindRest" />
  </div>
</template>

<style scoped>
.prog-intro { margin: 0 0 var(--hg); }
/* the computer's section list: small group names over plain rows, the open one filled */
.snav { position: sticky; top: calc(24px + var(--st)); padding: calc(var(--cpy) / 2); display: flex; flex-direction: column; gap: 1px; }
/* the group names and rows share one side inset, and the first group name sits that far below the top too, so the
   list's space is even all round (a 4px top here left it closer to the top than to the sides) */
.sng { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: var(--tx2); padding: calc(var(--cpx) - 4px) calc(var(--cpx) - 4px) 4px; }
.sni { display: flex; align-items: center; gap: 12px; padding: calc(var(--lpy) - 2px) calc(var(--cpx) - 4px); border: 0; background: none; border-radius: var(--r-sm); color: var(--tx); font: inherit; font-size: 14px; text-align: start; cursor: pointer; }
.sni:hover { background: var(--s2); }
.sni.on { background: var(--accc); color: var(--onc); font-weight: 600; }
.sni .ico { color: var(--tx2); }
.sni.on .ico { color: inherit; }
</style>
