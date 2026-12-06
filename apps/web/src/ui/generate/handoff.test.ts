import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queueGenerateStart } from "./handoff";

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
