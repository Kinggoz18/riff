import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { picksForTier } from "@riff/core";
import { expect, it } from "vitest";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { enqueueImageJob, type EnqueueImageBody } from "./image-api.js";
import { SameInputsError } from "./same-inputs.js";

it("asks before a finished picture is handed back, and makes another on request", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-same-picture-"));
  writeFileSync(join(dataDir, "secret.key"), randomBytes(32), { mode: 0o600 });
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token"));
  s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  const make = (body: Partial<EnqueueImageBody> = {}) => enqueueImageJob({
    ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256,
    body: { prompt: "a sleeping baby", groupId: "group_one", askSame: true, ...body },
  });
  const first = await make();
  // Still being made: a second press is the same press, never a second charge.
  expect((await make()).id).toBe(first.id);
  const claimed = await s.jobQueue.claim({ kinds: ["image"] });
  await s.repository.saveAsset({ id: "ast_baby", ownerId: "local", kind: "image", source: "generated", storageKey: "assets/local/ast_baby/original.png", contentType: "image/png", bytes: 1, width: null, height: null, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
  await s.jobQueue.complete(claimed!.id, claimed!.claimToken, { assetIds: ["ast_baby"], artifactSha256: "a".repeat(64), generationId: "gen_baby" });
  const asked = await make().catch((e: unknown) => e);
  expect(asked).toBeInstanceOf(SameInputsError);
  expect((asked as SameInputsError).job.id).toBe(first.id);
  // Callers that never ask (the Planner, avatars, other apps) still get the picture they already have.
  expect((await make({ askSame: false })).id).toBe(first.id);
  const fresh = await make({ newTake: true });
  expect(fresh).toMatchObject({ status: "queued" });
  expect(fresh.id).not.toBe(first.id);
  expect((await make({ newTake: true })).id).not.toBe(fresh.id);
  expect((await make({ prompt: "a waking baby" })).id).not.toBe(first.id);
  // Its picture was put in Trash since: there is nothing to reuse, so it is made again.
  await s.repository.trashAsset("ast_baby", new Date().toISOString());
  const again = await make();
  expect(again).toMatchObject({ status: "queued" });
  expect(again.id).not.toBe(first.id);
  s.db.close();
});
