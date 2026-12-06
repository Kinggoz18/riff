import { Fragment, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JobView } from "./types";
vi.mock("../kit", () => ({
  Workspace: ({ children }: { children: ReactNode }) => <>{children}</>, Canvas: ({ children }: { children: ReactNode }) => <>{children}</>, Dock: ({ children }: { children: ReactNode }) => <>{children}</>,
  CanvasHeader: () => null, SummaryChip: () => null, TakeSent: () => null,
  Inspector: ({ review }: { review: ReactNode }) => <>{review}</>,
  TakeReview: ({ onReshoot, onHd }: { onReshoot: () => void; onHd?: () => void }) => <><button onClick={onReshoot}>Reshoot</button><button onClick={onHd}>Make it HD</button></>,
  useAppFrame: () => ({ ready: true, update() {} }),
}));
vi.mock("../use-project", () => ({ useProject: () => ({ cast: [], project: null, look: null, memory: null }) }));
vi.mock("../dialog", () => ({ Dialog: ({ children }: { children: ReactNode }) => <Fragment>{children}</Fragment>, Sheet: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => <Fragment>{children}{footer}</Fragment> }));
vi.mock("../use-estimate", () => ({ useEstimate: () => ({ oneTake: null, upTo: null, lines: [] }) }));
vi.mock("./create-settings", () => ({ CreateSettings: () => null }));
vi.mock("./take-stage", () => ({ TakeStage: () => null }));
vi.mock("./harness-bar", () => ({ ImproveButton: () => null, HARNESS_DEFAULT: { sendAsWritten: false, photoreal: false, shotType: "" } }));
vi.mock("../references/picker", () => ({ Picker: () => null }));
vi.mock("./take-strip", () => ({ TakeStrip: () => null }));
import { GenerateStudio } from "./generate-studio";
let view: ReactTestRenderer | undefined;
const posts: Record<string, unknown>[] = [];
const source = { id: "portrait", kind: "video" as const, status: "succeeded" as const, payload: { prompt: "A character waves", durationSec: 6, aspectRatio: "9:16", resolution: "720p", model: "model/source", cameraPresetId: null, references: [] }, progress: null, result: { assetId: "asset", artifactSha256: "frozen-hash" }, error: null, createdAt: "2026-10-30T00:00:00Z" };
let current: JobView = source;
beforeEach(() => {
 current = source; posts.length = 0;
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
 const storage = new Map([["riff.session", "group-test"]]);
 vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
 vi.stubGlobal("document", { hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
 vi.stubGlobal("window", { location: { href: "http://localhost/generate" }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} });
 vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
   if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return Response.json({ ...source, id: "new-take" }); }
   return Response.json({ items: url.startsWith("/api/jobs?") ? [current] : [] });
 }));
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });
it.each(["Reshoot", "Try another model", "Make it HD"])("%s preserves the selected take's portrait format and duration", async label => {
 if (label === "Try another model") current = { ...source, status: "failed", error: { code: "likeness_rejected", message: "Needs another model", hint: "" }, recovery: { label: "another model", pick: { provider: "replicate", id: "model/other", version: null }, rejectedIds: ["model/source"] } };
 await act(async () => { view = create(<GenerateStudio canGenerate canImage canImageEdit videoReferenceMax={4} imageReferenceMax={4} imageCountMax={1} imageTakesPromptOnly={false} imageEditReferenceMax={4} imageEditTakesPromptOnly={false} nativeAudio />); });
 await act(async () => { view!.root.findAllByType("button").find(node => node.children.filter(child => typeof child === "string").join("") === label)!.props.onClick(); });
 await act(async () => { view!.root.findAllByType("button").find(node => node.children[0] === "Let it rip" && !node.props.disabled)!.props.onClick(); });
 expect(posts).toHaveLength(1);
 expect(posts[0]).toMatchObject({ durationSec: 6, aspectRatio: "9:16" });
});

it("still Reshoot keeps square size, task and view inputs", async () => {
 current = { ...source, kind: "image", payload: { ...source.payload, aspectRatio: "1:1", resolution: "2K", useAs: "sheet", n: 4, viewAngleId: "front" } };
 await act(async () => { view = create(<GenerateStudio canGenerate canImage canImageEdit videoReferenceMax={4} imageReferenceMax={4} imageCountMax={4} imageTakesPromptOnly={false} imageEditReferenceMax={4} imageEditTakesPromptOnly={false} nativeAudio />); });
 await act(async () => { view!.root.findAllByType("button").find(node => node.children[0] === "Reshoot")!.props.onClick(); });
 await act(async () => { view!.root.findAllByType("button").find(node => node.children[0] === "Let it rip" && !node.props.disabled)!.props.onClick(); });
 expect(posts).toHaveLength(1);
 expect(posts[0]).toMatchObject({ output: "still", aspectRatio: "1:1", resolution: "2K", useAs: "sheet", n: 4, viewAngleId: "front", reshoot: source.id });
});
