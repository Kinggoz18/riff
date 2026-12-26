import { createElement, StrictMode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ASK_AGAIN_MS, estimateParams, reviewEstimateNow, sameQuote, useEstimate, type EstimateQuery } from "./use-estimate";
import type { Estimate } from "@riff/core";
let latest: Estimate | null = null;
let view: ReactTestRenderer | undefined;
function Probe({ query }: { query: EstimateQuery }) { latest = useEstimate(query); return null; }
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); latest = null; });
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

it("quotes the project cast and invalidates the quote when project memory changes", async () => {
  const fetcher = vi.fn(async (_url: string) => Response.json({ oneTake: 100000, upTo: 100000, lines: [] }));
  vi.stubGlobal("fetch", fetcher);
  const query = { kind: "video", projectId: "project-quote", projectRevision: 3, castIds: ["mara"], photoreal: true };
  await act(async () => { view = create(createElement(Probe, { query })); });
  const first = new URL(String(fetcher.mock.calls[0]?.[0]), "http://localhost");
  expect(Object.fromEntries(first.searchParams)).toMatchObject({ projectId: "project-quote", projectRevision: "3", castIds: "mara", photoreal: "1" });
  expect(first.searchParams.has("prompt")).toBe(false);
  await act(async () => { view!.update(createElement(Probe, { query: { ...query, projectRevision: 4 } })); });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("waits for the matching media review instead of showing the previous cost", async () => {
  const pending: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => pending.push(resolve))));
  await act(async () => { view = create(createElement(Probe, { query: { kind: "video", startImageAssetId: "first-review" } })); });
  expect(latest).toBeNull();
  await act(async () => { pending[0]!(Response.json({ oneTake: 800000, upTo: 800000, lines: [] })); });
  expect(latest?.oneTake).toBe(800000);
  await act(async () => { view!.update(createElement(Probe, { query: { kind: "video", startImageAssetId: "second-review" } })); });
  expect(latest).toBeNull();
  await act(async () => { pending[1]!(Response.json({ oneTake: 1600000, upTo: 1600000, lines: [], review: { durationSec: 8 } })); });
  expect(latest?.oneTake).toBe(1600000);
});

it("shows a failed review without leaving an unhandled request", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
  await act(async () => { view = create(createElement(Probe, { query: { kind: "video", startImageAssetId: "failed-review" } })); });
  expect(latest?.reviewError).toBe("Inputs and cost could not be checked. Reload the page.");
});

it.each([
  ["the server was restarting", () => new Response("Bad gateway", { status: 502 })],
  ["the model's rates were not read yet", () => Response.json({ oneTake: null, upTo: null, lines: [{ label: "Clips", microUsd: null }] })],
])("asks again for a price that was missing because %s, and stops after a few tries", async (why, missing) => {
  vi.useFakeTimers();
  try {
    let up = false;
    const fetcher = vi.fn(async () => (up ? Response.json({ oneTake: 4930000, upTo: 4930000, lines: [] }) : missing()));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => { view = create(createElement(Probe, { query: { kind: "video", startImageAssetId: why } })); });
    expect(latest?.oneTake).toBeNull();
    up = true; await act(async () => { await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0]); });
    expect(latest?.oneTake).toBe(4930000); expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); }); expect(fetcher).toHaveBeenCalledTimes(2);
    up = false; await act(async () => { view!.update(createElement(Probe, { query: { kind: "video", startImageAssetId: `${why}, for good` } })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); }); expect(fetcher).toHaveBeenCalledTimes(2 + 1 + ASK_AGAIN_MS.length);
  } finally { vi.useRealTimers(); }
});

it("times out a stuck estimate instead of leaving Checking on screen", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
  try {
    await act(async () => { view = create(createElement(Probe, { query: { kind: "video", startImageAssetId: "stuck-review" } })); });
    expect(latest).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(latest?.reviewError).toBe("Inputs and cost could not be checked. Reload the page.");
  } finally { vi.useRealTimers(); }
});

it("quotes the selected native format and drops the old quote when size changes", async () => {
  const pending: Array<(response: Response) => void> = [];
  const fetcher = vi.fn((_url: string) => new Promise<Response>(resolve => pending.push(resolve)));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { view = create(createElement(Probe, { query: { kind: "video", durationSec: 6, aspectRatio: "9:16", resolution: "720p" } })); });
  const first = new URL(fetcher.mock.calls[0]![0], "http://localhost");
  expect(Object.fromEntries(first.searchParams)).toMatchObject({ durationSec: "6", aspectRatio: "9:16", resolution: "720p" });
  await act(async () => { pending[0]!(Response.json({ oneTake: 600000, upTo: 600000, lines: [] })); });
  expect(latest?.oneTake).toBe(600000);
  await act(async () => { view!.update(createElement(Probe, { query: { kind: "video", durationSec: 6, aspectRatio: "1:1", resolution: "1080p" } })); });
  expect(latest).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
  const second = new URL(fetcher.mock.calls[1]![0], "http://localhost");
  expect(Object.fromEntries(second.searchParams)).toMatchObject({ aspectRatio: "1:1", resolution: "1080p" });
  await act(async () => { pending[1]!(Response.json({ oneTake: 1200000, upTo: 1200000, lines: [] })); });
  expect(latest?.oneTake).toBe(1200000);
});

it("a strict-mode remount with the same inputs still gets a price", async () => {
  const pending: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => pending.push(resolve))));
  await act(async () => { view = create(createElement(StrictMode, null, createElement(Probe, { query: { kind: "video", durationSec: 5, aspectRatio: "4:3" } }))); });
  await act(async () => { pending.at(-1)!(Response.json({ oneTake: 500000, upTo: 500000, lines: [] })); });
  expect(latest?.oneTake).toBe(500000);
});

it("asks for each generative edit's own price, not the price of an area fix", async () => {
  const pending: Array<(response: Response) => void> = [];
  const fetcher = vi.fn((_url: string) => new Promise<Response>(resolve => pending.push(resolve)));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { view = create(createElement(Probe, { query: { kind: "edit", op: "extend", durationSec: 5 } })); });
  expect(new URL(fetcher.mock.calls[0]![0], "http://localhost").searchParams.get("op")).toBe("extend");
  await act(async () => { pending[0]!(Response.json({ oneTake: 1_120_000, upTo: 1_120_000, lines: [] })); });
  expect(latest?.oneTake).toBe(1_120_000);
  // Sound effects on the same five seconds is its own quote: the extend's price is never shown for it.
  await act(async () => { view!.update(createElement(Probe, { query: { kind: "edit", op: "sfx", durationSec: 5 } })); });
  expect(latest).toBeNull();
  expect(new URL(fetcher.mock.calls[1]![0], "http://localhost").searchParams.get("op")).toBe("sfx");
  await act(async () => { pending[1]!(Response.json({ oneTake: 75_000, upTo: 75_000, lines: [] })); });
  expect(latest?.oneTake).toBe(75_000);
});

it("sends every field it is given: a voice's characters and a Planner draft's extra takes are priced", async () => {
  const fetcher = vi.fn(async (_url: string) => Response.json({ oneTake: 1, upTo: 1, lines: [] }));
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { view = create(createElement(Probe, { query: { kind: "edit", op: "speech", count: 2, characters: 340 } })); });
  expect(new URL(fetcher.mock.calls[0]![0], "http://localhost").searchParams.get("characters")).toBe("340");
  await act(async () => { view!.update(createElement(Probe, { query: { kind: "video", shotIds: ["a", "b"], takeShotsSec: [4, 6] } })); });
  expect(new URL(fetcher.mock.calls[1]![0], "http://localhost").searchParams.get("takeShotsSec")).toBe("4,6");
  expect(new URLSearchParams(estimateParams({ kind: "video", shotIds: ["a"] })).has("asItIs")).toBe(false); expect(new URLSearchParams(estimateParams({ kind: "video", shotIds: ["a"], asItIs: true })).get("asItIs")).toBe("1");
});

it("the review at Let it rip sends the words in the body, however long; a different model or price is not the same quote", async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ oneTake: 2, upTo: 2, lines: [], reviewKey: "with-words" }));
  vi.stubGlobal("fetch", fetcher);
  // Longer than the 8 KB request line the proxy in front of the online service accepts.
  const words = `Mara waves. ${"A calm, flat product screenshot with exact text. ".repeat(400)}`;
  const reviewed = await reviewEstimateNow({ kind: "video", projectId: "project-press", prompt: words });
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe("/api/usage/estimate");
  expect(init?.method).toBe("POST");
  const body = new URLSearchParams(String(init?.body));
  expect(body.get("prompt")).toBe(words);
  expect(body.get("projectId")).toBe("project-press");
  expect(sameQuote({ oneTake: 2, upTo: 2, lines: [], reviewKey: "with-words" }, reviewed)).toBe(true);
  expect(sameQuote({ oneTake: 2, upTo: 2, lines: [], reviewKey: "settings" }, reviewed)).toBe(false);
  expect(sameQuote({ oneTake: 1, upTo: 1, lines: [] }, { oneTake: 1, upTo: 1, lines: [] })).toBe(true);
  expect(sameQuote({ oneTake: 1, upTo: 1, lines: [] }, { oneTake: 3, upTo: 3, lines: [] })).toBe(false);
  expect(sameQuote(null, reviewed)).toBe(false);
});

it("an error page that is not Riff's own says Riff could not be reached, not that settings failed", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>520: Web server is returning an unknown error</html>", { status: 520, headers: { "Content-Type": "text/html" } })));
  const reviewed = await reviewEstimateNow({ kind: "image", projectId: "project-press", prompt: "Five screens." });
  expect(reviewed.reviewError).toBe("Riff could not be reached. Reload the page.");
});

it("a quote with long lists and no words goes in the body too; a short one stays a GET", async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ oneTake: 1, upTo: 1, lines: [] }));
  vi.stubGlobal("fetch", fetcher);
  const shotIds = Array.from({ length: 50 }, (_, at) => `shot_01MA7BFW45XHZMT7W2QV59BB${String(at).padStart(2, "0")}`);
  const castIds = Array.from({ length: 50 }, (_, at) => `cast_01MA7BFW45XHZMT7W2QV59BB${String(at).padStart(2, "0")}`);
  await reviewEstimateNow({ kind: "plan", shotIds, castIds, durationsSec: shotIds.map(() => 4) });
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe("/api/usage/estimate");
  expect(init?.method).toBe("POST");
  expect(new URLSearchParams(String(init?.body)).get("shotIds")?.split(",")).toHaveLength(50);
  await reviewEstimateNow({ kind: "video", durationSec: 6 });
  expect(String(fetcher.mock.calls[1]![0])).toMatch(/^\/api\/usage\/estimate\?/);
  expect(fetcher.mock.calls[1]![1]?.method).toBeUndefined();
});
