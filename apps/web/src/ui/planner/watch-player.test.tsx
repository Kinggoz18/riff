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

it("shows a film cut to its track at the length it plays, so its cuts sit on the beats and it ends with the music", async () => {
  // Clips made at 4, 6 and 5 seconds and planned to stop on the beat: 14 seconds of film from 15 of clips.
  const shots = [shot("a", 0, { trimOutMs: 3990 }), shot("b", 1, { durationSec: 6, trimOutMs: 5010 }), shot("c", 2, { durationSec: 5 })];
  const show = async (cutToTrack: boolean) => { await act(async () => { view = create(<WatchPlayer shots={shots} cutToTrack={cutToTrack} draftFor={() => undefined} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} />); }); };
  const total = () => text(view.root.find(node => node.props["data-watch-time"] === "")).split("/ ")[1]!.trim();
  await show(true);
  expect(total()).toBe("0:14");
  const cuts = view.root.find(node => node.type === "ol" && node.props["aria-label"] === "Shot boundaries").findAll(node => node.type === "li").map(node => parseFloat(node.props.style.left));
  expect(cuts[0]).toBeCloseTo(3.99 / 14 * 100, 5);
  expect(cuts[1]).toBeCloseTo(9 / 14 * 100, 5);
  await act(async () => view.unmount());
  // Any other film is planned in whole shots: a trim belongs to the clip it was made for.
  await show(false);
  expect(total()).toBe("0:15");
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
  await act(async () => { view.root.findAll(node => node.type === "button" && node.props["aria-label"] === "Play shot 2")[0]!.props.onClick({}); });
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

it("draws a long film on one time axis: each shot, cut and the playhead sit at their share of its length", async () => {
  const seconds = [4, 5, 4, 3, 3, 3, 5, 4, 4, 3, 4, 4, 3, 3, 3, 4, 4, 3, 4, 4, 4, 4, 3, 3, 3, 3, 4, 4, 4, 3, 3, 5];
  const shots = seconds.map((durationSec, i) => shot(`s${i}`, i, { durationSec }));
  const total = seconds.reduce((sum, value) => sum + value, 0);
  await act(async () => { view = create(<WatchPlayer shots={shots} draftFor={() => undefined} jumps={new Set()} busy={false} onOpenShot={() => {}} onSnap={() => {}} />); });
  const list = (label: string) => view.root.find(node => node.type === "ol" && node.props["aria-label"] === label);
  const widths = list("Shot strip").findAll(node => node.type === "li").map(node => parseFloat(node.props.style.width));
  expect(widths.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 5);
  // Every cut's dot is where the shots before it end: with gaps between shots the two drifted apart along the strip.
  const cuts = list("Shot boundaries").findAll(node => node.type === "li").map(node => parseFloat(node.props.style.left));
  let sum = 0;
  expect(cuts).toHaveLength(31);
  cuts.forEach((left, i) => { sum += widths[i]!; expect(left).toBeCloseTo(sum, 5); });
  // The shortest shot is still wide enough to press: the strip is longer than the screen before a shot gets narrower.
  const track = view.root.find(node => typeof node.props.className === "string" && node.props.className === "plan-watch-track");
  expect(Math.min(...seconds) / total * track.props.style.minWidth).toBeGreaterThanOrEqual(24);
});

it("a shot pressed in the strip is played from and selected, and Shift adds it to the ones picked", async () => {
  const shots = [shot("a", 0), shot("b", 1), shot("c", 2)];
  const picks: unknown[] = [];
  await act(async () => { view = create(<WatchPlayer shots={shots} draftFor={() => undefined} jumps={new Set()} busy={false} picked={new Set(["c"])} onPick={(id, more) => picks.push([id, more])} onOpenShot={() => {}} onSnap={() => {}} />); });
  const button = (n: number) => view.root.find(node => node.type === "button" && node.props["aria-label"] === `Play shot ${n}`);
  // The mark is the selection, the same as in Script and on the Board; where the film is playing is the playhead's to say.
  expect([1, 2, 3].map(n => button(n).props["aria-pressed"])).toEqual([false, false, true]);
  await act(async () => { button(2).props.onClick({ shiftKey: false, metaKey: false, ctrlKey: false }); });
  await act(async () => { button(3).props.onClick({ shiftKey: true, metaKey: false, ctrlKey: false }); });
  expect(picks).toEqual([["b", false], ["c", true]]);
  expect(text(view.root.find(node => node.props["data-watch-time"] === ""))).toContain("Shot 03 · 0:08 / 0:12");
});
