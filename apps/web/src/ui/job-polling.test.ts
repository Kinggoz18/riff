import { afterEach, describe, expect, it, vi } from "vitest";
import { madeAgain, NEXT_STEP_MS, newsDue, watchJobs } from "./job-polling";

afterEach(() => vi.useRealTimers());
describe("job polling controller", () => {
  it("does not fetch while hidden and stops after the first visible terminal read", async () => {
    vi.useFakeTimers(); let visible = false;
    const fetch = vi.fn().mockResolvedValue([{ status: "succeeded" }]);
    const stop = watchJobs({ initial: [{ status: "running" }], read: fetch, visible: () => visible });
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).not.toHaveBeenCalled();
    visible = true;
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).toHaveBeenCalledTimes(1); stop();
  });
  it("does not overlap reads or restart after an in-flight read is disposed", async () => {
    vi.useFakeTimers(); let finish!: (jobs: { status: string }[]) => void;
    const fetch = vi.fn(() => new Promise<{ status: string }[]>(resolve => { finish = resolve; }));
    const stop = watchJobs({ initial: [{ status: "running" }], read: fetch });
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).toHaveBeenCalledTimes(1);
    stop(); finish([{ status: "running" }]);
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("goes on looking for the next step after the last job ends, and then stops", () => {
    const seen = { at: 0 }, done = [{ status: "succeeded" }];
    // A film opened with nothing at work is not watched.
    expect(newsDue(seen, done, true, 1_000)).toBe(false);
    expect(newsDue(seen, [{ status: "running" }], true, 10_000)).toBe(true);
    // The HD clip has ended and the join is not queued yet: the look that lands in between is not the last one.
    expect(newsDue(seen, done, true, 10_600)).toBe(true);
    expect(newsDue(seen, [...done, { status: "running" }], true, 12_600)).toBe(true);
    expect(newsDue(seen, done, true, 12_600 + NEXT_STEP_MS - 1)).toBe(true);
    expect(newsDue(seen, done, true, 12_600 + NEXT_STEP_MS)).toBe(false);
    // Where one job leads to no other, the first outcome is the end.
    expect(newsDue({ at: 10_000 }, done, false, 10_600)).toBe(false);
  });
  it("shows a faulty picture's remake that is queued just after the picture ends", async () => {
    vi.useFakeTimers();
    const faulty = { status: "succeeded", payload: {}, result: { check: { faults: [{ id: "text" }] } } }, remake = { status: "running", payload: { replaces: "ast_1" } };
    expect([faulty, remake, { ...faulty, payload: { replaces: "ast_1" } }, { status: "succeeded", payload: {}, result: { check: { faults: [] } } }].map(madeAgain)).toEqual([true, false, false, false]);
    const reads = [[faulty], [faulty, remake], [faulty, { ...remake, status: "succeeded", result: { check: { faults: [{ id: "text" }] } } }]];
    const read = vi.fn(async () => reads[Math.min(read.mock.calls.length, reads.length) - 1]!);
    const stop = watchJobs({ initial: [{ status: "running" }], read, next: { seen: { at: 0 }, leadsOn: jobs => jobs.some(madeAgain) } });
    await vi.advanceTimersByTimeAsync(3_100); expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000); const looks = read.mock.calls.length; expect(looks).toBeLessThan(14);
    await vi.advanceTimersByTimeAsync(60_000); expect(read).toHaveBeenCalledTimes(looks); stop();
  });
  it("ends after a failed read", async () => {
    vi.useFakeTimers(); const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    const stop = watchJobs({ initial: [{ status: "running" }], read: fetch });
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).toHaveBeenCalledTimes(1); stop();
  });
});
