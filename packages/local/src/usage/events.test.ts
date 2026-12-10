import { describe, expect, it, vi } from "vitest";

describe("usage events", () => {
  it("reach a listener subscribed through another copy of the module", async () => {
    // The worker and the pages can load their own copies of this module in one process; a cost the worker settles must
    // still reach the page's usage stream.
    const pages = await import("./events.js");
    vi.resetModules();
    const worker = await import("./events.js");
    expect(worker).not.toBe(pages);
    let heard = 0;
    const stop = pages.subscribeSpent(() => { heard += 1; });
    worker.notifySpent();
    expect(heard).toBe(1);
    stop();
    worker.notifySpent();
    expect(heard).toBe(1);
  });
});
