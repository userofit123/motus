<script setup lang="ts">
// Panels any screen can open: Start, an exercise, a note, a reminder (new, or one in full), a past workout, an activity, body weight, Appearance, the schedule editor, a routine's History, a program's start date, what an exercise is tracked by.
import { exerciseSheet, noteSheet, reminderSheet, reminderView, logSheet, activitySheet, bodySheet, dailySheet, startOpen, scheduleSheet, historySheet, programStartSheet, trackSheet } from "../core/ui";
import ScheduleEditor from "../components/ScheduleEditor.vue";
import RoutineHistory from "./RoutineHistory.vue";
import ProgramStartSheet from "./ProgramStartSheet.vue";
import TrackSheet from "./TrackSheet.vue";
import Sheet from "../components/Sheet.vue";
import ExerciseView from "../components/ExerciseView.vue";
import StartSheet from "./StartSheet.vue";
import NoteSheet from "./NoteSheet.vue";
import ReminderSheet from "./ReminderSheet.vue";
import ReminderView from "./ReminderView.vue";
import LogWorkoutSheet from "./LogWorkoutSheet.vue";
import ActivitySheet from "./ActivitySheet.vue";
import BodySheet from "./BodySheet.vue";
import DailySheet from "./DailySheet.vue";
import AppearancePanel from "./AppearancePanel.vue";
import { useExercise } from "../api/queries";
import { computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useMe, useSettings } from "../api/queries";
import { maybeAutoBackup } from "../core/backup";
import { toast } from "../core/toast";
import { usePlannedReminders } from "../native/plannedNotifications";
import { useFastWidgets } from "../native/fastWidgets";
import { useFastReminders } from "../native/fastNotifications";
import { useFastAuto, useFastFeelStep, feelFor } from "../core/fasting";
import FastFeelSheet from "../components/FastFeelSheet.vue";
import { watchHealth } from "../native/health";
import CommandPalette from "./CommandPalette.vue";

const ex = useExercise(computed(() => exerciseSheet.value ?? ""));
// N starts a workout from anywhere on a computer
const key = (e: KeyboardEvent) => { if (e.key === "n" && !e.metaKey && !e.ctrlKey && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) startOpen.value = true; };
onMounted(() => addEventListener("keydown", key));
// an automatic backup when one is due (Settings → Backup)
const me = useMe(), settings = useSettings();
// planned workout notifications (Android app), following the switch and the planned days; only once the account's
// settings are in (null before: the defaults would have the switch on)
usePlannedReminders(() => (me.data.value ? settings.value.notifications.scheduled : null));
useFastWidgets(() => !!me.data.value);
// fasting (optional feature): reminders on the phone, the schedule's auto-start and auto-end, and "How did you feel?"
// once after a fast ends, however it ended
useFastReminders(() => (me.data.value ? settings.value.notifications.fasting : null));
useFastAuto(() => !!me.data.value);
useFastFeelStep();
let checked = false;
watch(settings, (s) => {
  if (checked || !s) return; checked = true;
  // steps, sleep, weight and workouts from Health Connect (Android app), while the feature is on
  watchHealth(() => !!settings.value.features.healthConnect);
  setTimeout(() => maybeAutoBackup(s.backup, false, (run) => toast("A backup is due", { action: { label: "Download", run }, ms: 12000 })), 4000);
});
onBeforeUnmount(() => removeEventListener("keydown", key));
</script>

<template>
  <StartSheet v-if="startOpen" @close="startOpen = false" />
  <Sheet v-if="exerciseSheet" :title="ex.data.value?.name ?? 'Exercise'" size="wide" @close="exerciseSheet = null"><ExerciseView :id="exerciseSheet" in-sheet /></Sheet>
  <NoteSheet v-if="noteSheet" :o="noteSheet" @close="noteSheet = null" />
  <ReminderSheet v-if="reminderSheet" :o="reminderSheet" @close="reminderSheet = null" />
  <ReminderView v-if="reminderView" :o="reminderView" @close="reminderView = null" />
  <ScheduleEditor v-if="scheduleSheet" :schedule="scheduleSheet" @close="scheduleSheet = null" />
  <RoutineHistory v-if="historySheet" :id="historySheet" @close="historySheet = null" />
  <ProgramStartSheet v-if="programStartSheet" :o="programStartSheet" @close="programStartSheet = null" />
  <TrackSheet v-if="trackSheet" :o="trackSheet" @close="trackSheet = null" />
  <LogWorkoutSheet v-if="logSheet" :o="logSheet" @close="logSheet = null" />
  <ActivitySheet v-if="activitySheet" :o="activitySheet" @close="activitySheet = null" />
  <BodySheet v-if="bodySheet" @close="bodySheet = false" />
  <DailySheet v-if="dailySheet" @close="dailySheet = false" />
  <FastFeelSheet v-if="feelFor" :fast="feelFor" first @close="feelFor = null" />
  <AppearancePanel />
  <CommandPalette v-if="settings.features.palette" />
</template>
