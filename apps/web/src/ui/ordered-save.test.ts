import { afterEach, expect, it, vi } from "vitest";
import { OrderedSave } from "./ordered-save";
afterEach(() => vi.useRealTimers());

it("serializes writes, coalesces each entity and flushes edits made during a save", async () => {
  const calls: Array<{ key: string; patch: object; ack: () => void }> = [];
  const queue = new OrderedSave<{ inMs?: number; outMs?: number }>((key, patch) => new Promise<void>(ack => calls.push({ key, patch, ack })));
  queue.enqueue("a", { inMs: 100 });
  const barrier = queue.flush();
  queue.enqueue("a", { inMs: 300 });
  queue.enqueue("a", { inMs: 500, outMs: 3000 });
  queue.enqueue("b", { inMs: 200 });
  expect(calls).toHaveLength(1);
  expect(queue.overlay("a")).toEqual({ inMs: 500, outMs: 3000 });
  calls[0]!.ack(); await Promise.resolve();
  expect(calls[1]!.patch).toEqual({ inMs: 500, outMs: 3000 });
  calls[1]!.ack(); await Promise.resolve();
  expect(calls[2]!.key).toBe("b");
  calls[2]!.ack();
  expect(await barrier).toBe(true);
  expect(queue.acknowledged).toBe(4);
  expect(queue.snapshot()).toBe("saved");
  expect(queue.dirty).toBe(false);
});

it("keeps failed edits and newer fields; only explicit retry can cross a failed barrier", async () => {
  let reject!: (error: Error) => void;
  let fail = true;
  const write = vi.fn((_key, _patch) => fail ? new Promise<void>((_resolve, no) => { reject = no; }) : Promise.resolve());
  const queue = new OrderedSave<{ prompt?: string; camera?: string }>(write);
  queue.enqueue("project/shot", { prompt: "First" });
  const flush = queue.flush();
  queue.enqueue("project/shot", { prompt: "Final", camera: "static" });
  reject(new Error("Disk unavailable"));
  expect(await flush).toBe(false);
  expect(queue.snapshot()).toBe("failed");
  expect(queue.overlay("project/shot")).toEqual({ prompt: "Final", camera: "static" });
  expect(await queue.flush()).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  fail = false;
  expect(await queue.flush(true)).toBe(true);
  expect(write.mock.calls[1]).toEqual(["project/shot", { prompt: "Final", camera: "static" }, 2]);
});

it("debounces a drag burst and never automatically retries a failure", async () => {
  vi.useFakeTimers();
  const write = vi.fn(async () => { throw new Error("Offline"); });
  const queue = new OrderedSave<{ inMs: number }>(write);
  for (let n = 0; n < 100; n++) queue.enqueue("clip", { inMs: n });
  await vi.advanceTimersByTimeAsync(200);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0]).toEqual(["clip", { inMs: 99 }, 100]);
  queue.enqueue("clip", { inMs: 120 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(write).toHaveBeenCalledTimes(1);
  expect(queue.dirty).toBe(true);
  queue.dispose();
});


it("discards only pending local intent after failure without submitting another write", async () => {
  const write = vi.fn(async () => { throw new Error("The clip was removed"); });
  const queue = new OrderedSave<{ inMs: number }>(write);
  queue.enqueue("clip", { inMs: 200 });
  expect(await queue.flush()).toBe(false);
  expect(queue.discard()).toBe(true);
  expect(queue.dirty).toBe(false); expect(queue.overlay("clip")).toEqual({});
  expect(await queue.flush()).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});
