import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ModelOverride } from "@riff/core";

type Option = { value: string; label: string; disabled?: boolean };
vi.mock("@/ui/select", () => ({ Select: ({ ariaLabel, value, options, onChange }: { ariaLabel: string; value: string; options: Option[]; onChange: (next: string) => void }) => <select aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)}>{options.map((row) => <option key={row.value} value={row.value} disabled={row.disabled}>{row.label}</option>)}</select> }));
vi.mock("@/ui/fields", () => ({ FieldLabel: ({ children }: { children: ReactNode }) => <span>{children}</span> }));

import { modelsLine, QualityModels, type ModelPicks, type ModelRow } from "./quality-models";

const WAN = "fal:alibaba/wan-3.0/reference-to-video", KLING = "replicate:kwaivgi/kling-v4.5-preview";
let view: ReactTestRenderer;
let keys = { replicate: true, fal: true };
beforeEach(() => {
  keys = { replicate: true, fal: true };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/provider-catalog")) return Response.json({ providers: ["replicate", "fal"].map((id) => ({ id, label: id === "fal" ? "Fal" : "Replicate", builtIn: true, presets: [] })) });
    return Response.json(String(url).endsWith("/api/settings/providers") ? keys : {});
  }));
});
afterEach(() => { act(() => view.unmount()); vi.unstubAllGlobals(); });

async function show(rows: readonly [ModelRow, ModelRow?], onChange: (picks: ModelPicks, tier: string | null) => void = () => undefined) {
  await act(async () => { view = create(<QualityModels id="t" rows={rows} tier={null} onChange={onChange} />); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
const select = (label: string) => view.root.findByProps({ "aria-label": label });

it("lists only a level's models, and a level moves every kind of work it has a model for", async () => {
  const got: Array<[ModelPicks, string | null]> = [];
  await show([{ role: "videoPreview", label: "Clips", standing: WAN, value: null }, { role: "image", label: "Pictures", standing: "replicate:bytedance/seedream-4.5", value: null }], (picks, tier) => got.push([picks, tier]));
  const levels = view.root.findAllByProps({ type: "radio" });
  expect(levels).toHaveLength(3);
  await act(async () => { levels[2]!.props.onChange(); });
  expect(got[0]![1]).toBe("high");
  expect(Object.keys(got[0]![0]).sort()).toEqual(["image", "videoPreview"]);
});

it("picking the default again is no choice at all, so the film follows it when it changes", async () => {
  const got: ModelPicks[] = [];
  const value: ModelOverride = { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" };
  await show([{ role: "videoPreview", label: "Clips", standing: WAN, value }], (picks) => got.push(picks));
  expect(select("Clips").props.value).toBe(KLING);
  await act(async () => { select("Clips").props.onChange({ target: { value: WAN } }); });
  expect(got).toEqual([{ videoPreview: null }]);
});

it("shows nothing where there is only one model to use", async () => {
  await show([{ role: "lipSync", label: "Model", standing: "replicate:sync/lipsync-2", value: null }]);
  // Both providers are connected, so there are two copies to choose from; with one of them there is no choice left.
  expect(new Set(view.root.findAllByType("option").map((row) => row.props.value)).size).toBe(2);
  act(() => view.unmount());
  keys = { replicate: true, fal: false };
  await show([{ role: "lipSync", label: "Model", standing: "replicate:sync/lipsync-2", value: null }]);
  expect(view.toJSON()).toBeNull();
});

it("a popup that holds only this choice says why there is none, and never opens empty", async () => {
  const words = () => JSON.stringify(view.toJSON());
  const alone = async () => { await act(async () => { view = create(<QualityModels alone id="t" rows={[{ role: "lipSync", label: "Model", standing: "replicate:sync/lipsync-2", value: null }]} tier={null} onChange={() => undefined} />); }); await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
  keys = { replicate: false, fal: false };
  await alone();
  expect(words()).toContain("Add a provider key in Settings to choose a model.");
  act(() => view.unmount());
  keys = { replicate: true, fal: false };
  await alone();
  expect(words()).toContain("There is one model to use now.");
});

it("the button's words name the level and the model, never an id", () => {
  act(() => { view = create(<i />); });
  expect(modelsLine([{ role: "videoPreview", label: "Clips", standing: WAN, value: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" } }], "high")).toEqual({ level: "High", model: "Kling 4.5 · Replicate" });
  expect(modelsLine([{ role: "videoPreview", label: "Clips", standing: "replicate:someone/unlisted-model", value: null }], null).level).toBeNull();
  // Wan sits on Low and Medium and Seedream on Medium alone, so together they are Medium; a level chosen for Wan stays.
  const pair: [ModelRow, ModelRow] = [{ role: "videoPreview", label: "Clips", standing: WAN, value: null }, { role: "image", label: "Pictures", standing: "replicate:bytedance/seedream-4.5", value: null }];
  expect(modelsLine(pair, null).level).toBe("Medium");
  expect(modelsLine(pair, "low").level).toBe("Low");
});
