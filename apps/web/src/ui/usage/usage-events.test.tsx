import { StrictMode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UsageEventsProvider, useLedgerChange, useUsageTotal, type UsageTotal } from "./usage-events";

class Events {
  static all: Events[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  named = new Map<string, () => void>();
  addEventListener(name: string, fn: () => void) { this.named.set(name, fn); }
  constructor(public url: string) { Events.all.push(this); }
  send(total: UsageTotal) { this.onmessage?.({ data: JSON.stringify(total) }); }
}
let view: ReactTestRenderer | undefined;
const total = { microUsd: 123, estimated: true, running: false };
function Consumer() { const data = useUsageTotal(); return <span>{JSON.stringify(data)}</span>; }
function tree(key: number) {
  return <StrictMode><UsageEventsProvider><div key={key}><Consumer /><Consumer /><Consumer /></div></UsageEventsProvider></StrictMode>;
}
beforeEach(() => {
  vi.useFakeTimers(); Events.all = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("EventSource", Events);
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(total)));
});
afterEach(async () => {
  if (view) await act(async () => view!.unmount());
  view = undefined; vi.unstubAllGlobals(); vi.useRealTimers();
});
it("shares one active stream through Strict Mode and repeated shell remounts", async () => {
  await act(async () => { view = create(tree(0)); });
  expect(Events.all.filter(event => !event.close.mock.calls.length)).toHaveLength(1);
  const count = Events.all.length;
  await act(async () => { Events.all.at(-1)!.send(total); });
  for (let i = 1; i <= 30; i++) await act(async () => { view!.update(tree(i)); });
  expect(Events.all).toHaveLength(count);
  expect(view!.root.findAllByType("span").map(span => span.children.join(""))).toEqual(Array(3).fill(JSON.stringify(total)));
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => view!.unmount()); view = undefined;
  expect(Events.all.every(event => event.close.mock.calls.length === 1)).toBe(true);
  expect(document.removeEventListener).toHaveBeenCalledTimes(Events.all.length);
});
it("polls running work once for all consumers and stops when a terminal event arrives", async () => {
  await act(async () => { view = create(tree(0)); });
  vi.mocked(fetch).mockResolvedValue(Response.json({ ...total, running: true }));
  await act(async () => { Events.all.at(-1)!.send({ ...total, running: true }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { Events.all.at(-1)!.send(total); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("ignores a stale poll after a newer event and aborts in-flight reads on unmount", async () => {
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockImplementation(() => new Promise(done => { resolve = done; }));
  await act(async () => { view = create(tree(0)); });
  await act(async () => { Events.all.at(-1)!.send({ ...total, running: true }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const signal = vi.mocked(fetch).mock.calls[0]![1]!.signal!;
  await act(async () => { Events.all.at(-1)!.send(total); resolve(Response.json({ ...total, running: true })); });
  expect(view!.root.findAllByType("span")[0]!.children.join("")).toBe(JSON.stringify(total));
  await act(async () => view!.unmount()); view = undefined;
  expect(signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
it("keeps one poll after a newer running event and a slow or failed read", async () => {
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await act(async () => { view = create(tree(0)); });
  await act(async () => { Events.all.at(-1)!.send({ ...total, running: true }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => { Events.all.at(-1)!.send({ ...total, microUsd: 456, running: true }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { resolve(Response.json(total)); });
  expect(view!.root.findAllByType("span")[0]!.children.join("")).toContain('"microUsd":456');
  vi.mocked(fetch).mockRejectedValueOnce(new Error("disconnected"));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(fetch).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(fetch).toHaveBeenCalledTimes(3);
});
it("keeps the last total and retries after a usage-error event", async () => {
  await act(async () => { view = create(tree(0)); });
  await act(async () => { Events.all.at(-1)!.send(total); });
  await act(async () => { Events.all.at(-1)!.named.get("usage-error")!(); });
  expect(view!.root.findAllByType("span").map(span => span.children.join(""))[0]).toBe(JSON.stringify(total));
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(fetch).toHaveBeenCalledTimes(1);
});

// A screen with its own "spent so far" (Create, Planner, Recast, History, the Activity tray) reads it again on each change.
function Screen({ read }: { read: () => unknown }) { useLedgerChange(read); return null; }
function screens(read: () => unknown, later?: () => unknown) {
  return <StrictMode><UsageEventsProvider><Screen read={read} />{later ? <Screen read={later} /> : null}</UsageEventsProvider></StrictMode>;
}
it("reads a screen's spent again after each ledger change, not for the total the stream opened with", async () => {
  const read = vi.fn();
  await act(async () => { view = create(screens(read)); });
  await act(async () => { Events.all.at(-1)!.send(total); });
  expect(read).not.toHaveBeenCalled();
  // A cost settles: the estimate becomes the actual amount.
  await act(async () => { Events.all.at(-1)!.send({ ...total, estimated: false }); });
  expect(read).toHaveBeenCalledTimes(1);
  // A change that leaves the total as it was (an estimate that settles at the same amount) is still a change.
  await act(async () => { Events.all.at(-1)!.send({ ...total, estimated: false }); });
  expect(read).toHaveBeenCalledTimes(2);
});
it("reads once more after a read that changes arrived during, and only changes after a screen opened", async () => {
  let finish!: () => void;
  const read = vi.fn(() => new Promise<void>(done => { finish = done; }));
  await act(async () => { view = create(screens(read)); });
  await act(async () => { Events.all.at(-1)!.send(total); });
  await act(async () => { Events.all.at(-1)!.send({ ...total, microUsd: 200 }); });
  for (const microUsd of [300, 400, 500]) await act(async () => { Events.all.at(-1)!.send({ ...total, microUsd }); });
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => { finish(); });
  expect(read).toHaveBeenCalledTimes(2);
  const later = vi.fn();
  await act(async () => { view!.update(screens(read, later)); });
  expect(later).not.toHaveBeenCalled();
  await act(async () => { Events.all.at(-1)!.send({ ...total, microUsd: 600 }); });
  expect(later).toHaveBeenCalledTimes(1);
});
it("does nothing without the usage stream", async () => {
  const read = vi.fn();
  await act(async () => { view = create(<StrictMode><Screen read={read} /></StrictMode>); });
  await act(async () => { view!.update(<StrictMode><Screen read={read} /></StrictMode>); });
  expect(read).not.toHaveBeenCalled();
});
