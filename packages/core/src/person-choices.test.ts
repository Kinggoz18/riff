import { describe, expect, it } from "vitest";
import { CHOICE_DEFAULTS, jobChoicesOf, parseChoiceDefaults, personChoices, withJobChoices } from "./person-choices.js";

describe("a person's Models level and Quality", () => {
  it("defaults to Medium and Fast, with Careful offered", () => {
    expect(CHOICE_DEFAULTS).toEqual({ tier: "medium", qa: "fast", carefulOffered: true });
    expect(parseChoiceDefaults(null)).toEqual(CHOICE_DEFAULTS);
    expect(parseChoiceDefaults({ tier: "ultra", qa: "slow", carefulOffered: "yes" })).toEqual(CHOICE_DEFAULTS);
    expect(parseChoiceDefaults({ tier: "high", qa: "careful", carefulOffered: false })).toEqual({ tier: "high", qa: "careful", carefulOffered: false });
  });

  it("uses what the person saved, else the service's defaults", () => {
    const defaults = parseChoiceDefaults({ tier: "low", qa: "careful" });
    expect(personChoices({ tier: null, qa: null }, defaults)).toEqual({ tier: "low", qa: "careful" });
    expect(personChoices({ tier: "high", qa: "fast" }, defaults)).toEqual({ tier: "high", qa: "fast" });
    expect(personChoices({ tier: "nonsense", qa: "nonsense" }, defaults)).toEqual({ tier: "low", qa: "careful" });
  });

  it("runs Fast for everyone while the admin has Careful turned off, a saved Careful included", () => {
    const off = parseChoiceDefaults({ qa: "careful", carefulOffered: false });
    expect(personChoices({ tier: null, qa: "careful" }, off).qa).toBe("fast");
    expect(personChoices({ tier: null, qa: null }, off).qa).toBe("fast");
  });

  it("saves the choices on a job once, and reads them back", () => {
    const payload = withJobChoices({ prompt: "a cat" }, { tier: "high", qa: "careful" });
    expect(jobChoicesOf(payload)).toEqual({ tier: "high", qa: "careful" });
    // A redo keeps the choices it was first priced with.
    expect(jobChoicesOf(withJobChoices(payload, { tier: "low", qa: "fast" }))).toEqual({ tier: "high", qa: "careful" });
    expect(withJobChoices({ prompt: "a cat" }, null)).toEqual({ prompt: "a cat" });
    expect(jobChoicesOf({ prompt: "a cat" })).toBeNull();
    expect(jobChoicesOf({ personChoices: { tier: "huge", qa: "fast" } })).toBeNull();
  });
});
