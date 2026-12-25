import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The Planner in the online service: a guest may look around, people pay from a balance, and the service holds the keys. */
vi.mock("@/brand", async () => {
  const { ONLINE, recordPriceUnit } = await import("@riff/core");
  recordPriceUnit(ONLINE);
  return { deployment: ONLINE, brand: { name: "Riff" }, capabilities: {} };
});
vi.mock("../dialog", () => ({
  Dialog: ({ children, label }: { children: ReactNode; label: string }) => <div role="dialog" aria-label={label}>{children}</div>,
  Sheet: ({ children, title, footer }: { children: ReactNode; title: string; footer?: ReactNode }) => <div role="dialog" aria-label={title}><h2>{title}</h2>{children}{footer}</div>,
  ConfirmDialog: ({ children, title, action, onConfirm }: { children: ReactNode; title: string; action: string; onConfirm: () => void }) => <div role="dialog" aria-label={title}>{children}<button onClick={onConfirm}>{action}</button></div>,
}));
type MockItem = { label: string; onSelect?: () => void; disabled?: string | false | null } | false | null | undefined;
const mockItems = (groups: Array<{ items: MockItem[] }>) => groups.flatMap(group => group.items).filter((item): item is Exclude<MockItem, false | null | undefined> => Boolean(item)).map(item => <button key={item.label} data-reason={item.disabled || undefined} disabled={Boolean(item.disabled)} onClick={item.onSelect}>{item.label}</button>);
vi.mock("../kit/menu", () => ({
  Menu: ({ label, groups, trigger }: { label: string; groups: Array<{ items: MockItem[] }>; trigger: (props: object) => ReactNode }) => <>{trigger({ ref() {}, onClick() {} })}<div role="menu" aria-label={label}>{mockItems(groups)}</div></>,
  MenuList: ({ label, groups }: { label: string; groups: Array<{ items: MockItem[] }> }) => <div role="menu" aria-label={label}>{mockItems(groups)}</div>,
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => "/planner", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/ui/select", () => ({ Select: (props: object) => createElement("div", { "data-testid": "select", ...props }) }));
const now = vi.hoisted(() => ({
  visitor: false,
  asked: 0,
  balance: 5_000_000 as number | null,
  price: { oneTake: 90_000, upTo: 120_000, lines: [] } as object | null,
  queries: [] as Array<Record<string, unknown>>,
}));
vi.mock("@/ui/use-estimate", () => ({ useEstimate: (query: Record<string, unknown>) => { if (query) now.queries.push(query); return now.price; } }));
vi.mock("@/ui/guest", () => ({ useGuest: () => ({ visitor: now.visitor, ask: () => { now.asked += 1; } }), useGuestGate: () => (action: () => void) => action }));
vi.mock("@/ui/model-access", async (original) => ({ ...(await original<object>()), useBalance: () => now.balance, useFreeGenerations: () => null, useModelLock: () => null, refreshFreeGenerations() {} }));
vi.mock("@/ui/failure-report", () => ({ FailureReport: ({ jobId }: { jobId: string }) => <p data-report={jobId}>Tell us what happened</p> }));
import { AppFrame } from "../kit";
import { PlannerStudio } from "./planner-studio";

type Job = Record<string, unknown> & { id: string; kind: string; status: string };
let view: ReactTestRenderer;
let data: ReturnType<typeof fixture>;
let posts: Array<Record<string, unknown>>;
let reads: string[];

const ready = { canPlan: true, canImage: true, canRender: true, canHd: true, canScore: true };
function fixture() {
  const shots = [1, 2].map(n => ({ id: `shot-${n}`, projectId: "project-a", index: n - 1, title: `Shot ${n}`, prompt: `A boat ${n}`, durationSec: 4, references: [], cut: "hard", startFrom: "image", startImageAssetId: `start-${n}`, latestGenerationId: null as string | null, updatedAt: "2027-01-01T00:00:00.000Z", spec: {} as Record<string, unknown> }));
  return { project: { id: "project-a", title: "A boat", aspectRatio: "16:9", world: { logline: "A boat", story: "", format: null as string | null } }, projects: [], shots, recipes: [], caps: { nativeAudio: false }, ...ready, budget: { perJobCalls: 20, perProjectCalls: 2_000, perJobRetries: 1, perProjectRetries: 200 }, lastAssetId: {}, jobs: [] as Job[] };
}
function text(node: ReactTestInstance): string { return node.children.map(child => typeof child === "string" ? child : text(child)).join(""); }
const page = () => text(view.root);
const buttons = (label: string) => view.root.findAllByType("button").filter(button => text(button) === label);
async function press(button: ReactTestInstance) { expect(button).toBeTruthy(); expect(button.props.disabled).not.toBe(true); await act(async () => { button.props.onClick({}); await vi.advanceTimersByTimeAsync(0); }); }
const click = async (label: string) => press(buttons(label)[0]!);
const primary = async () => press(view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!);
const selectedShot = async () => { await click("Board"); await press(view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith("Shot 1:"))!); };
async function mount() { await act(async () => { view = create(<AppFrame tool="planner" defaults={{ inspector: true }} project={<p>Project</p>}><PlannerStudio initialStep="idea" /></AppFrame>); }); }

beforeEach(() => {
  vi.useFakeTimers(); posts = []; reads = []; data = fixture();
  Object.assign(now, { visitor: false, asked: 0, balance: 5_000_000, price: { oneTake: 90_000, upTo: 120_000, lines: [] }, queries: [] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  vi.stubGlobal("document", { querySelector: () => null, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("window", { innerWidth: 1440, location: { href: "http://localhost/planner", origin: "http://localhost" }, history: { replaceState: vi.fn() }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true }); }
    reads.push(url);
    return Response.json(url.includes("/api/library/audio") ? { items: [] } : data);
  }));
});
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("a guest", () => {
  it("sees an empty plan ready for a brief, with nothing read, and is asked to sign in before anything starts", async () => {
    now.visitor = true;
    await mount();
    expect(reads.filter(url => url.startsWith("/api/planner"))).toEqual([]);
    expect(page()).not.toMatch(/sign in|Sign in|Saved/);
    const primaryButton = view.root.findAllByType("button").find(button => String(button.props.className).includes("plan-dock-primary"))!;
    if (primaryButton.props.disabled !== true) { await press(primaryButton); expect(now.asked).toBe(1); }
    expect(posts).toEqual([]);
  });
});

describe("a guest's brief", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } });
  });
  const box = () => view.root.findAllByType("textarea").find(node => node.props.id === "short")!;
  const write = async (value: string) => act(async () => { box().props.onChange({ target: { value }, currentTarget: { value } }); await vi.advanceTimersByTimeAsync(0); });

  it("is there when they come back signed in, and is not offered twice", async () => {
    data.shots = []; data.project.world.logline = ""; now.visitor = true;
    await mount(); await write("A paper boat crosses a rainy city.");
    // Google leaves the page and comes back to a fresh one, signed in.
    await act(async () => view.unmount()); now.visitor = false; await mount();
    expect(box().props.value).toBe("A paper boat crosses a rainy city.");
    expect([...kept.keys()].filter(key => key.startsWith("riff.planner"))).toEqual([]);
  });

  it("stays in the box when they sign in without leaving, and one they cleared is forgotten", async () => {
    data.shots = []; data.project.world.logline = ""; now.visitor = true;
    await mount(); await write("A paper boat.");
    now.visitor = false;
    await act(async () => { view.update(<AppFrame tool="planner" defaults={{ inspector: true }} project={<p>Project</p>}><PlannerStudio initialStep="idea" /></AppFrame>); await vi.advanceTimersByTimeAsync(0); });
    expect(box().props.value).toBe("A paper boat.");
    expect([...kept.keys()].filter(key => key.startsWith("riff.planner"))).toEqual([]);
    await act(async () => view.unmount()); now.visitor = true;
    await mount(); await write("Another idea."); await write("");
    expect([...kept.keys()].filter(key => key.startsWith("riff.planner"))).toEqual([]);
  });
});

describe("credit", () => {
  it("covers a run or the run does not start, and the line says what it takes and what there is", async () => {
    data.shots = []; now.balance = 5_000;
    await mount(); await primary();
    expect(page()).toContain("This may take up to 12 credits and you have 0.5 credits. Add credit");
    expect(buttons("Let it rip").at(-1)!.props.disabled).toBe(true);
    now.balance = 120_000;
    await click("Cancel"); await primary();
    expect(page()).not.toContain("Add credit");
    await click("Let it rip");
    expect(posts).toHaveLength(1);
  });

  it("is waited for, not guessed: a balance that is not read yet locks nothing", async () => {
    data.shots = []; now.balance = null;
    await mount(); await primary();
    expect(page()).not.toContain("Add credit");
    expect(buttons("Let it rip").at(-1)!.props.disabled).not.toBe(true);
  });

  it("prices a plan as a film's, on the film's own planner", async () => {
    data.shots = [];
    await mount(); await primary();
    expect(now.queries.some(query => query.kind === "plan")).toBe(true);
    expect(now.queries.filter(query => query.kind === "plan").every(query => query.film === true)).toBe(true);
  });

  it("prices the looks a plan takes at the pictures it is given", async () => {
    data.shots = []; data.project.id = "project-with-a-cast";
    const use = (id: string, role: string) => ({ source: { type: "asset", id }, role, strength: 0.7 }), person = (id: string) => ({ id, kind: "person", name: id, references: [use(id, "identity")], description: "", pin: "named" });
    (data.project.world as Record<string, unknown>).memory = { revision: 1, cast: [person("mara"), person("olek")], scene: null, sceneReferences: [use("shop", "scene")], sceneNotes: {}, look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [] };
    await mount(); await primary();
    // One at the two people side by side, and one at the place.
    expect(now.queries.filter(query => query.kind === "plan").at(-1)).toMatchObject({ planReview: true, looks: 2 });
  });
});

describe("what the service leaves out", () => {
  it("has no Blocking in a shot, and no words about it", async () => {
    await mount(); await selectedShot();
    expect(page()).toContain("Fix this shot");
    expect(page()).toContain("Camera, more pictures, length");
    await press(view.root.findAllByType("button").find(button => text(button).startsWith("Fix this shot"))!);
    expect(page()).toContain("Length & join");
    expect(page()).not.toMatch(/blocking|Model drafts it|I'll place it|3D layout/i);
  });

  it("never sends a person to a key they cannot add, when a model cannot run", async () => {
    Object.assign(data, Object.fromEntries(Object.keys(ready).map(key => [key, false])));
    await mount(); await selectedShot();
    const reasons = view.root.findAll(node => typeof node.props["data-reason"] === "string").map(node => String(node.props["data-reason"]));
    expect(reasons.length).toBeGreaterThan(0);
    expect(`${page()} ${reasons.join(" ")}`).not.toMatch(/\bkeys?\b|Fal\b|Replicate/i);
  });
});

describe("work that fails", () => {
  const plan = (status: string, more: object = {}): Job => ({ id: "job-plan", kind: "plan", status, payload: { projectId: "project-a" }, progress: null, result: null, error: null, createdAt: "2027-01-01T00:00:00.000Z", ...more });

  it("says why a plan stopped, on the canvas, with a way to report it", async () => {
    data.shots = []; data.jobs = [plan("running")];
    await mount();
    expect(view.root.findAll(node => node.props["data-job-wait"] !== undefined).length).toBeGreaterThan(0);
    // The Board waits with it, instead of saying there are no shots.
    await click("Board");
    expect(view.root.findAll(node => node.props["data-job-wait"] !== undefined).length).toBeGreaterThan(0);
    expect(page()).not.toContain("No shots yet");
    data.jobs = [plan("failed", { error: { code: "provider_rejected", message: "The plan could not be read.", hint: "Try again." } })];
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(page()).toContain("The plan could not be read.");
    expect(view.root.findAll(node => node.props["data-report"] === "job-plan").length).toBeGreaterThan(0);
    expect(view.root.findAll(node => node.props["data-job-wait"] !== undefined)).toEqual([]);
    expect(page()).toContain("No shots yet");
  });

  it("shows another idea being planned as it does a first plan, and gives the film back when that fails", async () => {
    const waits = () => view.root.findAll(node => node.props["data-job-wait"] !== undefined && typeof node.type === "string").length;
    const plan = (status: string) => ({ id: "plan-new", kind: "plan", status, payload: { projectId: "project-a", short: "A door in the sea", newIdea: {} }, progress: null, result: null, error: status === "failed" ? { message: "The planner did not answer.", hint: "Try again." } : null, createdAt: "2026-01-02T00:00:00.000Z" });
    data.jobs = [plan("running"), ...data.jobs] as never; await mount();
    expect(waits()).toBe(1); await click("Board"); expect(waits()).toBe(1); expect(page()).not.toContain("A boat 1");
    data.jobs[0] = plan("failed") as never; await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(waits()).toBe(0); expect(page()).toContain("A boat 1"); expect(page()).toContain("The planner did not answer. Try again. Your last plan is still here."); expect(page()).toContain("Tell us what happened");
  });
  it("says why a shot's clip failed in its Review, as the other tools do", async () => {
    data.jobs = [{ id: "job-clip", kind: "video", status: "failed", payload: { shotId: "shot-1", quality: "draft" }, progress: null, result: null, error: { code: "provider_rejected", message: "The model refused this picture.", hint: "Change the picture, then reshoot." }, qa: null, createdAt: "2027-01-01T00:00:00.000Z" }];
    await mount(); await selectedShot(); await click("Review");
    expect(page()).toContain("The model refused this picture. Change the picture, then reshoot.");
    expect(view.root.findAll(node => node.props["data-report"] === "job-clip").length).toBeGreaterThan(0);
    // Its neighbour, which did not fail, says nothing of it.
    await click("Board"); await press(view.root.findAllByType("button").find(button => String(button.props["aria-label"]).startsWith("Shot 2:"))!); await click("Review");
    expect(page()).not.toContain("The model refused this picture.");
  });

  it("says nothing of one that had already failed when the page opened", async () => {
    data.shots = []; data.jobs = [plan("failed", { error: { code: "provider_rejected", message: "The plan could not be read.", hint: "Try again." } })];
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(view.root.findAll(node => node.props["data-report"] !== undefined)).toEqual([]);
  });
});
