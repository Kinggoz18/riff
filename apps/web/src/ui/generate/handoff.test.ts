import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WORKS } from "@riff/core";
import { queueGenerateStart, takeTryThis, tryThisHref } from "./handoff";

let store: Map<string, string>;
const saved = { prompt: "old", endFrame: { id: "ast_end", name: "End" }, picks: { videoPreview: { provider: "fal", id: "x" } }, seed: "42", selectedCast: ["cast_1"], lookPresetId: "noir", formats: { still: { aspectRatio: "1:1", resolution: "2K" } } };
const format = { aspectRatio: "16:9", resolution: "720p", durationSec: 5 };

beforeEach(() => {
  store = new Map([["riff.generate.form", JSON.stringify(saved)]]);
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
});
afterEach(() => vi.unstubAllGlobals());

const form = () => JSON.parse(store.get("riff.generate.form")!) as Record<string, unknown>;

it("a start from Home that runs at once sends nothing from the earlier Create form but each output's format", () => {
  queueGenerateStart({ prompt: "A fox in snow.", output: "video", format, run: true });
  const sent = form();
  expect(sent).toMatchObject({ prompt: "A fox in snow.", output: "video", formats: { still: saved.formats.still, video: format } });
  for (const key of ["endFrame", "picks", "seed", "selectedCast", "lookPresetId"]) expect(sent).not.toHaveProperty(key);
  expect(store.has("riff.generate.start")).toBe(true);
});

it("a start that opens Create for review keeps the rest of the form to look over", () => {
  queueGenerateStart({ prompt: "A fox in snow.", output: "video", format, run: false });
  expect(form()).toMatchObject({ prompt: "A fox in snow.", endFrame: saved.endFrame, seed: "42" });
  expect(store.has("riff.generate.start")).toBe(false);
});

const work = WORKS.find((row) => row.try.create?.output === "still")!;
const visit = (href: string) => {
  const replaced: string[] = [];
  vi.stubGlobal("window", { location: { href: `http://riff.test${href}` }, history: { state: null, replaceState: (_: unknown, __: string, url: URL) => replaced.push(`${url.pathname}${url.search}`) } });
  return replaced;
};

it("Try this from Explore carries the work in the address, never in storage", () => {
  expect(tryThisHref(work)).toBe(`/generate?output=still&try=${work.id}`);
  const editor = WORKS.find((row) => !row.try.create)!;
  expect(tryThisHref(editor)).toBe(editor.try.href);
  expect(form()).toEqual(saved);
});

it("Create takes ?try= off the address and fills the work's words and output, keeping the rest and starting nothing", () => {
  store.set("riff.generate.start", String(Date.now()));
  const replaced = visit(`/generate?output=still&try=${work.id}`);
  takeTryThis();
  expect(replaced).toEqual(["/generate?output=still"]);
  // The work's own shape and size go into the still's format; everything else saved stays.
  const { output: _output, ...shape } = work.try.create!;
  const formats = saved.formats as Record<string, Record<string, unknown>>;
  expect(form()).toMatchObject({ prompt: work.prompt, output: "still", mode: "text", step: "shot", seed: "42", formats: { ...formats, still: { ...formats.still, ...shape } } });
  expect(store.has("riff.generate.start")).toBe(false);
});

it("a work made in a style pack opens Create in that pack, whatever look the project has", () => {
  const drawn = WORKS.find((row) => row.try.create?.stylePresetId)!;
  visit(tryThisHref(drawn));
  takeTryThis();
  expect(form()).toMatchObject({ prompt: drawn.prompt, stylePresetId: drawn.try.create!.stylePresetId, overrideLook: true });
});

it("an unknown work in ?try= is dropped from the address and changes nothing", () => {
  const replaced = visit("/generate?try=nope");
  takeTryThis();
  expect(replaced).toEqual(["/generate"]);
  expect(form()).toEqual(saved);
});

it("a start from Home carries the model and quality chosen on Home, and only those", () => {
  const picks = { videoPreview: { provider: "replicate" as const, id: "owner/model" } };
  queueGenerateStart({ prompt: "A fox in snow.", output: "video", format, run: true, picks });
  expect(form().picks).toEqual(picks);
});
