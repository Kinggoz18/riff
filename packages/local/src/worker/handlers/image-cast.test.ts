import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AVATAR_SHEET_LABEL, clearProviderCache, createProviderClient, inputProblems, parseMemory, providerPresets, RiffError, type ImagePayload, type ProviderClient, type QualityTier } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { enqueueImageJob } from "../../jobs/image-api.js";
import { openLocal } from "../../runtime.js";
import { createImageHandler } from "./image.js";

const NOW = "2026-01-01T00:00:00.000Z";
/** What a service that chooses its models offers for pictures: the words half of a split model for `image`, its other half for `imageEdit`. */
const ROSTER = {
  roles: {
    image: ["fal:google/nano-banana-2.1/edit", "fal:alibaba/qwen-image-3/text-to-image", "fal:fal-ai/nano-banana-pro/edit", "fal:openai/gpt-image-2"],
    imageEdit: ["fal:google/nano-banana-2.1/edit", "fal:alibaba/qwen-image-3/edit", "fal:fal-ai/nano-banana-pro/edit", "fal:openai/gpt-image-2/edit"],
  },
};
const WORDS = "Keep everyone and the place exactly as they are in the attached pictures. Juno stands behind the worn wooden table, both hands around the big empty glass jar. Crumb sits on the table beside the jar.";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  clearProviderCache();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The real Fal adapter, reading only what was recorded of each model, as when Fal's own pages are down. */
function recordedFal(): ProviderClient {
  for (const [key, value] of [["VITEST", "false"], ["NODE_ENV", "production"], ["RIFF_E2E", ""], ["RIFF_FAKE_PROVIDER", ""]] as const) vi.stubEnv(key, value);
  clearProviderCache();
  const client = createProviderClient({ key: "fake-token", kind: "fal", fetch: (async () => new Response("down", { status: 503 })) as typeof fetch });
  vi.unstubAllEnvs();
  return client;
}

async function make(tier: QualityTier, opts: { roster: boolean; attach: "cast" | "references" | "none" }) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-image-cast-"));
  dirs.push(dataDir);
  for (const dir of ["files", "tmp"]) mkdirSync(join(dataDir, dir), { recursive: true });
  writeFileSync(join(dataDir, "secret.key"), randomBytes(32), { mode: 0o600 });
  const s = openLocal({ dataDir, start: false });
  try {
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.settings.set("modelRoles", Object.fromEntries(providerPresets().filter((row) => row.provider === "fal" && row.tier === tier && !/nano-banana-3|sunburst/.test(row.id)).map((row) => [row.role, `fal:${row.id}`])) as never);
    if (opts.roster) s.settings.set("modelRoster", ROSTER as never);
    for (const id of ["ast_juno", "ast_juno_sheet", "ast_crumb", "ast_crumb_sheet", "ast_kitchen"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 3, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
    }
    for (const [id, name] of [["juno", "Juno"], ["crumb", "Crumb"]] as const) {
      await s.repository.saveAvatar({ id: `ava_${id}`, ownerId: "local", name, look: `${name}, a handmade clay puppet.`, stylePackId: null, traits: null, sourceAssetId: `ast_${id}`, locked: true, views: [{ id: `view_${id}`, label: AVATAR_SHEET_LABEL, assetId: `ast_${id}_sheet`, position: 0 }], createdAt: NOW, updatedAt: NOW } as never);
    }
    const avatar = (id: string) => ({ source: { type: "avatar" as const, id: `ava_${id}` }, role: "identity" as const, strength: 1 });
    const kitchen = { source: { type: "asset" as const, id: "ast_kitchen" }, role: "scene" as const, strength: 1 };
    const cast = [["juno", "Juno"], ["crumb", "Crumb"]].map(([id, name]) => ({ id: `cast_${id}`, name, kind: "person", pin: "named", sourceId: `ava_${id}`, references: [avatar(id!)] }));
    await s.repository.saveProject({ id: "prj_jar", ownerId: "local", title: "The Empty Jar", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: null, shots: [], memory: parseMemory({ revision: 1, cast: opts.attach === "cast" ? cast : [] }) }, createdAt: NOW, updatedAt: NOW } as never);
    const references = opts.attach === "none" ? [] : opts.attach === "cast" ? [kitchen] : [avatar("juno"), avatar("crumb"), kitchen];
    const job = await enqueueImageJob({
      ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256,
      body: { prompt: opts.attach === "none" ? "An empty kitchen in the morning." : WORDS, groupId: "group_jar", aspectRatio: "9:16", projectId: "prj_jar", memoryProjectId: "prj_jar", references: references as ImagePayload["references"], ...(opts.attach === "cast" ? { spec: { subjects: [{ castId: "cast_juno" }, { castId: "cast_crumb" }] } } : {}) },
    });
    const fal = recordedFal(), base = createFakeProvider({ kind: "fal" });
    const sent: Array<{ model: string; input: Record<string, unknown> }> = [];
    const client: ProviderClient = { ...base, getModel: (id, signal) => fal.getModel(id, signal), getVersion: (id, version, signal) => fal.getVersion(id, version, signal),
      submit: async (body, signal) => { sent.push({ model: body.model ?? "", input: (body.input ?? {}) as Record<string, unknown> }); return base.submit(body, signal); } };
    // A service that sells credit refuses a call it has no price for.
    const held: Array<number | null | undefined> = [];
    const ledger = new Proxy(s.ledger, { get: (target, key, receiver) => key === "reserve"
      ? async (input: Parameters<typeof s.ledger.reserve>[0]) => { held.push(input.upToMicroUsd); if (!input.upToMicroUsd) throw new RiffError("unsupported", "No price.", ""); return target.reserve(input); }
      : Reflect.get(target, key, receiver) });
    const image = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    expect(image.id).toBe(job.id);
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, qa: s.qa, gates: s.gates, clientFor: ({ roles, role }: { roles: Record<string, string>; role: string }) => ({ client, pick: { provider: "fal", id: roles[role]!.slice("fal:".length), version: null } }) }) as never);
    const result = await handler(image, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(image.id, image.claimToken, update) }, new AbortController().signal) as { assetIds: string[] };
    const schema = (await fal.getModel(sent[0]!.model)).schema;
    return { made: result.assetIds.length, model: sent[0]!.model, input: sent[0]!.input, pictures: (sent[0]!.input.image_urls as string[] | undefined) ?? [], held: held[0], problems: inputProblems(schema!, sent[0]!.input as never) };
  } finally { s.db.close(); }
}

const TAKES_PICTURES: Record<QualityTier, string> = { low: "alibaba/qwen-image-3/edit", medium: "google/nano-banana-2.1/edit", high: "openai/gpt-image-2/edit" };
const WORDS_ALONE: Record<QualityTier, string> = { low: "alibaba/qwen-image-3/text-to-image", medium: "google/nano-banana-2.1/edit", high: "openai/gpt-image-2" };

describe.each([["a service that chooses its models", true], ["the person's own models", false]] as const)("a picture's cast on Fal, on %s", (_name, roster) => {
  // Reported at High: two avatars and a place attached, and "Juno is named in the shot but this model takes no pictures of people."
  it.each(["low", "medium", "high"] as const)("reaches the model at %s, from the project's cast and as references", async (tier) => {
    for (const attach of ["cast", "references"] as const) {
      const got = await make(tier, { roster, attach });
      expect(got, attach).toMatchObject({ made: 1, model: TAKES_PICTURES[tier], problems: [] });
      expect(got.held, attach).toBeGreaterThan(0);
      for (const id of ["ast_juno_sheet", "ast_crumb_sheet", "ast_kitchen"]) expect(got.pictures.filter((url) => url.endsWith(id)), `${attach} ${id}`).toHaveLength(1);
      // The model is told which picture is whom, never by a name it could take for someone else's.
      expect(String(got.input.prompt), attach).not.toMatch(/Juno|Crumb/);
    }
  }, 60_000);

  it.each(["low", "medium", "high"] as const)("words alone still run on the picked model at %s", async (tier) => {
    expect(await make(tier, { roster, attach: "none" })).toMatchObject({ made: 1, model: WORDS_ALONE[tier], pictures: [], problems: [] });
  }, 60_000);
});
