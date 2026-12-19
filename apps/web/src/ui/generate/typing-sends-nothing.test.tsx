import { Fragment, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../kit", () => ({
  Workspace: ({ children }: { children: ReactNode }) => <>{children}</>, Canvas: ({ children }: { children: ReactNode }) => <>{children}</>, Dock: ({ children }: { children: ReactNode }) => <>{children}</>,
  CanvasHeader: () => null, SummaryChip: () => null, TakeSent: () => null, Inspector: () => null, TakeReview: () => null,
  useAppFrame: () => ({ ready: true, update() {} }),
}));
const mara = { id: "mara", name: "Mara", kind: "person", pin: "auto", references: [{ source: { type: "asset", id: "mara-face" }, role: "identity", strength: 0.8 }] };
vi.mock("../use-project", () => ({ useProject: () => ({ state: "ready", project: { id: "project-typing" }, revision: 2, cast: [mara], memory: { cast: [mara] }, look: null, note: null }) }));
vi.mock("../dialog", () => ({ Dialog: ({ children }: { children: ReactNode }) => <Fragment>{children}</Fragment>, Sheet: ({ children }: { children: ReactNode }) => <Fragment>{children}</Fragment> }));
vi.mock("./create-settings", () => ({ CreateSettings: () => null }));
vi.mock("./take-stage", () => ({ TakeStage: () => null }));
vi.mock("./harness-bar", () => ({ ImproveButton: () => null, HARNESS_DEFAULT: { sendAsWritten: false, photoreal: false, shotType: "" } }));
vi.mock("../references/picker", () => ({ Picker: () => null }));
vi.mock("./take-strip", () => ({ TakeStrip: () => null }));
import { GenerateStudio } from "./generate-studio";

let view: ReactTestRenderer | undefined;
const estimates: URL[] = [];
const posts: Record<string, unknown>[] = [];
/** What the server says when the words are reviewed: a named photoreal face whose route is blocked, or the same price. */
let wordsReview: "blocked" | "same" | "dearer" = "same";

beforeEach(() => {
  estimates.length = 0; posts.length = 0; wordsReview = "same";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map([["riff.session", "group-typing"]]);
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal("document", { hidden: false, visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("window", { location: { href: "http://localhost/generate", search: "" }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    // The review with the words is a form-encoded POST to the same address; every other POST here is a new take.
    if (url === "/api/usage/estimate" && init?.method === "POST") url = `/api/usage/estimate?${String(init.body)}`;
    else if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return Response.json({ id: "new-take", kind: "video", status: "queued", payload: {}, progress: null, result: null, error: null, createdAt: "2026-12-11T00:00:00Z" }); }
    if (url.startsWith("/api/usage/estimate?")) {
      const asked = new URL(url, "http://localhost");
      estimates.push(asked);
      if (asked.searchParams.get("prompt") && wordsReview === "blocked") return Response.json({ message: "This model cannot take a photoreal face.", hint: "Pick another model." }, { status: 400 });
      if (asked.searchParams.get("prompt") && wordsReview === "dearer") return Response.json({ oneTake: 900_000, upTo: 900_000, lines: [], reviewKey: "with-mara" });
      return Response.json({ oneTake: 400_000, upTo: 400_000, lines: [], reviewKey: "settings" });
    }
    return Response.json({ items: [] });
  }));
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

async function mount() {
  await act(async () => { view = create(<GenerateStudio canGenerate canImage canImageEdit videoReferenceMax={4} imageReferenceMax={4} imageCountMax={1} imageTakesPromptOnly={false} imageEditReferenceMax={4} imageEditTakesPromptOnly={false} nativeAudio />); });
}
async function type(text: string) {
  for (let at = 1; at <= text.length; at += 1) {
    const value = text.slice(0, at);
    await act(async () => { view!.root.findByProps({ id: "generate-prompt" }).props.onChange({ target: { value, selectionStart: value.length } }); });
  }
}
const rip = () => view!.root.findAllByType("button").find(node => node.children[0] === "Let it rip")!;
const shown = () => JSON.stringify(view!.toJSON());

it("typing the prompt sends no estimate or review request, and the price follows the settings only", async () => {
  await mount();
  const atMount = estimates.length;
  expect(atMount).toBeGreaterThan(0);
  await type("Mara walks to the door");
  expect(estimates).toHaveLength(atMount);
  expect(estimates.every(url => !url.searchParams.has("prompt"))).toBe(true);
  expect(rip().props.disabled).toBe(false);
});

it("Let it rip reviews the words once and starts the take with that review", async () => {
  await mount();
  await type("Mara waves");
  const before = estimates.length;
  await act(async () => { rip().props.onClick(); });
  expect(estimates.slice(before).map(url => url.searchParams.get("prompt"))).toEqual(["Mara waves"]);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ prompt: "Mara waves", reviewKey: "settings" });
});

it("a problem only the words cause is said when Let it rip is pressed, and nothing starts", async () => {
  await mount();
  await type("Mara turns");
  wordsReview = "blocked";
  await act(async () => { rip().props.onClick(); });
  expect(posts).toHaveLength(0);
  expect(shown()).toContain("This model cannot take a photoreal face.");
});

it("words that change the price show the new price before anything runs; the next press starts it", async () => {
  await mount();
  await type("Mara sits");
  wordsReview = "dearer";
  await act(async () => { rip().props.onClick(); });
  expect(posts).toHaveLength(0);
  expect(shown()).toContain("The inputs or cost changed.");
  expect(shown()).toContain("0.90");
  await act(async () => { rip().props.onClick(); });
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ reviewKey: "with-mara" });
});
