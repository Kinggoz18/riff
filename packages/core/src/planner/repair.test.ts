import { describe, expect, it } from "vitest";
import { createFakeProvider } from "../provider/fake/adapter.js";
import { VALID_PLAN_JSON } from "../provider/fake/scenarios.js";
import { presetFor } from "../provider/presets.js";
import { parsePlan } from "./parse.js";
import { planWithRepair } from "./repair.js";

const pin = presetFor("planner", "replicate", "medium")!;

async function completeWithFake(prompt: string): Promise<string> {
  const client = createFakeProvider({ kind: "replicate" });
  const started = await client.submit({ version: pin.version, model: pin.id, input: { prompt } });
  let row = started;
  for (let i = 0; i < 8; i++) {
    row = await client.getPrediction(row.id);
    if (row.status === "succeeded" || row.status === "failed" || row.status === "canceled") break;
  }
  expect(row.status).toBe("succeeded");
  expect(typeof row.output).toBe("string");
  return String(row.output);
}

describe("planWithRepair", () => {
  it("repairs invalid JSON from the fake provider with one repair retry that counts against the call caps", async () => {
    let reserves = 0;
    const result = await planWithRepair({
      short: "[json-bad] A paper boat crosses a rainy city.",
      complete: completeWithFake,
      reserve: async () => {
        reserves += 1;
      },
    });
    expect(reserves).toBe(2);
    expect(result).toEqual(parsePlan(VALID_PLAN_JSON));
  });

  it("stops after one failed repair and still counted two calls", async () => {
    let reserves = 0;
    const result = await planWithRepair({
      short: "[json-bad-twice] A paper boat crosses a rainy city.",
      complete: completeWithFake,
      reserve: async () => {
        reserves += 1;
      },
    });
    expect(reserves).toBe(2);
    expect(result).toEqual({ error: "unreadable" });
  });

  it("does not reserve a repair when the first output parses", async () => {
    let reserves = 0;
    const result = await planWithRepair({
      short: "[plan] A paper boat crosses a rainy city.",
      complete: completeWithFake,
      reserve: async () => {
        reserves += 1;
      },
    });
    expect(reserves).toBe(1);
    expect(result).toEqual(parsePlan(VALID_PLAN_JSON));
  });
});
