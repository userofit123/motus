import { describe, expect, it } from "vitest";
import { cleanHomeBlocks, cleanGlance, GLANCE_RINGS, DEFAULT_GLANCE_RINGS, cleanGoalsOrder, orderGoals, withDefaults, HOME_BLOCKS, WORKOUT_SOUNDS, cleanWorkoutSound } from "./settings";

const ids = (x: { id: string }[]) => x.map((s) => s.id);

describe("Home blocks", () => {
  it("gives a new account the default order", () => {
    expect(withDefaults({}).home.blocks).toEqual(HOME_BLOCKS);
  });
  it("drops unknown ids and repeats, and appends the missing ones with their default", () => {
    const out = cleanHomeBlocks([{ id: "previous", on: false }, { id: "nope", on: true }, { id: "feed", on: true }, { id: "previous", on: true }, "x", null]);
    expect(out.slice(0, 2)).toEqual([{ id: "previous", on: false }, { id: "feed", on: true }]);
    expect(ids(out)).toEqual(["previous", "feed", ...ids(HOME_BLOCKS).filter((id) => id !== "previous" && id !== "feed")]);
    expect(out.find((s) => s.id === "upnext")?.on).toBe(true);
    expect(out.find((s) => s.id === "records")?.on).toBe(false);
  });
  it("drops the old Streak and Steps blocks from a saved layout, keeping the rest in its order", () => {
    const out = cleanHomeBlocks([{ id: "today", on: true }, { id: "streak", on: true }, { id: "week", on: false }, { id: "steps", on: true }, { id: "pinned", on: true }]);
    expect(ids(out).slice(0, 3)).toEqual(["today", "week", "pinned"]);
    expect(out.some((s) => s.id === "streak" || s.id === "steps")).toBe(false);
  });
  it("drops the old Body weight block from a saved layout, keeping the rest in its order", () => {
    const out = cleanHomeBlocks([{ id: "today", on: true }, { id: "bodyweight", on: true }, { id: "muscles", on: false }, { id: "week", on: true }]);
    expect(ids(out).slice(0, 3)).toEqual(["today", "muscles", "week"]);
    expect(out.some((s) => s.id === "bodyweight")).toBe(false);
  });
  it("appends the band's blocks, switched on, to a layout saved before they were there", () => {
    const saved = [{ id: "today", on: true }, { id: "achievements", on: true }, { id: "week", on: false }];
    const out = cleanHomeBlocks(saved);
    expect(ids(out).slice(0, 3)).toEqual(["today", "achievements", "week"]);
    for (const id of ["readiness", "sleep", "heart", "activityToday"]) expect(out.find((s) => s.id === id)?.on).toBe(true);
    // in their default order among the other missing ones, after the saved ones
    expect(ids(out).indexOf("readiness")).toBeGreaterThan(2);
    expect(ids(out).indexOf("readiness")).toBeLessThan(ids(out).indexOf("sleep"));
  });
  it("keeps the default on/off when a saved one isn't a boolean", () => {
    expect(cleanHomeBlocks([{ id: "feed", on: "yes" }])[0]).toEqual({ id: "feed", on: false });
    // Today can be switched off like any block, and a layout saved with it on keeps it on, in its place
    expect(cleanHomeBlocks([{ id: "today", on: false }])[0]).toEqual({ id: "today", on: false });
    expect(cleanHomeBlocks([{ id: "week", on: true }, { id: "today", on: true }]).slice(0, 2)).toEqual([{ id: "week", on: true }, { id: "today", on: true }]);
  });
  it("appends At a glance and Your day, switched off, to a saved layout", () => {
    const out = cleanHomeBlocks([{ id: "today", on: true }, { id: "week", on: true }]);
    expect(ids(out).slice(-2)).toEqual(["quickStats", "calendarDay"]);
    for (const id of ["quickStats", "calendarDay"]) expect(out.find((s) => s.id === id)?.on).toBe(false);
  });
  it("drops the older Home's sections and cards", () => {
    const s = withDefaults({ home: { cards: ["feed"], sections: [{ id: "volume", on: true }], goals: [{ id: "g", streak: true }] } });
    expect("cards" in s.home || "sections" in s.home).toBe(false);
    expect(s.home.blocks).toEqual(HOME_BLOCKS);
    expect(s.home.goals).toEqual([{ id: "g", streak: true }]);
  });
});

describe("Today at a glance's rings", () => {
  it("shows the default rings when nothing is saved", () => {
    expect(withDefaults({}).home.glance).toEqual([...DEFAULT_GLANCE_RINGS]);
    expect(withDefaults({ home: { blocks: [] } }).home.glance).toEqual([...DEFAULT_GLANCE_RINGS]);
    expect(cleanGlance(undefined)).toEqual([...DEFAULT_GLANCE_RINGS]);
    expect(cleanGlance("steps")).toEqual([...DEFAULT_GLANCE_RINGS]);
  });
  it("drops unknown keys and repeats, and keeps the block's order", () => {
    expect(cleanGlance(["activeKcal", "nope", "steps", "steps", 3, null, "sleep"])).toEqual(["steps", "sleep", "activeKcal"]);
    expect(withDefaults({ home: { glance: ["readiness", "x"] } }).home.glance).toEqual(["readiness"]);
  });
  it("keeps every ring switched off", () => {
    expect(cleanGlance([])).toEqual([]);
    expect(cleanGlance(["mood", "steps", "sleepScore"])).toEqual(["steps", "sleepScore", "mood"]);
    expect(DEFAULT_GLANCE_RINGS.length).toBeLessThan(GLANCE_RINGS.length);
    expect(withDefaults({ home: { glance: [] } }).home.glance).toEqual([]);
  });
});

describe("Goal order", () => {
  it("keeps ids only, each once", () => {
    expect(cleanGoalsOrder(["a", 3, "b", "a", null, ""])).toEqual(["a", "b"]);
    expect(cleanGoalsOrder("a")).toEqual([]);
    expect(withDefaults({ goalsOrder: ["x", "x", 1] }).goalsOrder).toEqual(["x"]);
    expect(withDefaults({}).goalsOrder).toEqual([]);
  });
  it("puts ordered goals first, drops unknown ids and appends new goals at the end", () => {
    const g = (id: string) => ({ id });
    expect(orderGoals([g("new"), g("b"), g("a"), g("c")], ["a", "gone", "b"]).map((x) => x.id)).toEqual(["a", "b", "new", "c"]);
    expect(orderGoals([g("b"), g("a")], []).map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("drops the old fixed weekly and step targets and the starting-goal marks from saved settings", () => {
    const out = withDefaults({ weeklyGoal: 4, stepGoal: 12000, goalsSeeded: true, stepGoalSeeded: true, firstDay: 0 }) as unknown as Record<string, unknown>;
    for (const k of ["weeklyGoal", "stepGoal", "goalsSeeded", "stepGoalSeeded"]) expect(k in out).toBe(false);
    expect(out.firstDay).toBe(0);
    expect("weeklyGoal" in withDefaults({})).toBe(false);
  });
  it("drops the settings nothing read: 1RM formula, layout, unsent notifications, backup time and photos, Ask before skipping", () => {
    const out = withDefaults({ e1rm: "brzycki", layout: "phone", notifications: { scheduled: false, goals: true, updates: true, inactivity: true },
      backup: { at: "03:00", media: false, keep: 7 }, workout: { confirmSkip: true, autoRest: false } });
    const o = out as unknown as Record<string, unknown>;
    expect("e1rm" in o || "layout" in o).toBe(false);
    expect(out.notifications).toEqual({ scheduled: false, fasting: false });
    expect(out.backup).toEqual({ on: true, every: "daily", keep: 7, encrypt: false });
    expect("confirmSkip" in out.workout).toBe(false);
    expect(out.workout.autoRest).toBe(false);
  });
});

describe("Workout cue sound and volume", () => {
  it("defaults to Success and Step at full level, and drops the old unused top-level sound", () => {
    const s = withDefaults({ sound: "chime" });
    expect([s.workout.cueSound, s.workout.tickSound, s.workout.cueVolume]).toEqual(["success", "progressStep", 100]);
    expect("sound" in s).toBe(false);
  });
  it("keeps a valid choice and makes a bad one safe", () => {
    expect(withDefaults({ workout: { cueSound: "levelUp", cueVolume: 40 } }).workout).toMatchObject({ cueSound: "levelUp", cueVolume: 40 });
    expect(withDefaults({ workout: { cueSound: "nope", cueVolume: 500 } }).workout).toMatchObject({ cueSound: "success", cueVolume: 100 });
    expect(withDefaults({ workout: { cueVolume: 0 } }).workout.cueVolume).toBe(10);
  });
  it("gives the countdown the one sound chosen before there were two, until one is chosen for it", () => {
    expect(withDefaults({ workout: { cueSound: "wood" } }).workout).toMatchObject({ cueSound: "marimba", tickSound: "marimba" });
    expect(withDefaults({ workout: { cueSound: "gong" } }).workout).toMatchObject({ cueSound: "bell", tickSound: "progressStep" });
    expect(withDefaults({ workout: { cueSound: "wood", tickSound: "click" } }).workout.tickSound).toBe("hover");
    expect(withDefaults({ workout: { tickSound: "nope" } }).workout.tickSound).toBe("progressStep");
  });
  it("offers every sound for both the rest over and the countdown", () => {
    for (const id of WORKOUT_SOUNDS) expect(withDefaults({ workout: { cueSound: id, tickSound: id } }).workout).toMatchObject({ cueSound: id, tickSound: id });
  });
  it("moves the sounds made in the app before the recorded ones to the nearest recorded one", () => {
    // the rest timer's own old ids: its "beep" was Bright and its "gong" the deep one (the interval timer's differ)
    const old: Record<string, string> = {
      beep: "soft", bell: "bell", soft: "soft", digital: "progressStep", wood: "marimba", click: "hover", double: "checkpoint", triple: "success",
      high: "high", rising: "levelUp", chime: "success", pulse: "checkpoint", softAlarm: "notification", wake: "info", handBell: "success", shipBell: "success",
      tubular: "bell", smallGong: "bell", temple: "bell", bowl: "bell", gong: "bell",
      // the recorded sounds taken out of the library again
      press: "hover", focus: "marimba", select: "check", toggleOn: "check", start: "info", reward: "success", warning: "notification", streak: "levelUp", complete: "success", achievement: "levelUp",
    };
    for (const [from, to] of Object.entries(old)) expect(withDefaults({ workout: { cueSound: from, tickSound: from } }).workout).toMatchObject({ cueSound: to, tickSound: to });
    expect(cleanWorkoutSound("double")).toBe("checkpoint");
    expect(cleanWorkoutSound("toString")).toBe("success");
  });
});
