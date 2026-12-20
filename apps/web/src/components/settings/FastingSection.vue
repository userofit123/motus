<script setup lang="ts">
// Settings → Fasting (M-301 round 3; there only while the optional feature "fasting" is on): everything fasting is set
// up with, in one place: the window new fasts start in, the schedule, reminders, fasting goals and the switch itself.
// The Fasting page is where fasts are started, ended and looked back on; its header opens this section.
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { FAST_PLAN_OPTS, FAST_PLANS, CUSTOM_FAST, FAST_MIN_H, FAST_MAX_H, fastPlanName } from "@motus/shared";
import { useSettings, saveSettings } from "../../api/queries";
import { useFmt } from "../../core/format";
import { featurePatch } from "../../core/workoutPrefs";
import { fastDaysText } from "../../core/fasting";
import ChoiceTiles from "../ChoiceTiles.vue";
import NumStep from "../NumStep.vue";
import FastScheduleSheet from "../FastScheduleSheet.vue";
import FastWindowBar from "../FastWindowBar.vue";

const router = useRouter();
const s = useSettings(), fmt = useFmt();
// switched off here (or on another device): the section goes, and Features is where it comes back
watch(() => !s.value.features.fasting, (off) => { if (off) router.replace("/settings/features"); }, { immediate: true });

// the window: one of the presets, hours of your own, or (not chosen) the last fast's
const LAST = "last";
const opts = [{ value: LAST, label: "Last used", hint: "The window of your last fast" }, ...FAST_PLAN_OPTS];
const win = computed({
  get: () => s.value.fastWindow?.plan ?? LAST,
  set: (v: string) => {
    if (v === LAST) return void saveSettings({ fastWindow: null });
    const preset = FAST_PLANS.find((p) => p.id === v);
    void saveSettings({ fastWindow: { plan: v, targetH: preset ? preset.hours : s.value.fastWindow?.targetH ?? 16 } });
  },
});
const sched = computed(() => s.value.fastSchedule);

// "16:8 · Every day · Starts and ends by itself", then the day as a bar with the fasting and eating times (as the
// Fasting page's "Your setup")
const scheduling = ref(false);
const schedText = computed(() => {
  const c = sched.value;
  if (!c.on) return "Off. Fast at the same time on the days you pick, and see how long is left to fast or eat.";
  return `${fastPlanName(c.plan, c.targetH)} · ${fastDaysText(fmt.value, c.days, s.value.firstDay)} · ${c.auto ? "Starts and ends by itself" : "You start and end each fast"}`;
});
</script>

<template>
  <p class="muted" style="margin:0">How you fast: your window, an optional schedule and reminders. Start and end fasts, and see how they went, on the <button class="lnk inl" @click="router.push('/fasting')">Fasting page</button>.</p>

  <div class="sh"><h2>Your fasting window</h2></div>
  <!-- a schedule brings its own window: one window at a time, changed only in the schedule's Edit -->
  <div v-if="sched.on" class="card">
    <div class="li"><div class="grow"><div class="t">{{ fastPlanName(sched.plan, sched.targetH) }}</div><div class="s">Set by your schedule while it is on</div></div></div>
  </div>
  <div v-else class="card">
    <div class="fld"><ChoiceTiles v-model="win" :options="opts" label="Your fasting window" min="max(120px, calc(25% - 8px))" /></div>
    <div v-if="win === CUSTOM_FAST" class="fld"><label>Hours without food</label>
      <NumStep :value="s.fastWindow?.targetH ?? 16" :min="FAST_MIN_H" :max="FAST_MAX_H" unit="h" label="Hours without food" @set="(v) => saveSettings({ fastWindow: { plan: CUSTOM_FAST, targetH: v } })" /></div>
    <p class="tiny" style="margin:0">New fasts start in this window, wherever you tap Start. To give one fast another window, use Change window in its ⋮ menu.</p>
  </div>

  <div class="sh"><h2>Schedule</h2></div>
  <div class="card">
    <div class="li"><div class="grow"><div class="t">Fast on a schedule</div><div class="s">{{ schedText }}</div></div><button class="qb acc" @click="scheduling = true">{{ sched.on ? "Edit" : "Set up" }}</button></div>
    <FastWindowBar v-if="sched.on" class="fs-bar" :target-h="sched.targetH" :start="sched.start" />
  </div>
  <p v-if="sched.on" class="tiny">Cancel or postpone a fast, or end one early, on the <button class="lnk inl" @click="router.push('/fasting')">Fasting page</button>.</p>

  <div class="sh"><h2>Reminders and goals</h2></div>
  <div class="card">
    <label class="tgl"><div class="grow"><div class="t">Reminders</div><div class="s">When a fast reaches its length and 30 min before your eating window closes, in the Android app</div></div>
      <span class="tg"><input type="checkbox" :checked="s.notifications.fasting" @change="saveSettings({ notifications: { fasting: ($event.target as HTMLInputElement).checked } })" /></span></label>
    <div class="li"><div class="grow"><div class="t">Fasting goals</div><div class="s">How often you fast the full length, or how many hours you fast, such as 5 fasts a week</div></div><button class="qb acc" @click="router.push('/goals')">Open</button></div>
  </div>

  <div class="sh"><h2>Fasting on or off</h2></div>
  <div class="card">
    <label class="tgl"><div class="grow"><div class="t">Fasting</div><div class="s">The Fasting page, its Home card and Start fasting. Switched off, they're hidden and your fasts are kept.</div></div>
      <span class="tg"><input type="checkbox" checked @change="saveSettings(featurePatch('fasting', ($event.target as HTMLInputElement).checked))" /></span></label>
  </div>
  <FastScheduleSheet v-if="scheduling" @close="scheduling = false" />
</template>

<style scoped>
/* the schedule's day under its row, on the row's left edge */
.fs-bar { margin-top: var(--hg); padding-inline: 4px; }
</style>
