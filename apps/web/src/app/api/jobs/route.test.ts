import { describe, expect, it, vi } from "vitest";

vi.mock("@/composition", () => ({
  httpError: () => ({ message: "failed", hint: "", status: 500 }),
  readFaceRecovery: async () => ({}),
  enqueueGenerate: async () => ({}),
  enqueueStylePackPreviews: async () => ({}),
  listGenerateJobs: async () => ({ items: [], nextCursor: null, spent: { microUsd: 420_000, estimated: true } }),
}));
import { GET } from "./route";

describe("Create's take list", () => {
  it("carries what the listed takes have cost, for the spend line", async () => {
    const body = await (await GET(new Request("http://localhost/api/jobs?groupId=group_A&limit=20"))).json() as { spent?: unknown };
    expect(body.spent).toEqual({ microUsd: 420_000, estimated: true });
  });
});
