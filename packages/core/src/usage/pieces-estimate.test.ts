import { expect, it } from "vitest";
import { combineEstimates, estimate, priceCallPlan, type EstimateJob, type RateTable } from "./estimate.js";
import { estimateVideoCall } from "../provider/rates.js";
import { capabilitiesFromSchema, videoInputSecondsBilled } from "../provider/schema.js";
import { planVideoPieces } from "../persons/pieces.js";
import { veoSchema } from "../provider/fake/schemas.js";
const rates: RateTable = { video: { model: "video", unit: "second", microUsd: 50_000, tariffs: { usd_per_second_480p: "0.05" } } };
const job: EstimateJob = { kind: "recast", quality: "draft", durationSec: 20, previewModel: "video", finalModel: "video", resolution: "480p", motionGuide: "advanced", depthModel: "depth", segmentModel: "mask", describeModel: "describe", qaModel: "qa", chunked: true, pieceCalls: [0, 1].map(() => ({ durationSec: 10, inputDurationSec: 10, billsInput: true })) };
it("includes every piece and billed source second on the existing single draft line", () => {
  const quote = estimate(job, rates);
  expect(quote.oneTake).toBe(2_000_000); expect(quote.upTo).toBe(quote.oneTake);
  expect(quote.lines).toHaveLength(1); expect(quote.lines[0]).toMatchObject({ label: "Draft", calls: 2, units: 40 });
  const individual = priceCallPlan(job.pieceCalls!.map(piece => ({ ...piece, label: "Draft", model: "video", calls: 1, resolution: "480p" })), rates);
  expect(quote.oneTake).toBe(individual.reduce((sum, line) => sum + line.microUsd!, 0));
});
it("uses a separate listed input tariff without choosing it as the output rate", () => {
  const table = { video: { ...rates.video!, tariffs: { usd_per_second_480p: "0.05", usd_per_input_second_480p: "0.02" } } };
  expect(estimate(job, table).oneTake).toBe(1_400_000);
  expect(estimateVideoCall({ rates: table.video.tariffs }, { durationSec: 10, inputDurationSec: 10, billsInput: true, resolution: "480p", generateAudio: false, referenceImages: 0, mode: "reference" })).toBe(700_000);
});
it("bills full discrete calls including trimmed excess, without adding piece rows", () => {
  const plan = planVideoPieces({ durationSec: 20, caps: capabilitiesFromSchema(veoSchema(), "google/veo-3.1"), hasSource: false, hasReferences: true });
  const quote = estimate({ kind: "hd", durationSec: 20, finalModel: "video", resolution: "480p", chunked: true, pieceCalls: plan.pieces.map(piece => ({ durationSec: piece.callSec, inputDurationSec: 0, billsInput: false })) }, rates);
  expect(quote.oneTake).toBe(1_200_000); expect(quote.lines).toHaveLength(1); expect(quote.lines[0]?.units).toBe(24);
});
it("keeps absent prices unknown and parses input billing from source descriptions", () => {
  expect(estimate(job, {}).oneTake).toBeNull();
  expect(videoInputSecondsBilled({ components: { schemas: { Input: { properties: { reference_video: { type: "string", description: "Input video duration is billed in addition to output duration." } } } } } })).toBe(true);
  expect(videoInputSecondsBilled(veoSchema())).toBe(false);
});

it("combines individually routed shot plans without duplicating estimate rows", () => {
  const first = estimate(job, rates);
  const second = estimate({ ...job, pieceCalls: [{ durationSec: 5, inputDurationSec: 5, billsInput: true }] }, rates);
  const total = combineEstimates([first, second]);
  expect(total.oneTake).toBe(2_500_000); expect(total.upTo).toBe(total.oneTake);
  expect(total.lines).toHaveLength(1); expect(total.lines[0]).toMatchObject({ label: "Draft · 2 shots", calls: 3, units: 50 });
  expect(combineEstimates([first, estimate(job, {})]).oneTake).toBeNull();
});
