import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/composition", () => ({ readJobEstimate: mocks.read, httpError: (error: unknown) => ({ status: 400, message: String(error), hint: "" }) }));
import { GET, POST } from "./route";

beforeEach(() => { mocks.read.mockReset().mockResolvedValue({ oneTake: 1, upTo: 1, lines: [] }); });
const asked = async (looks: string | null, post = false) => {
  const body = new URLSearchParams({ kind: "plan", film: "1", planReview: "1", ...(looks === null ? {} : { looks }) });
  await (post ? POST(new Request("http://localhost/api/usage/estimate", { method: "POST", body: body.toString() })) : GET(new Request(`http://localhost/api/usage/estimate?${body}`)));
  return mocks.read.mock.calls.at(-1)![0] as Record<string, unknown>;
};

it("prices a plan with the looks it takes at its pictures, asked for either way", async () => {
  expect(await asked("3")).toMatchObject({ kind: "plan", film: true, planReview: true, looks: 3 });
  expect(await asked("3", true)).toMatchObject({ looks: 3 });
  for (const [sent, read] of [[null, undefined], ["0", undefined], ["-2", undefined], ["many", undefined], ["2.9", 2], ["1000000", 20]] as const) expect((await asked(sent)).looks, String(sent)).toBe(read);
});
