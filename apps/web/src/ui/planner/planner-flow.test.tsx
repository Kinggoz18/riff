import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../dialog", () => ({
  Dialog: ({ children, label }: { children: ReactNode; label: string }) => <div role="dialog" aria-label={label}>{children}</div>,
  Sheet: ({ children, title, label, footer, onClose }: { children: ReactNode; title: string; label?: string; footer?: ReactNode; onClose: () => void }) => <div role="dialog" aria-label={label ?? title}><h2>{title}</h2><button aria-label="Close" onClick={onClose} />{children}{footer}</div>,
  ConfirmDialog: ({ children, title, action, onConfirm, onCancel }: { children: ReactNode; title: string; action: string; onConfirm: () => void; onCancel: () => void }) => <div role="dialog" aria-label={title}>{children}<button onClick={onCancel}>Cancel</button><button onClick={onConfirm}>{action}</button></div>,
}));
type MockItem = { label: string; onSelect?: () => void; disabled?: string | false | null } | false | null | undefined;
const mockItems = (groups: Array<{ items: MockItem[] }>) => groups.flatMap(group => group.items).filter((item): item is Exclude<MockItem, false | null | undefined> => Boolean(item)).map(item => <button key={item.label} disabled={Boolean(item.disabled)} onClick={() => item.onSelect?.()}>{item.label}</button>);
vi.mock("../kit/menu", () => ({
  Menu: ({ label, groups, trigger }: { label: string; groups: Array<{ items: MockItem[] }>; trigger: (props: object) => ReactNode }) => <>{trigger({ ref() {}, onClick() {} })}<div role="menu" aria-label={label}>{mockItems(groups)}</div></>,
  MenuList: ({ label, groups }: { label: string; groups: Array<{ items: MockItem[] }> }) => <div role="menu" aria-label={label}>{mockItems(groups)}</div>,
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/ui/select", () => ({ Select: (props: object) => createElement("div", { "data-testid": "select", ...props }) }));
const price = vi.hoisted(() => ({ now: null as object | null }));
vi.mock("@/ui/use-estimate", () => ({ useEstimate: () => price.now }));
const undo = vi.hoisted(() => ({ offers: [] as Array<{ label: string; run: () => unknown }> }));
vi.mock("../undo", async (original) => ({ ...(await original<object>()), offerUndo: (label: string, run: () => unknown) => { undo.offers.push({ label, run }); } }));
import { AppFrame } from "../kit";
import { PlannerStudio } from "./planner-studio";
import { needsWords } from "./shot-words";

let view: ReactTestRenderer;
let data: ReturnType<typeof fixture>;
let posts: Array<{ path: string; body: Record<string, unknown> }>;
let conflict: boolean;
const events = new Map<string, Set<(event: object) => void>>();
function fixture() {
  const shots = [1, 2].map(n => ({ id: `shot-${n}`, projectId: "project-a", index: n - 1, title: `Shot ${n}`, prompt: `A boat ${n}`, durationSec: 4, references: [], cut: "hard", startFrom: "image", startImageAssetId: `start-${n}`, latestGenerationId: `generation-${n}`, cameraPresetId: null, stylePresetId: null, framing: "", mood: "", lighting: "", trimInMs: 0, trimOutMs: null }));
  return { project: { id: "project-a", title: "A boat", aspectRatio: "16:9", world: { logline: "A boat", story: "", format: null as string | null } }, projects: [], shots, recipes: [], caps: { nativeAudio: false }, canPlan: true, canImage: true, canRender: true, canHd: true, canScore: true, budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 }, lastAssetId: {}, jobs: [...shots.map(shot => ({ id: `video-${shot.id}`, kind: "video", status: "succeeded", payload: { shotId: shot.id, quality: "draft" }, progress: null, result: {}, error: null, qa: { status: "unreadable", identity: null, style: null, motion: null, take: 1, maxReshoots: 2, floor: 70, autoReshoot: false, progress: null } })), { id: "joined", approved: true, kind: "stitch", status: "succeeded", payload: { shotIds: shots.map(shot => shot.id), quality: "draft" }, result: { assetId: "joined-asset" }, progress: null, error: null }] };
}
function text(node: ReactTestInstance): string { return node.children.map(child => typeof child === "string" ? child : text(child)).join(""); }
function buttons(label: string, root = view.root) { return root.findAllByType("button").filter(button => text(button) === label); }
async function press(button: ReactTestInstance) { expect(button).toBeTruthy(); expect(button.props.disabled).not.toBe(true); await act(async () => { button.props.onClick({}); await vi.advanceTimersByTimeAsync(0); }); }
async function click(label: string, root = view.root) { await press(buttons(label, root)[0]!); }
async function named(label: string) { await press(view.root.findAllByType("button").find(button => button.props["aria-label"] === label)!); }
async function primary() { await press(view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!); }
async function rip() { await primary(); await click("Let it rip"); }
async function select(id: string, value: string) { await act(async () => { view.root.findAll(node => node.props["data-testid"] === "select" && node.props.id === id)[0]!.props.onChange(value); }); }
async function planOptions() { await press(view.root.findAllByType("button").find(button => button.props.className === "kit-plan-chip")!); }
async function generationOption(label: string) { await named("Plan tools"); await click("Plan options"); await click(label); }
async function selectedShot() { await click("Board"); await press(view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith("Shot 1:"))!); }
async function mount() { await act(async () => { view = create(<AppFrame tool="planner" defaults={{ inspector: true }} project={<p>Project</p>}><PlannerStudio initialStep="idea" /></AppFrame>); }); }
async function key(key: string, ctrlKey = false) { await act(async () => { for (const listener of events.get("keydown") ?? []) listener({ key, ctrlKey, preventDefault() {}, target: { tagName: "BODY", closest: () => null } }); await vi.advanceTimersByTimeAsync(0); }); }
function emptyPlan() { data.shots = []; data.jobs = []; }
beforeEach(() => {
  vi.useFakeTimers(); events.clear(); posts = []; conflict = false; data = fixture(); undo.offers = [];
  price.now = { oneTake: 90_000, upTo: 90_000, lines: [] };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => key === "riff.planner.idea" ? null : "group-review", setItem() {}, removeItem() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  vi.stubGlobal("document", { querySelector: () => null, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("window", { innerWidth: 1440, location: { href: "http://localhost/planner" }, history: { replaceState: vi.fn() }, addEventListener: (name: string, fn: (event: object) => void) => { const listeners = events.get(name) ?? new Set(); listeners.add(fn); events.set(name, listeners); }, removeEventListener: (name: string, fn: (event: object) => void) => events.get(name)?.delete(fn) });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); if (body.action === "set-plan-options") return Response.json({}); posts.push({ path: url, body }); if (conflict && !body.replace) return Response.json({ message: "Replace the shot list?", hint: "Finished shots stay." }, { status: 409 }); return Response.json({ ok: true }); }
    // The server's own list of providers: an empty one takes Riff's models, and their names, out of the browser.
    if (url.includes("/provider-catalog")) return Response.json({ providers: [{ id: "replicate", label: "Replicate", builtIn: true, presets: [] }, { id: "fal", label: "Fal", builtIn: true, presets: [] }] });
    if (url.endsWith("/api/settings/providers")) return Response.json({ replicate: true, fal: true });
    return Response.json(url.includes("/api/library/audio") ? { items: [] } : data);
  }));
});
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("Let it rip waits until its price is there", async () => {
  price.now = null;
  await mount(); await generationOption("HD clips"); await primary();
  expect(text(view.root)).toContain("Working out the price");
  expect(buttons("Let it rip").at(-1)!.props.disabled).toBe(true);
  price.now = { oneTake: 90_000, upTo: 90_000, lines: [] };
  await click("Cancel"); await rip();
  expect(posts[0]!.body).toMatchObject({ action: "hd", projectId: "project-a" });
});

it("keeps planning choices free and starts only the reviewed planning output", async () => {
  emptyPlan(); await mount(); await planOptions(); await select("planning-output", "story"); await click("Short story"); await click("Done");
  expect(posts).toEqual([]); await primary(); expect(posts).toEqual([]); await click("Let it rip");
  expect(posts[0]!.body).toMatchObject({ action: "story-help", projectId: "project-a", short: "A boat" });
  await planOptions(); await select("planning-output", "alternatives"); await click("Done"); await key("Enter", true);
  expect(posts).toHaveLength(1); await click("Let it rip"); expect(posts[1]!.body).toMatchObject({ action: "variants", projectId: "project-a" });
});

it("does not generate from view navigation, selecting, HD review, reshoot review or R", async () => {
  await mount(); await selectedShot(); expect(posts).toEqual([]); expect(view.root.findByProps({ id: "shot-prompt" })).toBeTruthy();
  await click("Watch"); await key("r"); expect(posts).toEqual([]); expect(text(view.root)).toContain("Generate a new take for shot 1"); await click("Cancel");
  await generationOption("HD clips"); expect(posts).toEqual([]); await rip(); expect(posts[0]!.body).toMatchObject({ action: "hd", projectId: "project-a" });
  await selectedShot(); await click("Review"); await click("Reshoot"); expect(posts).toHaveLength(1); await click("Let it rip"); expect(posts[1]!.body).toMatchObject({ action: "reshoot", shotId: "shot-1", projectId: "project-a" });
});

it("offers per-shot pictures and reviews scoring before its only paid dispatch", async () => {
  await mount(); await selectedShot(); expect(text(view.root)).not.toContain("Generate storyboard images");
  expect(view.root.findAllByType("ol").find(node => node.props["aria-label"] === "Shot board")!.findAllByType("article")).toHaveLength(2);
  await click("Review"); await click("Score again"); expect(posts).toEqual([]); await click("Let it rip");
  expect(posts[0]).toEqual({ path: "/api/jobs/video-shot-1", body: { action: "score-again" } });
});

it("uses the current output role and requires confirmation before rerendering finished drafts", async () => {
  data.canRender = false; await mount(); await generationOption("Draft clips");
  expect(view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!.props.disabled).toBe(true);
  await key("Enter", true); expect(posts).toEqual([]); await generationOption("HD clips"); data.canRender = true; await rip();
  expect(posts).toHaveLength(1); expect(posts[0]!.body.action).toBe("hd");
  await generationOption("Draft clips"); await primary(); expect(posts).toHaveLength(1); expect(text(view.root)).toContain("Finished shots in this scope will get new takes.");
  await key("Enter", true); expect(posts).toHaveLength(1); await click("Let it rip"); expect(posts[1]!.body).toMatchObject({ action: "render", confirmRerender: true });
});

it("freezes the exact planning choice and project through replacement confirmation", async () => {
  conflict = true; emptyPlan(); await mount(); await planOptions(); await select("planning-output", "story"); await click("Done"); await rip();
  expect(posts).toHaveLength(1); const dialog = view.root.findByProps({ role: "dialog" }); await key("Enter", true); expect(posts).toHaveLength(1);
  await act(async () => { view.root.findByProps({ id: "short" }).props.onChange({ target: { value: "A changed brief" } }); });
  await click("Let it rip", dialog); expect(posts[1]!.body).toMatchObject({ action: "story-help", projectId: "project-a", short: "A boat", replace: true, retry: true });
});

it("after a re-plan is confirmed and starts, the dock stops saying a re-plan is needed, with no reload", async () => {
  conflict = true; await mount(); await planOptions(); await select("planning-output", "story"); await click("Done");
  expect(text(view.root)).toContain("Re-plan needed");
  await rip(); expect(posts).toHaveLength(1);
  // The plan was refused until the person agrees to replace it; the second button is the one that starts it.
  expect(text(view.root)).toContain("Re-plan needed");
  const dialog = view.root.findByProps({ role: "dialog" }); await click("Let it rip", dialog);
  expect(posts[1]!.body).toMatchObject({ action: "story-help", replace: true });
  expect(text(view.root)).not.toContain("Re-plan needed");
});

/** The new plan another idea is given, as the page reads it: the film's own shots are still there until it is ready. */
const NEW = "A lighthouse keeper finds a door in the sea";
const newPlan = (status: string, error: { message: string; hint: string } | null = null) => ({ id: "plan-new", kind: "plan", status, payload: { projectId: "project-a", short: NEW, format: "short-story", genre: "drama", storyHelp: false, newIdea: { aspectRatio: "9:16" } }, progress: null, result: null, error, createdAt: "2026-01-02T00:00:00.000Z" });
const read = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); };
const board = () => view.root.findAllByType("ol").filter(node => node.props["aria-label"] === "Shot board");

it("another idea shows its plan being written, and a plan that fails gives the film back as it was", async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (body?.action !== "plan") return original(url, init);
    posts.push({ path: String(url), body });
    if (!body.briefChoice) return Response.json({ message: "This project already has a plan.", hint: "Replace it, or start a new project." }, { status: 409 });
    data.jobs = [newPlan("running"), ...data.jobs] as never;
    return Response.json(newPlan("queued"));
  });
  await mount(); await press(view.root.findByProps({ className: "plan-brief-bar" })); await act(async () => { view.root.findByProps({ id: "edit-script" }).props.onChange({ target: { value: NEW } }); }); await named("Close");
  await planOptions(); await select("plan-genre", "drama"); await click("Done"); await rip();
  expect(text(view.root)).toContain("Replacing removes all 2 shots once the new plan is ready.");
  await click("Replace this plan");
  expect(posts[1]!.body).toMatchObject({ action: "plan", short: NEW, briefChoice: "replace", replace: true });
  // The idea being planned, and nothing of the last plan to change by mistake.
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW); expect(dock()).toBe("Working…");
  expect(buttons("Skip, add shots myself")).toHaveLength(0); expect(buttons("Return to project script")).toHaveLength(0);
  await click("Board"); expect(board()).toHaveLength(0); await click("Script");
  data.jobs[0] = newPlan("failed", { message: "The planner did not answer.", hint: "Try again." }) as never; await read();
  expect(text(view.root)).toContain("The planner did not answer. Try again. Your last plan is still here.");
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW);
  await click("Board"); expect(board()[0]!.findAllByType("article")).toHaveLength(2); await click("Script");
  // Asked for again from the same words, or left for the film as it is.
  await rip(); expect(posts[2]!.body).toMatchObject({ action: "plan", short: NEW }); await click("Cancel");
  await click("Return to project script");
  expect(text(view.root)).toContain("A boat 1"); expect(text(view.root)).not.toContain("Your last plan is still here.");
});

it("an idea whose plan failed while the page was closed is there to try again, until the person goes back to the film", async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
  data.jobs = [newPlan("failed", { message: "The planner did not answer.", hint: "Try again." }), ...data.jobs] as never;
  await mount();
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW); expect(text(view.root)).toContain("Your last plan is still here.");
  // Tried again, it is the same request: its kind, its genre and its shape as well as its words.
  await rip(); expect(posts[0]!.body).toMatchObject({ action: "plan", short: NEW, format: "short-story", genre: "drama", aspectRatio: "9:16" });
  await act(async () => view.unmount()); await mount(); await click("Return to project script"); expect(text(view.root)).toContain("A boat 1");
  await act(async () => view.unmount()); await mount();
  expect(text(view.root)).toContain("A boat 1"); expect(text(view.root)).not.toContain(NEW); expect(text(view.root)).not.toContain("Your last plan is still here.");
});

it("an idea that failed for a film with no shots says why, and speaks of no last plan", async () => {
  data.shots = []; data.jobs = [newPlan("failed", { message: "The planner did not answer.", hint: "Try again." })] as never; await mount();
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW); expect(text(view.root)).toContain("The planner did not answer. Try again."); expect(text(view.root)).not.toContain("last plan");
});

it("a new plan that is ready is the film, and one that was stopped is no failure", async () => {
  data.jobs = [newPlan("running"), ...data.jobs] as never; await mount();
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW); expect(dock()).toBe("Working…");
  data.shots = data.shots.map(shot => ({ ...shot, id: `new-${shot.id}`, prompt: shot.prompt.replace("boat", "door"), latestGenerationId: null as never }));
  data.project.world.logline = NEW; data.jobs[0] = { ...newPlan("succeeded"), result: { shotCount: 2 } } as never; await read();
  // Board opens on it by itself, as it does on a first plan.
  await read(); expect(board()[0]!.findAllByType("article")).toHaveLength(2); expect(text(view.root)).toContain("A door 1");
  await act(async () => view.unmount());
  data = fixture(); data.jobs = [newPlan("cancelled"), ...data.jobs] as never; await mount();
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(NEW); expect(view.root.findAllByProps({ role: "alert" })).toHaveLength(0);
});

it("skip leaves the brief so Script can open it again", async () => {
  emptyPlan(); await mount();
  await click("Skip, add shots myself");
  expect(posts).toEqual([]);
  expect(text(view.root)).toContain("No shots yet.");
  await click("Write a brief instead");
  expect(view.root.findByProps({ id: "short" })).toBeTruthy();
  expect(buttons("Skip, add shots myself")).toHaveLength(1);
});

it("a format's starter text is replaced while untouched and never spliced into what the person wrote", async () => {
  const { planTemplate } = await import("@riff/core");
  const box = () => view.root.findByProps({ id: "short" });
  const type = async (value: string) => { await act(async () => { box().props.onChange({ target: { value } }); }); };
  emptyPlan(); await mount(); await type("");
  await planOptions(); await click("Influencer"); await click("Done");
  expect(box().props.value).toBe(planTemplate("influencer")!.idea);
  expect(box().props["data-starter"]).toBe("");
  // Focusing an untouched starter selects it all, so what is typed replaces it.
  const select = vi.fn(); box().props.onFocus({ currentTarget: { select } }); expect(select).toHaveBeenCalledTimes(1);
  // Another format replaces an untouched starter.
  await planOptions(); await click("UGC ad"); await click("Done");
  expect(box().props.value).toBe(planTemplate("ugc-ad")!.idea);
  // Once the person writes, their text is theirs: a format never changes it, and focusing selects nothing.
  await type('A "day in my life" vlog of a houseplant influencer');
  expect(box().props["data-starter"]).toBeUndefined();
  await planOptions(); await click("Influencer"); await click("Done");
  expect(box().props.value).toBe('A "day in my life" vlog of a houseplant influencer');
  const none = vi.fn(); box().props.onFocus({ currentTarget: { select: none } }); expect(none).not.toHaveBeenCalled();
});

it("does not restore a cleared brief or format during background reads", async () => {
  const running = data.jobs[0]!; emptyPlan(); data.project.world.format = "short-story"; running.status = "running"; data.jobs = [running]; await mount();
  await act(async () => { view.root.findByProps({ id: "short" }).props.onChange({ target: { value: "" } }); });
  await planOptions(); await click("Short story"); await click("Done"); await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(view.root.findByProps({ id: "short" }).props.value).toBe(""); await planOptions(); expect(buttons("Short story")[0]!.props["aria-pressed"]).toBe(false); expect(posts).toEqual([]);
});

it("waits for the reviewed shot edits before a paid sequence action", async () => {
  const original = vi.mocked(fetch).getMockImplementation()!; let acknowledge!: () => void;
  vi.mocked(fetch).mockImplementation(async (url, init) => { const body = init?.body ? JSON.parse(String(init.body)) : null; if (body?.action === "patch-shot") { posts.push({ path: String(url), body }); return new Promise<Response>(resolve => { acknowledge = () => resolve(Response.json({ ok: true })); }); } return original(url, init); });
  await mount(); await selectedShot(); await act(async () => view.root.findByProps({ id: "shot-prompt" }).props.onChange({ target: { value: "Final action" } }));
  await click("Review"); await click("Reshoot"); await click("Let it rip");
  expect(posts).toEqual([{ path: "/api/planner", body: expect.objectContaining({ action: "patch-shot", projectId: "project-a", patch: { prompt: "Final action" } }) }]);
  await act(async () => { acknowledge(); await vi.advanceTimersByTimeAsync(0); }); expect(posts[1]!.body).toMatchObject({ action: "reshoot", projectId: "project-a" });
});

it("shows the same model-sized room for a long shot that the planner and the clip use", async () => {
  const { shotPromptRoom } = await import("@riff/core");
  const ready = (promptMax: number, promptFrom: "model" | "riff") => ({ video: { status: "ready", model: { provider: "replicate", id: "acme/plain-video" }, promptMax, promptFrom, aspect: { kind: "model" }, resolutions: [], defaultResolution: "", duration: null, referenceSettings: null } });
  const room = shotPromptRoom(2000, "acme/plain-video");
  (data.caps as Record<string, unknown>).outputs = ready(2000, "model");
  data.shots[0]!.prompt = "A boat drifts. ".repeat(Math.ceil((room + 40) / 15));
  await mount(); await selectedShot();
  expect(text(view.root)).toContain(`Riff shortens this to ${room.toLocaleString()} characters`);
  await act(async () => view.unmount());
  // A model that lists no limit is sized by the planner's fallback, not the shorter Create one.
  (data.caps as Record<string, unknown>).outputs = ready(1000, "riff");
  data.shots[0]!.prompt = "A boat drifts. ".repeat(Math.ceil((shotPromptRoom(null) + 40) / 15));
  await mount(); await selectedShot();
  expect(text(view.root)).toContain(`Riff shortens this to ${shotPromptRoom(null, "acme/plain-video").toLocaleString()} characters`);
});

it("goes by the model each shot is made on, as AI apps are told, and by the standing one until a shot has a model", async () => {
  const { shotPromptRoom } = await import("@riff/core");
  (data.caps as Record<string, unknown>).outputs = { video: { status: "ready", model: { provider: "replicate", id: "acme/plain-video" }, promptMax: 2000, promptFrom: "model", aspect: { kind: "model" }, resolutions: [], defaultResolution: "", duration: null, referenceSettings: null } };
  const standing = shotPromptRoom(2000, "acme/plain-video"), rooms: Record<string, number> = { "shot-1": 300 };
  Object.assign(data, { routing: { problems: [], lines: [], rooms } });
  data.shots[0]!.prompt = "A boat drifts. ".repeat(21).trim();
  await mount(); await selectedShot(); expect(text(view.root)).toContain("Riff shortens this to 300 characters");
  await act(async () => view.unmount());
  rooms["shot-1"] = 5_000; data.shots[0]!.prompt = "x".repeat(standing + 1);
  await mount(); await selectedShot(); expect(text(view.root)).not.toContain("Riff shortens this to");
  await act(async () => view.unmount());
  delete rooms["shot-1"];
  await mount(); await selectedShot(); expect(text(view.root)).toContain(`Riff shortens this to ${standing.toLocaleString()} characters`);
});

it("offers to save a take under the number its shot has now, not the one it was made with", async () => {
  const { MediaActions } = await import("@/ui/media-actions");
  data.shots[0]!.title = "Shot 4 copy"; data.jobs[0]!.result = { assetId: "ast_take" } as never;
  await mount(); await selectedShot(); await click("Review");
  expect(view.root.findByType(MediaActions).props.initialName).toBe("Shot 1");
});

it("says when a still end was cut from a shot, and Undo puts the whole clip back", async () => {
  const line = "Cut 1.9 s at the end where the picture stands still.";
  (data.shots[0] as Record<string, unknown>).trimOutMs = 2100;
  ((data.jobs[0] as { qa: Record<string, unknown> }).qa).trim = { inMs: 0, outMs: 2100, line };
  await mount(); await selectedShot(); await click("Review");
  expect(text(view.root)).toContain(line);
  await click("Undo");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(posts.some(post => post.body.action === "patch-shot" && JSON.stringify(post.body.patch) === JSON.stringify({ trimInMs: 0, trimOutMs: null }))).toBe(true);
});

/** Four planned shots with nothing made yet, in two scenes of two shots each. */
function unmade() {
  const base = fixture().shots[0]!;
  data.shots = [1, 2, 3, 4].map(n => ({ ...base, id: `shot-${n}`, index: n - 1, title: `Shot ${n}`, prompt: `A boat ${n}`, startImageAssetId: null, latestGenerationId: null })) as never;
  data.jobs = [];
  const text = "Scene 1\nA boat leaves the harbour. The gulls follow it.\nScene 2\nThe storm comes in. The boat turns back for home.";
  data.project.world = { ...data.project.world, logline: text, script: { text, scriptSec: null, notes: {}, madeFrom: { "shot-1": 0, "shot-2": 0, "shot-3": 1, "shot-4": 1 } } } as never;
}
const boardShot = (n: number) => view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith(`Shot ${n}:`))!;
const dock = () => text(view.root.find(node => String(node.props.className).includes("plan-dock-primary")));

it("Let it rip makes pictures, or clips, for the picked shots only", async () => {
  unmade(); await mount(); await click("Board");
  await press(boardShot(2)); await act(async () => { boardShot(3).props.onClick({ shiftKey: true }); });
  expect(text(view.root.find(node => String(node.props.className).includes("plan-dock-summary")))).toBe("2 of 4 shots · 0:08 · 2 without a picture");
  await primary(); expect(posts).toEqual([]);
  expect(text(view.root)).toContain("Scope: 2 of 4 shots selected"); expect(text(view.root)).toContain("Makes shots 2 and 3 only.");
  await click("Let it rip");
  expect(posts[0]!.body).toMatchObject({ action: "missing-pictures", scope: { kind: "shots", shotIds: ["shot-2", "shot-3"] } });
  // Clips straight away, for the same two shots: the dialog says what they start from. Cancel leaves the dock as it was.
  await primary(); await select("run-makes", "clips"); expect(text(view.root)).toContain("2 of these shots have no picture yet.");
  await click("Cancel"); expect(dock()).toContain("Make pictures"); expect(posts).toHaveLength(1);
  await primary(); await select("run-makes", "clips"); await click("Let it rip");
  expect(posts[1]!.body).toMatchObject({ action: "render", scope: { kind: "shots", shotIds: ["shot-2", "shot-3"] } });
});

it("says end pictures when the start pictures are made and only those are left", async () => {
  const option = () => view.root.find(node => node.props.id === "run-makes" && Array.isArray(node.props.options)).props.options[0].label;
  // A start picture is still missing: it is pictures that are made, whatever else is due after them.
  unmade(); Object.assign(data, { sound: { endPictures: true, endPicturesDue: ["shot-2", "shot-3"] } });
  await mount(); await click("Board"); expect(dock()).toBe("Let it rip · Make pictures");
  await primary(); expect(option()).toBe("Pictures first"); await click("Cancel"); await act(async () => view.unmount());
  for (const shot of data.shots) Object.assign(shot, { startImageAssetId: `start-${shot.id}` });
  await mount(); await click("Board"); expect(dock()).toBe("Let it rip · Make end pictures");
  await primary(); expect(text(view.root)).toContain("Make 2 end pictures"); expect(option()).toBe("End pictures first"); await click("Cancel");
  // One of them, for the shot picked.
  await press(boardShot(1)); await press(boardShot(2)); await primary(); await select("render-scope", "selected");
  expect(text(view.root)).toContain("Make 1 end picture"); expect(option()).toBe("End picture first");
});

it("a scene picks every shot made from it, and one shot pressed after it is on its own again", async () => {
  unmade(); await mount();
  const scene = (n: number) => view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith(`Scene ${n}`))!;
  await press(scene(2)); await primary();
  expect(text(view.root)).toContain("Makes shots 3 and 4 only."); await click("Cancel");
  await press(boardShot(1)); await primary();
  expect(text(view.root)).toContain("Scope: whole sequence · 4 shots"); await select("render-scope", "selected");
  expect(text(view.root)).toContain("Makes shot 1 only.");
  await click("Let it rip"); expect(posts[0]!.body).toMatchObject({ action: "missing-pictures", scope: { kind: "shots", shotIds: ["shot-1"] } });
});

it("with nothing picked, pictures are for the whole short, as before", async () => {
  unmade(); await mount(); await primary(); await click("Let it rip");
  expect(posts[0]!.body).toMatchObject({ action: "missing-pictures" }); expect(posts[0]!.body).not.toHaveProperty("scope");
});

const fixShot = async () => press(view.root.findAllByType("button").find(button => text(button).startsWith("Fix this shot"))!);

const KLING = { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, VEO = { provider: "replicate", id: "google/veo-3.1" };
const filmChoices = () => posts.filter(post => post.body.action === "set-film-models").map(({ body }) => ({ models: body.models, everyShot: body.everyShot }));
const chip = () => view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith("Quality and models"))!;

it("puts the whole film on one shot's model in one press, and Undo gives each shot its own again", async () => {
  Object.assign(data.shots[0]!, { spec: { model: KLING, lens: "35mm" } }); Object.assign(data.shots[1]!, { spec: { model: VEO } });
  await mount(); await selectedShot(); await fixShot();
  await click("Use it for every shot");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  // Kept on the film once, and no shot has one of its own any more.
  expect(filmChoices()).toEqual([{ models: { clips: KLING }, everyShot: true }]);
  expect(undo.offers.at(-1)!.label).toMatch(/^Every shot is on Kling 4\.5/);
  await act(async () => { undo.offers.at(-1)!.run(); await vi.advanceTimersByTimeAsync(2000); });
  expect(filmChoices().at(-1)).toEqual({ models: null, everyShot: undefined });
  const back = new Map(posts.filter(post => post.body.action === "patch-shot").map(post => [post.body.shotId, (post.body.patch as { spec?: unknown }).spec]));
  // The rest of a shot's settings are left as they were.
  expect(back.get("shot-1")).toEqual({ model: KLING, lens: "35mm" }); expect(back.get("shot-2")).toEqual({ model: VEO });
});

it("says beside Let it rip which model the film is made on: its own choice, else the default", async () => {
  Object.assign(data, { modelRoles: { videoPreview: "replicate:kwaivgi/kling-v4-flash", image: "replicate:google/nano-banana-2.1" } });
  await mount(); expect(text(chip())).toMatch(/^Medium · Kling 4\.0 Flash/);
  await act(async () => view.unmount());
  Object.assign(data.project.world, { models: { tier: "high", clips: KLING } });
  await mount(); expect(text(chip())).toMatch(/^High · Kling 4\.5/);
});

it("reads one model on every shot, from before a film kept its own, as the film's", async () => {
  Object.assign(data, { modelRoles: { videoPreview: "replicate:kwaivgi/kling-v4-flash", image: "replicate:google/nano-banana-2.1" } });
  for (const shot of data.shots) Object.assign(shot, { spec: { model: KLING } });
  await mount(); expect(text(chip())).toMatch(/^High · Kling 4\.5/); await press(chip());
  expect(text(view.root)).not.toMatch(/keeps? (?:its|their) own model/);
  await act(async () => view.unmount());
  // Where only some have one, the film is on the default and the popup counts them.
  Object.assign(data.shots[1]!, { spec: {} });
  await mount(); expect(text(chip())).toMatch(/^Medium · Kling 4\.0 Flash/); await press(chip());
});

it("offers one model for the whole film only where the shots are not on it already", async () => {
  await mount(); await selectedShot(); await fixShot();
  expect(text(view.root)).toContain("Length & join");
  expect(buttons("Use it for every shot")).toEqual([]);
});

it("says which later shots keep their takes only when the run leaves them out", async () => {
  Object.assign(data.shots[1]!, { cut: "continue" });
  await mount(); await generationOption("New take for the selected shot"); await primary();
  expect(text(view.root)).toContain("Shot 2 continues from shot 1 and keeps its take until you redo it.");
  await click("Cancel"); await generationOption("Redo from the selected shot"); await primary();
  expect(text(view.root)).not.toContain("keeps its take");
});

/** Three shots with a clip each, joined, all in HD: what the page holds once a film is finished. */
function finishedFilm() {
  const base = fixture().shots[0]!;
  const clip = (id: string, shot: string, quality: string, extra: object = {}) => ({ id, kind: "video", status: "succeeded", createdAt: `2030-01-01T00:00:0${data.jobs.length}.000Z`, payload: { shotId: shot, quality, ...extra }, result: { assetId: `file-${id}`, generationId: `gen-${id}`, artifactSha256: `sha-${id}` }, progress: null, error: null });
  const cut = (id: string, clips: string[], quality: string) => ({ id, kind: "stitch", status: "succeeded", approved: true, createdAt: `2030-01-01T00:00:0${data.jobs.length}.000Z`, payload: { projectId: "project-a", quality, shotIds: ["shot-1", "shot-2", "shot-3"], clips: clips.map((clipId, i) => ({ shotId: `shot-${i + 1}`, assetId: `file-${clipId}`, inMs: 0, outMs: null })) }, result: { assetId: `film-${id}` }, progress: null, error: null });
  // The page lists jobs newest first.
  const add = (job: object) => { data.jobs = [job, ...data.jobs] as never; };
  const use = (n: number, clipId: string) => { Object.assign(data.shots[n - 1]!, { latestGenerationId: `gen-${clipId}` }); };
  data.shots = [1, 2, 3].map(n => ({ ...base, id: `shot-${n}`, index: n - 1, title: `Shot ${n}`, prompt: `A boat ${n}` })) as never;
  data.jobs = [];
  for (const n of [1, 2, 3]) add(clip(`d${n}`, `shot-${n}`, "draft"));
  add(cut("drafts", ["d1", "d2", "d3"], "draft"));
  for (const n of [1, 2, 3]) { add(clip(`h${n}`, `shot-${n}`, "final", { draftSha256: `sha-d${n}` })); use(n, `h${n}`); }
  add(cut("hd", ["h1", "h2", "h3"], "final"));
  return { clip, cut, add, use };
}
const film = () => view.root.findAll(node => node.type === "a" && node.props["data-film-made"] !== undefined);
/** What the dock says its button waits for. */
const waits = () => { const line = view.root.findAll(node => node.type === "span" && node.props["data-waits-for"] !== undefined)[0]; return line ? text(line) : null; };

it("names the shots with no words, and opens the first one at its prompt", async () => {
  expect(needsWords([{ id: "a", index: 0, prompt: "A boat" }, { id: "b", index: 1, prompt: " " }, { id: "c", index: 4, prompt: "" }, { id: "d", index: 8, prompt: "" }])).toEqual({ line: "Shots 2, 5 and 9 need prompts", shotId: "b" });
  expect(needsWords([{ id: "a", index: 0, prompt: "A boat" }])).toBeNull();
  Object.assign(data.shots[1]!, { prompt: "" }); await mount(); await click("Board"); await generationOption("Draft clips");
  expect(waits()).toBe("Shot 2 needs a prompt");
  expect(view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!.props.disabled).toBe(true);
  await click("Shot 2 needs a prompt");
  expect(text(view.root)).toContain("Shot 02"); expect(posts).toEqual([]);
});

it("offers to split a shot too long for its model, and several at once", async () => {
  const long = (shot: number) => ({ shotId: `shot-${shot}`, shot, message: "Veo 3.1 makes clips up to 8 s; this shot is 24 s.", fix: "Make it 8 s, or split it into 3 shots.", parts: 3 });
  Object.assign(data, { routing: { problems: [long(2)], lines: [] } }); await mount(); await click("Board"); await generationOption("Draft clips");
  expect(waits()).toContain("Shot 2 cannot be made: Veo 3.1 makes clips up to 8 s"); await click("Split shot 2");
  expect(posts.at(-1)!.body).toMatchObject({ action: "split-shots", shotIds: ["shot-2"] });
  await act(async () => view.unmount()); posts = [];
  Object.assign(data, { routing: { problems: [long(1), long(2)], lines: [] } }); await mount(); await click("Board"); await generationOption("Draft clips");
  expect(waits()).toContain("Shots 1 and 2 are longer than their model's clips."); await click("Split 2 shots");
  expect(posts.at(-1)!.body).toMatchObject({ action: "split-shots", shotIds: ["shot-1", "shot-2"] });
  await act(async () => view.unmount()); posts = [];
  // One Riff cannot part says what to do, and offers no button that would fail.
  Object.assign(data, { routing: { problems: [{ ...long(2), parts: undefined }], lines: [] } }); await mount(); await click("Board"); await generationOption("Draft clips");
  expect(waits()).toContain("Shot 2 cannot be made"); expect(text(view.root)).not.toContain("Split shot");
});

it("hands over a finished film, with nothing more to pay", async () => {
  finishedFilm(); await mount(); await click("Board");
  expect(film()[0]!.props.href).toBe("/api/media/film-hd?download=1");
  expect(text(view.root)).not.toContain("Make it HD"); expect(text(view.root)).not.toContain("Then HD");
  // Nothing in it waits to be approved, or to be made in HD.
  Object.assign(data.jobs[0]!, { approved: false }); await act(async () => view.unmount());
  await mount(); await click("Watch"); await click("Review");
  expect(buttons("Use this take")).toEqual([]); expect(buttons("Make it HD")).toEqual([]); await click("Board");
  // Asking for HD again pays for nothing: it says the film has it. New drafts are still there for someone who asks for them.
  await generationOption("HD clips"); expect(film()).toEqual([]); expect(waits()).toBe("Every clip in this film is in HD already. Download the film.");
  await generationOption("Draft clips"); expect(film()).toEqual([]); expect(waits()).toBeNull(); expect(dock()).toContain("Draft clips");
});

it("hands over the film even when it looks between the last HD clip and the join that follows it", async () => {
  finishedFilm();
  const join = data.jobs[0]!, last = data.jobs.find(job => job.id === "h3")!, made = last.result;
  data.jobs = data.jobs.filter(job => job !== join) as never;
  Object.assign(last, { status: "running", result: null });
  await mount(); await click("Board"); expect(film()).toEqual([]);
  // The clip has ended, and for a moment nothing is at work: the server queues the join just after.
  Object.assign(last, { status: "succeeded", result: made });
  await act(async () => { await vi.advanceTimersByTimeAsync(2100); }); expect(film()).toEqual([]);
  data.jobs = [join, ...data.jobs] as never;
  await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
  expect(film()[0]!.props.href).toBe("/api/media/film-hd?download=1");
});

it("carries HD on from where a run stopped, and says which clip failed", async () => {
  const { clip, add } = finishedFilm();
  // As it was partway: the first shot in HD, the second being made, the third not asked for yet.
  data.jobs = data.jobs.filter(job => !["hd", "h2", "h3"].includes(job.id)) as never;
  Object.assign(data.shots[1]!, { latestGenerationId: "gen-d2" }); Object.assign(data.shots[2]!, { latestGenerationId: "gen-d3" });
  add({ ...clip("h2", "shot-2", "final", { draftSha256: "sha-d2" }), status: "running", result: null });
  await mount(); await click("Board");
  Object.assign(data.jobs.find(job => job.id === "h2")!, { status: "failed", error: { code: "provider", message: "The model could not make this clip.", hint: "Try again." } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(text(view.root)).toContain("Shot 2: The model could not make this clip.");
  expect(dock()).toContain("Make it HD"); await primary();
  expect(text(view.root)).toContain("Generate 2 HD videos"); expect(text(view.root)).toContain("Makes only what is not in HD yet, then joins it with the clip that is.");
});

it("after a shot of a joined film is made again, joins it again before HD, then makes only that shot in HD", async () => {
  const { clip, cut, add, use } = finishedFilm();
  add(clip("d2b", "shot-2", "draft")); use(2, "d2b");
  await mount(); await click("Board");
  expect(film()).toEqual([]); expect(dock()).toContain("Join the cut");
  await primary(); expect(text(view.root)).toContain("Shot 2 has a new clip since the last cut."); await click("Let it rip");
  expect(posts.at(-1)!.body).toMatchObject({ action: "stitch" });
  await act(async () => view.unmount());

  add(cut("again", ["h1", "d2b", "h3"], "draft")); posts = [];
  await mount(); await click("Board"); expect(dock()).toContain("Make it HD");
  await primary();
  expect(text(view.root)).toContain("Generate 1 HD video"); expect(text(view.root)).toContain("Scope: 1 of 3 shots, not in HD yet");
  expect(text(view.root)).toContain("Makes only what is not in HD yet, then joins it with the 2 clips that are.");
  await click("Let it rip"); expect(posts).toEqual([expect.objectContaining({ body: expect.objectContaining({ action: "hd" }) })]);
});

it("says why a clip could not be made that began and failed between two looks at the film", async () => {
  const { clip, add } = finishedFilm();
  data.jobs = data.jobs.filter(job => !["hd", "h2", "h3"].includes(job.id)) as never;
  Object.assign(data.shots[1]!, { latestGenerationId: "gen-d2" }); Object.assign(data.shots[2]!, { latestGenerationId: "gen-d3" });
  add({ ...clip("h2", "shot-2", "final", { draftSha256: "sha-d2" }), status: "running", result: null });
  await mount(); await click("Board");
  // The second shot's clip is done, and the third's was asked for and refused at once.
  Object.assign(data.jobs.find(job => job.id === "h2")!, { status: "succeeded", result: { assetId: "file-h2", generationId: "gen-h2" } }); Object.assign(data.shots[1]!, { latestGenerationId: "gen-h2" });
  add({ ...clip("h3-now", "shot-3", "final", { draftSha256: "sha-d3" }), createdAt: new Date(Date.now() + 500).toISOString(), status: "failed", result: null, error: { code: "credit", message: "You need more credit for this.", hint: "Add credit, then carry on." } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(text(view.root)).toContain("Shot 3: You need more credit for this.");
  expect(dock()).toContain("Make it HD"); await primary(); expect(text(view.root)).toContain("Generate 1 HD video");
});

it("a new take refused while the page was closed is said on its shot, and no longer once a later one is made", async () => {
  const openShot = async (n: number) => { await click("Board"); await press(view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith(`Shot ${n}:`))!); await click("Review"); };
  const { clip, add, use } = finishedFilm(), said = "This model's safety check refused this request.";
  const refused = () => view.root.findAll(node => node.props["data-take-failed"] === "" && typeof node.type === "string").map(text).join(" ");
  add({ ...clip("d2b", "shot-2", "draft"), createdAt: "2030-01-01T00:01:00.000Z", status: "failed", result: null, payload: { shotId: "shot-2", quality: "draft", model: "kwaivgi/kling-v4.5-preview" }, error: { code: "likeness_rejected", message: said, hint: "Try a different model, or edit the inputs." } });
  await mount(); await click("Board");
  expect(text(view.root)).toContain("Needs you");
  await openShot(2); expect(refused()).toContain("Kling 4.5 turned this shot down."); expect(refused()).toContain("Your earlier clip is still here.");
  // The clip it has is still the one it uses, and the shots beside it say nothing.
  expect(data.shots[1]!.latestGenerationId).toBe("gen-h2");
  await openShot(1); expect(refused()).toBe("");
  await act(async () => view.unmount());

  add({ ...clip("d2c", "shot-2", "draft"), createdAt: "2030-01-01T00:05:00.000Z" }); use(2, "d2c");
  await mount(); await click("Board"); await openShot(2);
  expect(refused()).toBe(""); expect(text(view.root)).not.toContain("Needs you");
});

it("offers three ways on, side by side, for a shot its model turned down, and for several at once", async () => {
  const { clip, add } = finishedFilm(), says = () => view.root.findAll(node => node.props["data-take-refused"] !== undefined && typeof node.type === "string")[0]!;
  const refuse = (id: string, minute: number, shot = "shot-2") => add({ ...clip(id, shot, "draft"), createdAt: `2030-01-01T00:0${minute}:00.000Z`, status: "failed", result: null, payload: { shotId: shot, quality: "draft", model: "kwaivgi/kling-v4.5-preview" }, error: { code: "likeness_rejected", message: "This model's safety check refused this request.", hint: "Try a different model, or edit the inputs." } });
  const open = async () => { await mount(); await click("Board"); await press(view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith("Shot 2:"))!); await click("Review"); };
  const offers = () => says().findAllByType("button").map(text);
  refuse("no1", 1); await open();
  expect(text(says())).toContain("Kling 4.5 turned this shot down."); expect(offers()).toEqual(["Change the prompt", "Try again", "Another model"]);
  await click("Change the prompt"); expect(view.root.findByProps({ id: "shot-prompt" })).toBeTruthy();
  await act(async () => view.unmount());

  refuse("no2", 2); await open();
  expect(text(says())).toContain("Kling 4.5 has turned this shot down 2 times."); expect(offers()).toEqual(["Change the prompt", "Try again", "Another model"]);
  await click("Try again"); expect(text(view.root)).toContain("Generate a new take for shot 2"); await click("Cancel"); await click("Review");
  await click("Another model"); expect(view.root.findAll(node => node.props["data-shot-model"] !== undefined).length).toBeGreaterThan(0);
  await act(async () => view.unmount());

  // Several with no clip at all are said once, over the board, with one way on for all of them.
  refuse("no3", 3, "shot-3"); for (const n of [2, 3]) Object.assign(data.shots[n - 1]!, { latestGenerationId: null });
  data.jobs = data.jobs.filter(job => (job as { kind: string }).kind === "video" && ((job as { payload: { shotId: string } }).payload.shotId === "shot-1" || (job as { status: string }).status === "failed")) as never;
  await mount(); await click("Board");
  expect(text(view.root)).toContain("Kling 4.5 turned down shots 2 and 3"); const over = () => view.root.findAll(node => node.props["data-shots-refused"] !== undefined && typeof node.type === "string")[0]!;
  expect(over().findAllByType("button").map(text)).toEqual(["Change the prompt", "Try again", "Another model"]);
  await click("Try again"); expect(text(view.root)).toContain("Generate 2 draft videos"); expect(posts.at(-1)?.body.action).not.toBe("render"); await click("Cancel");
  await press(over().findAllByType("button")[2]!); expect(text(view.root)).toContain("Quality and models");
});

it("does not take a cut for the film once a shot was added to it", async () => {
  const { add, clip } = finishedFilm();
  data.shots = [...data.shots, { ...data.shots[0]!, id: "shot-4", index: 3, title: "Shot 4", prompt: "A gull", startImageAssetId: "start-4", latestGenerationId: null }] as never;
  await mount(); await click("Board"); expect(film()).toEqual([]); expect(dock()).toContain("Draft clips");
  await primary(); expect(text(view.root)).toContain("Makes shot 4, which has no clip yet."); await click("Cancel");
  await act(async () => view.unmount());
  add(clip("d4", "shot-4", "draft")); Object.assign(data.shots[3]!, { latestGenerationId: "gen-d4" });
  await mount(); await click("Board"); expect(dock()).toContain("Join the cut");
});

it("Let it rip makes the picked shots again, whatever the film is ready for next", async () => {
  finishedFilm(); await mount(); await click("Board");
  await press(boardShot(1)); await act(async () => { boardShot(2).props.onClick({ shiftKey: true }); });
  expect(film()).toEqual([]); expect(dock()).toContain("Draft clips");
  await primary(); expect(text(view.root)).toContain("Makes shots 1 and 2 only."); expect(text(view.root)).toContain("Finished shots in this scope will get new takes.");
  await click("Let it rip"); expect(posts[0]!.body).toMatchObject({ action: "render", scope: { kind: "shots", shotIds: ["shot-1", "shot-2"] }, confirmRerender: true });
});

it("holds HD back while a shot uses a clip improved as a draft, and says how to have both", async () => {
  const { add, clip, cut, use } = finishedFilm();
  add(clip("i2", "shot-2", "draft", { improvedFrom: { jobId: "d2", change: "a calmer sea" } })); use(2, "i2"); add(cut("again", ["h1", "i2", "h3"], "draft"));
  await mount(); await click("Board"); expect(dock()).toContain("Make it HD");
  expect(waits()).toBe("Shot 2 uses a clip with no draft to make HD from. Choose its earlier version in Clip versions, make the film HD, then improve that clip.");
  expect(view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!.props.disabled).toBe(true);
});
