import { describe, expect, it } from "vitest";
import { parseTailor, tailorSystem } from "./tailor.js";

const riffWords = "Replace only mapped subjects from their stills.\n\nAll other subjects keep original appearance. Do not apply any still to them.";
const direction = 'Replace ONLY the two men in white with the two characters. Franklin Jordan 2 takes the first man who appears, Jamon James the other. Keep everyone else unchanged. The driver says "Let\'s go" as they leave. Make the light warm, late afternoon.';
const opts = { maxChars: 200, castNames: ["Franklin Jordan 2", "Jamon James"] };
const answer = (prompt: string) => JSON.stringify({ prompt });

describe("Tailor's instructions", () => {
  it("give the model Riff's own words exactly, the room, and the cast, and say what must stay", () => {
    const system = tailorSystem({ riffWords, ...opts });
    expect(system).toContain(`<app>\n${riffWords}\n</app>`);
    expect(system).toContain("200 characters or fewer");
    expect(system).toContain("The characters are: Franklin Jordan 2, Jamon James.");
    expect(system).toMatch(/Take out every sentence or phrase that repeats them/);
    expect(system).toMatch(/their goal; who replaces whom/);
    expect(system).toMatch(/every rule of theirs the instructions do not already state/);
    expect(system).toMatch(/Add nothing new and change no meaning/);
    expect(system.startsWith('Return JSON only: {"prompt":""}.')).toBe(true);
  });
});

describe("a Tailor answer is used only when it keeps what the person wrote that Riff does not say", () => {
  const good = 'Franklin Jordan 2 takes the first man who appears, Jamon James the other. The driver says "Let\'s go" as they leave. Warm late-afternoon light.';
  it("takes an answer within the room that keeps the names and the quoted line", () => {
    expect(parseTailor(answer(good), direction, opts)).toEqual({ prompt: good, changed: true });
    expect(parseTailor("```json\n" + answer(good) + "\n```", direction, opts)).toEqual({ prompt: good, changed: true });
  });
  it("refuses an answer over the room, or no shorter than the direction", () => {
    expect(parseTailor(answer(good), direction, { ...opts, maxChars: good.length - 1 })).toMatchObject({ prompt: direction, changed: false, error: "long" });
    expect(parseTailor(answer(`${direction} More.`), direction, { ...opts, maxChars: 900 })).toMatchObject({ changed: false, error: "long" });
  });
  it("refuses an answer that drops a character the person named, or a quoted line", () => {
    expect(parseTailor(answer('Jamon James takes the other man. The driver says "Let\'s go".'), direction, opts)).toMatchObject({ prompt: direction, changed: false, error: "lost" });
    expect(parseTailor(answer("Franklin Jordan 2 takes the first man, Jamon James the other. The driver speaks as they leave."), direction, opts)).toMatchObject({ changed: false, error: "lost" });
  });
  it("refuses an answer that brings in new names", () => {
    expect(parseTailor(answer(`${good.slice(0, 120)} Marcus and Priya watch.`), direction, { ...opts, maxChars: 400 })).toMatchObject({ changed: false, error: "invented" });
  });
  it("refuses what cannot be read, and keeps the direction as written", () => {
    expect(parseTailor("not json", direction, opts)).toEqual({ prompt: direction, changed: false, error: "unreadable" });
    expect(parseTailor(answer(""), direction, opts)).toEqual({ prompt: direction, changed: false, error: "unreadable" });
  });
});
