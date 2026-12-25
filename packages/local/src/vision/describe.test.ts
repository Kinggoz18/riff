import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ACTIVE_PROVIDER_KEY, ONLINE, picksForTier, providerSettingKey, resolveRole, type ModelRole, type QualityTier } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { describeVision } from "./describe.js";

const dirs: string[] = [];
afterEach(() => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-vision-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

async function runVision(tier: QualityTier, duplicateNames = false, referenceCount = 0, jobRanMs = 0) {
  const dataDir = tmp();
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("replicate", Buffer.from("fake-token"));
  const roles = picksForTier(tier);
  s.settings.set("modelRoles", roles);
  const pick = resolveRole(roles, "describe");
  const frame = join(dataDir, "frame.png");
  writeFileSync(frame, fakeStillBytes());
  const source = join(dataDir, "source", "frame.png");
  mkdirSync(join(dataDir, "source"));
  writeFileSync(source, new Uint8Array([...fakeStillBytes(), 42]));
  const captured: Array<{ version: string; model?: string; input: Record<string, unknown> }> = [];
  const checkpoints: unknown[] = [];
  const base = createFakeProvider({ kind: "replicate" });
  const client = {
    ...base,
    submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
      captured.push({ version: body.version, model: body.model, input: body.input });
      return base.submit(body, signal);
    },
  };
  const job = await s.jobQueue.enqueue({
    ownerId: "local",
    kind: "tag",
    payload: { assetId: "ast_still", generationId: null, mediaKind: "image" },
  });
  await describeVision({
    jobId: job.id,
    ownerId: "local",
    projectId: null,
    role: "describe",
    prompt: "Describe the still.",
    framePaths: duplicateNames ? [frame, source] : [frame],
    checkpointKey: duplicateNames ? "replacement-0" : undefined,
    referenceUrls: Array.from({ length: referenceCount }, (_, i) => `https://files.example/ref-${i}.png`),
    keepAllImages: referenceCount > 0,
    timeoutMs: 30_000,
    startedAt: Date.now() - jobRanMs,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    usage: s.usage,
    ledger: s.ledger,
    log: s.log,
    clock: { now: () => Date.now() },
    heartbeat: async (update) => {
      if (update?.checkpoint) checkpoints.push(update.checkpoint);
    },
    sleep: async () => undefined,
    clientFor: () => ({ client, pick }),
  }).catch(error => { s.db.close(); throw error; });
  const objects = await s.getStorage().list(`tmp/${job.id.toLowerCase()}/vision/`);
  s.db.close();
  return { pick, captured, checkpoints, objects, model: await client.getModel(pick.id) };
}

describe("describeVision", () => {
  it("rejects a replacement check that cannot fit all stills instead of dropping them", async () => {
    await expect(runVision("medium", false, 13)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("gives a call made late in its job the whole of its own time", async () => {
    const late = await runVision("medium", false, 0, 10 * 60_000);
    expect(late.captured).toHaveLength(1);
  });
  it("keeps source and generated samples with identical filenames distinct", async () => {
    const result = await runVision("medium", true);
    const images = result.captured[0]!.input.images as string[];
    expect(new Set(images).size).toBe(2);
    expect(result.objects.items).toHaveLength(2);
    expect(result.objects.items.map(row => row.bytes).sort((a, b) => a - b)).toEqual([fakeStillBytes().length, fakeStillBytes().length + 1]);
    expect(result.objects.items.every(row => row.key.includes("replacement-0/"))).toBe(true);
  });
  it("vision request matches the chosen schema", async () => {
    const low = await runVision("low");
    expect(low.captured).toHaveLength(1);
    expect(low.captured[0]?.version).toBe(low.model.versionId);
    expect(String(low.captured[0]?.input.prompt)).toContain("Describe the still.");
    expect(String(low.captured[0]?.input.prompt)).toContain("1. Frame 1");
    expect(low.captured[0]?.input).toHaveProperty("media");
    expect(low.captured[0]?.input).not.toHaveProperty("images");
    expect(low.checkpoints.some((row) => {
      const cp = row as { callId?: unknown };
      return typeof cp.callId === "string" && cp.callId.length > 0;
    })).toBe(true);

    const medium = await runVision("medium");
    expect(medium.captured[0]?.version).toBe(medium.model.versionId);
    expect(medium.captured[0]?.input).toHaveProperty("images");
    expect(medium.captured[0]?.input).not.toHaveProperty("media");
  });
});

describe("the online service looks with one model", () => {
  it("sends a check to it with every picture, whichever provider is active, at every level, past the active provider's own list", async () => {
    for (const active of ["fal", "replicate"] as const) for (const tier of ["low", "high"] as const) for (const role of ["qaVision", "describe"] as const) {
      const dataDir = tmp(), s = openLocal({ dataDir, start: false, deployment: ONLINE });
      for (const kind of ["fal", "replicate"] as const) s.secrets.set(kind, Buffer.from("fake-token"));
      s.settings.set(ACTIVE_PROVIDER_KEY, active);
      const listed = picksForTier("medium", active);
      s.settings.set(providerSettingKey("modelRoster", active), { roles: { qaVision: [listed.qaVision], describe: [listed.describe] } });
      const frame = join(dataDir, "frame.png");
      writeFileSync(frame, fakeStillBytes());
      const sent: Array<{ provider: string; model?: string; input: Record<string, unknown> }> = [], held: unknown[] = [];
      const reserve = s.ledger.reserve.bind(s.ledger);
      s.ledger.reserve = (input) => { held.push(input.provider); return reserve(input); };
      const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "tag", payload: { assetId: "ast_still", generationId: null, mediaKind: "image" } });
      await describeVision({
        jobId: job.id, ownerId: "local", projectId: null, role, prompt: "Look.", framePaths: [frame], referenceUrls: ["https://files.example/a.png", "https://files.example/b.png"], timeoutMs: 30_000, startedAt: Date.now(),
        queue: s.jobQueue, settings: s.settings.withChoices({ tier, qa: "careful" }), secrets: s.secrets, storage: s.getStorage(), usage: s.usage, ledger: s.ledger, log: s.log, clock: { now: () => Date.now() }, heartbeat: async () => undefined, sleep: async () => undefined,
        clientFor: ({ roles, role: asked }: { roles: Record<ModelRole, string>; role: ModelRole }) => {
          const pick = resolveRole(roles, asked), base = createFakeProvider({ kind: pick.provider as "fal" | "replicate" });
          return { pick, client: { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { sent.push({ provider: pick.provider, model: body.model, input: body.input }); return base.submit(body, signal); } } };
        },
      });
      s.db.close();
      expect(sent, `${active} ${tier} ${role}`).toMatchObject([{ provider: "replicate", model: "google/gemini-3-pro" }]);
      expect(sent[0]!.input.images).toHaveLength(3);
      expect(held).toEqual(["replicate"]);
    }
  });
});
