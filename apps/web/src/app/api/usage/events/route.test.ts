import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn(), subscribe: vi.fn() }));
vi.mock("@/composition", () => ({ readUsageTotal: mocks.read, subscribeUsageEvents: mocks.subscribe }));
import { GET } from "./route";

const total = { microUsd: 123, estimated: true, running: false };
let notify: () => void;
let stop: ReturnType<typeof vi.fn<() => void>>;
let abort: AbortController;
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
beforeEach(() => {
  vi.useFakeTimers();
  stop = vi.fn(); abort = new AbortController();
  mocks.read.mockReset().mockResolvedValue(total);
  mocks.subscribe.mockReset().mockImplementation(async (fn: () => void) => { notify = fn; return stop; });
});
afterEach(async () => { abort.abort(); await flush(); vi.useRealTimers(); });
const open = () => GET(new Request("http://localhost/api/usage/events", { signal: abort.signal }));

it("sends totals and releases the subscription and heartbeat on request abort", async () => {
  const response = await open();
  const reader = response.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain(JSON.stringify(total));
  expect(vi.getTimerCount()).toBe(1);
  abort.abort();
  expect(await reader.read()).toEqual({ done: true, value: undefined });
  notify(); await flush();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases a subscription that finishes opening after disconnect", async () => {
  let resolve!: (stop: () => void) => void;
  mocks.subscribe.mockImplementation(() => new Promise<() => void>(done => { resolve = done; }));
  const response = await open();
  abort.abort();
  resolve(stop); await flush();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(await response.body!.getReader().read()).toEqual({ done: true, value: undefined });
  expect(vi.getTimerCount()).toBe(0);
});

it("does not enqueue a total or error after disconnect during a read", async () => {
  let reject!: (error: Error) => void;
  mocks.read.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  const response = await open(); await flush();
  abort.abort(); reject(new Error("read failed")); await flush();
  expect(await response.body!.getReader().read()).toEqual({ done: true, value: undefined });
  expect(stop).toHaveBeenCalledTimes(1);
});

it("cleans up when the reader cancels and ignores an already aborted request", async () => {
  const response = await open(); await flush();
  await response.body!.cancel(); abort.abort();
  expect(stop).toHaveBeenCalledTimes(1);
  await open();
  expect(mocks.subscribe).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("coalesces notifications during an in-flight read", async () => {
  let resolve!: (value: typeof total) => void;
  mocks.read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const response = await open(); await flush();
  const reader = response.body!.getReader();
  const first = reader.read();
  for (let i = 0; i < 100; i++) notify();
  expect(mocks.read).toHaveBeenCalledTimes(1);
  resolve(total); await first; await flush();
  expect(mocks.read).toHaveBeenCalledTimes(2);
  await reader.cancel();
});

it("closes a stalled reader instead of retaining an unbounded queue", async () => {
  const response = await open(); await flush();
  notify(); await flush();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  const reader = response.body!.getReader();
  await reader.read();
  expect((await reader.read()).done).toBe(true);
});
