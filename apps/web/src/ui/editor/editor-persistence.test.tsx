import { AppFrame } from "../kit";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./player", () => ({ EditorPlayer: () => null }));
vi.mock("./inspector", () => ({ EditorInspector: () => null, EditorReview: () => null }));
vi.mock("./timeline", () => ({ EditorTimeline: (props: object) => <div data-timeline="" {...props} /> }));
import { EditorStudio } from "./editor-studio";

let view: ReactTestRenderer | undefined;
let saved: { trimInMs: number; trimOutMs: number | null };
let pending: Array<{ patch: typeof saved; finish: () => void }>;

beforeEach(() => {
  vi.useFakeTimers();
  saved = { trimInMs: 0, trimOutMs: null }; pending = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("sessionStorage", { getItem: () => "group-test" });
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {}, querySelector: () => null });
  vi.stubGlobal("window", { innerWidth: 1440, location: { href: "http://localhost/editor" }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const patch = body.edit?.action === "trim" ? { trimInMs: body.edit.trimInMs, trimOutMs: body.edit.trimOutMs } : body.patch;
      return new Promise<Response>(resolve => pending.push({ patch, finish: () => { saved = patch; resolve(Response.json(saved)); } }));
    }
    return Response.json({ project: { id: "project-a", title: "Short" }, shots: [{ id: "shot-a", projectId: "project-a", prompt: "Walk", durationMs: 4000, durationSec: 4, assetId: "asset-a", block: "done", markup: [], takes: [], ...saved }], jobs: [], canGenerate: true, stitchAssetId: null });
  }));
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); vi.useRealTimers(); });

it("saves the latest trim through one ordered request stream under latency", async () => {
  await act(async () => { view = create(<AppFrame tool="editor"><EditorStudio initialShotId={null} review={null} /></AppFrame>); });
  const trim = () => view!.root.findByProps({ "data-timeline": "" }).props.onTrim;
  await act(async () => { trim()("shot-a", 100, 3000); await vi.advanceTimersByTimeAsync(200); });
  await act(async () => { trim()("shot-a", 300, 3000); trim()("shot-a", 500, 3000); await vi.advanceTimersByTimeAsync(200); });
  expect(pending).toHaveLength(1);
  await act(async () => { pending[0]!.finish(); });
  expect(pending).toHaveLength(2);
  expect(pending[1]!.patch).toEqual({ trimInMs: 500, trimOutMs: 3000 });
  await act(async () => { pending[1]!.finish(); });
  expect(saved.trimInMs).toBe(500);
  expect(view!.root.findByProps({ "data-timeline": "" }).props.shots[0].trimInMs).toBe(500);
});
