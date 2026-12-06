import { describe, expect, it, vi } from "vitest";

const read = {
  project: { id: "p" }, projects: [], shots: [], routing: { routes: [], problems: [{ shotId: "s1", shot: 1, message: "No model can make this.", fix: "Pick one." }], lines: [] },
  recipes: [], sound: { talking: "voice" }, jobs: [{ id: "j1", kind: "video", status: "succeeded", payload: {}, progress: null, result: null, error: null, cancelRequested: false, createdAt: "t", runAfter: "t", checkpoint: { secret: 1 }, approved: true }],
  modelRoles: {}, caps: {}, sequenceMs: null, canPlan: true, canImage: true, canRender: true, canHd: true, canScore: true, budget: {}, spent: { microUsd: 1 }, lastAssetId: {}, film: { gate: false },
};
vi.mock("@/composition", () => ({
  httpError: () => ({ message: "failed", hint: "", status: 500 }),
  readPlanner: async () => read,
  runPlannerAction: async () => ({}),
}));
import { GET } from "./route";

describe("the planner read reaches the page whole", () => {
  it("every key the read returns is in the response; a job carries only what the page shows", async () => {
    const body = await (await GET(new Request("http://localhost/api/planner?project=p"))).json() as Record<string, unknown>;
    for (const key of Object.keys(read)) expect(body, key).toHaveProperty(key);
    expect(body.spent).toEqual({ microUsd: 1 });
    expect((body.routing as { problems: unknown[] }).problems).toHaveLength(1);
    expect((body.jobs as Array<Record<string, unknown>>)[0]).not.toHaveProperty("checkpoint");
    expect((body.jobs as Array<Record<string, unknown>>)[0]).toMatchObject({ id: "j1", approved: true, qa: null });
  });
});
