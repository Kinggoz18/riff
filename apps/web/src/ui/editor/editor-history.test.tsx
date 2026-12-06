import type { ReactNode } from "react";
import { AppFrame } from "../kit";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./player", () => ({ EditorPlayer: () => null }));
vi.mock("./inspector", () => ({ EditorInspector: ({ clip }: { clip: ReactNode }) => clip, EditorReview: () => null }));
import { EditorStudio } from "./editor-studio";
let view: ReactTestRenderer | undefined;
let acknowledge: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("cancelAnimationFrame", () => undefined); vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("sessionStorage", { getItem: () => "group-test" });
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {}, querySelector: () => null });
  vi.stubGlobal("window", { innerWidth: 1440, location: { href: "http://localhost/editor" }, history: { replaceState() {}, pushState() {} }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return new Promise<Response>(resolve => { acknowledge = () => resolve(Response.json({ revision: 1, canUndo: true, canRedo: false })); });
    return Response.json({ sequenceRevision: 0, canUndo: false, canRedo: true, project: { id: "project-a", title: "Short" }, shots: [{ id: "shot-a", projectId: "project-a", title: "Clip", prompt: "Walk", durationMs: 4000, durationSec: 4, assetId: "asset-a", posterAssetId: null, block: "done", markup: [], takes: [], trimInMs: 0, trimOutMs: null }], jobs: [], canGenerate: false, stitchAssetId: null });
  }));
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); vi.unstubAllGlobals(); vi.useRealTimers(); });
it("enables Undo and clears Redo from the acknowledged trim without an idle refresh", async () => {
  await act(async () => { view = create(<AppFrame tool="editor" defaults={{ inspector: true }}><EditorStudio initialShotId={null} review={null} /></AppFrame>); });
  const button = (label: string) => view!.root.findAllByType("button").find(node => node.children[0] === label || node.props["aria-label"] === label)!;
  expect(button("Undo").props.disabled).toBe(true); expect(button("Redo").props.disabled).toBe(false);
  await act(async () => { view!.root.findByProps({ "aria-label": "In" }).props.onChange({ target: { value: "50" } }); await vi.advanceTimersByTimeAsync(200); });
  expect(button("Redo").props.disabled).toBe(true);
  await act(async () => { acknowledge!(); });
  expect(button("Undo").props.disabled).toBe(false); expect(button("Redo").props.disabled).toBe(true);
});
