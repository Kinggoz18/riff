import { describe, expect, it } from "vitest";
import { ARRIVE_LOOK, HOLD_LOOK, LATER_LOOK, arrivingOf, type ReferenceUse, type Repository } from "@riff/core";
import { framedLines } from "./framed-lines.js";
import { shotWithContext } from "./plan-api.js";

const avatar: ReferenceUse = { source: { type: "avatar", id: "avt_1" }, role: "identity", strength: 1 };
const repository = { getReference: async (id: string) => (id === "sty_mine" ? { kind: "style", notes: "Chalk and charcoal." } : null) } as unknown as Repository;

describe("framedLines", () => {
  it("holds the look on a clip that starts from a frame", async () => {
    expect(await framedLines(repository, [avatar], "ast_frame", "cel")).toEqual([HOLD_LOOK]);
  });
  it("a shot people come into says so: nobody is in its first frame to be kept as they are there", async () => {
    // Shot 1 of a heist script: all three drop in. Its clip was told to keep every person as in a first frame that holds none.
    expect(arrivingOf([{ enters: true }, { enters: true }, { enters: true }])).toBe("all");
    expect(await framedLines(repository, [avatar], "ast_frame", "cel", "all")).toEqual([ARRIVE_LOOK]);
    // Shot 2: two are in frame, one is not.
    expect(arrivingOf([{}, {}, { enters: true }])).toBe("some");
    expect(await framedLines(repository, [avatar], "ast_frame", "cel", "some")).toEqual([HOLD_LOOK, LATER_LOOK]);
    expect(arrivingOf([{}, {}])).toBeNull();
    expect(arrivingOf(undefined)).toBeNull();
  });
  it("says a built-in style in words when avatars go alone", async () => {
    const lines = await framedLines(repository, [avatar], null, "cel");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.length).toBeGreaterThan(5);
  });
  it("says the person's own style pack in words when avatars go alone", async () => {
    expect(await framedLines(repository, [avatar], null, "sty_mine")).toEqual(["Chalk and charcoal."]);
  });
  it("adds nothing without avatars or without a style", async () => {
    expect(await framedLines(repository, [], null, "cel")).toEqual([]);
    expect(await framedLines(repository, [avatar], null, null)).toEqual([]);
  });
});

describe("shotWithContext", () => {
  const shot = { prompt: "Medium shot, Naruto runs.", framing: "medium", mood: "", lighting: "" } as never;
  it("does not repeat the shot type the prompt already opens with", () => {
    const text = shotWithContext(shot, { references: [], stylePresetId: null, mood: "", lighting: "", seedPolicy: "fixed", seed: 1 } as never);
    expect(text.match(/medium shot/gi)).toHaveLength(1);
  });
  it("sends only the scene fields that have text", () => {
    const text = shotWithContext(shot, { scene: { setting: "a turquoise river", lighting: "", props: "", colours: "cyan", camera: "" }, references: [], stylePresetId: null, mood: "", lighting: "", seedPolicy: "fixed", seed: 1 } as never);
    expect(text).toContain("Scene: a turquoise river. Colours: cyan.");
    expect(text).not.toContain("Props:");
  });
});
