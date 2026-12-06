import { describe, expect, it } from "vitest";
import { createFakeProvider } from "../provider/fake/adapter.js";
import { referenceLegend } from "../provider/face.js";
import { statedPromptMax } from "../provider/schema.js";
import type { ImageSlot } from "../references/expand.js";
import { RECAST_VIDEO_MODEL, buildRecastVideoInput, recastPromptLimit, recastRequestWords, type RecastMode } from "./recast.js";
import { RECAST_MODELS } from "./recast-models.js";
import { RECAST_ALWAYS_LINES, RECAST_BINDINGS_LINE, RECAST_CONFLICT_RULES, RECAST_NOT_FOUND_RULE, buildRecastPrompt, recastDirectionRoom, recastModeLine, recastRoom, recastRoomIssue, recastShotLegend, recastTimingLine, recastUnboundMapText } from "./recast-prompt.js";

const FAL = "fal-ai/kling-video/o3/standard/video-to-video/edit";
const guided = RECAST_MODELS.filter((row) => !row.direct);
const slotsFor = (names: string[]): ImageSlot[] => names.map((name, i) => ({ url: `https://x/${i}.png`, role: "identity" as const, strength: 1, character: `${name}, ${40 + i * 9}% from the left`, characterSource: `person:P${i + 1}` }));
// Shots of a piece: everyone found in the first; after that only the last character is found and two others are in view.
const shotsFor = (names: string[], count: number) => [[0, 4.42], [4.42, 7.3], [7.3, 9.8], [9.8, 14.93]].slice(0, count).map(([fromSec, toSec], i) => ({ fromSec: fromSec!, toSec: toSec!, places: names.map((name, n) => ({ name, place: i === 0 || n === names.length - 1 ? `${40 + n * 9}% from the left` : "off screen this window" })), others: i > 0 ? 2 : 0 }));
const pieceOf = (count: number) => ({ durationSec: [4.42, 7.3, 9.8, 14.931598][count - 1]!, sourceCutOffsetsSec: [4.42, 7.3, 9.8].slice(0, count - 1) });

async function take(opts: { id: string; names: string[]; shots: number; mode?: RecastMode; looks?: string[] }) {
  const model = (await createFakeProvider({ kind: RECAST_MODELS.find((row) => row.draft === opts.id || row.final === opts.id)!.provider }).getModel(opts.id))!;
  const slots = slotsFor(opts.names), mode = opts.mode ?? "transfer";
  const who = recastShotLegend(shotsFor(opts.names, opts.shots));
  const legend = referenceLegend(model.schema, slots, "", undefined, opts.id).replace(/keep face and features/g, "apply the mapped change using all visible reference features and form");
  const request = (direction: string, thisSlice = who) => ({ prompt: `${buildRecastPrompt(direction, opts.looks ?? [], recastModeLine(mode, null))}\n\n${recastTimingLine(pieceOf(opts.shots))}`, modelId: opts.id, resolution: "720p", durationSec: 10, guideUrl: "https://x/guide.mp4", slots, legend, motionGuide: "advanced" as const, mode, unboundMap: recastUnboundMapText(4), thisSlice, lookLines: opts.looks });
  const limit = recastPromptLimit(model.schema)!;
  // Riff's own words: the whole request with no direction.
  const riff = recastRequestWords(model.schema, request(""));
  const build = (direction: string, thisSlice = who) => (buildRecastVideoInput(model.schema, request(direction, thisSlice)) as { prompt: string }).prompt;
  return { limit, riff, room: recastRoom(limit, riff), build, who, legend, schema: model.schema };
}

describe("both Recast models are held to the limit they state", () => {
  it("a limit said in words in the prompt field counts as the model's own, as a listed number does", async () => {
    expect(statedPromptMax({ components: { schemas: { Input: { properties: { prompt: { type: "string", description: "Text prompt. Max 2500 characters." } } } } } })).toBe(2500);
    expect(statedPromptMax({ components: { schemas: { Input: { properties: { prompt: { type: "string", maxLength: 1800, description: "Max 2500 characters." } } } } } })).toBe(1800);
    expect(statedPromptMax({ components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } } })).toBeNull();
  });
  it("Kling Omni (stated in words) and fal's edit model (listed) both take 2,500, and no request is longer", async () => {
    for (const row of guided) for (const id of new Set([row.draft, row.final])) {
      const got = await take({ id, names: ["Franklin Jordan 2", "Jamon James"], shots: 4 });
      expect(got.limit, id).toBe(2500);
      expect(got.build("d".repeat(Math.max(0, got.room))).length, id).toBeLessThanOrEqual(2500);
      expect(got.build("d".repeat(1454)).length, id).toBeLessThanOrEqual(2500);
    }
    expect((await take({ id: RECAST_VIDEO_MODEL, names: ["Ada"], shots: 1 })).limit).toBe(2500);
  });
});

describe("Riff's own lines come first and in full; the direction gets the room they leave", () => {
  it("a direction of exactly the room is sent with every one of Riff's lines whole, on every guided model, one to four characters, both modes", async () => {
    const long = ["Maximilian Featherstonehaugh III", "Wilhelmina Bartholomew-Fitzgerald", "Franklin Jordan 2", "Jamon James"];
    let cases = 0;
    for (const row of guided) for (const id of new Set([row.draft, row.final])) for (let n = 1; n <= 4; n += 1) for (const mode of ["transfer", "swap"] as const) for (const shots of [1, 2]) {
      const got = await take({ id, names: long.slice(0, n), shots, mode });
      if (got.room < 0) continue;
      const direction = "d".repeat(got.room);
      const words = got.build(direction);
      expect(words.length, `${id} ${n} ${mode} ${shots}`).toBeLessThanOrEqual(got.limit);
      // The request is the direction, then exactly Riff's words: nothing of Riff's was left out or shortened.
      expect(words).toBe(`${direction}\n\n${got.riff}`);
      expect(recastRoomIssue(got.room, direction.length)).toBeNull();
      expect(recastRoomIssue(got.room, direction.length + 1)).toEqual({ message: "The direction is 1 characters too long for this clip.", hint: `Shorten it to ${got.room} characters or fewer.` });
      cases += 1;
    }
    expect(cases).toBeGreaterThan(20);
  });

  it("Riff's words include every line it adds: the lines always sent, timing, who is who with its rule, the others line, bindings, rules and the picture legend", async () => {
    const got = await take({ id: FAL, names: ["Ada", "Bo"], shots: 2 });
    for (const line of [RECAST_ALWAYS_LINES.join(" "), recastTimingLine(pieceOf(2)), `Here: ${got.who}`, RECAST_NOT_FOUND_RULE, recastUnboundMapText(4), RECAST_BINDINGS_LINE, RECAST_CONFLICT_RULES, got.legend, "@Element1 = Ada. Same subject throughout."]) expect(got.riff).toContain(line);
  });

  it("the cast's saved look words are Riff's words too and are counted, not given up", async () => {
    const looks = ["Bald, full beard, blue jersey with the number 20.", "Bald, moustache, white jersey."];
    const plain = await take({ id: FAL, names: ["Ada", "Bo"], shots: 1 });
    const withLooks = await take({ id: FAL, names: ["Ada", "Bo"], shots: 1, looks });
    expect(withLooks.room).toBe(plain.room - looks.join(" ").length - 2);
    const words = withLooks.build("d".repeat(withLooks.room));
    expect(words.length).toBeLessThanOrEqual(2500);
    expect(words).toContain(looks.join(" "));
  });

  it("a recorded direction: 1,454 characters do not fit beside Riff's words on 2,500, and the person is told how many do", async () => {
    const one = await take({ id: FAL, names: ["Franklin Jordan 2", "Jamon James"], shots: 1 });
    const four = await take({ id: FAL, names: ["Franklin Jordan 2", "Jamon James"], shots: 4 });
    expect(one.room).toBeGreaterThan(500);
    expect(one.room).toBeLessThan(1454);
    expect(four.room).toBeLessThan(one.room);
    expect(recastRoomIssue(one.room, 1454)).toEqual({ message: `The direction is ${1454 - one.room} characters too long for this clip.`, hint: `Shorten it to ${one.room} characters or fewer.` });
    // A piece whose own words do not fit at all is refused for what it is, never for the direction.
    expect(recastRoomIssue(-1, 0)).toEqual({ message: "This clip has more cuts than this Recast model has room for.", hint: "Trim it to a part with fewer cuts, then try again." });
    expect(recastRoomIssue(-1, 900)!.message).toBe("This clip has more cuts than this Recast model has room for.");
  });

  it("before the clip is looked at, the screen shows a first figure: every line always added is in it, the per-shot who-is-who is not", async () => {
    for (const shots of [1, 2, 4]) {
      const got = await take({ id: FAL, names: ["Franklin Jordan 2", "Jamon James"], shots });
      const guess = recastDirectionRoom(got.limit, { schema: got.schema, modelId: FAL, cast: ["Franklin Jordan 2", "Jamon James"], mode: "transfer", motionGuide: "advanced" });
      expect(recastDirectionRoom(got.limit, { cast: ["Franklin Jordan 2", "Jamon James"], mode: "transfer", motionGuide: "advanced" })).toBeLessThanOrEqual(guess);
      // The lines always added are all in the guess; only the per-shot who-is-who is not.
      if (shots > 1) expect(guess).toBeGreaterThan(got.room);
      expect(guess).toBeLessThan(1000);
    }
  });
});

describe("the one case a request is over its limit: who is where is known better after the take's masks are made", () => {
  it("a take that has paid for its masks is not failed and the direction is not cut: Riff's least needed lines go, from the least needed up", async () => {
    const before = await take({ id: FAL, names: ["Ada", "Bo"], shots: 2 });
    const direction = "d".repeat(before.room);
    // After the masks, two more people are counted in the first shot: the who-is-who is longer than when the direction was taken.
    const grown = recastShotLegend(shotsFor(["Ada", "Bo"], 2).map((shot) => ({ ...shot, others: 3 })));
    expect(grown.length).toBeGreaterThan(before.who.length);
    const words = before.build(direction, grown);
    expect(words.length).toBeLessThanOrEqual(2500);
    expect(words.startsWith(direction)).toBe(true);
    expect(words).toContain(`Here: ${grown}`);
    expect(words).toContain(RECAST_ALWAYS_LINES.join(" "));
    expect(words.endsWith(before.legend)).toBe(true);
    expect(words).not.toContain(RECAST_CONFLICT_RULES);
  });
  it("a scene Riff described itself goes before any of its lines; a direction is refused only when it is too long alone", async () => {
    const got = await take({ id: FAL, names: ["Ada", "Bo"], shots: 2 });
    const model = (await createFakeProvider({ kind: "fal" }).getModel(FAL))!;
    const scene = "A car park at dusk, two men walk to a car. ".repeat(40).trim();
    const request = { prompt: `${buildRecastPrompt(scene, [], recastModeLine("transfer", null))}\n\n${recastTimingLine(pieceOf(2))}`, modelId: FAL, resolution: "720p", durationSec: 10, guideUrl: "https://x/guide.mp4", slots: slotsFor(["Ada", "Bo"]), legend: got.legend, motionGuide: "advanced" as const, mode: "transfer" as const, unboundMap: recastUnboundMapText(4), thisSlice: got.who };
    const riffs = (buildRecastVideoInput(model.schema, { ...request, sceneIsRiffs: true }) as { prompt: string }).prompt;
    expect(riffs).toBe(got.riff);
    expect(() => buildRecastVideoInput(model.schema, { ...request, prompt: `${buildRecastPrompt("d".repeat(2600), [], recastModeLine("transfer", null))}\n\n${recastTimingLine(pieceOf(2))}` })).toThrow(/^The direction is \d+ characters too long for this Recast model\.$/);
  });
});
