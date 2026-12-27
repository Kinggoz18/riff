import { describe, expect, it } from "vitest";
import { parseAngles, parseShotSpec, plannedChecks, plannedParts, serialiseShotSpec, type ShotAngle } from "../harness/spec.js";
import type { PlannedShot } from "./parse.js";
import { angleCuts, fewerAngles, anglesAsWritten, anglesNeed, angleWords, clockedTo, openingOf, inOneView, partedAngles, pauseBetween, runToSend, sharedAngles, timedAngles, voicesAt, withCheckedActions, withLinesPlaced, withoutPlacedLines } from "./angles.js";

const RUN: ShotAngle[] = [
  { sec: 1.5, size: "wide", camera: "low, whipping right with her", action: "Mara vaults the wall" },
  { sec: 0.5, size: "extreme-close", camera: "snapping in", action: "The giant's eye finds her" },
  { sec: 2, size: "medium", action: "She slides between its feet", says: ["You are slow."] },
];
const LINES = [{ who: "Mara", line: "You are slow." }, { who: "Giant", line: "Stand still." }];
const sum = (angles: readonly ShotAngle[]) => Math.round(angles.reduce((n, a) => n + a.sec, 0) * 10) / 10;

describe("the angles of a shot", () => {
  it("are read from a reply, and only the ones where something happens", () => {
    expect(parseAngles([{ sec: "1.2", size: "Extreme Close", camera: " snapping in ", action: "An eye", says: "Hey." }, { sec: 2, size: "huge", action: "A fall" }, { sec: 1, size: "wide", action: " " }, "x"])).toEqual([
      { sec: 1.2, size: "extreme-close", camera: "snapping in", action: "An eye", says: ["Hey."] }, { sec: 2, camera: "huge", action: "A fall" },
    ]);
    expect(parseAngles("no")).toEqual([]);
    // A size nobody has a name for still says where the camera is.
    expect(parseAngles([{ sec: 1, size: "overhead", camera: "turning slowly", action: "A fall" }])).toEqual([{ sec: 1, camera: "overhead, turning slowly", action: "A fall" }]);
  });
  it("stay on the saved shot, on what it is checked against and on an alternative made from it", () => {
    const spec = parseShotSpec({ subjects: [], beats: ["a"], angles: RUN, camera: { motion: "with the action" } });
    expect(spec.angles).toEqual(RUN);
    expect(parseShotSpec(serialiseShotSpec(spec)).angles).toEqual(RUN);
    expect(parseShotSpec({ beats: ["a"] })).not.toHaveProperty("angles");
    expect(plannedChecks({ angles: RUN, endState: "They stand still.", shotType: "wide" })).toEqual({ beats: RUN.map((row) => row.action), angles: RUN });
    expect(plannedParts(spec)?.angles).toEqual(RUN);
  });
});

describe("timing", () => {
  it("fills the clip to the tenth, in the plan's own proportions", () => {
    const timed = timedAngles(RUN, 8, { leastSec: 0.8 });
    expect(sum(timed)).toBe(8);
    expect(timed.map((row) => row.sec)).toEqual([3, 1, 4]);
  });
  it("keeps every angle long enough to be seen, and the last line heard to its end", () => {
    const timed = timedAngles(RUN, 4, { leastSec: 0.8 });
    expect(sum(timed)).toBe(4);
    expect(Math.min(...timed.map((row) => row.sec))).toBeGreaterThanOrEqual(0.8);
    // "You are slow." is three words: a second, a breath, and time to start late where the clip ends.
    expect(timed[2]!.sec).toBeGreaterThanOrEqual(1.9);
    expect(anglesNeed(RUN, { leastSec: 0.8 })).toBe(4);
  });
  it("lets a line carry on over the silent angles after its own, and gives it no time beside theirs", () => {
    // Twelve words are four seconds and a breath, at three words a second.
    const long = "You came a very long way to be thrown off my roof.", talk: ShotAngle[] = [
      { sec: 1, action: "She circles him", says: [long] }, { sec: 1, action: "His hand closes" }, { sec: 1.5, action: "Dust streams past them both" }, { sec: 1, action: "He lunges", says: ["Try."] }, { sec: 2, action: "They clash" },
    ];
    expect(anglesNeed(talk, { leastSec: 0.8 })).toBe(6);
    const timed = timedAngles(talk, 6, { leastSec: 0.8 });
    expect(sum(timed)).toBe(6);
    // The three angles under the line hold it whole, and none of them has to by itself.
    expect(timed[0]!.sec + timed[1]!.sec + timed[2]!.sec).toBeGreaterThanOrEqual(4.1);
    expect(Math.max(...timed.map((row) => row.sec))).toBeLessThan(2.2);
    // Said faster, the same scene needs less; with a line in every angle, each is as long as its line.
    expect(anglesNeed(talk, { leastSec: 0.8, pace: 6 })).toBe(4);
    expect(anglesNeed([talk[0]!, talk[3]!], { leastSec: 0.8 })).toBe(6);
    const told = angleWords(timed, [{ who: "Mara", line: long }, { who: "Giant", line: "Try." }]);
    expect(told).toContain(`MARA: "${long}" The voice carries on over the next 2 angles. [`);
    expect(told).toContain('GIANT: "Try." [');
  });
  it("the same words said twice are two lines, each in its own angle, also where the shot is parted", () => {
    const run: ShotAngle[] = [{ sec: 2, action: "Emil hauls Jonas along", says: ["Run!"] }, { sec: 2, action: "Jonas's boot goes through", says: ["My foot is stuck in the ice, Emil, I can't pull it out!"] }, { sec: 2, action: "They leap for the reeds", says: ["Run!"] }, { sec: 2, action: "They roll into the mud" }];
    const lines = [{ who: "Emil", line: "Run!" }, { who: "Jonas", line: "My foot is stuck in the ice, Emil, I can't pull it out!" }, { who: "Emil", line: "Run!" }];
    expect(withLinesPlaced(run, lines).map((angle) => angle.says ?? [])).toEqual([["Run!"], [lines[1]!.line], ["Run!"], []]);
    const parts = partedAngles({ prompt: "They run.", durationSec: 8, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], dialogue: lines, angles: run }, 6, { leastSec: 1.5, pace: 3 });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((part) => part.dialogue ?? [])).toEqual(lines);
  });
  it("a line the plan gave in pieces is said where its first piece is", () => {
    const line = "Two sprays, flip it over, scrunch it. That is the whole routine, I promise.";
    const angles: ShotAngle[] = [{ sec: 2, action: "She lifts the bottle" }, { sec: 2, action: "She sprays", says: ["Two sprays, flip it over, scrunch it."] }, { sec: 2, action: "She laughs", says: ["That is the whole routine, I promise."] }];
    expect(withLinesPlaced(angles, [{ who: "Noor", line }]).map((angle) => angle.says)).toEqual([undefined, [line], undefined]);
  });
  it("counts whole seconds without giving a line one of nothing for a breath it is over by", () => {
    // Ten words at three a second take 3.5 seconds with a breath, and 4.3 with the one the last line is given.
    const steps: ShotAngle[] = [{ sec: 2, action: "A thumb pushes the hinge", says: ["one two three four five six seven eight nine ten"] }, { sec: 2, action: "The handle folds" }, { sec: 2, action: "The pan slides in the pocket", says: ["ten nine eight seven six five four three two one"] }, { sec: 2, action: "He walks off" }];
    const whole = { leastSec: 2, pace: 3, whole: true };
    expect(anglesNeed(steps, whole)).toBe(8);
    expect(timedAngles(steps, 8, whole).map((angle) => angle.sec)).toEqual([2, 2, 2, 2]);
  });
  it("gives an exchange of blows the time its moves take to be seen, and a look no more than it was planned", () => {
    const fight: ShotAngle[] = [
      { sec: 1, size: "medium", action: "She circles as his blades fan out" },
      { sec: 0.9, size: "medium", action: "The giant sweeps the chain at her knee; she vaults it, lands on his forearm and drives the wrench down through his guard. The edge goes in at the shoulder and his whole arm drops" },
      { sec: 1.1, size: "wide", action: "Dust closes over them" },
    ];
    const timed = timedAngles(fight, 4, { leastSec: 0.8, fast: true });
    expect(sum(timed)).toBe(4);
    expect(timed[1]!.sec).toBeGreaterThanOrEqual(1.9);
    expect(timed[0]!.sec).toBeLessThanOrEqual(1);
    // A breath that the plan holds is held, however little happens in it. The moves take nothing from what a scene may last.
    expect(timedAngles([{ sec: 2, action: "His hand closes" }, fight[2]!], 3, { leastSec: 0.8, fast: true })[0]!.sec).toBeCloseTo(1.9, 1);
    expect(anglesNeed(fight, { leastSec: 0.8 })).toBe(3);
    // A hit filmed near is one thing to see, and is not held for longer because more is told of it.
    const hit: ShotAngle = { sec: 0.9, size: "close", action: "The edge lands across his chest: the cloth splits, his whole body folds round the blade, and torn threads and chips of plate whip away to the left of the frame" };
    expect(timedAngles([hit, { ...fight[1]!, sec: 2.1 }], 3, { leastSec: 0.8, fast: true })[0]!.sec).toBeLessThanOrEqual(0.9);
    // Where nobody is thrown about, an angle is as long as it was planned, however much is told of it.
    expect(timedAngles(fight, 4, { leastSec: 0.8 })[1]!.sec).toBeLessThan(1.4);
  });
  it("gives way alike where the clip has no room at all", () => {
    expect(sum(timedAngles(RUN, 1.4, { leastSec: 0.8 }))).toBe(1.4);
    expect(timedAngles([], 5, { leastSec: 0.8 })).toEqual([]);
  });
});

it("a line its angle carries leaves the shot's words, with whatever only led up to it", () => {
  const line = { who: "Noor", line: "Okay stop scrolling." }, without = (words: string) => withoutPlacedLines(words, [line]);
  expect(without('Selfie, in the car.\nTo camera: "Okay stop scrolling."')).toBe("Selfie, in the car.\nTo camera.");
  expect(without('She taps the bottle - "Okay stop scrolling." She winks.')).toBe("She taps the bottle. She winks.");
  expect(without('She sprays, laughing: "Okay stop scrolling."\nShe flips her hair.')).toBe("She sprays, laughing.\nShe flips her hair.");
  expect(without('"Okay stop scrolling." She winks.')).toBe("She winks.");
});

describe("a shot that outlasts the longest clip", () => {
  const say = (n: number) => Array.from({ length: n }, (_v, i) => `word${i}`).join(" ") + ".";
  const shot = { prompt: "Maya digs out her socks.", durationSec: 16, cameraPreset: null, mood: "", lighting: "", cut: "hard" as const, references: [], openState: "Maya's face frame-left.", cast: ["Maya"],
    dialogue: [{ who: "Maya", line: say(17), delivery: "fast" }, { who: "Maya", line: `And ${say(17)}` }, { who: "Maya", line: `So ${say(16)}` }],
    angles: [{ sec: 2, action: "Maya drags socks up", says: [say(17)] }, { sec: 2, action: "Her fingers snap a clip" }, { sec: 3, action: "She throws them", says: [`And ${say(17)}`] }, { sec: 3, action: "The drum turns" }, { sec: 3, action: "She backs out of the door", says: [`So ${say(16)}`] }, { sec: 3, action: "The light goes" }] };
  const timing = { leastSec: 1, pace: 3.5 };
  it("is the clips it takes, parted where a line starts, with every angle and every line in one of them", () => {
    const parts = partedAngles(shot, 14, timing);
    expect(parts.map((part) => part.angles!.map((angle) => angle.action))).toEqual([["Maya drags socks up", "Her fingers snap a clip", "She throws them", "The drum turns"], ["She backs out of the door", "The light goes"]]);
    expect(parts.map((part) => part.dialogue!.length)).toEqual([2, 1]);
    for (const part of parts) { expect(part.durationSec).toBeLessThanOrEqual(14); expect(anglesNeed(part.angles!, timing)).toBeLessThanOrEqual(part.durationSec); }
    // Each is told what happens in it, and opens on the move it begins with.
    expect(parts.map((part) => [part.prompt, part.openState, part.cut])).toEqual([["Maya drags socks up.", "Maya's face frame-left.", "hard"], ["She backs out of the door.", "She backs out of the door.", "hard"]]);
    expect(partedAngles(shot, 8, timing)).toHaveLength(3);
  });
  it("is left whole where it fits, and where one line is all of it", () => {
    expect(partedAngles(shot, 20, timing)).toEqual([shot]);
    // Its 52 words take 14.9 seconds. The breaths Riff would like around them are not worth a second clip of ten.
    expect(anglesNeed(withLinesPlaced(shot.angles, shot.dialogue), timing)).toBeGreaterThan(15);
    expect(partedAngles(shot, 15, timing)).toEqual([shot]);
    const one = { ...shot, dialogue: shot.dialogue.slice(0, 1), angles: shot.angles.slice(0, 2) };
    expect(partedAngles(one, 4, timing)).toEqual([one]);
    const { angles: _angles, ...view } = shot;
    expect(partedAngles(view, 4, timing)).toEqual([view]);
  });
});

it("a shot made at another length keeps every word, and its clock follows", () => {
  const told = "Mara runs. Motion: [0-1.5s] Wide shot: she vaults [the] wall. [1.5-4s] Close-up: her hand.";
  expect(clockedTo(told, 8)).toBe("Mara runs. Motion: [0-3s] Wide shot: she vaults [the] wall. [3-8s] Close-up: her hand.");
  expect(clockedTo(told, 4)).toBe(told);
  expect(clockedTo("Mara runs for 4 seconds.", 8)).toBe("Mara runs for 4 seconds.");
});

it("a clip is cut at the end of every angle but the last, over the whole of a clip made longer than its shot", () => {
  const three = [{ sec: 1.5 }, { sec: 0.5 }, { sec: 2 }];
  expect(angleCuts(three, 4)).toEqual([1.5, 2]);
  expect(angleCuts(three, 8)).toEqual([3, 4]);
  expect(angleCuts([], 8)).toEqual([]);
});

describe("a run's words, by what they are for", () => {
  const words = 'Exterior, a rooftop.\nMara raises one hand.\nA meteor falls. Opens with: Mara frame-left in mid-leap, dust flying. Motion: [0-1.5s] Wide shot: she vaults the wall. [1.5-4s] Close-up: her hand. MARA: "Late."\nPeople in frame are limited to Mara. Setting: A rooftop.';
  it("its first picture is asked for from the opening alone, wide enough for everyone, with who is in it and the place", () => {
    expect(openingOf(words, { sec: 1, size: "extreme-close", action: "x" })).toBe("Opens with: Wide shot. Mara frame-left in mid-leap, dust flying.\nPeople in frame are limited to Mara. Setting: A rooftop.");
    expect(openingOf(words, { sec: 1, size: "medium", action: "x" })).toContain("Opens with: Medium wide shot. Mara");
    expect(openingOf("Mara runs.")).toBe("Mara runs.");
  });
  it("its clip is told what happens, then the angles as the cut they are, at the length it is made at", () => {
    expect(runToSend(words, 8)).toBe('What happens, in short: Exterior, a rooftop. Mara raises one hand. A meteor falls. Opens with: Mara frame-left in mid-leap, dust flying. It is cut between these camera angles, each at its second: [0-3s] Wide shot: she vaults the wall. [3-8s] Close-up: her hand. MARA: "Late."\nPeople in frame are limited to Mara. Setting: A rooftop.');
    expect(runToSend("Mara runs.", 4)).toBe("Mara runs.");
    // A part of a longer run has its first angle's words in all three places: they are said once, at their second.
    const part = "Mara vaults the wall. Opens with: Mara vaults the wall. Motion: [0-2s] Wide shot, low: Mara vaults the wall. [2-4s] Close-up: Her boot skids.";
    expect(runToSend(part, 4)).toBe("It is cut between these camera angles, each at its second: [0-2s] Wide shot, low: Mara vaults the wall. [2-4s] Close-up: Her boot skids.");
    expect(runToSend(part.replace("Opens with: Mara vaults the wall.", "Opens with: Mara mid-leap, frame-left."), 4)).toMatch(/^Opens with: Mara mid-leap, frame-left\. It is cut between/);
  });
});

describe("spoken lines", () => {
  it("are each in one angle, in order, whether the plan placed them or not", () => {
    expect(withLinesPlaced(RUN, LINES).map((row) => row.says ?? [])).toEqual([[], [], ["You are slow.", "Stand still."]]);
    expect(withLinesPlaced(RUN.map(({ says: _s, ...row }) => row), LINES).map((row) => row.says ?? [])).toEqual([["You are slow.", "Stand still."], [], []]);
  });
  it("are never invented: words nobody has as a line are left out", () => {
    expect(withLinesPlaced([{ ...RUN[0]!, says: ["Aargh!"] }], []).some((row) => row.says)).toBe(false);
  });
  it("are told where they are said, in their writer's own form, and nowhere else", () => {
    const words = 'Mara runs.\nMARA (in Welsh, hoarse): "You are slow."\nShe slides under it.';
    const told = angleWords(timedAngles(RUN, 4, { leastSec: 0.8 }), LINES.slice(0, 1), words);
    expect(told).toMatch(/^\[0-[\d.]+s\] Full shot, whole bodies filling the height of the frame, low, whipping right with her: Mara vaults the wall\. \[[\d.]+-[\d.]+s\] Extreme close-up, snapping in: The giant's eye finds her\. \[[\d.]+-4s\] Medium shot: She slides between its feet\. MARA \(in Welsh, hoarse\): "You are slow\."$/);
    expect(withoutPlacedLines(words, LINES)).toBe("Mara runs.\nShe slides under it.");
    // People leave their own name out of a script for their own video, and the line is still said once.
    expect(withoutPlacedLines('Selfie, in the car. "You are slow."\nShe grins.\n"Stand still."', LINES)).toBe("Selfie, in the car.\nShe grins.");
    expect(withoutPlacedLines('Mara leans in and says, "You are slow." Then she runs.', LINES)).toBe("Mara leans in and speaks. Then she runs.");
    expect(withoutPlacedLines('The sign reads "OPEN". Mara runs.', LINES)).toBe('The sign reads "OPEN". Mara runs.');
    expect(angleWords([RUN[2]!], [LINES[0]!])).toBe('Medium shot: She slides between its feet. MARA: "You are slow."');
    // A clip begins on its wide first picture, so a run that opens on an eye is told to get there from it.
    expect(angleWords([RUN[1]!, RUN[0]!])).toMatch(/^\[0-0\.5s\] From the first frame into an extreme close-up, snapping in: The giant's eye finds her\. \[0\.5-2s\] Full shot, whole bodies filling the height of the frame, low/);
    // Of a watch or a person at their sink a wide view is a wide shot, and it is no body filling the frame.
    expect(angleWords([{ sec: 1, size: "wide", action: "The watch stands on black slate" }], [], "", null, { people: false })).toBe("Wide shot: The watch stands on black slate.");
    // Only a view of the place itself is a wide shot: told as one, an exchange came back as two specks on a plain.
    expect(angleWords([{ sec: 1, size: "extreme-wide", action: "The gate falls" }])).toBe("Wide shot: The gate falls.");
  });
});

it("a clip is checked against the angles its words list now, as planned or as a person rewrote them", () => {
  const timed = timedAngles(RUN, 4, { leastSec: 0.8 }), words = `Mara runs. Motion: ${angleWords(timed, LINES)}\nPeople in frame are limited to Mara.`;
  expect(anglesAsWritten(words, timed, LINES)).toEqual(timed);
  const edited = words.replace(/\[0-[\d.]+s\] Full shot, whole bodies filling the height of the frame, low, whipping right with her: Mara vaults the wall\./, '[0-1s] Mara falls off the wall. MARA: "You are slow." The voice carries on over the next angle.');
  expect(anglesAsWritten(edited, timed, LINES)[0]).toEqual({ sec: 1, action: "Mara falls off the wall", says: ["You are slow."] });
  // Written over with one view of it all, it is one view: checked for the old cuts, a take with none in it was marked down for each.
  const whole = Math.round(timed.reduce((sum, angle) => sum + angle.sec, 0) * 10) / 10;
  expect(anglesAsWritten("Mara runs.", timed)).toEqual([{ sec: whole, action: "Mara runs" }]);
  const oneTake = `Exterior, dawn.\nOpens with: Wide: Mara at the wall. Motion: One unbroken shot. Mara vaults the wall. MARA: "You are slow." The camera follows her down the lane.\nSetting: a lane.`;
  expect(anglesAsWritten(oneTake, timed, LINES)).toEqual([{ sec: whole, action: "One unbroken shot. Mara vaults the wall. The camera follows her down the lane", says: LINES.map((row) => row.line) }]);
  // A shot planned as one view keeps its size and its camera, as before.
  const one = [{ ...timed[0]!, sec: 4 }];
  expect(anglesAsWritten("Mara runs.", one)[0]).toMatchObject({ sec: 4, size: one[0]!.size, action: one[0]!.action });
});

it("a correction the checks made to a shot's actions reaches its angles", () => {
  const shot = { angles: RUN, beats: ["one", "two", "three"] };
  expect(withCheckedActions(shot).angles!.map((row) => row.action)).toEqual(["one", "two", "three"]);
  expect(withCheckedActions({ ...shot, beats: ["one"] }).angles).toBe(RUN);
});

describe("whose view a wide one is", () => {
  const view = (action: string, camera = "still", people: readonly string[] = ["Vera"]) => angleWords([{ sec: 4, size: "wide", camera, action }], [], "", null, { people });
  it("is of whoever is in it, by their name or by any other word for somebody", () => {
    for (const action of ["Vera crosses the yard with a ladder", "She drags the boat up the stones", "Two men swing a box over the rail"]) expect(view(action), action).toMatch(/^Full shot, whole bodies filling the height of the frame, still: /);
    expect(view("The bus pulls out", "over her shoulder")).toMatch(/^Full shot/);
  });
  it("is of the place where nobody is in it, or where they are meant to look small", () => {
    for (const action of ["The empty rowing boat drifts out past the lamp", "One harbour light after another goes out", "Vera is small in the lit doorway", "The ship turns, and Vera is a speck on its deck"]) expect(view(action), action).toMatch(/^Wide shot, still: /);
    // A word is not somebody whose name it happens to be, or to hold.
    expect(view("The veranda door bangs")).toMatch(/^Wide shot/);
    expect(view("A window slams on with a dancing shadow in it", "still", ["Shadow"])).toMatch(/^Wide shot/);
    expect(view("Shadow stamps on its pedals", "still", ["Shadow"])).toMatch(/^Full shot/);
    // Only they can be small in it: anything else there may be.
    expect(view("She smacks the switch, and tiny white flashes jump up the wall")).toMatch(/^Full shot/);
    expect(view("A tiny figure in red, she climbs the dune")).toMatch(/^Wide shot/);
  });
});

describe("a clip with no time for all its angles", () => {
  const rows: ShotAngle[] = [{ sec: 1, action: "She lifts the lid." }, { sec: 1.2, action: "Steam rolls out", says: ["Finally."] }, { sec: 0.4, action: "A fly lands" }, { sec: 0.9, action: "She waves it off" }];
  it("shows two of them as one, and loses nothing that happens or is said", () => {
    expect(fewerAngles(rows, 4)).toEqual(rows);
    expect(fewerAngles(rows, 2)).toEqual([rows[0], { sec: 2.5, action: "Steam rolls out. A fly lands. She waves it off", says: ["Finally."] }]);
    // Two lines are two angles, however short the clip is.
    expect(fewerAngles([rows[1]!, { ...rows[1]!, says: ["At last."] }], 1)).toHaveLength(2);
    expect(fewerAngles([rows[0]!], 0)).toEqual([rows[0]]);
  });
});

describe("voices laid over a clip that is cut between angles", () => {
  const TALK: ShotAngle[] = [{ sec: 3, action: "She turns the chair" }, { sec: 1.5, action: "Her hand slips" }, { sec: 4, action: "She stops", says: ["He'd say we're doing it wrong."] }, { sec: 3.5, action: "He nods", says: ["We are."] }];
  const said = [{ who: "Ines", line: "He'd say we're doing it wrong." }, { who: "Paul", line: "We are." }], room = { breathMs: 350, gapMs: 150 };
  it("start as the angle that says them opens, at whatever length the clip came back", () => {
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [2000, 700], 12_000, room)).toEqual([4500, 8500]);
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [2000, 700], 24_000, room)).toEqual([9000, 17_000]);
    // In the first angle a breath comes first, as it does in a clip of one view.
    expect(voicesAt({ angles: [{ sec: 4, action: "a", says: ["Hi."] }], dialogue: [{ who: "Ines", line: "Hi." }] }, [0], [500], 4000, room)).toEqual([350]);
  });
  it("stay with their angles where the end of the clip is cut off, and are over by the cut", () => {
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [2000, 700], 12_000, { ...room, endMs: 10_500 })).toEqual([4500, 8500]);
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [2000, 700], 12_000, { ...room, endMs: 9000 })).toEqual([4500, 8300]);
  });
  it("says how long nobody speaks between two lines", () => {
    // Six words at three a second and a breath, from the angle at 4.5 s to the one at 8.5 s.
    expect(pauseBetween({ angles: TALK, dialogue: said }, 0, 1, 3)).toBeCloseTo(4 - 6 / 3 - 0.2, 5);
    expect(pauseBetween({ angles: TALK, dialogue: said }, 0, 1, 1)).toBeLessThan(0);
  });
  it("never talk over each other, and are over before the clip is", () => {
    // The first runs long, so the second waits for it.
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [5000, 700], 12_000, room)).toEqual([4500, 9650]);
    // The last is longer than its angle: both come forward, and nobody is cut off.
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [3500, 5000], 12_000, room)).toEqual([3350, 7000]);
    // More speech than clip: one after another from the start, as many as are heard.
    expect(voicesAt({ angles: TALK, dialogue: said }, [0, 1], [8000, 5000], 12_000, room)).toEqual([0, 8150]);
    expect(voicesAt({ angles: TALK, dialogue: [] }, [], [], 12_000, room)).toEqual([]);
  });
});

it("a shot that is one view keeps everything planned for it, in one angle", () => {
  const shot = { angles: [{ sec: 2, size: "medium", camera: "held still", action: "The wind lifts his shirt" }, { sec: 2, size: "close", action: "His foot finds the pedal.", says: ["Wait."] }, { sec: 1.5, action: "The dog runs" }] as ShotAngle[], beats: ["a", "b", "c"] };
  expect(inOneView(shot)).toEqual({ angles: [{ sec: 5.5, size: "medium", camera: "held still", action: "The wind lifts his shirt. His foot finds the pedal. The dog runs", says: ["Wait."] }], beats: ["The wind lifts his shirt. His foot finds the pedal. The dog runs"] });
  for (const same of [{ angles: shot.angles.slice(0, 1) }, { beats: ["a"] }]) expect(inOneView(same)).toBe(same);
});

it("a line too long for one clip takes its scene with it, a share of what happens to each clip", () => {
  const shot: PlannedShot = { prompt: "Marta prises the lid off a tin. A cup tips over.", durationSec: 14, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], openState: "Marta at a table.", dialogue: [{ who: "Marta", line: "one two" }], angles: [{ sec: 4, action: "The lid clatters down", says: ["one two"] }, { sec: 4, action: "A cup tips over" }, { sec: 3, action: "She lifts the letters out" }, { sec: 3, action: "She tears one open" }] };
  const parts = sharedAngles(shot, [[{ who: "Marta", line: "one" }], [{ who: "Marta", line: "two" }], [{ who: "Marta", line: "three" }]], 8, { leastSec: 1, pace: 3 });
  expect(parts.map((part) => part.angles!.map((angle) => angle.action))).toEqual([["The lid clatters down"], ["A cup tips over"], ["She lifts the letters out", "She tears one open"]]);
  expect(parts.map((part) => part.angles![0]!.says)).toEqual([["one"], ["two"], ["three"]]);
  expect(parts.map((part) => part.openState)).toEqual(["Marta at a table.", "A cup tips over.", "She lifts the letters out."]);
  // With fewer things happening than clips, one of them goes on, and none is left out.
  expect(sharedAngles({ ...shot, angles: shot.angles!.slice(0, 2) }, [[{ who: "Marta", line: "one" }], [{ who: "Marta", line: "two" }], [{ who: "Marta", line: "three" }]], 8, { leastSec: 1, pace: 3 }).map((part) => part.angles![0]!.action)).toEqual(["The lid clatters down", "The lid clatters down", "A cup tips over"]);
});
