# M-301 Fasting tracker: plan

Owner's ask (2026-12-12): a full fasting tracker, not an activity. Goal options; preset windows (16:8, "4x4" and the
other common ones) plus custom; science-based information like the rest of the app; heart tracking through the fast;
a "Fasted" row in the day's timeline graph; a page per fast with its statistics; home screen widgets (tracking, goals,
start and stop); "Start fasting" in the quick (+) menu.

Rules that hold for every slice: optional feature "fasting" (Settings > Features, Body & activity), off until switched
on and absent everywhere while off (PLAN.md §10.0). A fast is nutrition, never training: it never counts as a workout,
an activity, active minutes, training load or an activity/health score. Every write calls `ctx.changed("fast")`
(topics `fasts`, `goals`, `home`; later slices add `calendar`, `stats` as they show fasts there).

Interpretation of "4x4": no common fasting window is called 4:4 (4 h without food is an ordinary gap between meals).
Taken as 20:4 (fast 20 h, eat within 4 h, the "Warrior" window); asked in the note to the owner.

## Slice 1: data, feature, presets, timer, goals (built in round 1)
- Table `fasts` (migration 056): id, user_id, started_at, ended_at (null while running), target_h (1-72), plan.
  RLS policy `own`, sync trigger, in `SYNCED` (sync/tables.ts) and in backups (data.ts, BACKUP_SCHEMA 56).
- Presets in `packages/shared/src/fasting.ts`: 12:12, 14:10, 16:8, 18:6, 20:4 (Warrior), OMAD (23 h), 36 h, Custom
  (1-72 h). Longer fasts are left out on purpose: beyond 72 h needs medical supervision.
- Engine `modules/fasts.ts`: GET /fasts, POST /fasts (start; one at a time; may start earlier, never in the future),
  PUT /fasts/:id (end, fix times, change window); fasts never overlap (400 "This overlaps another fast"), DELETE /fasts/:id.
- Goals: new goal kind "Fasting" (scope `fasting`, shown only with the feature on): "Fasts that reach their length"
  and "Hours fasted", per day/week/month, counted by the day a fast ended. Goal detail lists the fasts.
- Page `/fasting`: running fast as a big ring with the time so far, start and end times, one primary button (End
  fast; early end asks first), Cancel and Edit times (start and end day + time, 36 h fasts allowed) in the ⋮ menu; past rows have the same menu. Idle: window tiles, custom hours, Started Now/Earlier, Start
  fast. Stat tiles (this week, hours this week, longest) and the past fasts with a ring each (full + check = reached).
  Reached from More > Pages on the phone and the account menu on the computer (like Body) until slices 6-7 add more.

## Slice 2: Learn content (science-based, with sources) (built in round 2)
Lessons in `components/learn/lessons.ts` through the existing LearnButton/LearnSheet/SourceRow: what fasting does
(glycogen, the switch to fat use around 12-16 h, ketones), what the evidence says (time-restricted eating trials,
e.g. Lowe 2020 JAMA IM, Liu 2022 NEJM: weight loss similar to calorie restriction; de Cabo & Mattson 2019 NEJM
review), why each window exists, who should not fast (pregnancy, diabetes on medication, eating disorders, under 18),
and training while fasted. A Learn button on the Fasting page and in the window picker.
Built as one lesson `fasting` (lessons.ts; the windows' reasons in `FAST_WHY`, keyed by plan id): the learn cap in the
running fast's card header and in the window picker's label row. The switch to fat is given as 12-36 h, as de Cabo &
Mattson 2019 state it. No translations: the app has none.

## Slice 3: heart rate and health data on the fast's page (built in round 2)
Read the band's existing data for the fast's span: `hr_days.hr` series (5-min points) cut to started_at..ended_at,
resting HR and HRV from the daily logs / health imports for the nights inside the fast, sleep nights inside it.
Reuse `SessionHeart.vue` / `HeartRate.vue` and the LineChart; nothing new is stored.
Built as GET /fasts/:id/health (series cut to the fast, nights whose sleep overlaps it with that morning's resting HR
and HRV; a day with only those counts when its 6:00 is inside); a running fast is read up to now (`until`).

## Slice 4: per-fast page `/fasting/:id` (built in round 2)
Header with the window and dates; stat tiles (length, target, % reached, eating window that followed); the heart
section from slice 3; edit times, change window, delete in ⋮; past fasts on `/fasting` open it. Goal detail rows
open it too. A running fast's page is reached from its ⋮ (Heart rate and details) and counts on live.

## Slice 5: "Fasted" row in the day timeline (built)
`components/stats/dayTimeline.ts`: a row like the sleep row, bars for the parts of fasts that fall on that day
(a fast over midnight shows on both days). Only with the feature on. Adds `calendar`/`stats` topics to `fast`.

## Slice 6: quick menu (built in round 3)
`shell/StartSheet.vue` (+ sheet) and MorePage's Log list: "Start fasting" (last window, one tap) or "End fast" while
one runs; a running fast's bar like the interval timer's MiniBar.
Built: `core/fasting.ts` holds what the Fasting page, the + sheet, More and the bar share (`useFastActions`: start in the last
window, end with the early-end confirm; `useFastBar`). The entries sit last in the Log lists of the + sheet and More; the
bar is MiniBar's fourth, hidden on the Fasting page and the running fast's own page and not shown on the workout page's
strips. The shells count it for the bottom room (`withbar4` added). `useFasts(enabled)` asks only while the feature is on.

## Slice 7: home screen widgets (Home card built; Android widgets written, not yet built or tried on a phone)
Android widgets through the Capacitor app (`apps/android`): a running-fast widget (ring, time so far, End), a start
widget (last window, Start), and a goals widget (this week's fasting goal ring). Plus a Home card in the web app
(running fast or "Start fast") using the existing Home card pattern. Needs the Android widget bridge the app has
(check `native/`); if none exists this slice adds it.
Built: Home block `fasting` (HOME_BLOCKS, on, absent while the feature is off): the running fast's ring, time so far,
"of 16 h", Ends and an End button, or the last fast's ring and length with Start; the card opens Fasting (or the running
fast's page). It uses `useFastActions`, so End asks first when early, as in the + sheet.
Android: there was no widget or deep-link bridge, so this slice adds one. The app's data lives either in the WebView
(local accounts, PGlite) or behind a server token kept by the page, so native code can't read or write fasts itself
without copying the sign-in out of the page. Instead the page hands the widgets a small snapshot (`native/fastWidgets.ts`
→ `MotusWidgetsPlugin.set`, the app's private SharedPreferences; no token, nothing logged), and Start, End and taps open
the app with an intent the plugin passes to the page (`action` event, kept until heard), which runs the same actions.
`FastWidgets.java`: Running (2x3: ring, a Chronometer for the time so far, Ends, End/Start), Start (3x1: last window and
Start, End while running) and Goal (3x1: the first active weekly fasting goal as a ring). Drawn again on every snapshot
and every 30 minutes. Limits: a fast started on another device shows once Motus has opened on this phone; Start and End
open the app rather than acting in the background. Next: build in CI (`assembleDebug`), place each widget on a phone,
light and dark, idle and running, and check Start/End from a closed app.
Widget colours are fixed to the default theme (they don't follow the chosen accent): a possible follow-up.
