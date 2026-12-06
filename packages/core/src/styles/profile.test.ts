import { describe, expect, it } from "vitest";
import { compileShot } from "../harness/compile.js";
import { MOTION_LINE } from "../harness/profiles/index.js";
import { STYLE_PACKS } from "./packs.js";
import { photorealWithStyle, styleProfile } from "./profile.js";

const KLING = "fal-ai/kling-video/o3/standard/reference-to-video";

describe("each style pack has one record the steps read (R)", () => {
  it("gives every built-in drawn or rendered pack its own record, and live action to the rest", () => {
    for (const pack of STYLE_PACKS) expect(styleProfile(pack.id).medium === "live", pack.id).toBe(pack.id === "realistic");
    for (const id of [null, undefined, "realistic", "style_custom_1"]) expect(styleProfile(id)).toMatchObject({ id: "live", medium: "live", photoreal: true, lensLooks: true, layoutMotion: MOTION_LINE, clipMotion: "", staging: "", checks: "" });
    expect(styleProfile(null).avoid).toEqual([]);
    expect(photorealWithStyle(true, "cel")).toBe(false);
    expect(photorealWithStyle(true, "realistic")).toBe(true);
  });

  it("keeps every style's layout line inside the room a planned shot keeps for it", () => {
    for (const pack of STYLE_PACKS) expect(styleProfile(pack.id).layoutMotion.length, pack.id).toBeLessThanOrEqual(MOTION_LINE.length);
  });

  it("gives every drawn or rendered pack its own staging, motion and check words, and never avoids what the pack asks for", () => {
    for (const pack of STYLE_PACKS.filter((row) => row.id !== "realistic")) {
      const style = styleProfile(pack.id);
      expect(style.photoreal || style.lensLooks, pack.id).toBe(false);
      for (const words of [style.staging, style.clipMotion, style.checks]) expect(words.length, pack.id).toBeGreaterThan(20);
      expect(style.layoutMotion).not.toMatch(/hips and feet|feet grip the ground/);
      const asks = pack.phrase.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3);
      for (const term of style.avoid) for (const word of asks) expect(term.toLowerCase(), `${pack.id}: ${term}`).not.toContain(word);
    }
  });
});

describe("the steps use the record", () => {
  const layout = { hasLayoutGuide: true, layoutCast: "people" as const, styled: true };
  it("sends a drawn layout the style's motion line, never the live one", () => {
    for (const id of ["cel", "clay", "pixel", "realistic-3d"]) {
      const style = styleProfile(id);
      const out = compileShot({ userText: "Volt punches the vault door off its hinges.", room: 6000, modelId: KLING, style, styleWords: STYLE_PACKS.find((p) => p.id === id)!.phrase, ...layout });
      expect(out.prompt, id).toContain(style.layoutMotion);
      expect(out.prompt, id).not.toContain(MOTION_LINE);
    }
  });

  it("sends a drawn take with no layout its own motion words and avoid list", () => {
    const style = styleProfile("clay");
    const out = compileShot({ userText: "Volt lifts the pearl.", room: 6000, modelId: KLING, style, styleWords: "clay figures, soft studio light" });
    expect(out.prompt).toContain(style.clipMotion);
    expect(out.negative ?? "").toContain("smooth digital motion");
    expect(out.negative ?? "").not.toMatch(/clay/);
  });

  it("sends live action exactly what it sent with no record at all", () => {
    for (const extra of [{}, layout, { photoreal: true }, { ...layout, styled: false, photoreal: true }]) {
      const plain = compileShot({ userText: "Maya walks to the window and looks out.", room: 6000, modelId: KLING, ...extra });
      const live = compileShot({ userText: "Maya walks to the window and looks out.", room: 6000, modelId: KLING, ...extra, style: styleProfile(null) });
      expect(live.prompt).toBe(plain.prompt);
      expect(live.negative).toBe(plain.negative);
    }
  });
});

describe("the format rules follow the style", () => {
  it("sends live action each format's rules exactly, and a drawn film no footage, handheld kit or camera that films", async () => {
    const { PLAN_TEMPLATES, formatRulesFor } = await import("../planner/templates.js");
    for (const template of PLAN_TEMPLATES) {
      expect(formatRulesFor(template, true), template.id).toBe(template.rules);
      for (const [from] of template.styledWords ?? []) expect(template.rules, `${template.id}: ${from}`).toContain(from);
      const drawn = formatRulesFor(template, false);
      expect(drawn, template.id).not.toMatch(/\bfootage\b|\bhandheld\b|\bnatural light\b|a camera can show/i);
    }
    const ugc = PLAN_TEMPLATES.find((row) => row.id === "ugc-ad")!;
    expect(formatRulesFor(ugc, false)).toMatch(/^Format: UGC ad\. Vertical frame, staged as if the presenter holds the camera at arm's length\. The first shot is the hook/);
  });

  it("gives the action genre the motion gate and no other genre", async () => {
    const { GENRES } = await import("../planner/genres.js");
    expect(GENRES.filter((row) => row.motionGates).map((row) => row.id)).toEqual(["action"]);
  });
});
