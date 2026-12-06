import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AVATAR_SHEET_LABEL, AVATAR_SHEET_LAYOUT, picksForTier, resolveRole, type ImagePayload } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createImageHandler } from "../worker/handlers/image.js";
import { clearHandlers } from "../worker/registry.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { avatarJobsNeedPoll, fillMissingAvatarViews, reshootAvatarView, saveLibraryAvatar } from "./avatar-api.js";

const dirs: string[] = [];
afterEach(() => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-avatar-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

async function savePng(s: ReturnType<typeof openLocal>, id: string) {
  await s.getStorage().put(
    `assets/local/${id.toLowerCase()}/original.png`,
    (async function* () {
      yield new Uint8Array([1, 2, 3]);
    })(),
    { contentType: "image/png" },
  );
  await s.repository.saveAsset({
    id,
    ownerId: "local",
    kind: "image",
    source: "upload",
    storageKey: `assets/local/${id.toLowerCase()}/original.png`,
    contentType: "image/png",
    bytes: 3,
    width: null,
    height: null,
    durationSec: null,
    posterKey: null,
    createdAt: NOW,
  });
}

describe("avatar repair", () => {
  it("create bakes one sheet from the photo, style, traits, and hidden layout", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await savePng(s, "ast_face");
    const row = await saveLibraryAvatar({
      ownerId: "local",
      body: { name: "Skipper", photoAssetId: "ast_face", stylePackId: "cel", traits: { gender: "man", build: "athletic" } },
      repository: s.repository,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      hash: nodeSha256,
    });
    expect(row.sourceAssetId).toBe("ast_face");
    expect(row.stylePackId).toBe("cel");
    expect(row.views).toEqual([]);
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["image"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    const payload = listed.items[0]!.payload as ImagePayload;
    expect(payload.viewLabels).toEqual([AVATAR_SHEET_LABEL]);
    expect(payload.n).toBe(1);
    expect(payload.prompt).toContain("head-and-shoulders close-up");
    expect(payload.prompt).toContain("athletic build");
    expect(payload.references).toEqual([
      { source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1, character: "Skipper", characterSource: `avatar:${row.id}` },
      { source: { type: "reference", id: AVATAR_SHEET_LAYOUT.sourceId }, role: "scene", strength: 1 },
    ]);
    s.db.close();
  });

  it("reshoot sends the source photo and layout, not the original selfie as the baked identity pack", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    await savePng(s, "ast_face");
    await savePng(s, "ast_sheet");
    const avatar = await s.repository.saveAvatar({
      id: "avt_skipper",
      ownerId: "local",
      name: "Skipper",
      look: "Cel. man",
      stylePackId: "cel",
      traits: { gender: "man" },
      sourceAssetId: "ast_face",
      locked: true,
      views: [{ id: "view_sheet", label: AVATAR_SHEET_LABEL, assetId: "ast_sheet", position: 0 }],
      createdAt: NOW,
      updatedAt: NOW,
    });
    await reshootAvatarView({
      ownerId: "local",
      id: avatar.id,
      label: AVATAR_SHEET_LABEL,
      repository: s.repository,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      hash: nodeSha256,
    });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["image"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    const payload = listed.items[0]!.payload as ImagePayload;
    expect(payload.viewLabels).toEqual([AVATAR_SHEET_LABEL]);
    expect(payload.references).toEqual([
      { source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1, character: "Skipper", characterSource: "avatar:avt_skipper" },
      { source: { type: "reference", id: AVATAR_SHEET_LAYOUT.sourceId }, role: "scene", strength: 1 },
    ]);
    const pick = resolveRole(roles, "image");
    const base = createFakeProvider({ kind: "replicate" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.image_input).toEqual([
      "https://files.example/fake/assets/ast_face",
      expect.stringMatching(/^data:image\/webp;base64,/),
    ]);
    s.db.close();
  }, 45_000);

  it("polling stops after terminal state", () => {
    expect(avatarJobsNeedPoll([{ status: "queued" }, { status: "succeeded" }])).toBe(true);
    expect(avatarJobsNeedPoll([{ status: "running" }])).toBe(true);
    expect(avatarJobsNeedPoll([{ status: "succeeded" }, { status: "failed" }])).toBe(false);
    expect(avatarJobsNeedPoll([])).toBe(false);
  });

  it("zero successful views exposes a working regenerate-missing action", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await savePng(s, "ast_face");
    const row = await s.repository.saveAvatar({
      id: "avt_empty",
      ownerId: "local",
      name: "Skipper",
      look: "Cel. man",
      stylePackId: "cel",
      traits: { gender: "man" },
      sourceAssetId: "ast_face",
      locked: true,
      views: [],
      createdAt: NOW,
      updatedAt: NOW,
    });
    await fillMissingAvatarViews({
      ownerId: "local",
      id: row.id,
      repository: s.repository,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      hash: nodeSha256,
    });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["image"] }, { limit: 20 });
    expect(listed.items.length).toBeGreaterThan(0);
    const payload = listed.items[0]!.payload as ImagePayload;
    expect(payload.viewLabels).toEqual([AVATAR_SHEET_LABEL]);
    expect(payload.references.map((use) => [use.source.type, use.source.id, use.role])).toEqual([
      ["asset", "ast_face", "identity"],
      ["reference", AVATAR_SHEET_LAYOUT.sourceId, "scene"],
    ]);
    s.db.close();
  });
});
