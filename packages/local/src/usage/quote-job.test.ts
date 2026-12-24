import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyRecastPayload, ONLINE, picksForTier } from "@riff/core";
import { openLocal } from "../runtime.js";
import { quoteJob, type JobQuoteQuery } from "./quote-job.js";
import { writeRatesCache } from "./rates-cache.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(deployment?: typeof ONLINE) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-quote-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment });
  s.settings.set("modelRoles", picksForTier("medium"));
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  const quote = async (query: Partial<JobQuoteQuery> & { kind: string }) => (await quoteJob({ ownerId: "local", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, getStorage: s.getStorage, dataDir }, { durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...query })).lines;
  return { s, dataDir, quote };
}

describe("a price before a job runs", () => {
  it("is asked of a recast at the size its draft is made at, on a model that lists no price for a smaller one", async () => {
    const { s, dataDir, quote } = setup();
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 170_000, tariffs: { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17" } } });
    s.settings.set("recast", { videoModel: "fal-one-step" });
    expect((await quote({ kind: "recast", durationSec: 6 })).find((line) => line.label === "Draft")).toMatchObject({ microUsd: 510_000 });
    expect((await quote({ kind: "recast-hd", durationSec: 6 })).find((line) => line.label === "HD")).toMatchObject({ microUsd: 1_020_000 });
    s.db.close();
  });

  it("is asked of the HD of a finished recast at its HD size, not at the size of the draft it is made from", async () => {
    const { s, dataDir, quote } = setup();
    writeRatesCache(dataDir, { "minimax/h3-max/recast": { model: "minimax/h3-max/recast", unit: "second", microUsd: 170_000, tariffs: { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17" } } });
    s.settings.set("recast", { videoModel: "fal-one-step" });
    const draft = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { ...emptyRecastPayload(), quality: "draft", durationSec: 6, resolution: "768p", faceModel: { provider: "fal", id: "minimax/h3-max/recast", version: null } } });
    expect((await quote({ kind: "recast-hd", jobId: draft.id, durationSec: 6 })).find((line) => line.label === "HD")).toMatchObject({ microUsd: 1_020_000 });
    s.db.close();
  });

  it("is asked of a picture made again on the model its take was made on, as many as it made", async () => {
    const { s, quote } = setup();
    const take = await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { prompt: "a boat", n: 2, resolution: "2K", modelOverride: { provider: "replicate", id: "bytedance/seedream-5-pro" }, references: [] } });
    const theirs = await s.jobQueue.enqueue({ ownerId: "u2", kind: "image", payload: take.payload });
    expect((await quote({ kind: "image", jobId: take.id }))[0]).toMatchObject({ model: "bytedance/seedream-5-pro", microUsd: 90_000 });
    // Someone else's take says nothing here: the picture is priced as any other.
    expect((await quote({ kind: "image", jobId: theirs.id }))[0]).toMatchObject({ model: "bytedance/seedream-4.5", microUsd: 40_000 });
    s.db.close();
  });

  it("is asked of a background on the model a service takes it out with", async () => {
    const { s, dataDir, quote } = setup(ONLINE);
    writeRatesCache(dataDir, { "bria/rmbg-3": { model: "bria/rmbg-3", unit: "image", microUsd: 18_000, tariffs: { usd_per_image: "0.018" } } });
    s.settings.set("modelRoster", { roles: {}, cutout: { image: "fal:bria/rmbg-3" } });
    expect((await quote({ kind: "cutout" }))[0]).toMatchObject({ model: "bria/rmbg-3", microUsd: 18_000 });
    s.db.close();
  });
});
