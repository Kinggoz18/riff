import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG, LOCAL, ONLINE, catalogShown, linkState, toolThumbSrc } from "@riff/core";
import { GUIDE_GROUPS, GUIDE_TOPICS, guideTopicsFor } from "./guide";

describe("guide follows the feature index", () => {
  it("every catalog guide id maps to a topic and optional section", () => {
    for (const tool of CATALOG) {
      const [topicId, sectionId] = tool.guide.split("#");
      const topic = GUIDE_TOPICS.find((row) => row.id === topicId);
      expect(topic, `${tool.id} guide topic ${topicId}`).toBeTruthy();
      if (sectionId) {
        expect(
          topic?.sections.some((section) => section.id === sectionId),
          `${tool.id} guide section ${tool.guide}`,
        ).toBe(true);
      }
    }
  });

  it("every topic is in one group, in the order the groups list them", () => {
    expect(GUIDE_GROUPS.flatMap((group) => group.ids)).toEqual(GUIDE_TOPICS.map((topic) => topic.id));
  });

  it("every picture and every link to a guide section points at something that exists", () => {
    const anchors = new Set(GUIDE_TOPICS.flatMap((topic) => [`/guide/${topic.id}`, ...topic.sections.map((section) => `/guide/${topic.id}#${section.id}`)]));
    for (const topic of GUIDE_TOPICS) {
      for (const section of topic.sections) {
        for (const link of section.related ?? []) {
          if (link.href.startsWith("/guide/")) expect(anchors.has(link.href), `${topic.id}#${section.id} links to ${link.href}`).toBe(true);
        }
        if (section.image) expect(existsSync(join(process.cwd(), "apps/web/public", section.image.src)), `${section.image.src} is missing`).toBe(true);
      }
    }
  });

  it("every tool and feature in Explore points at a picture that exists", () => {
    const missing = CATALOG.map((row) => toolThumbSrc(row.id)).filter((src) => !existsSync(join(process.cwd(), "apps/web/public", src)));
    expect(missing).toEqual([]);
  });
});

describe("the online Guide", () => {
  const online = guideTopicsFor(ONLINE);
  it("has no topic, section or link for a tool the online service leaves out", () => {
    expect(online.map((topic) => topic.id)).not.toContain("planner");
    expect(online.map((topic) => topic.id)).not.toContain("blocked-shot");
    expect(online.map((topic) => topic.id)).not.toContain("connect");
    for (const topic of online) {
      for (const section of topic.sections) {
        expect(section.part === undefined || ONLINE.tools[section.part] !== "hidden", `${topic.id}#${section.id}`).toBe(true);
        for (const link of section.related ?? []) {
          expect(linkState(ONLINE, link.href), `${topic.id}#${section.id} links to ${link.href}`).not.toBe("hidden");
          const id = /^\/(?:features|tools)\/([^/?#]+)/.exec(link.href)?.[1];
          if (id) expect(CATALOG.find((row) => row.id === id)?.deploymentTool === undefined || ONLINE.tools[CATALOG.find((row) => row.id === id)!.deploymentTool!] !== "hidden", link.href).toBe(true);
        }
      }
    }
  });
  it("never names a model provider, and leaves out running Riff yourself (keys, the data folder)", () => {
    const text = JSON.stringify(online);
    expect(text).not.toMatch(/\b(fal|replicate)\b|fal\.ai|fal-ai/i);
    const sections = online.flatMap((topic) => topic.sections.map((section) => `${topic.id}#${section.id}`));
    expect(sections).not.toContain("start#keys");
    expect(sections).not.toContain("models#routing-file");
    const local = guideTopicsFor(LOCAL).flatMap((topic) => topic.sections.map((section) => `${topic.id}#${section.id}`));
    expect(local).toContain("start#keys");
    // Refunds of credit and plans are said only where people pay from a balance.
    expect(sections.some((id) => id.endsWith("#refunds"))).toBe(true);
    expect(local.some((id) => id.endsWith("#refunds"))).toBe(false);
  });
  it("still explains every entry Explore shows online", () => {
    for (const row of CATALOG.filter((entry) => catalogShown(entry, ONLINE))) {
      const [topicId, sectionId] = row.guide.split("#");
      const topic = online.find((t) => t.id === topicId);
      expect(topic, `${row.id} guide topic ${topicId}`).toBeTruthy();
      if (sectionId) expect(topic?.sections.some((section) => section.id === sectionId), `${row.id} guide section ${row.guide}`).toBe(true);
    }
  });
});
