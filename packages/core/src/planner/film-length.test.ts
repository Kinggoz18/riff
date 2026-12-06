import { describe, expect, it } from "vitest";
import { DEFAULT_FILM_LENGTH, filmLength, fitSeconds, fitToLength, formatLength, lengthLine, lengthProblem, lineBudget, shorterLinesPrompt, statedLength, withShorterLines } from "./film-length.js";
import { plannerSystem } from "./parse.js";
import { PLAN_TEMPLATES } from "./templates.js";

const BRIEF = 'A "day in my life" vlog of a houseplant influencer who takes fame very seriously.';
const shots = (n: number, sec: number) => Array.from({ length: n }, (_v, i) => ({ id: i, durationSec: sec }));

describe("a film with no stated length is planned to its format's own short length", () => {
  it("reads a length the brief states, and none where it states none", () => {
    expect(statedLength(BRIEF)).toBeNull();
    expect(statedLength("A 30 second ad for a cold brew bottle")).toEqual({ seconds: 30 });
    expect(statedLength("a two-minute short story about a courier")).toEqual({ seconds: 120 });
    expect(statedLength("Make it 1 minute 30 seconds long")).toEqual({ seconds: 90 });
    expect(statedLength("Plan 12 shots of a market at dawn")).toEqual({ shots: 12 });
    expect(statedLength("a 45s vlog in six shots")).toEqual({ seconds: 45, shots: 6 });
    // A time of day, an age, a price and words inside a spoken line are not a length.
    expect(statedLength("She wakes at 5:30 AM and swims")).toBeNull();
    expect(statedLength('He says "give me 30 seconds" and leaves')).toBeNull();
    expect(statedLength("A woman in her 50s waters 12 plants")).toBeNull();
  });
  it("every format has a short length, and the planner is told it when the brief states none", () => {
    for (const format of PLAN_TEMPLATES) {
      const length = filmLength(format.id, BRIEF);
      if (format.sound === "track") { expect(length, format.id).toBeNull(); continue; }
      expect(length, format.id).toMatchObject({ from: "format", shots: [format.shots - 1, format.shots + 3] });
      expect(length!.seconds[1], format.id).toBeLessThanOrEqual(90);
      const told = plannerSystem(["static"], { limits: { min: 3, max: 15, film: length }, format: format.id });
      expect(told, format.id).toContain(lengthLine(length!).trim());
      expect(told, format.id).not.toContain("as many shots as the story needs");
    }
    // No format and no stated length: a story takes the shots it needs, as before. A stated length still holds.
    expect(filmLength(null, BRIEF)).toBeNull();
    expect(filmLength(null, "A 30 second film about a courier")).toMatchObject({ from: "brief" });
    expect(DEFAULT_FILM_LENGTH.seconds[1]).toBe(60);
    expect(formatLength("influencer")).toEqual({ shots: [5, 9], seconds: [20, 45] });
    // A saved UGC ad of 8 shots in 31 seconds is a short and is left whole.
    const ugc = filmLength("ugc-ad", BRIEF)!;
    expect(lengthProblem(shots(8, 31 / 8), ugc)).toBeNull();
    expect(fitToLength(shots(8, 31 / 8), ugc).cut).toBe(0);
  });
  it("a stated length is the person's: it replaces the format's, and is never cut below what was asked", () => {
    const two = filmLength("influencer", "A two-minute day in the life of a houseplant influencer")!;
    expect(two.from).toBe("brief");
    expect(two.seconds[0]).toBeLessThanOrEqual(120);
    expect(two.seconds[1]).toBeGreaterThanOrEqual(120);
    expect(lengthProblem(shots(12, 10), two)).toBeNull();
    expect(fitToLength(shots(12, 10), two).cut).toBe(0);
    const twelve = filmLength("ugc-ad", "Plan 12 shots of the bottle around town")!;
    expect(twelve.shots).toEqual([12, 12]);
    expect(fitToLength(shots(12, 4), twelve).cut).toBe(0);
  });
  it("two influencer plans: 20 shots at 4:27 is cut to the format's most, opening and ending kept; 6 shots at 1:02 is named as too long", () => {
    const length = filmLength("influencer", BRIEF)!;
    expect(lengthProblem(shots(20, 13.35), length)).toMatch(/runs 4:27 in 20 shots; this format is 5 to 9 shots and 20 seconds to 45 seconds/);
    // Twenty shots of 13 s: nine would still run 1:57, so the cut goes on down to the fewest shots.
    const fitted = fitToLength(shots(20, 13), length);
    expect(fitted.shots).toHaveLength(5);
    expect(fitted.cut).toBe(15);
    expect(fitted.shots[0]!.id).toBe(0);
    expect(fitted.shots[4]!.id).toBe(19);
    // Twenty short shots: nine of them fit the time, so nine stay.
    expect(fitToLength(shots(20, 4), length).shots).toHaveLength(9);
    expect(fitted.shots.map((row) => row.id)).toEqual([...fitted.shots.map((row) => row.id)].sort((a, b) => a - b));
    // The second plan: the right number of shots, but long lines made it 62 s.
    expect(lengthProblem(shots(6, 62 / 6), length)).toMatch(/runs 1:02 in 6 shots.*Shorten the spoken lines/);
    expect(lengthProblem(shots(6, 6), length)).toBeNull();
  });
  it("for every format and any plan size, the cut plan is inside the format's shot range", () => {
    for (const format of PLAN_TEMPLATES) {
      const length = filmLength(format.id, BRIEF);
      if (!length) continue;
      for (const n of [1, 3, 5, 6, 7, 8, 9, 12, 20]) {
        const fitted = fitToLength(shots(n, 5), length);
        expect(fitted.shots.length, `${format.id} ${n}`).toBeLessThanOrEqual(length.shots[1]);
        expect(fitted.shots.length, `${format.id} ${n}`).toBeGreaterThanOrEqual(Math.min(n, length.shots[0]));
        // Inside the time too, unless the fewest shots still run over it.
        const total = fitted.shots.reduce((sum, row) => sum + row.durationSec, 0);
        expect(total <= length.seconds[1] || fitted.shots.length <= length.shots[0], `${format.id} ${n}`).toBe(true);
        if (n > 1) { expect(fitted.shots[0]!.id).toBe(0); expect(fitted.shots.at(-1)!.id).toBe(n - 1); }
      }
    }
  });
});

describe("a film is held to its format's seconds, not only its shot count", () => {
  const influencer = filmLength("influencer", BRIEF)!;
  const said = (words: number) => [{ who: "Maya", line: Array.from({ length: words }, (_v, i) => `w${i}`).join(" ") }];
  const need = (shot: { dialogue?: ReadonlyArray<{ line: string }> }) => Math.max(3, Math.ceil((shot.dialogue ?? []).reduce((n, row) => n + row.line.split(" ").length, 0) / 2.6 + 0.6));
  it("padding comes off first: shots planned longer than their lines need come down, and no word changes", () => {
    const shots = [{ durationSec: 12, dialogue: said(10) }, { durationSec: 10 }, { durationSec: 12, dialogue: said(12) }, { durationSec: 10 }, { durationSec: 11, dialogue: said(8) }];
    const timed = fitSeconds(shots, influencer, { need });
    expect(timed.over).toBe(0);
    expect(timed.shots.reduce((n, shot) => n + shot.durationSec, 0)).toBeLessThanOrEqual(45);
    expect(timed.shots.map((shot) => shot.dialogue)).toEqual(shots.map((shot) => shot.dialogue));
    for (const shot of timed.shots) expect(shot.durationSec).toBeGreaterThanOrEqual(need(shot));
  });
  it("an influencer plan of 8 shots whose lines alone need more than 45 s still runs over, and the budget shares the time out", () => {
    const shots = [said(26), [], said(20), [], said(28), [], [], said(33)].map((dialogue) => ({ durationSec: 8, ...(dialogue.length ? { dialogue } : {}) }));
    const timed = fitSeconds(shots, influencer, { need });
    expect(timed.over).toBeGreaterThan(0);
    const budget = lineBudget(timed.shots, influencer, { pace: 2.6, silentNeed: () => 3 });
    expect(budget.filter((n, i) => !shots[i]!.dialogue && n !== 0)).toEqual([]);
    // Spoken at 2.6 words a second with a breath each, the budgeted lines and the silent shots fit 45 s.
    // Made in whole seconds, as the send makes them.
    const seconds = budget.reduce((sum, n) => sum + (n ? Math.max(3, Math.ceil(n / 2.6 + 0.6)) : 3), 0);
    expect(seconds).toBeLessThanOrEqual(45);
    expect(budget.every((n, i) => n <= (shots[i]!.dialogue?.[0]?.line.split(" ").length ?? 0))).toBe(true);
  });
  it("only shorter, non-empty lines replace the plan's; a broken answer changes nothing", () => {
    const shots = [{ durationSec: 9, dialogue: [{ who: "Maya", line: "so it's five thirty and I'm about to swim because hydration matters" }] }, { durationSec: 4 }];
    const prompt = shorterLinesPrompt(shots, [6, 0], influencer);
    expect(prompt).toContain('1.0 (Maya, at most 6 words): "so it\'s five thirty');
    expect(prompt).not.toContain("2.0");
    expect(withShorterLines(shots, '{"lines":[{"shot":1,"line":0,"text":"Five thirty. Swim time. Hydration matters."}]}')).toMatchObject({ changed: 1, shots: [{ dialogue: [{ who: "Maya", line: "Five thirty. Swim time. Hydration matters." }] }, { durationSec: 4 }] });
    expect(withShorterLines(shots, '{"lines":[{"shot":1,"line":0,"text":"so it is five thirty and I am about to go swim because hydration matters a lot"}]}').changed).toBe(0);
    expect(withShorterLines(shots, '{"lines":[{"shot":1,"line":0,"text":""}]}').changed).toBe(0);
    expect(withShorterLines(shots, "no").changed).toBe(0);
  });
});
