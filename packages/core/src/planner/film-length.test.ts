import { describe, expect, it } from "vitest";
import { craftFor } from "./craft.js";
import { DEFAULT_FILM_LENGTH, filmLength, fitSeconds, fitToLength, formatLength, lengthLine, lengthProblem, lineBudget, shorterLinesPrompt, statedLength, trackLength, withShorterLines } from "./film-length.js";
import { plannerSystem } from "./parse.js";
import { PLAN_TEMPLATES } from "./templates.js";

const BRIEF = 'A "day in my life" vlog of a houseplant influencer who takes fame very seriously.';
const shots = (n: number, sec: number) => Array.from({ length: n }, (_v, i) => ({ id: i, durationSec: sec }));

it("a length on a labelled row is the film's, whatever the label is called, and one that somebody says is not", () => {
  for (const row of ["TOTAL RUNTIME: 30 seconds", "RUNNING TIME: 30 seconds", "TRT: 30 seconds", "VIDEO LENGTH: 30 seconds", "LOGLINE: A 30 second film about a widow who finds a box of letters.", "IDEA: 30 seconds, one room."]) expect(statedLength(`THE BOX\n${row}\n\nA widow finds a box of letters.`), row).toEqual({ seconds: 30 });
  expect(statedLength("SHOT COUNT: 5 shots")).toEqual({ shots: 5 });
  expect(statedLength("COACH: Ninety seconds. That's all I need from you.")).toBeNull();
});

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
    // A script says who speaks before a colon, with or without quotation marks; its own notes say how long it is.
    expect(statedLength("KITCHEN. She pours coffee.\nZEE: If anyone asks, this took five minutes.")).toBeNull();
    expect(statedLength("INT. TUNNEL - NIGHT\nCOACH (O.S.): Ninety seconds. That's all I need.")).toBeNull();
    expect(statedLength("LENGTH: 25 seconds\nZEE: This took five minutes.")).toEqual({ seconds: 25 });
    expect(statedLength("RUNTIME: 90 seconds\nEXT. GATE - DUSK")).toEqual({ seconds: 90 });
  });
  it("every format has a short length, and the planner is told it when the brief states none", () => {
    for (const format of PLAN_TEMPLATES) {
      const length = filmLength(format.id, BRIEF);
      if (format.sound === "track") { expect(length, format.id).toBeNull(); continue; }
      expect(length, format.id).toMatchObject({ from: "format", shots: [format.shots - 1, format.shots + 3] });
      expect(length!.seconds[1], format.id).toBeLessThanOrEqual(90);
      const told = plannerSystem(["static"], { limits: { min: 3, max: 15, film: length }, format: format.id });
      expect(told, format.id).not.toContain("as many shots as the story needs");
      // It is held to the time, and shares it between its scenes, its takes or whatever its shots are.
      expect(told, format.id).toContain(`The film runs ${length!.seconds[0]} to ${length!.seconds[1]} seconds in all. That time is the limit: share it between the ${craftFor({ format: format.id })!.noun[1]}.`);
    }
    // In a film of single views the count is a pace to plan by; the time is what is held.
    const views = plannerSystem(["static"], { limits: { min: 3, max: 15, film: filmLength("explainer", BRIEF) }, format: "talking-head" });
    expect(views).toContain(lengthLine(filmLength("explainer", BRIEF)!).trim());
    expect(views).toMatch(/That time is the limit\. Films like this usually take \d+ to \d+ shots; take more when the action is quick/);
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
    expect(twelve).toMatchObject({ shots: [12, 12], counted: true });
    expect(fitToLength(shots(12, 4), twelve).cut).toBe(0);
    // The number is the person's, and is held: no more, and never fewer to save time.
    expect(lengthLine(twelve)).toMatch(/asks for 12 shots: plan exactly that many/);
    expect(fitToLength(shots(15, 4), twelve).shots).toHaveLength(12);
    expect(fitToLength(shots(12, 30), twelve, { toTime: true }).cut).toBe(0);
    expect(lengthProblem(shots(13, 2), twelve)).toMatch(/runs 26 seconds in 13 shots; the brief asks for 12 shots/);
  });
  it("a film cut to a track may use as many shots as fill it, and none past its end", () => {
    const track = trackLength(200);
    // A four-minute song at a quick cut is far more than twenty shots.
    expect(fitToLength(shots(60, 3.3), track, { shortest: 3, toTime: true }).cut).toBe(0);
    const over = fitToLength(shots(70, 3), track, { shortest: 3, toTime: true });
    expect(over.shots.reduce((n, row) => n + row.durationSec, 0)).toBeLessThanOrEqual(200);
    expect([over.shots[0]!.id, over.shots.at(-1)!.id]).toEqual([0, 69]);
    expect(lengthProblem(shots(70, 3), track)).toMatch(/runs 3:30 in 70 shots; its track runs 3:20/);
    // However much padding there is to take off, all of it comes off.
    expect(fitSeconds(shots(60, 15), track, { need: () => 3 }).over).toBe(0);
  });
  it("a quick film may use many shots and a calm one few: only its time is held", () => {
    const length = filmLength("influencer", BRIEF)!;
    // Fifteen quick shots inside the format's 45 seconds are a pace, not a fault; the old count of nine cut six of them.
    expect(lengthProblem(shots(15, 3), length)).toBeNull();
    expect(fitToLength(shots(15, 3), length, { shortest: 3, toTime: true }).cut).toBe(0);
    expect(lengthProblem(shots(20, 13.35), length)).toMatch(/runs 4:27 in 20 shots; this kind of film runs 20 seconds to 45 seconds/);
    expect(lengthProblem(shots(6, 62 / 6), length)).toMatch(/runs 1:02 in 6 shots.*Shorten the spoken lines/);
    expect(lengthProblem(shots(6, 6), length)).toBeNull();
  });
  it("more shots than the time can hold at the model's shortest clip are cut before anything is made, opening and ending kept", () => {
    const length = filmLength("influencer", BRIEF)!;
    const fitted = fitToLength(shots(20, 13), length, { shortest: 3 });
    expect(fitted.shots).toHaveLength(15);
    expect(fitted.cut).toBe(5);
    expect(fitted.shots[0]!.id).toBe(0);
    expect(fitted.shots.at(-1)!.id).toBe(19);
    expect(fitted.shots.map((row) => row.id)).toEqual([...fitted.shots.map((row) => row.id)].sort((a, b) => a - b));
    // Still over once nothing can be trimmed: shots go until the film fits its time.
    const timed = fitToLength(shots(20, 13), length, { shortest: 3, toTime: true });
    expect(timed.shots.reduce((n, row) => n + row.durationSec, 0)).toBeLessThanOrEqual(45);
  });
  it("what goes is what the film needs least: never the only sight of someone, a place or a line while something else can go", () => {
    const length = { shots: [3, 4] as [number, number], seconds: [10, 20] as [number, number], from: "format" as const };
    const row = (id: string, over: object = {}) => ({ id, durationSec: 5, cast: ["Ada"], location: "Kitchen", ...over });
    const film = [row("open"), row("ben arrives", { cast: ["Ada", "Ben"] }), row("she stirs"), row("the line", { dialogue: [{ line: "You came back." }] }), row("the roof", { location: "Roof" }), row("carried on", { cut: "continue" }), row("end")];
    expect(fitToLength(film, length, { toTime: true }).shots.map((shot) => shot.id)).toEqual(["open", "the line", "ben arrives", "end"].sort((a, b) => film.findIndex((s) => s.id === a) - film.findIndex((s) => s.id === b)));
    // A shot that carried on from one left out starts on a cut of its own.
    const cut = fitToLength([row("open"), row("gone"), row("after", { cut: "continue", cast: ["Ada", "Ben"], dialogue: [{ line: "Hello." }] }), row("end")], { ...length, seconds: [5, 15] }, { toTime: true });
    expect(cut.shots.map((shot) => [shot.id, (shot as { cut?: string }).cut])).toContainEqual(["after", expect.stringMatching(/hard|continue/)]);
  });
  it("for every format and any plan size, the cut plan is inside the format's time with its opening and ending", () => {
    for (const format of PLAN_TEMPLATES) {
      const length = filmLength(format.id, BRIEF);
      if (!length) continue;
      for (const n of [1, 3, 5, 6, 7, 8, 9, 12, 20, 40]) {
        const fitted = fitToLength(shots(n, 5), length, { shortest: 3, toTime: true });
        const total = fitted.shots.reduce((sum, row) => sum + row.durationSec, 0);
        expect(total <= length.seconds[1] || fitted.shots.length <= 2, `${format.id} ${n}`).toBe(true);
        if (n * 5 <= length.seconds[1]) expect(fitted.cut, `${format.id} ${n}`).toBe(0);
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
    // Said in an angle, the shorter line stands where the long one stood, or its old words would still ask for their time.
    const cut = [{ durationSec: 8, dialogue: [{ who: "Ines", line: "He would have told the two of us that we are doing it wrong." }, { who: "Paul", line: "We are." }], angles: [{ sec: 3, action: "a" }, { sec: 3, action: "b", says: ["He would have told the two of us that we are doing it wrong."] }, { sec: 2, action: "c", says: ["We are."] }] }];
    expect(withShorterLines(cut, '{"lines":[{"shot":1,"line":0,"text":"We are doing it wrong."}]}').shots[0]!.angles.map((angle) => angle.says ?? [])).toEqual([[], ["We are doing it wrong."], ["We are."]]);
    expect(withShorterLines(shots, "no").changed).toBe(0);
  });
});
