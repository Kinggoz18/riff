import { describe, expect, it } from "vitest";
import { LOCAL, ONLINE, hiddenRouteTool } from "../deployment.js";
import { modelLabel } from "../provider/model-label.js";
import { STYLE_PACKS } from "../styles/packs.js";
import { CATALOG, TOOLS, catalogById, catalogShown, catalogWorks, worksShown } from "./catalog.js";
import { WORKS, WORK_BUDGET, madeLabel, workById, workClipUrl, workRatio } from "./works.js";
import { workFacts } from "./work-facts.js";

describe("works in Explore", () => {
  it("have unique ids, and every catalog example is one of them", () => {
    expect(new Set(WORKS.map((work) => work.id)).size).toBe(WORKS.length);
    for (const row of CATALOG) {
      for (const id of row.examples) expect(workById(id), `${row.id} example ${id}`).not.toBeNull();
      expect(new Set(row.examples).size, `${row.id} lists a work twice`).toBe(row.examples.length);
    }
  });

  it("give every tool a hero, and belong to an entry that exists", () => {
    for (const tool of TOOLS) expect(catalogWorks(tool)[0], `${tool.id} has no hero`).toBeTruthy();
    for (const work of WORKS) expect(catalogById(work.entry), `${work.id} entry ${work.entry}`).not.toBeNull();
  });

  it("say what made them: a prompt, a model and a shape; a real work also its cost and day, a stand-in neither", () => {
    for (const work of WORKS) {
      expect(work.title.trim(), work.id).not.toBe("");
      expect(work.prompt.trim(), work.id).not.toBe("");
      expect(workRatio(work), work.id).toBeGreaterThan(0);
      expect(work.poster, work.id).toMatch(/^\/[\w/-]+\.webp$/);
      if (work.test) {
        expect(work.id, "a stand-in's id says so").toMatch(/^test-/);
        expect(work.model).toBeUndefined();
        expect(work.costUsd).toBeUndefined();
        expect(work.made).toBeUndefined();
      } else {
        expect(work.id).not.toMatch(/^test-/);
        expect(work.model, `${work.id} says which model made it`).toBeDefined();
        // A listed model has a name of its own; online it reads with no provider, as every screen there does.
        expect(modelLabel(ONLINE, work.model!), work.id).not.toBe(work.model!.id);
        expect(modelLabel(ONLINE, work.model!), work.id).not.toMatch(/\b(fal|replicate)\b|fal\.ai|fal-ai/i);
        expect(work.costUsd, work.id).toBeGreaterThanOrEqual(0);
        expect(work.made, work.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(work.poster, `${work.id} poster lives with the works`).toMatch(/^\/explore\//);
      }
    }
  });

  it("keep clips within budget: a short mp4 the free app plays from its own copy and the online service from the media host", () => {
    for (const work of WORKS.filter((row) => row.clip)) {
      expect(work.clip!.file, work.id).toMatch(/^[\w-]+\.mp4$/);
      expect(work.clip!.bytes, `${work.id} clip size`).toBeLessThanOrEqual(WORK_BUDGET.clipBytes);
      expect(work.clip!.seconds, `${work.id} clip length`).toBeGreaterThanOrEqual(WORK_BUDGET.clipSeconds.min);
      expect(work.clip!.seconds, `${work.id} clip length`).toBeLessThanOrEqual(WORK_BUDGET.clipSeconds.max);
      expect(workClipUrl(work, LOCAL.workMedia), `${work.id} free app`).toBe(`/explore/${work.clip!.file}`);
      expect(workClipUrl(work, ONLINE.workMedia), `${work.id} online`).toBe(`https://media.riffstudioai.com/explore/${work.clip!.file}`);
    }
    expect(workClipUrl({ ...WORKS[0]!, clip: undefined }, LOCAL.workMedia)).toBeNull();
    expect(workClipUrl({ ...WORKS[0]!, clip: undefined }, ONLINE.workMedia)).toBeNull();
  });

  it("open Try this on a page the deployment showing them serves, with Create's form only for Create", () => {
    for (const deployment of [LOCAL, ONLINE]) {
      for (const work of worksShown(deployment)) {
        expect(hiddenRouteTool(deployment, new URL(work.try.href, "http://x").pathname), `${deployment.name}: ${work.id}`).toBeNull();
        if (work.try.create) expect(work.try.href, work.id).toMatch(/^\/generate\b/);
      }
    }
  });

  it("made in a style pack say so in their settings, and Try this opens that same pack", () => {
    const labels = new Set(STYLE_PACKS.map((pack) => pack.label));
    for (const work of WORKS.filter((row) => row.try.create)) {
      const named = work.settings.filter((setting) => labels.has(setting));
      const pack = STYLE_PACKS.find((row) => row.id === work.try.create!.stylePresetId);
      expect(named, work.id).toEqual(work.try.create!.stylePresetId ? [pack?.label] : []);
    }
  });

  it("show online only the works of entries the online service keeps", () => {
    const hidden = CATALOG.filter((row) => !catalogShown(row, ONLINE)).map((row) => row.id);
    expect(worksShown(ONLINE).some((work) => hidden.includes(work.entry))).toBe(false);
    expect(worksShown(LOCAL)).toHaveLength(WORKS.length);
  });

  it("lists the facts behind Details in reading order and leaves out what a work lacks", () => {
    const real = { ...WORKS[0]!, test: undefined, model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "5 s"], costUsd: 0.56, made: "2026-12-04" };
    expect(workFacts(real, "Video", LOCAL)).toEqual([["Made with", "Video"], ["Model", "Kling 3 Omni · Replicate"], ["Settings", "16:9 · 5 s"], ["Cost", "$0.56"], ["Made in Riff", "4 Dec 2026"]]);
    expect(workFacts(real, "Video", ONLINE)).toEqual([["Made with", "Video"], ["Model", "Kling 3 Omni"], ["Settings", "16:9 · 5 s"], ["Cost", "$0.56"], ["Made in Riff", "4 Dec 2026"]]);
    const standIn = { ...WORKS[0]!, test: true as const, model: undefined, costUsd: undefined, made: undefined, settings: [] };
    expect(workFacts(standIn, "Video", ONLINE)).toEqual([["Made with", "Video"], ["Model", "Test data"]]);
    expect(madeLabel("2026-01-31")).toBe("31 Jan 2026");
  });
});
