import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG, LOCAL, ONLINE, WORKS, WORK_BUDGET, catalogShown, linkState } from "@riff/core";
import { GUIDE_GROUPS, GUIDE_SETTINGS_PAGES, GUIDE_TOPICS, guideTopicsFor, linkShown } from "./guide";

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

  it("every topic is in one group, in the order the groups list them, in each deployment", () => {
    for (const ed of [LOCAL, ONLINE]) {
      const shown = guideTopicsFor(ed).map((topic) => topic.id);
      expect(GUIDE_GROUPS.flatMap((group) => group.ids).filter((id) => shown.includes(id)), ed.name).toEqual(shown);
    }
    expect(GUIDE_TOPICS.map((topic) => topic.id)).not.toContain("ai-apps");
    expect(guideTopicsFor(ONLINE).map((topic) => topic.id)).toContain("ai-apps");
  });

  it("shows Spending limits only where Settings, Budget exists, and links no one to it elsewhere", () => {
    expect(guideTopicsFor(LOCAL).map((topic) => topic.id)).toContain("spending");
    expect(guideTopicsFor(ONLINE).map((topic) => topic.id)).not.toContain("spending");
    const links = guideTopicsFor(ONLINE).flatMap((topic) => topic.sections.flatMap((section) => (section.related ?? []).map((link) => link.href)));
    expect(links.filter((href) => href.startsWith("/guide/spending") || href.startsWith("/settings/budget"))).toEqual([]);
  });

  it("names only Settings pages and Guide topics the deployment shows, in each deployment's text", () => {
    for (const ed of [LOCAL, ONLINE]) {
      const topics = guideTopicsFor(ed);
      const titles = new Set(topics.map((topic) => topic.title));
      const named = new RegExp(`Settings, (${Object.keys(GUIDE_SETTINGS_PAGES).join("|")})\\b|([A-Z][\\w ]+?), in this guide`, "g");
      const wrong: string[] = [];
      for (const topic of topics) {
        for (const section of topic.sections) {
          for (const line of [section.summary, ...section.body]) {
            for (const match of line.matchAll(named)) {
              const page = match[1] ? GUIDE_SETTINGS_PAGES[match[1]]! : null;
              if (page ? !linkShown(ed, page) : ![...titles].some((title) => match[2]!.endsWith(title))) wrong.push(`${topic.id}#${section.id}: ${match[0]}`);
            }
          }
        }
      }
      expect(wrong, ed.name).toEqual([]);
    }
  });

  it("states the call caps each deployment runs with", () => {
    const line = (ed: typeof LOCAL) => guideTopicsFor(ed).find((topic) => topic.id === "limits")!.sections.find((section) => section.id === "create-limits")!.body.find((text) => text.startsWith("A job stops at"));
    expect(line(LOCAL)).toContain("change them in Settings, Budget");
    expect(line(ONLINE)).toContain(`${(ONLINE.budget as { perJobRetries: number }).perJobRetries} retry;`);
    expect(line(ONLINE)).not.toContain("Settings, Budget");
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

});

/** The width of a WebP still, from its header (lossy, lossless or extended). */
function webpWidth(bytes: Buffer): number {
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") return 0;
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") return 1 + bytes.readUIntLE(24, 3);
  if (chunk === "VP8L") return 1 + (bytes.readUInt32LE(21) & 0x3fff);
  if (chunk === "VP8 ") return bytes.readUInt16LE(26) & 0x3fff;
  return 0;
}

describe("the works Explore shows", () => {
  it("each have a poster in the repository: a WebP at most 640 px wide and within its size budget", () => {
    for (const work of WORKS) {
      const file = join(process.cwd(), "apps/web/public", work.poster);
      expect(existsSync(file), `${work.id} poster ${work.poster} is missing`).toBe(true);
      expect(statSync(file).size, `${work.id} poster size`).toBeLessThanOrEqual(WORK_BUDGET.posterBytes);
      const width = webpWidth(readFileSync(file));
      expect(width, `${work.id} poster is not a WebP`).toBeGreaterThan(0);
      expect(width, `${work.id} poster width`).toBeLessThanOrEqual(WORK_BUDGET.posterWidth);
    }
  });

  it("each ship their clip in the app, at the size recorded, for the free app to play without the media host", () => {
    for (const work of WORKS.filter((row) => row.clip)) {
      const file = join(process.cwd(), "apps/web/public/explore", work.clip!.file);
      expect(existsSync(file), `${work.id} clip ${work.clip!.file} is missing`).toBe(true);
      expect(statSync(file).size, `${work.id} clip size`).toBe(work.clip!.bytes);
      // A faststart MP4 has its index first, so it starts playing before the whole file has arrived.
      const head = readFileSync(file).subarray(0, 64_000).toString("latin1");
      expect(head.indexOf("moov"), `${work.id} clip is not faststart`).toBeGreaterThan(-1);
    }
  });

  // The manifest that ties each real work to the job and asset it came from is private, like the word lists the hygiene
  // check reads. Where it is present (the maintainer's checkout, or the main checkout of a worktree), every real work needs
  // an entry in it.
  it("each have their source job and asset in the private manifest, where it is present", () => {
    const common = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
    const manifest = [join(process.cwd(), ".internal/explore-works.json"), join(common, ".internal/explore-works.json")].find((file) => existsSync(file));
    if (!manifest) return;
    const rows = (JSON.parse(readFileSync(manifest, "utf8")) as { works: Array<{ id: string; job?: string; asset?: string }> }).works;
    for (const work of WORKS.filter((row) => !row.test)) {
      const row = rows.find((entry) => entry.id === work.id);
      expect(row?.job, `${work.id} has no source job in the manifest`).toBeTruthy();
      expect(row?.asset, `${work.id} has no source asset in the manifest`).toBeTruthy();
    }
  });
});

describe("the online Guide", () => {
  const online = guideTopicsFor(ONLINE);
  it("has no topic, section or link for a tool the online service leaves out", () => {
    expect(online.map((topic) => topic.id)).toContain("planner");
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
  it("never sends a person to a key, a bucket or a computer that is not theirs, nor to Scene blocking", () => {
    // AI apps have keys of their own, made in Settings, Connect apps.
    const lines = online.filter((topic) => topic.id !== "ai-apps").flatMap((topic) => topic.sections.flatMap((section) => [section.title, section.summary, ...section.body].map((line) => `${topic.id}#${section.id}: ${line}`)));
    expect(lines.filter((line) => /this computer|your computer|\bbucket\b|\bBlocking\b|3D layout|\b(?:saved|provider|image|Fal|Replicate) keys?\b|key was rejected|key is (?:saved|connected|on file)/.test(line))).toEqual([]);
  });
  it("says a failed take is remade only where that happens, and names no setting the service keeps to itself", () => {
    const linesOf = (ed: typeof LOCAL) => guideTopicsFor(ed).flatMap((topic) => topic.sections.flatMap((section) => [section.summary, ...section.body]));
    expect(ONLINE.autoReshoots).toBe(false);
    const wrong = /remakes one that fails|Reshooting · take|most retakes|extra takes when Careful|Raise the cap|(?:Music model|another) in Settings|come from Settings, Models/;
    expect(linesOf(ONLINE).filter((line) => wrong.test(line))).toEqual([]);
    // The free app does each of these, and says so.
    expect(linesOf(LOCAL).filter((line) => wrong.test(line)).length).toBeGreaterThan(6);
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
  it("leaves out choosing where files go and setting up R2, with every link to them", () => {
    const sections = online.flatMap((topic) => topic.sections.map((section) => `${topic.id}#${section.id}`));
    expect(online.map((topic) => topic.id)).not.toContain("r2");
    for (const gone of ["start#files", "recast#video-model"]) expect(sections).not.toContain(gone);
    // The formats open in the Planner, which is here.
    expect(sections).toContain("explore#formats");
    const links = online.flatMap((topic) => topic.sections.flatMap((section) => (section.related ?? []).map((link) => link.href)));
    expect(links.filter((href) => /^\/guide\/r2\b/.test(href))).toEqual([]);
    // Every Guide link online opens a topic that is there.
    const ids = new Set(online.map((topic) => topic.id));
    for (const href of links) {
      const topic = /^\/guide\/([^/?#]+)/.exec(href)?.[1];
      if (topic) expect(ids.has(topic), href).toBe(true);
    }
    // The free app keeps them all, the formats as their own section.
    const local = guideTopicsFor(LOCAL);
    const localSections = local.flatMap((topic) => topic.sections.map((section) => `${topic.id}#${section.id}`));
    for (const kept of ["start#files", "explore#formats", "recast#video-model"]) expect(localSections).toContain(kept);
    expect(local.map((topic) => topic.id)).toContain("r2");
    // The Home summary and the tour picture's words hold in both apps: no formats in them.
    const home = online.find((topic) => topic.id === "explore")!.sections.find((section) => section.id === "home")!;
    expect(home.summary).not.toMatch(/format/i);
    expect(online.find((topic) => topic.id === "start")!.sections.find((section) => section.id === "tour")!.image?.alt).not.toMatch(/format/i);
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
