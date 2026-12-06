import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("./page-layout", () => ({ PageLayout: ({ children }: { children: ReactNode }) => children, PageSection: ({ children }: { children: ReactNode }) => children, Workspace: ({ stage, inspector, timeline }: { stage: ReactNode; inspector?: { content: ReactNode }; timeline?: ReactNode }) => createElement("div", null, stage, inspector?.content, timeline) }));
vi.mock("./use-estimate", () => ({ useEstimate: () => null }));
vi.mock("./kit", () => ({ useAppFrame: () => ({ ready: true, update() {}, show() {} }), InspectorSection: ({ children }: { children: ReactNode }) => children, ProjectAssets: () => null, TIMELINE_HEIGHT: { min: 160, initial: 240, max: 480 }, Workspace: ({ children }: { children: ReactNode }) => children, Canvas: ({ children }: { children: ReactNode }) => children, Dock: ({ children }: { children: ReactNode }) => children, CanvasHeader: () => null, Inspector: () => null, SummaryChip: () => null, TakeSent: () => null, TakeReview: () => null, EmptyState: () => null, StatusDot: () => null, Card: () => null }));
vi.mock("./use-project", () => ({ useProject: () => ({ cast: [], project: null, look: null, memory: null }) }));
vi.mock("./generate/create-settings", () => ({ CreateSettings: () => null }));
vi.mock("./references/picker", () => ({ Picker: () => null }));
vi.mock("./editor/player", () => ({ EditorPlayer: () => null }));
vi.mock("./editor/inspector", () => ({ EditorInspector: () => null }));
vi.mock("./editor/timeline", () => ({ EditorTimeline: () => null }));

import { GenerateStudio } from "./generate/generate-studio";
import { RecastStudio } from "./recast/recast-studio";
import { EditorStudio } from "./editor/editor-studio";
import { AvatarsStudio } from "./library/avatars-studio";

type Job = { id: string; kind: string; status: string; payload: object; result: null; progress: null; createdAt: string; qa?: { status: string } | null };
const reads = vi.fn();
let first: Job[] = [];
let next: Job[] = [];
let view: ReactTestRenderer | undefined;
function jobs() { reads(); return reads.mock.calls.length === 1 ? first : next; }
function api(url: string) {
  if (new URL(url, "http://localhost").pathname === "/api/editor") return { project: { id: "p", title: "Cut" }, shots: [], jobs: jobs(), canGenerate: false, stitchAssetId: null };
  if (url.startsWith("/api/jobs?groupId=avatar")) return { items: jobs().map(row => ({ ...row, kind: "image" })) };
  if (url.startsWith("/api/jobs") || url.startsWith("/api/recast")) return { items: jobs() };
  if (url.startsWith("/api/library/avatars")) return { items: [{ id: "avatar", name: "Lead", views: [], locked: true, look: "", createdAt: "", updatedAt: "" }], nextCursor: null };
  return { items: [] };
}
function job(status: string, qa?: string | null): Job {
  return { id: "job", kind: "video", status, payload: { references: [{ role: "identity" }] }, result: null, progress: null, createdAt: "2026-01-01T00:00:00Z", qa: qa ? { status: qa } : null };
}

beforeEach(() => {
  vi.useFakeTimers(); reads.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("document", { ...events, hidden: false, visibilityState: "visible" });
  vi.stubGlobal("window", { ...events, location: { href: "http://localhost/generate" }, history: { replaceState: vi.fn() }, matchMedia: () => ({ ...events, matches: false }), setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(api(url))));
});
afterEach(async () => {
  if (view) await act(async () => view!.unmount());
  view = undefined; vi.unstubAllGlobals(); vi.useRealTimers();
});

const screens = {
  Generate: () => createElement(GenerateStudio, { canGenerate: false, canImage: false, canImageEdit: false, videoReferenceMax: 0, imageReferenceMax: 0, imageCountMax: 1, imageTakesPromptOnly: true, imageEditReferenceMax: 0, imageEditTakesPromptOnly: true, nativeAudio: false }),
  Recast: () => createElement(RecastStudio, { canGenerate: false }),
  Editor: () => createElement(EditorStudio, { initialShotId: null, review: null }),
  Avatar: () => createElement(AvatarsStudio, { initialNew: false, initialId: "avatar" }),
  QA: () => createElement(GenerateStudio, { canGenerate: false, canImage: false, canImageEdit: false, videoReferenceMax: 0, imageReferenceMax: 0, imageCountMax: 1, imageTakesPromptOnly: true, imageEditReferenceMax: 0, imageEditTakesPromptOnly: true, nativeAudio: false }),
};
for (const [name, screen] of Object.entries(screens)) describe(`${name} mounted polling`, () => {
  it.each(["succeeded", "failed", "cancelled"])("stops fetching after %s", async status => {
    first = [name === "QA" ? job("succeeded", "running") : job("running")];
    next = [name === "QA" ? job("succeeded", status === "succeeded" ? "pass" : "unreadable") : job(status)];
    await act(async () => { view = create(screen()); });
    expect(reads).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(reads).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(reads).toHaveBeenCalledTimes(2);
  });
  it.each([null, "unreadable", "pass"])("stays idle with terminal work and QA %s", async qa => {
    first = [job("succeeded", qa)]; next = first;
    await act(async () => { view = create(screen()); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(reads).toHaveBeenCalledTimes(1);
  });
  it("cancels its pending poll on unmount", async () => {
    first = [job("running")]; next = first;
    await act(async () => { view = create(screen()); });
    await act(async () => view!.unmount()); view = undefined;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads).toHaveBeenCalledTimes(1);
  });
});
