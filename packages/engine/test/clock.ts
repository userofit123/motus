// Every test file starts at the same moment, a Wednesday noon (UTC) in the middle of a month, and time passes from
// there. Tests say "an hour ago" or "yesterday" and count by day, week or month, so on the real clock some failed on the
// first of a month or just after midnight, and fixed dates ahead of today failed once today reached them. PGlite's
// now() follows Date too. The time zone is UTC, as on GitHub: the app sends its own (tz), and a call without it takes
// the machine's.
process.env.TZ = "UTC";
const Real = Date, shift = Real.parse("2026-12-16T12:00:00Z") - Real.now();
globalThis.Date = class extends Real {
  constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + shift]) as [number])); }
  static override now() { return Real.now() + shift; }
} as DateConstructor;
