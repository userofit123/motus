// The running workout's clocks: the rest timer and the workout's elapsed time.
// Timers are end times, not counters, so they stay right after the phone sleeps or the app is closed and opened again
// (PLAN.md §8.6). The rest timer is kept on the device so a reload does not lose it.
import { reactive, ref } from "vue";
import { readJson, writeJson } from "../core/prefs";
import { withDefaults, cleanWorkoutSound, cleanCueVolume, SOUND_IDS, REST_OVER_SOUND_DEFAULT, COUNTDOWN_SOUND_DEFAULT, type SoundId, type WorkoutSound } from "@motus/shared";
import { soundUrl } from "../core/sounds";
import { VOICE_EXAMPLE } from "../core/workoutPrefs";
import { api } from "../api/client";
import { queryClient } from "../api/live";
import { voiceChoice, voiceResult, type VoiceChoice, type VoiceProblem } from "./voicePrefs";
import { showRestCountdown, clearRestCountdown, scheduleRestAlarm, cancelRestAlarm, scheduleRestCues, cancelRestCues, notifyRestOverWeb, isNativeApp, backgroundTimers, nativeVibrate, nativeSpeak, nativeWarmVoice, type NativeVoiceProblem } from "./native";
import { toast } from "../core/toast";
import { native as app } from "../core/device";

export interface RestState {
  endAt: number | null; // ms
  startedAt: number;
  totalS: number;
  // what the set's rest came to when this rest started (`extraS` of it the 30 s after a missed set), moved only while
  // the rest runs: the offer to keep a changed rest measures against it, not the set's rest now, which editing the
  // set's reps after the rest ran out still changes (M-305). null: a rest saved before this was kept
  plannedS: number | null;
  extraS: number;
  pausedLeftS: number | null;
  setId: string | null; // the set this rest follows (its actual rest is saved when the rest ends)
  label: string; // "Rest" or "Next exercise"
  next: string; // "Set 3 · 80 kg × 8"
  say: string; // the same for the voice cue: "Bench Press, set 3, 8 reps at 80 kilos" ("": none)
  workoutId: string | null;
  done: boolean;
}
const EMPTY: RestState = { endAt: null, startedAt: 0, totalS: 0, plannedS: null, extraS: 0, pausedLeftS: null, setId: null, label: "", next: "", say: "", workoutId: null, done: false };
export const rest = reactive<RestState>({ ...EMPTY, ...readJson("motusRest", {}) });
export const now = ref(Date.now());
const save = () => writeJson("motusRest", rest);

/** The sounds the cues play (rest over, countdown), and how loud (10-100 %). `sound` false ("Workout sounds" off):
 *  none plays; a preview leaves it out. `voice` (Voice cues, under Play sounds): the cues are also spoken, at the same level. */
export interface CueVoice { cueSound: WorkoutSound; tickSound: WorkoutSound; cueVolume: number; sound?: boolean }
/** `lockScreen` ("Rest timer on the lock screen"): off, the Android app's rest countdown stays in the shade but is hidden
 *  on the lock screen. */
export interface Cues extends CueVoice { sound: boolean; vibrate: boolean; warn10: boolean; voice: boolean; countdown: boolean; next?: boolean; lockScreen?: boolean }
let cues: Cues = { sound: true, cueSound: REST_OVER_SOUND_DEFAULT, tickSound: COUNTDOWN_SOUND_DEFAULT, cueVolume: 100, vibrate: true, warn10: true, voice: false, countdown: true, next: true };
// Whether `cues` holds a running workout's effective settings (account settings plus that workout's own overrides).
// Only then do the background alarm and RestCues use it; otherwise the saved account settings apply.
let workoutCues = false;
// a rest under way when the cues come (one restored after a reload) gets its sounds ready, as startRest does
// a rest running: a changed "Rest timer on the lock screen" (and the alarm's cues) take effect now, not at the next rest
export const setCues = (c: Cues, forWorkout = true) => { cues = c; workoutCues = forWorkout; if (restActive()) { prepare(c); if (rest.endAt && rest.pausedLeftS == null) restTimeSet(); } };
/** Sound and vibration as chosen in Settings → Workout, read from the settings the app has loaded, so they are right
 *  on any page (the cues above are only filled once a workout screen has been opened). */
export function savedCues(): CueVoice & { sound: boolean; vibrate: boolean; warn10: boolean; countdown: boolean; voice: boolean; lockScreen: boolean } {
  const all = withDefaults(queryClient.getQueryData<{ settings?: unknown }>(["settings", "me"])?.settings ?? {}), w = all.workout;
  return { sound: w.sound, vibrate: w.vibrate, cueSound: w.cueSound, tickSound: w.tickSound, cueVolume: w.cueVolume, warn10: w.warn10, countdown: w.countdown, voice: w.voice && !!all.features.voice, lockScreen: w.lockScreen };
}
/** Vibrates in a pattern of on/off milliseconds. In the Android app through the phone itself (MotusWorkoutPlugin.vibrate):
 *  the WebView's navigator.vibrate counts as touch feedback (off or faint on many phones), is refused until the page
 *  has been tapped since it loaded and does nothing in silent mode, so a rest's end often didn't vibrate. A browser on
 *  an Android phone has navigator.vibrate; an iPhone, a computer and the desktop app have no vibration. */
export function vibrate(pattern: number | number[]) {
  const p = typeof pattern === "number" ? [pattern] : pattern;
  if (nativeVibrate(p)) return;
  try { navigator.vibrate?.(p); } catch { /* no vibration */ }
}

let warned = false;
// the last second the 3-2-1 played, so each plays once however the timer's ticks fall (a hidden page ticks only once a
// second, so a check like "left between 3 and 2.75" would miss some)
let lastCount = 0;
setInterval(() => {
  now.value = Date.now();
  backgroundTimers("rest", restActive() && rest.pausedLeftS == null);
  if (rest.endAt && !rest.done && rest.pausedLeftS == null) {
    const left = (rest.endAt - now.value) / 1000;
    // in the background with the alarm set, the alarm alone announces the end: no warning or 3-2-1 leading up to it
    const quiet = alarmCovers();
    if (left <= 10 && left > 9 && !warned && cues.sound && cues.warn10) { warned = true; if (!quiet) { beep(); if (cues.voice) speak(TEN_SECONDS); } }
    // 3-2-1 in the last seconds (not on rests too short for it to mean anything); the end's own beep is the "now"
    const s = Math.ceil(left);
    if (s >= 1 && s <= 3 && s !== lastCount && rest.totalS > 5 && cues.sound && cues.countdown) { lastCount = s; if (!quiet) beep(); }
    // over: the cues play either way; then straight on to the next set, or "Rest over" with a Next set button to tap
    if (left <= 0) { rest.done = true; save(); restEnded(); if (cues.next) finishRest(true, true); }
  }
}, 250);

export const restLeft = () => (rest.pausedLeftS != null ? rest.pausedLeftS : rest.endAt ? Math.max(0, Math.ceil((rest.endAt - now.value) / 1000)) : 0);
export const restActive = () => !!rest.endAt && !rest.done;

export function startRest(seconds: number, o: { setId: string | null; extraS?: number; label: string; next: string; say?: string; workoutId: string }) {
  finishRest(false);
  if (seconds <= 0) return;
  Object.assign(rest, { ...EMPTY, endAt: Date.now() + seconds * 1000, startedAt: Date.now(), totalS: seconds, plannedS: seconds, extraS: o.extraS ?? 0, setId: o.setId, label: o.label, next: o.next, say: o.say ?? "", workoutId: o.workoutId });
  warned = false; lastCount = 0;
  save();
  restTimeSet();
  prepare(cues);
  if (cues.sound && cues.voice) warmVoice();
}
export function adjustRest(deltaS: number) {
  if (!rest.endAt) return;
  // Over: time added counts from now (the in-app +15 and the notification's +30 both go through here), and the end cues play once more at the
  // new end. The planned length stays, so adding time to a rest that ran out is not offered as a new rest to keep;
  // nothing is left to take away.
  if (rest.done) {
    if (deltaS <= 0) return;
    if (rest.pausedLeftS != null) rest.pausedLeftS = deltaS;
    else { rest.endAt = Date.now() + deltaS * 1000; }
    rest.done = false; warned = deltaS <= 10; lastCount = 0;
    save();
    if (rest.pausedLeftS == null) restTimeSet();
    return;
  }
  if (rest.pausedLeftS != null) rest.pausedLeftS = Math.max(0, rest.pausedLeftS + deltaS);
  else { rest.endAt = Math.max(Date.now(), rest.endAt + deltaS * 1000); restTimeSet(); }
  rest.totalS = Math.max(1, rest.totalS + deltaS);
  rest.done = false;
  warned = restLeft() <= 10; if (restLeft() > 3) lastCount = 0;
  save();
}
/** What the rest running is now measured against (RestState.plannedS), as its set's rest changed or was kept. */
export function planRest(plannedS: number, extraS: number) {
  if (!rest.endAt) return;
  rest.plannedS = plannedS; rest.extraS = extraS;
  save();
}
export function setRest(seconds: number) {
  if (!rest.endAt) return;
  rest.endAt = Date.now() + seconds * 1000; rest.totalS = seconds; rest.pausedLeftS = null; rest.done = false; warned = seconds <= 10; lastCount = 0;
  save(); restTimeSet();
}
export function pauseRest() {
  if (!rest.endAt || rest.pausedLeftS != null) return;
  rest.pausedLeftS = restLeft(); save(); clearRestCountdown(); dropAlarm();
}
export function resumeRest() {
  if (rest.pausedLeftS == null) return;
  rest.endAt = Date.now() + rest.pausedLeftS * 1000; rest.pausedLeftS = null; save(); restTimeSet();
}
/** Ends the rest (skipped, or the next set was ticked) and saves how long it really was. `ranOut`: it ended by itself
 *  (straight on to the next set), which in the background leaves its "Rest over" standing until the app is back. */
export function finishRest(record = true, ranOut = false) {
  if (!rest.endAt) return;
  if (record && rest.setId) {
    const actual = Math.round((Date.now() - rest.startedAt) / 1000);
    api.put(`/workout-sets/${rest.setId}`, { restActualS: Math.min(actual, 3 * 3600) }).catch(() => {});
  }
  clearRestCountdown();
  if (!(ranOut && hidden())) dropAlarm();
  Object.assign(rest, EMPTY);
  save();
}

function restEnded() {
  // in the background the Android app's alarm and its own rest over sound are the alert (both come with the phone
  // asleep); the in-app cues too would only double it
  if (alarmCovers()) return;
  // Found over only now, long after the end (the app's timers were stopped in the background): no late beeps on
  // return. The end was announced by the Android app's alarm or the notification below (shown even when late).
  const late = Date.now() - rest.endAt! > LATE_MS;
  if (late) { if (hidden() || !document.hasFocus()) void notifyRestOverWeb(rest.next); return; }
  if (cues.sound) restOver();
  if (cues.vibrate) vibrate([300, 150, 300]);
  if (cues.sound && cues.voice) speak(restOverWords());
  // A browser's or the desktop app's own notification, when you're in another tab, window or app (the Android app has
  // its alarm); a phone's browser allows only the service worker's kind, which also carries a "+30s" button.
  if (hidden() || !document.hasFocus()) void notifyRestOverWeb(rest.next);
}

// The rest-over alarm (Android app, native.ts): scheduled for the rest's end only while the app is in the background,
// since a locked phone stops the app's own timers and beeps; back on screen it is taken off (with a "Rest over" it
// already showed) and the in-app cues carry on, so the end is never announced twice. The sounds go with it, played by
// the Android app itself (scheduleRestCues): the 10 seconds, the 3-2-1 and the rest over sound at the end. Every change to the rest's end (+/- time,
// pause, skip, a new rest, the workout ending) while in the background schedules them again or takes them off.
let alarmOn = false;
const hidden = () => typeof document !== "undefined" && document.hidden;
// Back in the foreground: the Android app played the cues already due while hidden, so mark them played here or the
// next tick would play them again. `covered`: the alarm was set; a rest that ran out meanwhile was announced by it (its
// rest over sound and "Rest over"), so it ends here without the in-app cues, as the tick would have ended it. Only when it
// ended at least LATE_MS ago: a few hundred ms after the end the alarm may not have fired yet, and taking it off now
// (dropAlarm) would leave nothing to sound, so then the tick's in-app cue plays instead (the one sound that is left).
// `kept`: with Voice cues, a rest that ran out under the alarm keeps the Android app's cues (dropAlarm): its sound has
// played and its words come SAY_AFTER_MS after it, or are being said, so the in-app cues stay quiet right from the end
// rather than speaking them a second time.
function catchUpCues(covered: boolean, kept = false) {
  if (!rest.endAt || rest.done || rest.pausedLeftS != null) return;
  const left = (rest.endAt - Date.now()) / 1000;
  if (covered && (kept || left <= -LATE_MS / 1000)) { rest.done = true; save(); if (cues.next) finishRest(true, true); return; }
  if (left <= 10) warned = true;
  const s = Math.ceil(left);
  if (s >= 1 && s <= 3) lastCount = s;
}
const alarmCovers = () => alarmOn && hidden();
const resting = () => !!rest.endAt && !rest.done && rest.pausedLeftS == null && rest.endAt > Date.now();
function planAlarm() {
  if (!isNativeApp()) return;
  if (!resting()) { dropAlarm(); return; }
  // the running workout's own settings when it has set them; else savedCues (the cues above are only filled once the
  // workout screen has been opened)
  const c = workoutCues ? cues : savedCues();
  void scheduleRestAlarm(rest.endAt!, rest.next, c); alarmOn = true;
  // the same choices as the in-app cues above: the 10 seconds and the 3-2-1 each have their own switch, and all three
  // need the workout sounds on; the end plays the rest over sound, as on screen (the alarm itself is silent)
  // the voice too (Voice cues): Android's own speech, spoken after the sound as on screen
  const voice = c.sound && c.voice;
  scheduleRestCues(rest.endAt!, { warn10: c.sound && c.warn10, countdown: c.sound && c.countdown && rest.totalS > 5, tickSound: cleanWorkoutSound(c.tickSound, COUNTDOWN_SOUND_DEFAULT), endSound: c.sound ? cleanWorkoutSound(c.cueSound) : null, cueVolume: c.cueVolume, body: rest.next, vibrate: c.vibrate,
    say10: voice && c.warn10 ? TEN_SECONDS : null, sayEnd: voice ? restOverWords() : null });
}
/** keepCues: the Android app's sounds and words already due are left to play (catchUpCues `kept`). */
function dropAlarm(keepCues = false) {
  if (!alarmOn) return;
  void cancelRestAlarm(); if (!keepCues) cancelRestCues(); alarmOn = false;
}
// a new end time: the countdown in the shade shows it, and in the background the alarm moves with it
function restTimeSet() {
  showRestCountdown(rest.endAt!, rest.next, (workoutCues ? cues : savedCues()).lockScreen !== false);
  if (hidden()) planAlarm();
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => {
  if (hidden()) { planAlarm(); return; }
  const covered = alarmOn, c = workoutCues ? cues : savedCues();
  const kept = covered && c.sound && c.voice && !!rest.endAt && !rest.done && rest.pausedLeftS == null && rest.endAt <= Date.now();
  dropAlarm(kept); catchUpCues(covered, kept);
});
// one left from before the app was closed in the background would still sound with the app open again
if (isNativeApp() && !hidden()) { void cancelRestAlarm(); cancelRestCues(); }

// The sounds are recorded cues (core/sounds.ts), fetched once at start (so the service worker keeps them for offline
// use) and decoded into buffers the first time sound is wanted. They play through Web Audio rather than <audio>
// elements: on the moment, at any level, and allowed once a tap has opened the context.
let ctx: AudioContext | null = null;
function audio() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
// A browser (and Android's WebView) lets sound start only after a tap: a context first made by the timer, with no tap
// behind it, can stay silent. So every tap opens it (or wakes it after the phone slept), and the cues the timer plays
// later are heard.
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => { if (!ctx || ctx.state !== "running") audio(); }, { capture: true, passive: true });
const files = new Map<SoundId, Promise<ArrayBuffer | null>>(), buffers = new Map<SoundId, Promise<AudioBuffer | null>>();
// the buffers decoded so far, so a sound already decoded starts at once, in the same moment it is asked for
const decoded = new Map<SoundId, AudioBuffer>();
function fileOf(id: SoundId) {
  let f = files.get(id);
  if (!f) { f = fetch(soundUrl(id)).then((r) => (r.ok ? r.arrayBuffer() : null), () => null); files.set(id, f); }
  return f;
}
function bufferOf(ac: AudioContext, id: SoundId) {
  let b = buffers.get(id);
  if (!b) {
    // decoding takes the bytes over, so it gets a copy; one that failed is tried again next time
    b = fileOf(id).then((d) => (d ? ac.decodeAudioData(d.slice(0)) : null)).catch(() => null);
    b.then((x) => { if (x) decoded.set(id, x); else { buffers.delete(id); files.delete(id); } });
    buffers.set(id, b);
  }
  return b;
}
// all of them at start, a little after the page is up, so each is there offline and plays at once when first picked
if (typeof window !== "undefined") setTimeout(() => SOUND_IDS.forEach((id) => void fileOf(id)), 2000);
/** How late a cue may still play; later than this it is dropped (a beep for a moment long gone only confuses). */
export const LATE_MS = 1000;
/** A countdown sound is cut off after this long (fading out over the last FADE_S), so it is over before the next
 *  second's. Every sound in the library is shorter (Level up, the longest, is 0.73 s): a guard for a longer one. */
const COUNT_MAX_S = 0.8, FADE_S = 0.08;
/** Plays a sound once, `delay` seconds from now at `level` (levelOf), cut to `maxS` when given. A context that isn't running (the page was hidden, the phone slept) holds its clock still, so it is woken
 *  first, and the sound dropped if that (or loading it) took longer than LATE_MS: a cue is only worth playing on time. */
function playSound(id: SoundId, o: { level: number; delay?: number; maxS?: number }) {
  try {
    const ac = audio(), asked = Date.now(), ready = decoded.get(id);
    // decoded and the context running: started now. Waiting on a promise here let the rest's end be dropped as late:
    // its first decode came on the rest's end, behind the work the end itself sets off (the rest saved to the device's
    // copy, the next set opened), which can hold the page up for more than LATE_MS.
    if (ready && ac.state === "running") { startBuffer(ac, ready, o, 0); return; }
    void bufferOf(ac, id).then(async (buf) => {
      if (!buf) return;
      if (ac.state !== "running") await ac.resume().catch(() => {});
      const late = Date.now() - asked;
      if (ac.state !== "running" || late > LATE_MS) return;
      startBuffer(ac, buf, o, late);
    }).catch(() => { /* a sound is optional: an error here must not become an unhandled rejection */ });
  } catch { /* no sound */ }
}
function startBuffer(ac: AudioContext, buf: AudioBuffer, o: { level: number; delay?: number; maxS?: number }, lateMs: number) {
  const t = ac.currentTime + 0.01 + Math.max(0, (o.delay ?? 0) - lateMs / 1000), src = ac.createBufferSource(), g = ac.createGain();
  src.buffer = buf; g.gain.value = o.level;
  if (o.maxS && buf.duration > o.maxS) {
    g.gain.setValueAtTime(o.level, t + o.maxS - FADE_S); g.gain.linearRampToValueAtTime(0.0001, t + o.maxS);
    src.stop(t + o.maxS + 0.01);
  }
  src.connect(g).connect(ac.destination); src.start(t);
  return src;
}
/** Decodes a rest's sounds (rest over, countdown) as it starts, so each plays the moment it is due (playSound). */
function prepare(v: CueVoice) {
  try {
    const ac = audio();
    void bufferOf(ac, cleanWorkoutSound(v.cueSound));
    void bufferOf(ac, cleanWorkoutSound(v.tickSound, COUNTDOWN_SOUND_DEFAULT));
  } catch { /* no sound */ }
}
// a rest restored after a reload: its sounds made ready now, not first on its end (setCues does it again with the
// workout's own choice once its screen opens)
if (restActive()) prepare(cues);
/** The volume setting (10-100 %) as a gain. Squared, because the ear hears loudness roughly by the square: 50 % is
 *  then about half as loud (-12 dB) rather than barely quieter (-6 dB). The Android app does the same (RestCues.java). */
export const levelOf = (volume: number) => (cleanCueVolume(volume) / 100) ** 2;
const note = (v: CueVoice, delay: number) => playSound(cleanWorkoutSound(v.tickSound, COUNTDOWN_SOUND_DEFAULT), { delay, maxS: COUNT_MAX_S, level: levelOf(v.cueVolume) });
/** One countdown note: the 10 seconds warning, each 3-2-1 of a rest or an interval part, a timed set's lead-in, the rep
 *  timer. Always the countdown sound, the same each time (the interval timer's next part has its own sound a second
 *  after its "1" to mark the change), as the Android app plays it in the background. `v`: the sound and volume (the
 *  running workout's, unless given). */
export function beep(v: CueVoice = cues) {
  if (v.sound !== false) note(v, 0);
}
/** The end of a rest or a timed set, and the start of an interval part, in the rest over sound (or the one given):
 *  played once, whole. */
export function restOver(v: CueVoice = cues) {
  if (v.sound === false) return;
  playSound(cleanWorkoutSound(v.cueSound), { level: levelOf(v.cueVolume) });
}
// Voice cues: the 10 seconds warning and what's next at the rest's end, each spoken just after its sound (SAY_AFTER_MS)
// so the two don't talk over each other. In the background the Android app speaks them itself (RestCues), never both.
const TEN_SECONDS = "10 seconds";
const SAY_AFTER_MS = 700;
const restOverWords = () => (rest.say ? `Rest over. ${rest.say}` : "Rest over");
/** Speaks `text` at the cue volume: in the Android app through the phone's own speech (its WebView has none), else
 *  through the browser's (the desktop app and browsers). A device without an English voice (a Linux browser or the
 *  desktop app without speech-dispatcher, a phone without the voice downloaded) gets Motus's built-in voice
 *  (voice/builtinVoice.ts) instead, so the cues work with nothing installed. When nothing can be said, a message says
 *  why (once a session; every time for `test`, a cue asked for by hand), so a silent voice is never taken for a working one. */
function speak(text: string, v: CueVoice = cues, test = false, pick?: VoiceChoice, picked?: (problem: VoiceProblem) => void) {
  const level = levelOf(v.cueVolume);
  // `pick`: a voice heard from its play button in Settings, not (yet) the choice: what becomes of it isn't the cues'
  // status, and when it can't speak, `picked` says why (no Voice cues message, and no other voice speaking in its place:
  // that would sound like the voice picked)
  const choice = pick ?? voiceChoice.value;
  const noted = (r: NonNullable<typeof voiceResult.value>) => { if (!pick) voiceResult.value = r; };
  setTimeout(() => {
    // Motus's own voice chosen in Settings on this device: it speaks, whatever else the device has
    if (choice.own) { void sayBuiltin(text, level, test, noted, pick && picked).then((ok) => { if (ok) noted({ by: "own", problem: null }); }); return; }
    // on the phone, once its speech has failed for want of a voice, later cues go straight to the built-in voice (no
    // wait for the engine to fail again); only a cue asked for by hand checks the phone's voice again
    const missing = phoneVoiceMissing;
    if (missing && !test) { void sayBuiltin(text, level, test, noted).then((ok) => { if (ok) { noted({ by: "own", problem: missing }); noVoice(missing, test, true); } }); return; }
    const asked = nativeSpeak(text, level, test, pick && { engine: pick.engine, voice: pick.voice });
    if (asked) {
      void asked.then((problem) => {
        if (!problem) { if (!pick) phoneEngineFailed = false; noted({ by: "phone", problem: null }); return; }
        if (pick) { picked?.(problem); return; }
        // the sound taken (a call) or broken, or an engine that may still speak late: the built-in voice would only
        // talk over it or not be heard either
        if (problem === "busy" || problem === "output" || problem === "timeout") { noted({ by: null, problem }); noVoice(problem, test); return; }
        // "engine" is the phone's engines failing for now, not a voice it lacks: the next cue asks the phone again (it
        // waits a little between tries itself), so one bad moment doesn't leave the rest of the session without it
        if (!pick) { if (problem === "engine") phoneEngineFailed = true; else phoneVoiceMissing = problem; }
        void sayBuiltin(text, level, test, noted).then((ok) => { if (ok) { noted({ by: "own", problem }); noVoice(problem, test, true); } });
      });
      return;
    }
    void systemVoice().then((has) => {
      // a preview of the browser's voice when it has none: said so, not spoken in Motus's own voice in its place
      if (!has) { if (pick) { picked?.("language"); return; } void sayBuiltin(text, level, test, noted).then((ok) => { if (ok) noted({ by: "own", problem: "language" }); }); return; }
      try {
        const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; u.volume = level;
        // the voice chosen in Settings on this device, while the browser still has it (else its default)
        const chosen = choice.voice && speechSynthesis.getVoices().find((x) => x.voiceURI === choice.voice);
        if (chosen) u.voice = chosen;
        u.onend = () => noted({ by: "browser", problem: null });
        u.onerror = (e) => {
          // "interrupted" and "canceled" are a newer cue taking over; a blocked page, a busy or broken sound would
          // silence the built-in voice too; any other error is a voice that can't speak, so the built-in one does
          if (e.error === "interrupted" || e.error === "canceled") return;
          if (pick) { picked?.(e.error); return; }
          if (e.error === "not-allowed" || e.error === "audio-busy" || e.error === "audio-hardware") { noted({ by: null, problem: e.error }); noVoice(e.error, test); }
          else void sayBuiltin(text, level, test, noted).then((ok) => { if (ok) noted({ by: "own", problem: e.error }); });
        };
        speechSynthesis.cancel(); stopBuiltin(); speechSynthesis.speak(u);
      } catch { if (pick) picked?.("synthesis-failed"); else void sayBuiltin(text, level, test, noted); }
    });
  }, v.sound === false ? 0 : SAY_AFTER_MS);
}
// Set once the Android app's speech has failed for want of a voice: from then on the built-in voice is loaded ahead.
// Cleared when Motus comes back to the screen, as the voice may have been downloaded meanwhile
let phoneVoiceMissing: NativeVoiceProblem | null = null;
// Set while the phone's engines are failing ("engine"): the built-in voice is loaded ahead, but the phone is still asked
let phoneEngineFailed = false;
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") phoneVoiceMissing = null; });
// Set once the browser was found to have no English voice: later cues then don't wait for its list again
let noSystemVoice = false;
/** Whether the browser (or the desktop app) has an English voice. Its list can fill a moment late, so an empty one is
 *  waited on for up to a second. */
let voicesWatched = false;
export function systemVoice(): Promise<boolean> {
  const english = () => speechSynthesis.getVoices().some((x) => x.lang.toLowerCase().startsWith("en"));
  try {
    if (typeof speechSynthesis === "undefined") return Promise.resolve(false);
    // a voice installed or loaded later makes the browser speak again
    if (!voicesWatched) { voicesWatched = true; speechSynthesis.addEventListener("voiceschanged", () => { if (english()) noSystemVoice = false; }); }
    if (noSystemVoice) return Promise.resolve(false);
    if (english()) return Promise.resolve(true);
    if (speechSynthesis.getVoices().length) { noSystemVoice = true; return Promise.resolve(false); }
  } catch { return Promise.resolve(false); }
  return new Promise((done) => {
    const check = () => { speechSynthesis.removeEventListener("voiceschanged", check); clearTimeout(t); const ok = english(); if (!ok) noSystemVoice = true; done(ok); };
    const t = setTimeout(check, 1000);
    speechSynthesis.addEventListener("voiceschanged", check);
  });
}
// the built-in voice's cue being spoken, so a newer cue cuts it off as the browser's speech does
let builtinSaying: AudioBufferSourceNode | null = null;
function stopBuiltin() { try { builtinSaying?.stop(); } catch { /* already over */ } builtinSaying = null; }
/** Speaks `text` in Motus's built-in voice through the page's sound, at `level`; false (and a message saying why)
 *  when it can't, told to `noted` (speak's: a preview from Settings leaves the cues' status alone). */
// `failed`: a preview of Motus's own voice from Settings, told why it couldn't speak in place of the Voice cues message
async function sayBuiltin(text: string, level: number, test: boolean, noted: (r: NonNullable<typeof voiceResult.value>) => void, failed?: (problem: VoiceProblem) => void) {
  try {
    const ac = audio(), { builtinVoice } = await import("./voice/builtinVoice"), buf = await builtinVoice(ac, text);
    if (!buf) throw new Error("no sound");
    if (ac.state !== "running") await ac.resume().catch(() => {});
    if (ac.state !== "running") { noted({ by: null, problem: "not-allowed" }); if (failed) failed("not-allowed"); else noVoice("not-allowed", test); return false; }
    stopBuiltin(); try { speechSynthesis.cancel(); } catch { /* no browser speech */ }
    builtinSaying = startBuffer(ac, buf, { level }, 0);
    return true;
  } catch { noted({ by: null, problem: "builtin" }); if (failed) failed("builtin"); else noVoice("builtin", test); return false; }
}
/** Gets the speech ready as a rest with Voice cues starts: the Android app's engine takes up to a second to start, a
 *  browser loads its list of voices only when first asked, and the built-in voice loads its file. */
function warmVoice() {
  const builtin = () => void import("./voice/builtinVoice").then((m) => m.warmBuiltinVoice(), () => {});
  if (voiceChoice.value.own) { builtin(); return; }
  if (nativeWarmVoice()) { if (phoneVoiceMissing || phoneEngineFailed) builtin(); return; }
  void systemVoice().then((has) => { if (!has) builtin(); });
}
// Where the phone's voice is set up: the menu's place differs between makers, its name doesn't
const PHONE_TTS = "open the phone's Settings, search for Text-to-speech output";
const OWN_VOICE = "Motus speaks Voice cues itself while it's open. For cues with the screen locked,";
// Said once a session: Voice cues are on but can't be heard as they should, so their silence (or the built-in voice
// on the phone) isn't taken for a fault
const toldNoVoice = new Set<string>();
/** Why a voice cue wasn't spoken as chosen, in parts, so the message (noVoice) and the Voice status in Settings say it
 *  in the same words: the cause; `own`: Motus's own voice speaks instead (the phone's speech is missing or failing),
 *  and `advice` then covers the cues with the screen locked; `result`: else what became of the cue; what to do in the
 *  message (`advice`) and, shorter, in Settings' status line (`short`), which sits beside the Speaks with row and the
 *  phone's speech settings in its ⋮ menu. */
export function voiceProblem(why: VoiceProblem): { cause: string; own: boolean; result: string; advice: string; short: string } {
  // the same word as the Voice row's title in Settings
  const device = app.android ? "phone" : app.desktop ? "computer" : "browser";
  const own = (cause: string, advice: string, short: string) => ({ cause, own: true, result: "", advice, short });
  const silent = (cause: string, advice: string, short = advice, result = "Voice cues weren't spoken") => ({ cause, own: false, result, advice, short });
  const download = "Download it in the phone's speech settings";
  switch (why) {
    case "none": return own("The phone has no speech engine", "install Speech Services by Google from the Play Store", "Install Speech Services by Google from the Play Store");
    case "engine": return own("The phone's speech engine didn't work for Motus",
      "choose another engine in Settings → Workout defaults → Workout sounds → Speaks with, or open the phone's Settings and search for Text-to-speech output",
      "Choose another engine under Speaks with");
    case "language": return app.android ? own("The phone has no English voice", `${PHONE_TTS} and download English`, "Download one in the phone's speech settings")
      // a browser or computer: never a message (Motus's own voice simply speaks), only the cause in Settings
      : own(app.desktop ? "No English voice on this computer" : "No English voice in this browser", "", "");
    // "voice" is also an engine's "no voice for this language": either way the fix is downloading it, not waiting
    case "voice": return own("The phone's English voice isn't downloaded yet", `${PHONE_TTS} and download English`, download);
    case "network": return own("The phone's English voice needs the internet", `${PHONE_TTS} and download English`, download);
    case "app": return own("The phone's speech engine can't be reached", "close Motus and open it again", "Close Motus and open it again");
    case "error": return own("The phone's speech engine gave an error", PHONE_TTS, "Check the phone's speech settings");
    case "timeout": return silent("The phone's speech engine didn't answer", `Try again, or ${PHONE_TTS} and play its example to check it works`, "Try again, or check the phone's speech settings");
    case "busy": case "audio-busy": return silent("A call or another app was using the sound", "Try again once the sound is free");
    case "output": case "audio-hardware": return silent(`This ${device}'s sound isn't working`, "Check its speaker or headphones", undefined, "Voice cues can't be spoken");
    case "not-allowed": return app.desktop || app.android
      ? silent("Motus can't play sound until you use it", "Tap or click anywhere in Motus once")
      : silent("The browser blocks Voice cues until you use Motus", "Tap or click anywhere in Motus once", undefined, "they weren't spoken");
    // the built-in voice comes with the desktop and Android apps; a browser loads it from the server when first needed
    default: return app.desktop || app.android ? silent("Motus couldn't load its own voice", "Close Motus and open it again")
      : silent("Motus couldn't load its own voice", "Check the connection to your Motus server and try again");
  }
}
/** Says once why a voice cue wasn't spoken, or (the Android app) why Motus's own voice spoke it (`always`: every
 *  time), by the reason: the browser's, the Android app's (NativeVoiceProblem), or "builtin": the built-in voice
 *  couldn't load. Each says the cause, then what to do, where to do it on this device. */
function noVoice(why: VoiceProblem, always = false, heard = false) {
  const p = voiceProblem(why);
  const text = p.own ? `${p.cause}, so ${OWN_VOICE} ${p.advice}` : `${p.cause}, so ${p.result}. ${p.advice}`;
  if (toldNoVoice.has(text) && !always) return;
  toldNoVoice.add(text);
  // "ok" when the cue was heard in Motus's own voice: the message is advice, not a fault
  toast(text, { kind: heard ? "ok" : "err", ms: 10000 });
}
/** Elapsed seconds of a workout, without its paused time */
export function elapsed(w: { startedAt: string; pausedS: number; pauseStartedAt: string | null; endedAt?: string | null }) {
  const end = w.endedAt ? new Date(w.endedAt).getTime() : w.pauseStartedAt ? new Date(w.pauseStartedAt).getTime() : now.value;
  return Math.max(0, Math.round((end - new Date(w.startedAt).getTime()) / 1000) - (w.pausedS ?? 0));
}
/** Lets a sound and volume be heard where they are chosen: the rest over sound as at a rest's end, the countdown
 *  sound as one of the 3-2-1 beeps: each plays once. */
export const previewCue = (v: CueVoice) => restOver({ ...v, sound: true });
export const previewTick = (v: CueVoice) => note({ ...v, sound: true }, 0);
/** Voice cues as a rest's end gives them, heard where they are turned on: the rest over sound, then the words after it
 *  (workoutPrefs.ts VOICE_EXAMPLE), at the volume chosen there. During a running rest only the words: a rest over
 *  sound then would sound like the rest ending. Says why when the voice can't be heard. */
export function previewVoice(v: CueVoice, pick?: VoiceChoice, picked?: (problem: VoiceProblem) => void) {
  const sound = !restActive();
  restOver({ ...v, sound });
  speak(VOICE_EXAMPLE, { ...v, sound }, true, pick, picked);
}
/** Why a voice heard from its play button in Settings didn't speak, to follow its name: "Speech Services by Google
 *  couldn't speak: it has no English voice". */
export function pickProblem(why: VoiceProblem): string {
  switch (why) {
    case "none": case "engine": case "app": return "it didn't start";
    case "language": return "it has no English voice";
    case "voice": return "this voice isn't downloaded yet";
    case "network": return "this voice needs the internet";
    case "timeout": return "it didn't answer";
    case "busy": case "audio-busy": return "a call or another app was using the sound";
    case "output": case "audio-hardware": return `this ${app.android ? "phone" : "computer"}'s sound isn't working`;
    case "not-allowed": return "Motus can't play sound until you use it";
    case "builtin": return "it couldn't load";
    default: return "it gave an error";
  }
}
