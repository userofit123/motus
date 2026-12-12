# M-301 Fasting tracker: plan

Owner's ask (2026-12-12): a full fasting tracker, not an activity. Goal options; preset windows (16:8 and the
other common, science-backed ones) plus custom; science-based information like the rest of the app; heart tracking through the fast;
a "Fasted" row in the day's timeline graph; a page per fast with its statistics; home screen widgets (tracking, goals,
start and stop); "Start fasting" in the quick (+) menu.

Rules that hold for every slice: optional feature "fasting" (Settings > Features, Body & activity), off until switched
on and absent everywhere while off (PLAN.md §10.0). A fast is nutrition, never training: it never counts as a workout,
an activity, active minutes, training load or an activity/health score. Every write calls `ctx.changed("fast")`
(topics `fasts`, `goals`, `home`; later slices add `calendar`, `stats` as they show fasts there).

## Slice 1: data, feature, presets, timer, goals (built in round 1)
- Table `fasts` (migration 056): id, user_id, started_at, ended_at (null while running), target_h (1-72), plan.
  RLS policy `own`, sync trigger, in `SYNCED` (sync/tables.ts) and in backups (data.ts, BACKUP_SCHEMA 56).
- Presets in `packages/shared/src/fasting.ts`: 12:12, 14:10, 16:8, 18:6, 20:4, OMAD (23 h), 36 h, Custom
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

## Round 2 proposal (owner chose all 8 on 2026-12-12; built, see "Round 2 built" below)
Owner's questions (2026-12-12 15:47): is it only a timer? stats during and after? past logs? a one-time timer or a
lifestyle schedule that always shows time left to fast / to eat, with auto-start and auto-end?

What Motus has today: a one-time timer per fast (started from Fasting, the + menu, More, the Home card or a widget,
in the last window used), with the ring, time so far, % of target and end time while it runs; per-fast page
(length, target, % reached, eating window that followed, heart rate during the fast, nights inside it with resting HR
and HRV); week tiles (fasts, hours, longest) and the full list of past fasts; fasting goals with weekly/monthly
streaks; the "Fasted" row in the day timeline; the Learn lesson with sources. Not there: a schedule, an eating-window
countdown outside the per-fast page, reminders, a streak or week view on the Fasting page, trends over weeks, notes,
a link to body weight.

What dedicated fasting apps offer (checked 2026-12-12; app store listings and review sites, so marketing claims):
- Zero: timer with "fasting stages", reminders for when to eat and when to start the next fast, stats and a mood
  journal (paid). https://apps.apple.com/app/id1168348542 , archived zerofasting.com 2021.
- Life Fasting: had a fasting schedule; it has shut down, and its users looking for a replacement name the schedule
  as what they miss. https://apps.apple.com/us/app/16-8-fast-tracker-fastminder/id1526749985 (reviews).
- Fastic: timer plus food scanner, calorie and water tracking, steps, a "Fastic Score", challenges and badges.
  https://ro.co/health-guide/intermittent-fasting-apps
- Simple: quick start/stop, habit framing, coaching content. https://apps.apple.com/us/app/id6739862459
- Across them (2026 comparison): timers, many protocols, streaks, education.
  https://nutrola.app/en/blog/fasting-app-comparison-chart-2026

Evidence check (from the lesson's sources): the hour you switch toward fat varies from 12 to 36 h (de Cabo & Mattson
2019), so hour-by-hour "stages" (ketosis at 12 h, autophagy at 16 h, "fat burning zone") are not measured in people
and would be presented as facts they aren't: left out. Weight is what the trials measured, so a weight link is
grounded. Hunger went up with one meal a day (Stote 2007), so a hunger note is useful for the person to judge their
own window. 5:2 is a weekly pattern of low-calorie days, not a timed fast: left out.

Recommended, lean set (each its own choice; sizes S < M < L):
1. Schedule (M): in Fasting, "Fast on a schedule": a window and the daily start time (and which days). Fasting, the
   Home card and the widgets then always show where you are: "Fasting - 5 h 12 min left" or "Eating - 2 h 40 min
   left, next fast at 20:00". Starting and ending stay one tap; the schedule sets the default times. Off by default.
2. Auto-start and auto-end (S, needs 1): a fast is logged from the scheduled start and ended at the scheduled end
   unless you skip it or end it yourself; a skipped day is kept as skipped, not as a failed fast. Off by default,
   since a late snack would make an automatic fast untrue.
3. Reminders (S): Android notifications, using the planned-workout reminders the app already has: "Eating window
   closes in 30 min", "Your 16 h fast is done". Settings > Notifications, off by default.
4. Eating-window countdown without a schedule (S): after a fast ends, Fasting and the Home card show "Eating
   window - 7 h 20 min left" from the window's eating hours, instead of only the per-fast page.
5. Week strip and streak (S): on Fasting, the last 7 days as dots (reached / short / none) and "5 days in a row".
   Reuses the streak logic the steps insights have.
6. Trends (S-M): on Fasting, a bar chart of hours fasted per day for the last 4 weeks, the average length and
   how often fasts reached their length; reuses BarChart.
7. Hunger and note per fast (S-M): when ending a fast, optional hunger and energy (1-5) and a short note, shown on
   the fast's page and averaged in 6. New columns, synced.
8. Body weight beside fasting (S): on Fasting, the weight trend since your first fast (from Body). Shown only when
   you log weight.

Left out on purpose: hour-by-hour body "stages", food and calorie scanning, water tracking, scores, challenges,
badges and coaching (other features or hype, PLAN.md §10.0).
Suggested lean set: 1, 3, 4, 5 (and 2 if you want it hands-off).

## Round 2 built (owner 2026-12-12 16:16: "do this, 2, 3, 4, 5, 6, 7, 8", and a log of how each fast felt)
- Schedule (shared `fastSchedule.ts`, settings `fastSchedule`, off by default): window up to 23 h, start time, days.
  Fasting ⋮ "Fast on a schedule" / "Edit schedule" opens the sheet; Start fast inside a scheduled window starts from
  its start, in its window (also from Home, the + menu and widgets through `startLast`).
- Auto-start and auto-end (`fastAutoStep`, run by `useFastAuto` in Overlays while the app is open; on opening it
  catches up): logs the latest window since auto went on that no fast covers (whole if already over), marks it
  `fasts.auto` (migration 058) and ends only those at the scheduled end. Skip: Fasting ⋮ "Skip the fast at ...";
  cancelling or deleting an auto fast skips its day so it isn't logged again. Widgets don't show the schedule yet.
- Reminders (`native/fastNotifications.ts`, Settings → Notifications → Fasting, off by default, Android app):
  "Your 16 h fast is done" and "Eating window closes in 30 min"; ids 9100-9199.
- Eating window countdown (`fastStatus`): Fasting page status card and Home card, with or without a schedule.
- Last 7 days dots and days in a row (`fastWeek`, `fastStreak`): calendar days with a fast that reached its length.
- Last 4 weeks (`fastTrends`): hours per day (BarChart), average fast, % reached, average hunger and energy.
- How did you feel (migration 059: hunger, energy 1-5, note): asked after End fast, shown and edited on the fast's page.
- Weight since the first fast: Body weight entries from the one before the first fast, as a line with the change.
