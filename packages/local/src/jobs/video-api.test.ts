import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildVideoInput, encodeRolePick, isRiffError, jobStartOf, picksForTier, parseWorld, type VideoPayload } from "@riff/core";
import { project } from "../../../core/src/contracts/repository.contract.js";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { writeRatesCache } from "../usage/rates-cache.js";
import { SameInputsError } from "./same-inputs.js";
import { runStartedFrom, stampStart } from "./start-scope.js";
import { addPlannerShot } from "./shot-authoring.js";
import { chooseHdMode, enqueueVideoJob } from "./video-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-video-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

async function savePng(s: ReturnType<typeof openLocal>, id: string) {
  await s.getStorage().put(`assets/local/${id.toLowerCase()}/original.png`, (async function* () {
    yield new Uint8Array([1, 2, 3]);
  })(), { contentType: "image/png" });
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

describe("enqueueVideoJob HD freeze", () => {
  it("a long Planner shot is shortened for the model, while a plain Generate prompt over the limit is still refused", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    const scene = ["**STYLE:** " + "Bold anime linework. ".repeat(20), "**ACTION:** A lunges at B.", "**CONTINUITY:** " + "Keep the geography. ".repeat(110), "**NEGATIVE:** " + Array.from({ length: 80 }, (_, i) => `flaw ${i}`).join(", ") + ".", "Ends with: Both are locked together."].join("\n");
    expect(scene.length).toBeGreaterThan(3000);
    const planned = await enqueueVideoJob({ ...common, body: { prompt: scene, groupId: "long-shot", shotId: "sht_long", projectId: "prj_long" } });
    const sent = (planned.payload as VideoPayload).prompt;
    expect(sent.length).toBeLessThan(scene.length);
    expect(sent).toContain("Ends with: Both are locked together.");
    expect(sent).toContain("**ACTION:** A lunges at B.");
    await expect(enqueueVideoJob({ ...common, body: { prompt: scene, groupId: "long-generate" } })).rejects.toThrow("The prompt is too long.");
    s.db.close();
  });
  it("a 2 s Planner shot is made at the model's 4 s floor", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:bytedance/seedance-2.0" });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    const job = await enqueueVideoJob({ ...common, body: { prompt: "A quick cut", durationSec: 2, groupId: "short-shot", shotId: "sht_short", projectId: "prj_short" } });
    expect((job.payload as VideoPayload).durationSec).toBe(4);
    s.db.close();
  });
  it("resolves the final provider afresh while keeping the draft inputs frozen", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "frozen boat", groupId: "cross-provider" } });
    expect((draft.payload as VideoPayload).faceModel?.provider).toBe("fal");
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_draft" });
    const hd = await enqueueVideoJob({ ...common, body: { quality: "final", draftJobId: draft.id, groupId: "cross-provider" } });
    const payload = hd.payload as VideoPayload;
    expect(payload.routingError).toBeUndefined(); expect(payload.faceModel).toMatchObject({ provider: "replicate", id: "kwaivgi/kling-v3-omni-video" });
    expect(payload.prompt).toBe("frozen boat"); expect(payload.seed).toBe((draft.payload as VideoPayload).seed);
    s.db.close();
  });
  it("copies draft refs even when the picker changed", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await savePng(s, "ast_draft");
    await savePng(s, "ast_later");
    await s.repository.saveReference({
      id: "ref_draft",
      ownerId: "local",
      kind: "character",
      name: "Draft",
      notes: "",
      assetIds: ["ast_draft"],
      createdAt: NOW,
      updatedAt: NOW,
    });
    await s.repository.saveReference({
      id: "ref_later",
      ownerId: "local",
      kind: "character",
      name: "Later",
      notes: "",
      assetIds: ["ast_later"],
      createdAt: NOW,
      updatedAt: NOW,
    });
    const draft = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walk",
        groupId: "group_draft",
        references: [{ source: { type: "reference", id: "ref_draft" }, role: "identity", strength: 0.8 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const legend = "Image 1: identity of Draft, keep face and features.";
    const snapshot = { references: (draft.payload as VideoPayload).references, legend, prompt: `${(draft.payload as VideoPayload).prompt}\n\n${legend}`, splitStyle: false };
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_draft", referenceSnapshot: snapshot });
    const hd = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walk with a new cast",
        groupId: "group_draft",
        quality: "final",
        draftJobId: draft.id,
        draftSha256: "a".repeat(64),
        cameraPresetId: "orbit-left",
        references: [{ source: { type: "reference", id: "ref_later" }, role: "identity", strength: 1 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    const frozen = hd.payload as VideoPayload;
    // A clip with a person's picture attached carries the picture rules as listed additions, after the words.
    expect(frozen.prompt.startsWith("walk. ")).toBe(true);
    expect(frozen.prompt).toContain("Every person looks exactly as in their attached picture");
    expect(frozen.referenceSnapshot).toEqual(snapshot);
    const input = buildVideoInput({ components: { schemas: { Input: { properties: { prompt: { type: "string" }, reference_images: { type: "array" }, style_reference_images: { type: "array" } } } } } }, frozen, { slots: [{ url: "fresh-draft-url", role: "identity", strength: 0.8, character: "Draft", characterSource: "reference:ref_draft" }] });
    expect(input).toEqual({ prompt: snapshot.prompt, reference_images: ["fresh-draft-url"] });
    expect(frozen.cameraPresetId).toBeNull();
    expect(frozen.seed).toBe((draft.payload as VideoPayload).seed);
    expect(typeof frozen.seed).toBe("number");
    expect(frozen.references).toEqual([{ source: { type: "asset", id: "ast_draft" }, role: "identity", strength: 0.8, character: "Draft", characterSource: "reference:ref_draft" }]);
    expect(frozen.quality).toBe("final");
    expect(frozen.draftSha256).toBe("a".repeat(64));
    expect(await s.gates.valid(hd.id, "hd", "a".repeat(64))).toBe(true);
    s.db.close();
  });

  it("keeps frozen avatar stills after the avatar views change", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await savePng(s, "ast_front");
    await savePng(s, "ast_new");
    await s.repository.saveAvatar({
      id: "avt_skipper",
      ownerId: "local",
      name: "Skipper",
      look: "a paper boat skipper",
      locked: false,
      views: [{ id: "v0", label: "Front", assetId: "ast_front", position: 0 }],
      createdAt: NOW,
      updatedAt: NOW,
    });
    const draft = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walks the gutter",
        groupId: "group_av",
        references: [{ source: { type: "avatar", id: "avt_skipper" }, role: "identity", strength: 1 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    expect((draft.payload as VideoPayload).references).toEqual([
      { source: { type: "asset", id: "ast_front" }, role: "identity", strength: 1, character: "Skipper", characterSource: "avatar:avt_skipper" },
    ]);
    expect((draft.payload as VideoPayload).prompt.startsWith("walks the gutter. ")).toBe(true);
    expect((draft.payload as VideoPayload).compile?.why).toContain("A picture rule: people, objects and surfaces make sense");
    await s.repository.saveAvatar({
      id: "avt_skipper",
      ownerId: "local",
      name: "Skipper",
      look: "someone else",
      locked: false,
      views: [{ id: "v0", label: "Front", assetId: "ast_new", position: 0 }],
      createdAt: NOW,
      updatedAt: NOW,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "b".repeat(64), generationId: "gen_av" });
    const hd = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walks the gutter",
        groupId: "group_av",
        quality: "final",
        draftJobId: draft.id,
        references: [{ source: { type: "avatar", id: "avt_skipper" }, role: "identity", strength: 1 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    expect((hd.payload as VideoPayload).references).toEqual([
      { source: { type: "asset", id: "ast_front" }, role: "identity", strength: 1, character: "Skipper", characterSource: "avatar:avt_skipper" },
    ]);
    expect((hd.payload as VideoPayload).prompt).toBe((draft.payload as VideoPayload).prompt);
    s.db.close();
  });
});

describe("enqueueVideoJob compile", () => {
  async function setup() {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.0" });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    return { s, common };
  }
  it.each(["video", "still"])("%s inherits the project Look and accepts an explicit no-look override", async output => {
    const { s, common } = await setup();
    const { enqueueImageJob } = await import("./image-api.js");
    await s.repository.saveProject({ ...project("prj-look", "local"), world: parseWorld({ memory: { look: { stylePackId: null, lookPresetId: "natural-film", photoreal: false, notes: "" } } }) });
    const enqueue = output === "video" ? enqueueVideoJob : enqueueImageJob;
    const inherited = await enqueue({ ...common, body: { prompt: "A fox waits.", projectId: "prj-look", groupId: `look-inherit-${output}` } });
    expect(inherited.payload.prompt).toContain("35mm lens, available light");
    expect(inherited.payload.compile?.look?.lookPresetId).toBe("natural-film");
    const override = await enqueue({ ...common, body: { prompt: "A fox waits.", projectId: "prj-look", groupId: `look-override-${output}`, lookPresetId: null } });
    expect(override.payload.prompt).not.toContain("35mm lens");
    expect(override.payload.compile?.look?.lookPresetId).toBeNull();
    s.db.close();
  });
  it("freezes the effective look so later project changes cannot change a take", async () => {
    const { s, common } = await setup();
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "A fox runs.", groupId: "frozen-look", photoreal: true, lookPresetId: "natural-film" } });
    expect((draft.payload as VideoPayload).compile).toMatchObject({ look: { photoreal: true, stylePackId: null, lookPresetId: "natural-film", notes: "" } });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_look" });
    const hd = await enqueueVideoJob({ ...common, body: { quality: "final", draftJobId: draft.id, groupId: "frozen-look", photoreal: false } });
    expect((hd.payload as VideoPayload).compile).toEqual((draft.payload as VideoPayload).compile);
    s.db.close();
  });
  it("adds only what the shot settings ask for, freezes it with the profile version, and leaves plain prompts unchanged", async () => {
    const { s, common } = await setup();
    const plain = await enqueueVideoJob({ ...common, body: { prompt: "A fox runs.", groupId: "c-plain" } });
    // Every new take freezes its critic check, even when nothing was added.
    expect((plain.payload as VideoPayload).compile).toMatchObject({ added: [], check: { realism: true } });
    expect((plain.payload as VideoPayload).prompt).toBe("A fox runs.");
    const shaped = await enqueueVideoJob({ ...common, body: { prompt: "A fox runs.", groupId: "c-shaped", spec: { shotType: "wide", avoid: ["logos"] } } });
    const payload = shaped.payload as VideoPayload;
    expect(payload.prompt).toContain("A fox runs.");
    expect(payload.prompt).toContain("Wide shot.");
    expect(payload.compile).toMatchObject({ profileId: "kling-4", profileVersion: 1, asWritten: false, added: ["Wide shot."] });
    expect(payload.specHash).toMatch(/^[0-9a-f]{64}$/);
    s.db.close();
  });
  it("quoted lines in a Planner shot go to the prompt of every video model Riff offers, since each makes its own sound", async () => {
    const { s, common } = await setup();
    const line = 'MARA: "We leave at dawn." She looks out.';
    // Models with a switch for their sound, and ones that always make sound and list no switch.
    const SWITCH = ["replicate:google/veo-3.1", "fal:minimax/h3-max/reference-to-video"], ALWAYS = ["replicate:kwaivgi/kling-v4.0", "replicate:kwaivgi/kling-v4.5-preview", "fal:minimax/h3/reference-to-video"];
    for (const [i, model] of [...SWITCH, ...ALWAYS].entries()) {
      s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: model });
      const talks = await enqueueVideoJob({ ...common, body: { prompt: line, groupId: `c-dlg-b${i}`, shotId: `sht_dlg2${i}`, projectId: "prj_dlg" } });
      // The line is sent once, word for word and in its own place, with whose voice it is; the rest is the person's own words, after
      // the one thing a model that cuts a clip by itself is told of a planned shot.
      const one = model === "replicate:kwaivgi/kling-v4.0" ? "One continuous shot from start to end, with no cuts. " : "";
      expect((talks.payload as VideoPayload).prompt.startsWith(`${one}MARA (`), model).toBe(true);
      expect((talks.payload as VideoPayload).prompt.slice(one.length), model).toMatch(/^MARA \([^)]+\) says: "We leave at dawn\." She looks out\.$/);
      expect((talks.payload as VideoPayload).compile?.voice, model).toBeUndefined();
      // The take says it was made with sound whenever its model always makes some, though nobody asked for it.
      expect((talks.payload as VideoPayload).generateAudio, model).toBe(ALWAYS.includes(model));
    }
    s.db.close();
  });
  it("Send my words as written adds nothing, and HD of a frozen take reuses its compile", async () => {
    const { s, common } = await setup();
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "A fox runs.", groupId: "c-hd", spec: { shotType: "wide" } } });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_c" });
    const hd = await enqueueVideoJob({ ...common, body: { quality: "final", draftJobId: draft.id, groupId: "c-hd", prompt: (draft.payload as VideoPayload).prompt } });
    const draftPayload = draft.payload as VideoPayload;
    const hdPayload = hd.payload as VideoPayload;
    expect(hdPayload.compile).toEqual(draftPayload.compile);
    expect(hdPayload.specHash).toBe(draftPayload.specHash);
    expect(hdPayload.prompt).toBe(draftPayload.prompt);
    const asWritten = await enqueueVideoJob({ ...common, body: { prompt: "A fox runs, 8k.", groupId: "c-written", spec: { shotType: "wide" }, photoreal: true, sendAsWritten: true } });
    expect((asWritten.payload as VideoPayload).prompt).toBe("A fox runs, 8k.");
    expect((asWritten.payload as VideoPayload).compile?.asWritten).toBe(true);
    s.db.close();
  });
});

describe("enqueueVideoJob session keys", () => {
  it("new session is visible after refresh while one request stays one job", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const args = {
      ownerId: "local",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    };
    const first = await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_one" } });
    const again = await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_one" } });
    expect(again.id).toBe(first.id);
    const other = await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_two" } });
    expect(other.id).not.toBe(first.id);
    const listedOne = await s.jobQueue.list({ ownerId: "local", groupId: "group_one" });
    const listedTwo = await s.jobQueue.list({ ownerId: "local", groupId: "group_two" });
    expect(listedOne.items.some((job) => job.id === first.id)).toBe(true);
    expect(listedTwo.items.some((job) => job.id === other.id)).toBe(true);
    s.db.close();
  });
});

describe("model override", () => {
  it("uses the job's own model, freezes it, and carries it into HD and reshoot", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "fal:alibaba/wan-3.0/reference-to-video" });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    const own = { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" };
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "override boat", groupId: "ovr", modelOverride: own } });
    const dp = draft.payload as VideoPayload;
    expect(dp.requestedModel).toBe("kwaivgi/kling-v3-omni-video");
    expect(dp.modelOverride).toEqual(own);
    expect(dp.faceModel).toMatchObject({ provider: "replicate", id: "kwaivgi/kling-v3-omni-video" });
    // Settings stay as they were.
    expect(s.settings.getModelRoles().videoPreview).toBe("fal:alibaba/wan-3.0/reference-to-video");
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_ovr" });
    const hd = await enqueueVideoJob({ ...common, body: { quality: "final", draftJobId: draft.id, groupId: "ovr" } });
    expect((hd.payload as VideoPayload).modelOverride).toEqual(own);
    expect((hd.payload as VideoPayload).faceModel).toMatchObject({ provider: "replicate", id: "kwaivgi/kling-v3-omni-video" });
    // The same pick as Settings stores nothing.
    const same = await enqueueVideoJob({ ...common, body: { prompt: "plain boat", groupId: "ovr", modelOverride: { provider: "fal", id: "alibaba/wan-3.0/reference-to-video" } } });
    expect((same.payload as VideoPayload).modelOverride).toBeUndefined();
    // Two different picks are two different requests.
    const other = await enqueueVideoJob({ ...common, body: { prompt: "plain boat", groupId: "ovr", modelOverride: own } });
    expect(other.id).not.toBe(same.id);
    s.db.close();
  });

  it("applies to stills and rejects a provider without a saved key", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const { enqueueImageJob } = await import("./image-api.js");
    const deps = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
    const job = await enqueueImageJob({ ...deps, body: { prompt: "a boat", groupId: "img", modelOverride: { provider: "replicate", id: "bytedance/seedream-5-pro" } } });
    const payload = job.payload as { model: string; modelOverride?: unknown };
    expect(payload.model).toContain("seedream-5-pro");
    expect(payload.modelOverride).toMatchObject({ provider: "replicate", id: "bytedance/seedream-5-pro" });
    // A still freezes the critic check the same way a clip does.
    expect((job.payload as { compile?: { check?: { realism?: boolean } } }).compile?.check?.realism).toBe(true);
    await expect(enqueueImageJob({ ...deps, body: { prompt: "a boat", groupId: "img2", modelOverride: { provider: "fal", id: "fal-ai/qwen-image-edit" } } })).rejects.toThrow();
    s.db.close();
  });

  it("where a service chooses the models, runs only its roster's, for a new take and for one redone from an older take", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    const wan = "fal:alibaba/wan-3.0/reference-to-video";
    s.settings.set("modelRoles", { ...picksForTier("medium"), image: "fal:alibaba/qwen-image-3/text-to-image", videoPreview: wan, videoFinal: wan });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    const kling = { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" };
    const older = await enqueueVideoJob({ ...common, body: { prompt: "older boat", groupId: "ros", modelOverride: kling } });
    s.settings.set("modelRoster", { roles: { videoPreview: [wan, "fal:bytedance/seedance-2.0/fast/reference-to-video"], image: ["fal:alibaba/qwen-image-3/text-to-image"] } });
    // The roster's default and its other models run; anything else is refused, in plain words that name no model.
    await expect(enqueueVideoJob({ ...common, body: { prompt: "plain boat", groupId: "ros" } })).resolves.toBeTruthy();
    await expect(enqueueVideoJob({ ...common, body: { prompt: "fast boat", groupId: "ros", modelOverride: { provider: "fal", id: "bytedance/seedance-2.0/fast/reference-to-video" } } })).resolves.toBeTruthy();
    await expect(enqueueVideoJob({ ...common, body: { prompt: "own boat", groupId: "ros", modelOverride: kling } })).rejects.toThrow("That video preview model isn't available here.");
    // A reshoot of a take made before the model left the roster is refused too.
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, { artifactSha256: "b".repeat(64), generationId: "gen_ros" });
    await expect(enqueueVideoJob({ ...common, body: { reshoot: older.id, groupId: "ros" } })).rejects.toThrow("isn't available here");
    const { enqueueImageJob } = await import("./image-api.js");
    await expect(enqueueImageJob({ ...common, body: { prompt: "a boat", groupId: "ros-img", modelOverride: { provider: "replicate", id: "bytedance/seedream-5-pro" } } })).rejects.toThrow("That image model isn't available here.");
    s.db.close();
  });
});

describe("HD mode", () => {
  async function setup(height: number | null) {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
    await s.repository.saveAsset({ id: "ast_draft", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/ast_draft/original.mp4", contentType: "video/mp4", bytes: 1, width: height ? Math.round((height * 16) / 9) : null, height, durationSec: 4, posterKey: null, createdAt: NOW });
    return { s, base: { draftAssetId: "ast_draft", chunked: false, repository: s.repository, roles: picksForTier("medium"), secrets: s.secrets } };
  }

  it.each([[480, "rerender"], [720, "upscale-draft"], [768, "upscale-draft"], [1080, "rerender"], [null, "rerender"]] as const)("defaults a %s-line draft to %s", async (height, mode) => {
    const { s, base } = await setup(height);
    expect(await chooseHdMode(base)).toBe(mode);
    s.db.close();
  });

  it("measures a portrait draft by its short side", async () => {
    const { s, base } = await setup(720);
    await s.repository.saveAsset({ id: "ast_portrait", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/ast_portrait/original.mp4", contentType: "video/mp4", bytes: 1, width: 720, height: 1280, durationSec: 4, posterKey: null, createdAt: NOW });
    expect(await chooseHdMode({ ...base, draftAssetId: "ast_portrait" })).toBe("upscale-draft");
    await s.repository.saveAsset({ id: "ast_small_portrait", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/ast_small_portrait/original.mp4", contentType: "video/mp4", bytes: 1, width: 480, height: 854, durationSec: 4, posterKey: null, createdAt: NOW });
    expect(await chooseHdMode({ ...base, draftAssetId: "ast_small_portrait" })).toBe("rerender");
    s.db.close();
  });

  it("finishes a small photoreal draft by restoration when the final model cannot make 1080p", async () => {
    const { s, base } = await setup(480);
    expect(await chooseHdMode({ ...base, photoreal: true, finalNative1080: false })).toBe("upscale-draft");
    expect(await chooseHdMode({ ...base, photoreal: true, finalNative1080: true })).toBe("rerender");
    expect(await chooseHdMode({ ...base, photoreal: false, finalNative1080: false })).toBe("rerender");
    s.db.close();
  });

  it("honours an explicit choice or refuses it with a reason", async () => {
    const small = await setup(480);
    expect(await chooseHdMode({ ...small.base, requested: "upscale-draft" })).toBe("upscale-draft");
    expect(await chooseHdMode({ ...small.base, requested: "rerender" })).toBe("rerender");
    const full = await setup(1080);
    await expect(chooseHdMode({ ...full.base, requested: "upscale-draft" })).rejects.toThrow(/already at this size/i);
    expect(await chooseHdMode({ ...full.base, requested: "rerender" })).toBe("rerender");
    const pieces = await setup(720);
    expect(await chooseHdMode({ ...pieces.base, chunked: true })).toBe("rerender");
    await expect(chooseHdMode({ ...pieces.base, chunked: true, requested: "upscale-draft" })).rejects.toThrow(/pieces/);
    const keyless = await setup(720);
    keyless.s.secrets.delete("replicate");
    await expect(chooseHdMode({ ...keyless.base, requested: "upscale-draft" })).rejects.toThrow(/key/);
    expect(await chooseHdMode(keyless.base)).toBe("rerender");
    keyless.s.db.close(); small.s.db.close(); full.s.db.close(); pieces.s.db.close();
  });

  it("is frozen into the HD job and shown by the estimate as the upscale alone", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const args = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
    await s.repository.saveAsset({ id: "ast_done", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/ast_done/original.mp4", contentType: "video/mp4", bytes: 1, width: 1280, height: 720, durationSec: 4, posterKey: null, createdAt: NOW });
    const draft = await enqueueVideoJob({ ...args, body: { prompt: "finish me", groupId: "hd-mode" } });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_hd", assetId: "ast_done" });
    const hd = await enqueueVideoJob({ ...args, body: { quality: "final", draftJobId: draft.id, groupId: "hd-mode" } });
    expect((hd.payload as VideoPayload).hdMode).toBe("upscale-draft");
    const forced = await enqueueVideoJob({ ...args, body: { quality: "final", draftJobId: draft.id, groupId: "hd-mode", hdMode: "rerender" } });
    expect((forced.payload as VideoPayload).hdMode).toBe("rerender");
    s.db.close();
  });
});

describe("auto routing", () => {
  function setup() {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("routingMode", "auto");
    const second = (id: string, perSec: number) => ({ model: id, unit: "second" as const, microUsd: Math.round(perSec * 1_000_000) });
    writeRatesCache(s.dataDir, {
      "fal-ai/kling-video/o3/standard/reference-to-video": second("fal-ai/kling-video/o3/standard/reference-to-video", 0.084),
      "alibaba/wan-3.0/reference-to-video": second("alibaba/wan-3.0/reference-to-video", 0.1),
    });
    const args = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256, log: s.log };
    return { s, args };
  }

  it("rule 3: a continue cut goes to H3 Max, freezes the final pick, and HD follows it", async () => {
    const { s, args } = setup();
    const draft = await enqueueVideoJob({ ...args, body: { prompt: "next shot", groupId: "auto", shotCut: "continue" } });
    const p = draft.payload as VideoPayload;
    expect(p.modelOverride).toEqual({ provider: "fal", id: "minimax/h3-max/reference-to-video" });
    expect(p.faceModel).toMatchObject({ provider: "fal", id: "minimax/h3-max/reference-to-video" });
    expect(p.routed).toMatchObject({ rule: 3, final: { provider: "fal", id: "minimax/h3-max/reference-to-video", resolution: "768p" } });
    expect(p.faceNote).toMatch(/^Auto picked/);
    expect((await s.log.list(draft.id)).find((row) => row.action === "router_decision")?.detail).toMatchObject({ mode: "auto", rule: 3 });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(draft.id, claimed!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_auto", assetId: "ast_missing" });
    // Settings change after the draft; HD still follows the frozen pick.
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoFinal: "replicate:kwaivgi/kling-v3-omni-video" });
    const hd = await enqueueVideoJob({ ...args, body: { quality: "final", draftJobId: draft.id, groupId: "auto" } });
    const hp = hd.payload as VideoPayload;
    expect(hp.faceModel).toMatchObject({ provider: "fal", id: "minimax/h3-max/reference-to-video" });
    expect(hp.resolution).toBe("768p");
    expect(hp.routed?.rule).toBe(3);
    s.db.close();
  });

  it("rule 2: real faces use Kling O3 Standard for the draft", async () => {
    const { s, args } = setup();
    await savePng(s, "ast_face");
    const draft = await enqueueVideoJob({ ...args, body: { prompt: "a person walks", groupId: "auto-faces", references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }] } });
    const p = draft.payload as VideoPayload;
    expect(p.routed?.rule).toBe(2);
    expect(p.faceModel?.id).toBe("fal-ai/kling-video/o3/standard/reference-to-video");
    s.db.close();
  });

  it("routes a planned shot every time it is made, and leaves any other take that is tried again on its model", async () => {
    const { s, args } = setup(), shot = await addPlannerShot({ ownerId: "local", prompt: "A van stops.", repository: s.repository });
    const make = async (more: Record<string, unknown>) => ((await enqueueVideoJob({ ...args, body: { prompt: "a van stops", groupId: "auto-again", shotCut: "continue", retry: true, ...more } })).payload as VideoPayload).faceModel?.id;
    expect(await make({ shotId: shot.id, projectId: shot.projectId })).toBe("minimax/h3-max/reference-to-video");
    expect(await make({})).toBe("alibaba/wan-3.0/reference-to-video");
    s.db.close();
  });

  it("rule 7 and the user's own pick leave the job as Settings would make it", async () => {
    const { s, args } = setup();
    const plain = await enqueueVideoJob({ ...args, body: { prompt: "plain", groupId: "auto-plain" } });
    expect((plain.payload as VideoPayload).routed).toBeUndefined();
    expect((plain.payload as VideoPayload).faceModel?.id).toBe("alibaba/wan-3.0/reference-to-video");
    const own = await enqueueVideoJob({ ...args, body: { prompt: "chained but mine", groupId: "auto-own", shotCut: "continue", modelOverride: { provider: "fal", id: "alibaba/wan-3.0/reference-to-video" } } });
    expect((own.payload as VideoPayload).routed).toBeUndefined();
    s.db.close();
  });

  it("falls back to Settings when no routed model is available", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:bytedance/seedance-2.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" });
    s.settings.set("routingMode", "auto");
    const args = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256, log: s.log };
    // Every continue-cut model in the policy is on fal and only a Replicate key is saved.
    const job = await enqueueVideoJob({ ...args, body: { prompt: "next shot", groupId: "auto-fallback", shotCut: "continue" } });
    expect((job.payload as VideoPayload).routed).toBeUndefined();
    expect((job.payload as VideoPayload).faceModel?.id).toBe("bytedance/seedance-2.0");
    // The person is told Auto stepped aside, not left to guess.
    expect((job.payload as VideoPayload).faceNote).toMatch(/^Auto could not pick a model: .*Using your Settings model\.$/);
    s.db.close();
  });
});

describe("shadow routing", () => {
  it("logs what the router would pick without changing the job", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const args = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256, log: s.log };
    const job = await enqueueVideoJob({ ...args, body: { prompt: "shadow boat", groupId: "shadow" } });
    const rows = (await s.log.list(job.id)).filter((row) => row.action === "router_decision");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toMatchObject({ mode: "shadow", rule: 7 });
    expect((job.payload as VideoPayload).faceModel?.id).toBe("alibaba/wan-3.0/reference-to-video");
    // A chained shot logs the rule it would use.
    const chained = await enqueueVideoJob({ ...args, body: { prompt: "chained boat", groupId: "shadow", shotCut: "continue", mode: "text" } });
    expect((await s.log.list(chained.id)).find((row) => row.action === "router_decision")?.detail).toMatchObject({ rule: 3, final: "fal:minimax/h3-max/reference-to-video" });
    // Auto mode is a different feature: no shadow row.
    s.settings.set("routingMode", "auto");
    const auto = await enqueueVideoJob({ ...args, body: { prompt: "auto boat", groupId: "shadow" } });
    expect((await s.log.list(auto.id)).some((row) => row.action === "router_decision")).toBe(false);
    s.db.close();
  });
});

describe("identical takes", () => {
  it("offers a finished take with the same inputs, and a new take on request", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const args = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
    // As the app queues it: a job is saved with the screen it was started on, which a new request does not say yet.
    const first = await runStartedFrom("create", () => enqueueVideoJob({ ...args, queue: stampStart(s.jobQueue), body: { prompt: "walk", groupId: "group_one" } }));
    expect(jobStartOf(first.payload)).toBe("create");
    // Not finished yet: nothing to reuse.
    expect((await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_two" } })).id).not.toBe(first.id);
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.repository.saveAsset({ id: "ast_done", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/ast_done/original.mp4", contentType: "video/mp4", bytes: 1, width: null, height: null, durationSec: 4, posterKey: null, createdAt: NOW });
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, { assetId: "ast_done", artifactSha256: "a".repeat(64), generationId: "gen_done" });
    const done = claimed!.id;
    const err = await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_three" } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SameInputsError);
    expect((err as SameInputsError).job.id).toBe(done);
    // A different prompt, or an explicit seed, is a different request.
    await expect(enqueueVideoJob({ ...args, body: { prompt: "run", groupId: "group_three" } })).resolves.toBeTruthy();
    await expect(enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_three", seed: 7 } })).resolves.toBeTruthy();
    const fresh = await enqueueVideoJob({ ...args, body: { prompt: "walk", groupId: "group_three", newTake: true } });
    expect(fresh.id).not.toBe(done);
    s.db.close();
  });
});

describe("generation input readiness", () => {
  it.each([
    { output: "video", mode: "style", useAs: "keyframe", message: /choose a style pack/i },
    { output: "still", mode: "style", useAs: "keyframe", message: /choose a style pack/i },
    { output: "still", mode: "image", useAs: "keyframe", message: /add a reference/i },
    { output: "still", mode: "text", useAs: "edit", message: /add a reference/i },
  ])("does not enqueue $output $mode/$useAs without its required input", async ({ output, mode, useAs, message }) => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const deps = { ownerId: "local", body: { prompt: "A boat", groupId: "group_inputs", mode, useAs }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
    const { enqueueImageJob } = await import("./image-api.js");
    await expect(output === "still" ? enqueueImageJob(deps) : enqueueVideoJob(deps)).rejects.toThrow(message);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toEqual([]);
  });

  it("combines a pack with still references and a video start frame plus references", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await savePng(s, "ast_character");
    await savePng(s, "ast_start");
    const references = [{ source: { type: "asset" as const, id: "ast_character" }, role: "identity" as const, strength: 0.8 }];
    const deps = { ownerId: "local", body: { prompt: "A boat", groupId: "group_mix", mode: "image", stylePresetId: "cel", references, startImageAssetId: "ast_start" }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
    const { enqueueImageJob } = await import("./image-api.js");
    const still = await enqueueImageJob(deps);
    const video = await enqueueVideoJob(deps);
    for (const job of [still, video]) {
      expect(job.payload.stylePresetId).toBe("cel");
      expect(job.payload.references).toEqual(references);
      expect(job.payload.prompt).toContain("clean ink lines, flat color, cel look");
    }
    expect(video.payload.startImageAssetId).toBe("ast_start");
    expect(video.payload.mode).toBe("image");
  });
});

it("applies view angles only to still subject edits", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  await savePng(s, "ast_subject");
  const { enqueueImageJob } = await import("./image-api.js");
  const deps = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  for (const useAs of ["keyframe", "sheet", "first", "last", "edit"] as const) {
    for (const role of ["identity", "style"] as const) {
      const job = await enqueueImageJob({ ...deps, body: { groupId: `group_view_${useAs}_${role}`, prompt: "A paper boat", useAs, viewAngleId: "side", references: [{ source: { type: "asset", id: "ast_subject" }, role, strength: 1 }] } });
      const applies = useAs === "edit" && role === "identity";
      expect(job.payload.viewAngleId).toBe(applies ? "side" : null);
      expect(job.payload.prompt.includes("side view")).toBe(applies);
    }
  }
});

it("rejects avatars with a style before enqueueing stills or clips", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  s.secrets.set("replicate", Buffer.from("fake-token"));
  s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  const { enqueueImageJob } = await import("./image-api.js");
  const avatar = { source: { type: "avatar" as const, id: "avatar-a" }, role: "identity" as const, strength: 1 };
  const picture = { source: { type: "asset" as const, id: "photo-a" }, role: "style" as const, strength: 1 };
  const deps = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
  for (const enqueue of [enqueueImageJob, enqueueVideoJob]) {
    for (const inputs of [{ references: [avatar, picture] }, { references: [avatar], stylePresetId: "cel" }]) {
      await expect(enqueue({ ...deps, body: { prompt: "Walk", groupId: "family-check", ...inputs } })).rejects.toThrow("Avatars keep their own look.");
    }
  }
  expect((await s.jobQueue.list({ ownerId: "local" }, { limit: 20 })).items).toHaveLength(0);
  s.db.close();
});

describe("real-face enqueue", () => {
  it("swaps Fal High Seedance to an eligible 480p face model", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("high"));
    await savePng(s, "ast_face");
    const job = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walk",
        groupId: "group_face_swap",
        references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    const payload = job.payload as VideoPayload;
    expect(payload.model).toBe("alibaba/wan-3.0/reference-to-video");
    expect(payload.faceNote).toBe("Seedance can't take real faces, so this take uses Wan 3.0");
    expect(payload.requestedModel).toContain("seedance");
    s.db.close();
  });

  it("queues a zero-spend Failed-card reason when no eligible face model remains", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", {
      ...picksForTier("high"),
      videoPreview: encodeRolePick("fal", "bytedance/seedance-2.0/fast/reference-to-video"),
    });
    await savePng(s, "ast_face");
    const failed = await enqueueVideoJob({
        ownerId: "local",
        body: {
          prompt: "walk",
          groupId: "group_face_none",
          references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }],
          rejectedFaceModels: [
            "alibaba/wan-3.0/reference-to-video",
            "fal-ai/kling-video/o3/standard/reference-to-video",
            "fal-ai/kling-video/o3/pro/reference-to-video",
            "kling/v4/reference-to-video",
            "alibaba/happy-wan/image-to-video",
            "pixverse/v7/image-to-video",
            "kling/v4.5-preview/image-to-video",
          ],
        },
        queue: s.jobQueue,
        settings: s.settings,
        secrets: s.secrets,
        repository: s.repository,
        gates: s.gates,
        hash: nodeSha256,
      });
    expect(failed.payload.routingError?.message).toMatch(/verified real-face support/);
    expect((await s.jobQueue.list({ ownerId: "local" })).items).toHaveLength(1);
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    const handler = createVideoHandler(() => { throw new Error("Provider dependencies must not be accessed"); });
    try { await handler(claimed, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal); throw new Error("Expected routing failure"); }
    catch (error) {
      expect(isRiffError(error, "invalid_input")).toBe(true);
      if (!isRiffError(error)) throw error;
      await s.jobQueue.fail(claimed.id, claimed.claimToken, error.toJobError());
    }
    expect((await s.jobQueue.get(failed.id))!.status).toBe("failed");
    expect(await s.ledger.openCount({ jobId: failed.id, kind: "call" })).toBe(0);

    s.db.close();
  });

  it("counts a likeness retry against the source job retry cap", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("budget", { perJobCalls: 8, perProjectCalls: 40, perJobRetries: 1, perProjectRetries: 12 });
    await savePng(s, "ast_face");
    const first = await enqueueVideoJob({
      ownerId: "local",
      body: {
        prompt: "walk",
        groupId: "group_face_cap",
        references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }],
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      ledger: s.ledger,
      hash: nodeSha256,
    });
    const body = {
      prompt: "walk",
      groupId: "group_face_cap_retry",
      retry: true,
      reshoot: first.id,
      rejectedFaceModels: ["fal-ai/kling-video/o3/standard/reference-to-video"],
      references: [{ source: { type: "asset" as const, id: "ast_face" }, role: "identity" as const, strength: 1 }],
    };
    const deps = {
      ownerId: "local",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      ledger: s.ledger,
      hash: nodeSha256,
    };
    const second = await enqueueVideoJob({ ...deps, body });
    expect(second.id).not.toBe(first.id);
    expect((second.payload as VideoPayload).references).toEqual(first.payload.references);
    await expect(enqueueVideoJob({ ...deps, body: { ...body, groupId: "group_face_cap_retry2" } })).rejects.toThrow(/retry cap/i);
    s.db.close();
  });
});

describe("several drafts of a Planner shot", () => {
  function setup(takes: number) {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, draftTakes: takes });
    const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, ledger: s.ledger, hash: nodeSha256 };
    return { s, common };
  }
  const videos = async (s: ReturnType<typeof openLocal>) => (await s.jobQueue.list({ ownerId: "local", kind: ["video"] })).items;

  it("makes the set with its own seeds, and only the first carries on or joins the cut", async () => {
    const { s, common } = setup(3);
    const first = await enqueueVideoJob({ ...common, body: { prompt: "A boat drifts", groupId: "takes-a", shotId: "sht_takes", projectId: "prj_takes" } });
    const all = await videos(s);
    expect(all).toHaveLength(3);
    const sets = all.map((job) => (job.payload as VideoPayload).takeSet);
    expect(new Set(sets.map((set) => set?.id)).size).toBe(1);
    expect(sets.map((set) => set?.index).sort()).toEqual([1, 2, 3]);
    expect(new Set(all.map((job) => (job.payload as VideoPayload).seed)).size).toBe(3);
    expect((first.payload as VideoPayload).takeSet?.index).toBe(1);
    for (const job of all.filter((row) => row.id !== first.id)) expect(job.payload).toMatchObject({ thenShotId: null, joinAfter: false });
    s.db.close();
  });

  it("makes one take where the next shot continues from this one, or when Settings asks for one", async () => {
    const { s, common } = setup(3);
    await enqueueVideoJob({ ...common, body: { prompt: "A boat drifts", groupId: "takes-b", shotId: "sht_chain", thenShotId: "sht_next", projectId: "prj_takes" } as never });
    expect(await videos(s)).toHaveLength(1);
    s.db.close();
    const one = setup(1);
    await enqueueVideoJob({ ...one.common, body: { prompt: "A boat drifts", groupId: "takes-c", shotId: "sht_one", projectId: "prj_takes" } });
    expect(await videos(one.s)).toHaveLength(1);
    expect(((await videos(one.s))[0]!.payload as VideoPayload).takeSet).toBeUndefined();
    one.s.db.close();
  });

  it("refuses the whole set when it would pass the project's call cap, before anything is queued", async () => {
    const { s, common } = setup(4);
    s.settings.set("budget", { perJobCalls: 8, perProjectCalls: 3, perJobRetries: 3, perProjectRetries: 12 });
    await expect(enqueueVideoJob({ ...common, body: { prompt: "A boat drifts", groupId: "takes-d", shotId: "sht_cap", projectId: "prj_cap" } })).rejects.toThrow("4 takes of this shot would pass the project's call cap.");
    expect(await videos(s)).toHaveLength(0);
    s.db.close();
  });
});
