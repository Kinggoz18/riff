import { describe, expect, it } from "vitest";
import { keepRemake, parsePictureCheck, pictureCheckPrompt, pictureFaultNote, pictureQuestions, remakeLine, type PictureCheckAsk } from "./picture-check.js";

const SHOT: PictureCheckAsk = { kind: "shot", people: 2, castPictures: 2 };

describe("the questions", () => {
  it("a shot picture is asked every fixed question", () => {
    expect(pictureQuestions(SHOT).map((row) => row.id)).toEqual(["duplicate", "people", "fused", "structure", "text", "display", "identity", "split"]);
    const prompt = pictureCheckPrompt(SHOT);
    expect(prompt.startsWith("You check one generated picture for faults")).toBe(true);
    expect(prompt).toContain("more or fewer than 2 people");
    expect(prompt).toContain("the 2 pictures after it show who each person should be");
    expect(prompt).toContain('{"duplicate":"no","people":"no","fused":"no","structure":"no","text":"no","display":"no","identity":"no","split":"no"}');
  });

  it("names no kind of object", () => {
    expect(pictureCheckPrompt(SHOT)).not.toMatch(/phone|bottle|tablet|laptop|car\b|shirt/i);
    expect(pictureCheckPrompt(SHOT)).toContain("Does any object have an impossible structure, or parts that belong to another object or to another side of itself?");
    expect(pictureCheckPrompt(SHOT)).toContain("Does any display surface (a screen, a sign, packaging, a label, a poster) show readable content or a person?");
  });

  it("asks only what can be answered", () => {
    expect(pictureQuestions({ kind: "shot", people: null, castPictures: 0 }).map((row) => row.id)).toEqual(["duplicate", "fused", "structure", "text", "display", "split"]);
    expect(pictureQuestions({ kind: "shot", people: 0, castPictures: 0 }).find((row) => row.id === "people")!.question).toContain("it must show no people");
    // A cast sheet shows one person twice by design, so it is never asked about a second copy or panels.
    expect(pictureQuestions({ kind: "sheet", people: 1, castPictures: 0 }).map((row) => row.id)).toEqual(["people", "fused", "text"]);
    expect(pictureQuestions({ kind: "set", people: 0, castPictures: 0 }).map((row) => row.id)).toEqual(["people", "text", "split"]);
  });
});

describe("recorded replies", () => {
  const reply = (faults: Record<string, string>) => `Looking at the picture.\n${JSON.stringify({ duplicate: "no", people: "no", fused: "no", structure: "no", text: "no", display: "no", identity: "no", split: "no", ...faults })}`;

  it("a clean picture has no faults", () => {
    expect(parsePictureCheck(reply({}), SHOT)).toEqual([]);
  });

  it.each([
    ["duplicate", "yes: the man is in the foreground and again by the red truck"],
    ["people", "yes: three people, two expected"],
    ["fused", "yes: the two held objects are one thing"],
    ["structure", "yes: the handle is on the wrong side and a wheel sits on the roof"],
    ["text", "yes: a brand name across the front"],
    ["display", "yes: the sign shows the same woman"],
    ["identity", "yes: wavy bob instead of a ponytail"],
    ["split", "yes: two panels side by side"],
  ])("reads the %s fault with what and where", (id, answer) => {
    const faults = parsePictureCheck(reply({ [id]: answer }), SHOT)!;
    expect(faults).toEqual([{ id, what: answer.slice(5) }]);
  });

  it("reads several faults in question order, and a bare yes", () => {
    expect(parsePictureCheck(reply({ text: "Yes", fused: "yes - the cup and the lid" }), SHOT)).toEqual([{ id: "fused", what: "the cup and the lid" }, { id: "text", what: "" }]);
  });

  it("ignores a question that was not asked, and never takes an unreadable reply for a clean picture", () => {
    expect(parsePictureCheck('{"duplicate":"yes: twice","people":"no"}', { kind: "sheet", people: 1, castPictures: 0 })).toEqual([]);
    expect(parsePictureCheck("the picture looks fine", SHOT)).toBeNull();
    expect(parsePictureCheck('{"score":90}', SHOT)).toBeNull();
    expect(parsePictureCheck("{not json}", SHOT)).toBeNull();
  });
});

describe("the remake", () => {
  it("names what went wrong, once per fault", () => {
    const line = remakeLine([{ id: "duplicate", what: "a" }, { id: "duplicate", what: "b" }, { id: "fused", what: "" }]);
    expect(line).toBe("The last attempt at this picture went wrong: the same person was drawn twice; draw each person once only; two objects were merged into one; draw each object whole and separate.");
    expect(remakeLine([])).toBe("");
  });

  it("keeps the better of the two", () => {
    const two = [{ id: "duplicate" as const, what: "" }, { id: "text" as const, what: "" }];
    expect(keepRemake(two, [])).toBe(true);
    expect(keepRemake(two, [two[0]!])).toBe(true);
    expect(keepRemake(two, two)).toBe(false);
    expect(keepRemake([two[0]!], two)).toBe(false);
    // A remake nobody could check replaces the picture known to be faulty.
    expect(keepRemake(two, null)).toBe(true);
  });

  it("marks the shot in plain words", () => {
    expect(pictureFaultNote([{ id: "duplicate", what: "" }, { id: "text", what: "" }])).toBe("Check this picture: the same person appears twice; lettering or a brand is shown.");
    expect(pictureFaultNote([])).toBe("");
  });
});
