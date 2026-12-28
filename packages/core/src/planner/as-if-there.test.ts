import { describe, expect, it } from "vitest";
import { FELT_FIRST, HELD, LIVES_OF_THEIR_OWN, PAST_SOMETHING, PICKED_UP, ROOM_TO_HAPPEN, TURNED_TO_IT } from "./as-if-there.js";
import { craftFor } from "./craft.js";
import { GENRES, READ_GENRES, type GenreCraft } from "./genres.js";
import { FILM_CRAFT, OWN_FILM_CRAFT, toUsCrafts } from "./story-crafts.js";
import { PLAN_TEMPLATES } from "./templates.js";

const KLING = "kwaivgi/kling-v4.5-preview";
const ALL: GenreCraft[] = [...PLAN_TEMPLATES, ...GENRES, ...READ_GENRES].flatMap((row) => (row.craft ? [row.craft] : [])).concat(FILM_CRAFT, OWN_FILM_CRAFT, toUsCrafts());
/** Everything a kind says of how it is made, to the planner and to its pictures and clips. */
const saidBy = (craft: GenreCraft) => [...craft.building, ...Object.values(craft.firstFrame).filter((row): row is string => typeof row === "string"), craft.camera, ...craft.review, craft.motion, craft.example.openState].join("\n");
const told = (film: Parameters<typeof craftFor>[0]) => craftFor({ modelId: KLING, longestSec: 45, ...film })!;

describe("a film that looks as if somebody had been there", () => {
  it("never turns anybody round to us, whatever kind it is", () => {
    for (const craft of ALL) expect(saidBy(craft), craft.id).not.toMatch(/(?:face|it|them|everybody|people) turned to us(?! full)|(?:towards?|facing) the camera\b/i);
  });
  it("has people turned to what they do and to each other, one nearer than the next, wherever nobody talks to us", () => {
    for (const genre of [null, "drama", "comedy", "thriller", "romance", "documentary", "sci-fi"]) {
      const craft = told({ genre }), rules = craft.building.join("\n");
      for (const rule of [TURNED_TO_IT, PICKED_UP, LIVES_OF_THEIR_OWN, HELD, ROOM_TO_HAPPEN, FELT_FIRST]) expect(rules, String(genre)).toContain(rule);
      expect(craft.firstFrame.inDepth, String(genre)).toBe(true); expect(craft.firstFrame.ask).toContain("never in a row");
      // Whoever talks to us looks at us, so their film is told nothing of where to look, and all the rest.
      const toUs = told({ genre, toUs: true }), said = toUs.building.join("\n");
      expect(said, String(genre)).not.toContain(TURNED_TO_IT); expect(toUs.firstFrame.inDepth).toBeUndefined(); for (const rule of [PICKED_UP, LIVES_OF_THEIR_OWN, HELD, FELT_FIRST]) expect(said, String(genre)).toContain(rule);
    }
    for (const genre of ["action", "chase", "sport"]) expect(told({ genre }).firstFrame.inDepth, genre).toBe(true);
  });
  it("looks past something near in footage, and not where a camera stands square in front of a gag or a style has its own", () => {
    for (const genre of [null, "drama", "thriller", "romance", "documentary", "sci-fi"]) expect(told({ genre }).building.join("\n"), String(genre)).toContain(PAST_SOMETHING);
    expect(told({ genre: "comedy" }).building.join("\n")).not.toContain(PAST_SOMETHING); expect(told({ genre: "drama", stylePackId: "pixel" }).building.join("\n")).not.toContain(PAST_SOMETHING);
  });
  it("leaves nobody in the background a picture of a crowd, in an ad or a vlog as much as in a story", () => {
    for (const film of [{ format: "ugc-ad" }, { format: "influencer" }, { format: "music-video" }, { genre: "commercial" }, { genre: "chase" }, { genre: "sport" }]) expect(told(film).building.join("\n"), JSON.stringify(film)).toContain(LIVES_OF_THEIR_OWN);
    expect(told({ genre: "action" }).building.join("\n")).toContain("Whoever else is there is caught up in it"); expect(told({ format: "product-demo" }).building.join("\n")).toContain("they keep hold of it in every angle");
  });
  it("says nothing that another rule of the same kind takes back", () => {
    // A documentary's people may answer the lens, a world may have a city that hangs in its sky, and a product never gives way in a hand.
    for (const genre of ["documentary", "sci-fi"]) expect(told({ genre }).building.join("\n"), genre).not.toMatch(/never to us|Nothing hangs in the air/);
    expect(told({ format: "product-demo" }).building.join("\n")).not.toContain("gives way");
    // Whoever talks to us with a voice made apart looks at us as they do it.
    expect(told({ genre: "drama", toUs: true, ownVoices: true }).building.join("\n")).not.toContain("three quarters");
  });
  it("fights at the size of what its people can do, among somebody's own people as well", () => {
    for (const film of [{ genre: "action" }, { format: "photo-story", genre: "action" }]) expect(told(film).building.join("\n"), JSON.stringify(film)).toMatch(/A fight is no list of big events\. .* Those who fly, break stone or move faster than the eye never stand on one spot and trade blows\. .* opens a city block and the heaviest of them a mountain.* one street only where the writer has put them in one/s);
    // Said again when the plan is read back, so that a fight kept small is made bigger there.
    expect(told({ genre: "action" }).review.join("\n")).toContain("kept in one street that nobody asked for");
  });
});
