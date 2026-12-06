import { describe, expect, it } from "vitest";
import { inputProblems } from "./input-check.js";
import type { OpenApiSchema } from "./schema.js";

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ components: { schemas: { Input: { properties, required } } } }) as unknown as OpenApiSchema;

describe("a request is checked against the model's own schema", () => {
  const s = schema({
    prompt: { type: "string", maxLength: 10 }, video_urls: { type: "array", maxItems: 2, items: { type: "string" } },
    duration: { type: "string", enum: ["5s", "10s"] }, steps: { type: "integer", minimum: 1, maximum: 50 }, note: { anyOf: [{ type: "string" }, { type: "null" }] },
  }, ["prompt"]);
  it("passes a request that fits", () => { expect(inputProblems({ prompt: "walk", video_urls: ["u"], duration: "5s", steps: 20, note: null }, s)).toEqual([]); });
  it("names a string where a list is listed", () => { expect(inputProblems({ prompt: "x", video_urls: "u" }, s)).toEqual([{ field: "video_urls", problem: "is a string; the model lists array" }]); });
  it("names a number where choices are words, and a value outside them", () => {
    expect(inputProblems({ prompt: "x", duration: 5 }, s)[0]?.field).toBe("duration");
    expect(inputProblems({ prompt: "x", duration: "7s" }, s)[0]?.problem).toMatch(/not one of/);
  });
  it("names a missing required field, a range, a length and a long list", () => {
    expect(inputProblems({}, s)).toEqual([{ field: "prompt", problem: "is required and was not sent" }]);
    expect(inputProblems({ prompt: "x", steps: 99 }, s)[0]?.problem).toMatch(/above the most/);
    expect(inputProblems({ prompt: "x".repeat(11) }, s)[0]?.problem).toMatch(/11 characters/);
    expect(inputProblems({ prompt: "x", video_urls: ["a", "b", "c"] }, s)[0]?.problem).toMatch(/3 items/);
  });
  it("says nothing when the schema lists nothing", () => { expect(inputProblems({ anything: 1 }, null)).toEqual([]); });
});
