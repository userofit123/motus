<script setup lang="ts">
// What's running, on every other page: the workout in progress, a walk (run, ride…) being recorded and the interval timer.
// They may run at the same time (a walk to the gym, then the workout with intervals), so each gets its own bar with its
// own clock, and tapping one opens it. Each bar hides on its own page. `strip`: only the recording and the timer, as slim
// lines on the workout page, whose own bar at the bottom leaves no room for these.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useActive, useActivityTypes } from "../api/queries";
import { rest, restLeft, restActive, elapsed } from "../workout/runtime";
import { recording, recDistM, recElapsedS, recTypeName } from "../workout/recording";
import { iv, ivPhases, ivNow, ivRunning, PHASE_NAME } from "../workout/intervals";
import { useFmt } from "../core/format";
import { clock, fastPlanName, fastSeconds } from "@motus/shared";
import { useFastBar } from "../core/fasting";
import Icon from "../components/Icon.vue";
import { useSettings } from "../api/queries";
import { useLiveHr } from "../native/health";

const props = defineProps<{ strip?: boolean }>();
const active = useActive();
const types = useActivityTypes();
const fmt = useFmt();
const route = useRoute(), router = useRouter();
const showW = computed(() => !props.strip && !!active.data.value && route.name !== "workout");
const showR = computed(() => !!recording.value && route.name !== "record");
const showI = computed(() => ivRunning.value && route.name !== "timer");
// a fast under way (M-301): the time so far against its length, to the second like the other bars
const { running: fast, show: showF } = useFastBar();
const fastNow = ref(Date.now());
let fastTick: ReturnType<typeof setInterval> | undefined;
watch(showF, (on) => { clearInterval(fastTick); if (on) { fastNow.value = Date.now(); fastTick = setInterval(() => (fastNow.value = Date.now()), 1000); } }, { immediate: true });
onBeforeUnmount(() => clearInterval(fastTick));
const fastSoFar = computed(() => (fast.value ? fastSeconds(fast.value, fastNow.value) : 0));
const fastDone = computed(() => !!fast.value && fastSoFar.value >= fast.value.targetH * 3600);
const fastTo = computed(() => (fast.value ? (fastDone.value ? "Length reached" : `Ends ${fmt.value.time(new Date(Date.parse(fast.value.startedAt) + fast.value.targetH * 3600_000).toISOString())}`) : ""));
const fastGo = () => router.push(`/fasting/${fast.value!.id}`);
// two or more bars on a phone take less room each
const two = computed(() => [showW.value, showR.value, showI.value, showF.value].filter(Boolean).length > 1);
const recType = computed(() => (types.data.value ?? []).find((x: any) => x.slug === recording.value?.type));
const recIcon = computed(() => recType.value?.icon ?? "walk");
// the interval timer: the part it is in, the round, and the time left in that part
const ivPhase = computed(() => ivPhases.value[ivNow.value.index]);
const ivWhat = computed(() => (ivPhase.value ? `${PHASE_NAME[ivPhase.value.kind]} · Round ${ivPhase.value.round} of ${iv.cfg.rounds}` : ""));
const ivLeft = computed(() => clock(Math.ceil(ivNow.value.leftMs / 1000)));
// the band's newest heart rate (Android app, Health Connect on) in place of "Workout" or "Recording", by the rule every
// screen follows: over 10 minutes old, muted and with its age (M-291). It takes the label line's place, with a heart before it
// as on the other heart rate lines: at 360px the line has 154-177px beside the clock (98-154 with the clock at its widest),
// and the old "Workout in progress · 78 bpm · 25 min ago" needed about 234, so beside the label it wrapped and made this bar taller
// than the others; on its own "♥ 178 bpm · 25 min ago" needs about 131. Paused shows under the clock on every bar (as the
// workout's header shows it beside its clock), so the line never has to hold both and never says it twice. The same readers as the pages, so no
// extra reads.
const settings = useSettings();
const hcOn = () => !!settings.value.features.healthConnect;
const wHr = useLiveHr(() => active.data.value?.startedAt, () => hcOn() && showW.value).newest;
const rHr = useLiveHr(() => (recording.value ? new Date(recording.value.startedAt).toISOString() : null), () => hcOn() && showR.value && !props.strip).newest;
type Newest = typeof wHr.value;
// a screen reader hears the reading too, as the workout's header says it
const hrSay = (h: Newest) => (h ? `, heart rate ${h.bpm} bpm` + (h.fresh ? "" : `, measured ${h.ago}`) : "");
const recWhat = computed(() => (recType.value?.name ?? recTypeName()) + (recDistM.value >= 10 ? ` · ${fmt.value.num(fmt.value.distNum(recDistM.value), 2)} ${fmt.value.du}` : ""));
</script>

<template>
  <div v-if="strip" class="minibars strip-host">
    <Transition name="mb">
      <div v-if="showR" class="minibar mb-strip" role="button" :aria-label="`Recording ${recWhat}${recording!.pauseAt ? ', paused' : ''}. Open it`" @click="router.push('/activities/record')">
        <span class="mb-live" :class="{ paused: !!recording!.pauseAt }"><Icon :name="recIcon" :size="15" /></span>
        <div class="grow ellipsis"><b>{{ recording!.pauseAt ? "Paused" : "Recording" }}</b> · {{ recWhat }}</div>
        <b class="mb-num">{{ clock(recElapsedS) }}</b><Icon name="right" :size="16" />
      </div>
    </Transition>
    <Transition name="mb">
      <div v-if="showI" class="minibar mb-strip" role="button" :aria-label="`Interval timer: ${ivWhat}${iv.pausedAt != null ? ', paused' : ''}. Open it`" @click="router.push('/timer')">
        <span class="mb-live" :class="{ paused: iv.pausedAt != null }"><Icon name="timer" :size="15" /></span>
        <div class="grow ellipsis"><b>{{ iv.pausedAt != null ? "Paused" : iv.name || "Interval timer" }}</b> · {{ ivWhat }}</div>
        <b class="mb-num">{{ ivLeft }}</b><Icon name="right" :size="16" />
      </div>
    </Transition>
  </div>
  <div v-else class="minibars" :class="{ two }">
    <Transition name="mb">
      <div v-if="showW" class="minibar" role="button" :aria-label="`Workout: ${active.data.value.name}${active.data.value.pauseStartedAt ? ', paused' : ''}${hrSay(wHr)}. Open it`" @click="router.push('/workout')">
        <span class="mb-live" :class="{ paused: !!active.data.value.pauseStartedAt }"><Icon name="dumbbell" :size="18" /></span>
        <div class="grow" style="min-width:0">
          <div class="k ellipsis"><span v-if="wHr" class="mb-hr"><span class="dotl-ic"><Icon name="heart" :size="12" /><span :class="{ 'hr-old': !wHr.fresh }">{{ wHr.bpm }} bpm</span></span><template v-if="!wHr.fresh"> · {{ wHr.ago }}</template></span><template v-else>Workout</template></div>
          <div class="t ellipsis">{{ active.data.value.name }}</div>
        </div>
        <div class="mb-clock"><b>{{ restActive() ? clock(restLeft()) : clock(elapsed(active.data.value)) }}</b><span>{{ active.data.value.pauseStartedAt ? "Paused" : restActive() ? "Resting" : "Elapsed" }}</span></div>
        <Icon name="right" />
      </div>
    </Transition>
    <Transition name="mb">
      <div v-if="showR" class="minibar" role="button" :aria-label="`Recording ${recWhat}${recording!.pauseAt ? ', paused' : ''}${hrSay(rHr)}. Open it`" @click="router.push('/activities/record')">
        <span class="mb-live" :class="{ paused: !!recording!.pauseAt }"><Icon :name="recIcon" :size="18" /></span>
        <div class="grow" style="min-width:0">
          <div class="k ellipsis"><span v-if="rHr" class="mb-hr"><span class="dotl-ic"><Icon name="heart" :size="12" /><span :class="{ 'hr-old': !rHr.fresh }">{{ rHr.bpm }} bpm</span></span><template v-if="!rHr.fresh"> · {{ rHr.ago }}</template></span><template v-else>Recording</template></div>
          <div class="t ellipsis">{{ recWhat }}</div>
        </div>
        <div class="mb-clock"><b>{{ clock(recElapsedS) }}</b><span>{{ recording!.pauseAt ? "Paused" : "Elapsed" }}</span></div>
        <Icon name="right" />
      </div>
    </Transition>
    <Transition name="mb">
      <div v-if="showI" class="minibar" role="button" :aria-label="`Interval timer: ${ivWhat}${iv.pausedAt != null ? ', paused' : ''}. Open it`" @click="router.push('/timer')">
        <span class="mb-live" :class="{ paused: iv.pausedAt != null }"><Icon name="timer" :size="18" /></span>
        <div class="grow" style="min-width:0">
          <div class="k">{{ iv.name || "Interval timer" }}</div>
          <div class="t ellipsis">{{ ivWhat }}</div>
        </div>
        <div class="mb-clock"><b>{{ ivLeft }}</b><span>{{ iv.pausedAt != null ? "Paused" : "Left" }}</span></div>
        <Icon name="right" />
      </div>
    </Transition>
    <Transition name="mb">
      <div v-if="showF" class="minibar" role="button" :aria-label="`Fasting ${fastPlanName(fast!.plan, fast!.targetH)}: ${clock(fastSoFar)} so far, ${fastTo}. Open it`" @click="fastGo">
        <span class="mb-live"><Icon name="clock" :size="18" /></span>
        <div class="grow" style="min-width:0">
          <div class="k">Fasting</div>
          <div class="t ellipsis">{{ fastPlanName(fast!.plan, fast!.targetH) }} · {{ fastTo }}</div>
        </div>
        <div class="mb-clock"><b>{{ clock(fastSoFar) }}</b><span>{{ fastDone ? "Reached" : "So far" }}</span></div>
        <Icon name="right" />
      </div>
    </Transition>
  </div>
</template>
