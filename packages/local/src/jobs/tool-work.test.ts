import { describe, expect, it } from "vitest";
import { MemoryJobQueue } from "@riff/core/testing";
import { withToolWork } from "./tool-work.js";

describe("planner work", () => {
  const own = { ownerId: "u1", groupId: "g1", maxAttempts: 1 };

  it("refuses a second start while a job in that short is working, but not in another short", async () => {
    const queue = new MemoryJobQueue();
    await queue.enqueue({ ...own, kind: "video", payload: { projectId: "p1", shotId: "s1" }, idempotencyKey: "a" });
    await expect(withToolWork(queue, "u1", "planner", async () => "ran", "p1")).rejects.toThrow(/already has a job working/);
    await expect(withToolWork(queue, "u1", "planner", async () => "ran", "p2")).resolves.toBe("ran");
  });

  it("runs once nothing is queued or running", async () => {
    const queue = new MemoryJobQueue();
    await expect(withToolWork(queue, "u1", "planner", async () => "ran", "p1")).resolves.toBe("ran");
  });
});
