import { describe, expect, it } from "vitest";
import { GENRES, genreLine, genreOf, isGenreId } from "./genres.js";

describe("genres", () => {
  it("each genre has a unique id, a label and its own grammar", () => {
    expect(new Set(GENRES.map((row) => row.id)).size).toBe(GENRES.length);
    for (const row of GENRES) expect(row.rules.startsWith(`${row.label}:`)).toBe(true);
  });
  it("a chosen genre sends only its own grammar; none chosen asks the planner to pick one", () => {
    expect(genreLine("thriller")).toBe(`Genre: ${genreOf("thriller")!.rules}`);
    expect(genreLine(null)).toContain("Pick the one genre that fits the idea");
    for (const row of GENRES) expect(genreLine(null)).toContain(row.rules);
    expect(isGenreId("western")).toBe(false);
    expect(genreOf("western")).toBeNull();
  });
});
