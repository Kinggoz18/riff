import { describe, expect, it } from "vitest";
import { actionBeats, pacingIssue } from "./pacing";

const fight = "In a garage, one stumbles backward, trips over a concrete pillar, and crashes to the ground with a heavy thud. The victor and defeated man lies motionless. Wide shot, camera slowly pushes in. 'You shouldn't have done that.'";

describe("pacing", () => {
  it("counts actions, not camera notes or speech", () => {
    expect(actionBeats(fight)).toBeGreaterThanOrEqual(4);
    expect(actionBeats("Wide shot, camera slowly pushes in. 'You should not have done that.'")).toBe(0);
  });
  it("warns when too much happens in 4 s and offers the next fitting length", () => {
    const issue = pacingIssue(fight, 4, [4, 6, 8]);
    expect(issue).not.toBeNull();
    expect(issue!.suggestedSec).toBeGreaterThan(4);
  });
  it("stays quiet when it fits or the prompt is short", () => {
    expect(pacingIssue(fight, 12, [4, 8, 12])).toBeNull();
    expect(pacingIssue("A dog runs across a field", 4, [4, 8])).toBeNull();
  });
  it("still warns without listed lengths, with no suggestion", () => {
    expect(pacingIssue(fight, 4, null)?.suggestedSec).toBeNull();
  });
});
