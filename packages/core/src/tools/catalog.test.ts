import { describe, expect, it } from "vitest";
import {
  CATALOG,
  FEATURES,
  FLOW_OWNERS,
  TOOLS,
  catalogById,
  catalogPageHref,
  catalogShown,
  catalogState,
  deepLinkFor,
  featureById,
  featuresForTool,
  featuresGroupedByTool,
  oneLinerOk,
  toolById,
  usedInLabel,
} from "./catalog.js";
import { ONLINE, LOCAL, hiddenRouteTool } from "../deployment.js";

describe("feature index", () => {
  it("every route-owning flow has one entry and owners are unique", () => {
    const owners = CATALOG.map((row) => row.owner);
    expect(new Set(owners).size).toBe(owners.length);
    for (const owner of FLOW_OWNERS) {
      expect(CATALOG.some((row) => row.owner === owner), `${owner} has no index entry`).toBe(true);
    }
  });

  it("tool and feature id sets do not overlap", () => {
    const toolIds = TOOLS.map((row) => row.id);
    const featureIds = FEATURES.map((row) => row.id);
    expect(new Set(toolIds).size).toBe(toolIds.length);
    expect(new Set(featureIds).size).toBe(featureIds.length);
    for (const id of featureIds) {
      expect(toolIds.includes(id), `${id} is both a tool and a feature`).toBe(false);
    }
  });

  it("every feature has at least one usedIn tool and no owner route of its own", () => {
    const toolIds = new Set(TOOLS.map((row) => row.id));
    for (const row of FEATURES) {
      expect(row.usedIn.length, `${row.id} usedIn`).toBeGreaterThan(0);
      for (const toolId of row.usedIn) {
        expect(toolIds.has(toolId), `${row.id} usedIn ${toolId}`).toBe(true);
      }
      expect(row.href.startsWith("/tools/"), `${row.id} owner route`).toBe(false);
      expect(row.href.startsWith("/features/"), `${row.id} explainer as owner`).toBe(false);
      expect(catalogPageHref(row.id)).toBe(`/features/${row.id}`);
    }
    for (const tool of TOOLS) {
      expect(catalogPageHref(tool.id)).toBe(`/tools/${tool.id}`);
      for (const fid of tool.features) {
        expect(featureById(fid)?.usedIn.includes(tool.id), `${tool.id} lists ${fid}`).toBe(true);
      }
    }
    for (const feature of FEATURES) {
      for (const tid of feature.usedIn) {
        expect(toolById(tid)?.features.includes(feature.id), `${feature.id} missing from ${tid}`).toBe(true);
      }
    }
  });

  it("one-liners say what you put in and get out, with a verb", () => {
    for (const row of CATALOG) {
      expect(oneLinerOk(row.what), `${row.id}: ${row.what}`).toBe(true);
      expect(row.goodFor.trim().length, `${row.id} goodFor`).toBeGreaterThan(0);
      expect(row.how).toHaveLength(3);
      expect(catalogById(row.id)?.name).toBe(row.name);
      if (row.status === "coming") expect(row.arrives).toBeTruthy();
      else expect(row.arrives).toBeUndefined();
    }
    expect(oneLinerOk("Twelve moves.")).toBe(false);
    expect(oneLinerOk("A clip from a prompt, a still, or a style pack.")).toBe(false);
    expect(toolById("still")?.id).toBe("image");
    expect(usedInLabel(["video", "image"])).toBe("Used in Video, Image");
    expect(featuresForTool("video").length).toBeGreaterThan(0);
    expect(featuresGroupedByTool()[0]?.tool.id).toBe("video");
  });
});

describe("planner", () => {
  it("is a tool of its own, and its parts belong to it and to no other tool", () => {
    const row = toolById("planner");
    expect(row).toMatchObject({ kind: "tool", name: "Planner", href: "/planner" });
    expect(catalogPageHref("planner")).toBe("/tools/planner");
    const parts = CATALOG.filter((entry) => entry.deploymentTool === "planner" && entry.kind === "feature").map((entry) => entry.id);
    expect(parts).toEqual(["formats", "voice-track", "chaining", "stitch"]);
    for (const id of parts) expect(featureById(id)?.usedIn, id).toEqual(["planner"]);
  });
  it("opens its own parts where they are, and what it shares with another tool in the Planner itself", () => {
    expect(deepLinkFor(featureById("voice-track")!, "planner")).toBe("/planner?view=watch");
    expect(deepLinkFor(featureById("cameras")!, "planner")).toBe("/planner");
    expect(deepLinkFor(featureById("cameras")!, "video")).toBe("/generate?section=motion");
  });
});

describe("blocked shot", () => {
  it("is a feature used in Video, Planner and Editor, owned by Create, and never in Recast", () => {
    const row = featureById("blocked-shot");
    expect(row?.owner).toBe("generate.blocking");
    expect(row?.usedIn).toEqual(["video", "planner", "editor"]);
    expect(row?.usedIn).not.toContain("recast");
    expect(toolById("recast")?.features).not.toContain("blocked-shot");
    expect(toolById("video")?.features).toContain("blocked-shot");
    expect(toolById("editor")?.features).toContain("blocked-shot");
    expect(oneLinerOk(row!.what)).toBe(true);
  });
});

describe("entries per deployment", () => {
  it("never shows an entry whose link is a route the deployment hides", () => {
    for (const deployment of [LOCAL, ONLINE]) {
      for (const row of CATALOG.filter((entry) => catalogShown(entry, deployment))) {
        expect(hiddenRouteTool(deployment, new URL(row.href, "http://x").pathname), `${deployment.name}: ${row.id}`).toBeNull();
      }
    }
  });
  it("hides online only what the online service leaves out, and every tool stays", () => {
    const hidden = CATALOG.filter((row) => !catalogShown(row, ONLINE)).map((row) => row.id).sort();
    expect(hidden).toEqual(["blocked-shot", "extensions", "motion-guide", "restyle", "swap"]);
    expect(TOOLS.every((row) => catalogShown(row, ONLINE))).toBe(true);
  });
  it("shows every entry in the free app, with no mark on any", () => {
    expect(CATALOG.every((row) => catalogState(row, LOCAL) === "on")).toBe(true);
  });
});
