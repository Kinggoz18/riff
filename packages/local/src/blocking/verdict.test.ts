import { describe, expect, it } from "vitest";
import { recordTakeVerdict } from "../qa/verdict.js";

const run = async (payload: Record<string, unknown>) => {
  const rows: Array<{ specHash: string; model: string }> = [];
  await recordTakeVerdict({
    repository: { recordVerdict: async (r: { specHash: string; model: string }) => { rows.push(r); } } as never,
    queue: { get: async () => ({ id: "job_1", ownerId: "local", kind: "video", payload, result: null }), list: async () => ({ items: [] }) } as never,
    qa: { latestForGeneration: () => null } as never,
    ownerId: "local", jobId: "job_1", verdict: "kept", promptHash: (t) => `h${t.length}`,
  });
  return rows[0]!;
};

describe("verdicts for blocked takes", () => {
  it("record the scene and renderer beside the model, so blocked and plain shots stay apart", async () => {
    const plain = await run({ specHash: "abc", model: "minimax/h3-max/3d-to-video", prompt: "x" });
    const blocked = await run({ specHash: "abc", model: "minimax/h3-max/3d-to-video", prompt: "x", layout: { specHash: "scene1", rendererVersion: 1 } });
    expect(plain.specHash).toBe("abc");
    expect(blocked.specHash).toBe("abc|layout:scene1:r1");
    expect(blocked.model).toBe("minimax/h3-max/3d-to-video");
  });
});
