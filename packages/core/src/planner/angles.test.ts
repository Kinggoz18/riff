import { describe, expect, it } from "vitest";
import { parseAngles, parseShotSpec, plannedChecks, plannedParts, serialiseShotSpec, type ShotAngle } from "../harness/spec.js";
import { anglesAsWritten, anglesNeed, angleWords, clockedTo, openingOf, runToSend, timedAngles, withCheckedActions, withLinesPlaced, withoutPlacedLines } from "./angles.js";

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
  it("gives an exchange of blows the time its moves take to be seen, and a look no more than it was planned", () => {
    const fight: ShotAngle[] = [
      { sec: 1, size: "medium", action: "She circles as his blades fan out" },
      { sec: 0.9, size: "medium", action: "The giant sweeps the chain at her knee; she vaults it, lands on his forearm and drives the wrench down through his guard. The edge goes in at the shoulder and his whole arm drops" },
      { sec: 1.1, size: "wide", action: "Dust closes over them" },
    ];
    const timed = timedAngles(fight, 4, { leastSec: 0.8 });
    expect(sum(timed)).toBe(4);
    expect(timed[1]!.sec).toBeGreaterThanOrEqual(1.9);
    expect(timed[0]!.sec).toBeLessThanOrEqual(1);
    // A breath that the plan holds is held, however little happens in it. The moves take nothing from what a scene may last.
    expect(timedAngles([{ sec: 2, action: "His hand closes" }, fight[2]!], 3, { leastSec: 0.8 })[0]!.sec).toBeCloseTo(1.9, 1);
    expect(anglesNeed(fight, { leastSec: 0.8 })).toBe(3);
    // A hit filmed near is one thing to see, and is not held for longer because more is told of it.
    const hit: ShotAngle = { sec: 0.9, size: "close", action: "The edge lands across his chest: the cloth splits, his whole body folds round the blade, and torn threads and chips of plate whip away to the left of the frame" };
    expect(timedAngles([hit, { ...fight[1]!, sec: 2.1 }], 3, { leastSec: 0.8 })[0]!.sec).toBeLessThanOrEqual(0.9);
  });
  it("gives way alike where the clip has no room at all", () => {
    expect(sum(timedAngles(RUN, 1.4, { leastSec: 0.8 }))).toBe(1.4);
    expect(timedAngles([], 5, { leastSec: 0.8 })).toEqual([]);
  });
});

it("a shot made at another length keeps every word, and its clock follows", () => {
  const told = "Mara runs. Motion: [0-1.5s] Wide shot: she vaults [the] wall. [1.5-4s] Close-up: her hand.";
  expect(clockedTo(told, 8)).toBe("Mara runs. Motion: [0-3s] Wide shot: she vaults [the] wall. [3-8s] Close-up: her hand.");
  expect(clockedTo(told, 4)).toBe(told);
  expect(clockedTo("Mara runs for 4 seconds.", 8)).toBe("Mara runs for 4 seconds.");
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
    expect(angleWords([RUN[2]!], [LINES[0]!])).toBe('Medium shot: She slides between its feet. MARA: "You are slow."');
    // A clip begins on its wide first picture, so a run that opens on an eye is told to get there from it.
    expect(angleWords([RUN[1]!, RUN[0]!])).toMatch(/^\[0-0\.5s\] From the first frame into an extreme close-up, snapping in: The giant's eye finds her\. \[0\.5-2s\] Full shot, whole bodies filling the height of the frame, low/);
    // Only a view of the place itself is a wide shot: told as one, an exchange came back as two specks on a plain.
    expect(angleWords([{ sec: 1, size: "extreme-wide", action: "The gate falls" }])).toBe("Wide shot: The gate falls.");
  });
});

it("a clip is checked against the angles its words list now, as planned or as a person rewrote them", () => {
  const timed = timedAngles(RUN, 4, { leastSec: 0.8 }), words = `Mara runs. Motion: ${angleWords(timed, LINES)}\nPeople in frame are limited to Mara.`;
  expect(anglesAsWritten(words, timed, LINES)).toEqual(timed);
  const edited = words.replace(/\[0-[\d.]+s\] Full shot, whole bodies filling the height of the frame, low, whipping right with her: Mara vaults the wall\./, '[0-1s] Mara falls off the wall. MARA: "You are slow." The voice carries on over the next angle.');
  expect(anglesAsWritten(edited, timed, LINES)[0]).toEqual({ sec: 1, action: "Mara falls off the wall", says: ["You are slow."] });
  expect(anglesAsWritten("Mara runs.", timed)).toEqual(timed);
});

it("a correction the checks made to a shot's actions reaches its angles", () => {
  const shot = { angles: RUN, beats: ["one", "two", "three"] };
  expect(withCheckedActions(shot).angles!.map((row) => row.action)).toEqual(["one", "two", "three"]);
  expect(withCheckedActions({ ...shot, beats: ["one"] }).angles).toBe(RUN);
});
