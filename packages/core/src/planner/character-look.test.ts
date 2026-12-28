import { describe, expect, it } from "vitest";
import { parsePlan } from "./parse.js";

const look = (words: string) => { const read = parsePlan(JSON.stringify({ story: "A rescue.", characters: [{ name: "Girl", look: words }], shots: [{ prompt: "Girl waits.", durationSec: 4, cast: ["Girl"] }] })); return "error" in read ? null : read.characters?.[0]?.look; };

describe("the look of somebody the plan made up", () => {
  it("is what holds for the whole film, and not how much of them one moment shows", () => {
    expect(look("child of six, wet fair hair, yellow dress, only one small hand initially visible")).toBe("child of six, wet fair hair, yellow dress");
    expect(look("child of six; barely seen behind the glass; yellow dress")).toBe("child of six; yellow dress");
    expect(look("woman, 40, at first hidden under a hood, grey coat.")).toBe("woman, 40, grey coat.");
  });
  it("stays as written everywhere else, and is never left with nothing", () => {
    for (const words of ["man, 50, a scar visible on his chin, only one arm, grey coat", "woman, 30, half her head shaved, red coat", "only a hand visible"]) expect(look(words)).toBe(words);
  });
});
