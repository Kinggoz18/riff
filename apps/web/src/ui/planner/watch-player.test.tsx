import type { ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../kit", () => ({ HeaderActions: ({ children }: { children: ReactNode }) => <div>{children}</div>, SummaryChip: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/ui/select", () => ({ Select: () => null }));
vi.mock("@/settings/api", () => ({ getJson: async () => ({ items: [] }) }));
vi.mock("next/dynamic", () => ({ default: () => (props: { label: string }) => <div data-scene-canvas={props.label} /> }));
import { WatchPlayer } from "./watch-player";

const shot = (id: string, index: number, extra: Record<string, unknown> = {}) => ({ id, projectId: "p", index, title: `Shot ${index + 1}`, prompt: "A boat", durationSec: 4, references: [], cut: "hard", startFrom: "blank", startImageAssetId: null, latestGenerationId: "g", cameraPresetId: null, stylePresetId: null, framing: "", mood: "", lighting: "", trimInMs: 0, trimOutMs: null, createdAt: "", updatedAt: "", ...extra }) as never;
function text(node: ReactTestInstance): string { return node.children.map(child => typeof child === "string" ? child : text(child)).join(""); }
let view: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", { querySelector: () => null });
});
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); });

it("plays a draft only up to its out point, so a cut still end makes the short shorter", async () => {
  const shots = [shot("a", 0, { trimOutMs: 2000 }), shot("b", 1)];
  await act(async () => { view = create(<WatchPlayer shots={shots} draftFor={() => "clip"} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} />); });
  const time = () => text(view.root.find(node => node.props["data-watch-time"] === ""));
  expect(time()).toContain("/ 0:08");
  await act(async () => { view.root.findAll(node => node.type === "button" && text(node) === "Drafts")[0]!.props.onClick(); });
  expect(time()).toContain("/ 0:06");
});

it("plays the film free before anything is made: a card for a shot with no picture, its lines as captions, a blocked shot's layout", async () => {
  const scene = { version: 2, aspect: "16:9", fps: 24, durationSec: 4, subjects: [], camera: { lens: 35, ease: "smooth", keys: [] }, cuts: [], notes: "" };
  const shots = [
    shot("a", 0, { prompt: "A paper boat on the gutter stream.\nEnds with: it spins away.", startImageAssetId: null, previewAssetId: null, spec: { sound: { dialogue: [{ who: "Mia", line: "Go on." }] } } }),
    shot("b", 1, { startImageAssetId: null, previewAssetId: null, spec: { blocking: "manual", scene } }),
  ];
  const approve = vi.fn();
  await act(async () => { view = create(<WatchPlayer shots={shots} draftFor={() => undefined} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} film={{ gate: true, approved: false, onApprove: approve }} />); });
  const card = view.root.find(node => node.props["data-watch-card"] === "");
  expect(text(card)).toContain("A paper boat on the gutter stream.");
  expect(text(card)).not.toContain("Ends with");
  expect(text(view.root.find(node => node.props["data-watch-caption"] === ""))).toBe("Mia: Go on.");
  await act(async () => { view.root.findAll(node => node.type === "button" && node.props["aria-label"] === "Play shot 2")[0]!.props.onClick(); });
  expect(view.root.findAll(node => node.props["data-scene-canvas"] === "Shot 2 layout")).toHaveLength(1);
  await act(async () => { view.root.findAll(node => node.type === "button" && text(node) === "Approve the film")[0]!.props.onClick(); });
  expect(approve).toHaveBeenCalledTimes(1);
});

it("shows no caption in the preview when the film has captions off, and shows it when they are on", async () => {
  const shots = [shot("a", 0, { startImageAssetId: null, previewAssetId: null, spec: { sound: { dialogue: [{ who: "Mia", line: "Go on." }] } } })];
  const captions = (on: boolean) => view.root.findAll(node => node.props["data-watch-caption"] === "").length > 0 && on;
  await act(async () => { view = create(<WatchPlayer captions={false} shots={shots} draftFor={() => undefined} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} />); });
  expect(view.root.findAll(node => node.props["data-watch-caption"] === "")).toHaveLength(0);
  await act(async () => view.unmount());
  await act(async () => { view = create(<WatchPlayer captions shots={shots} draftFor={() => undefined} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} />); });
  expect(captions(true)).toBe(true);
});
