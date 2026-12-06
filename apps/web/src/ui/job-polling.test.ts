import { afterEach, describe, expect, it, vi } from "vitest";
import { watchJobs } from "./job-polling";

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
  it("ends after a failed read", async () => {
    vi.useFakeTimers(); const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    const stop = watchJobs({ initial: [{ status: "running" }], read: fetch });
    await vi.advanceTimersByTimeAsync(10_000); expect(fetch).toHaveBeenCalledTimes(1); stop();
  });
});
