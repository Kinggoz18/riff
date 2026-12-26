import { emptyWorld } from "../planner/world.js";
import type { SequenceClip } from "../editor/sequence.js";
import type { Repository } from "../repository.js";
import type { Asset, Avatar, Generation, Project, Reference, Shot } from "../types.js";
import { newContext, type ContractContext } from "./context.js";
import { allPages, assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";

export const project = (id: string, ownerId = "u1", updatedAt = T0, title = "A"): Project => ({
  id,
  ownerId,
  title,
  aspectRatio: "16:9",
  world: emptyWorld(),
  createdAt: T0,
  updatedAt,
});

export const shot = (id: string, projectId: string, index: number, over: Partial<Shot> = {}): Shot => ({
  id, projectId, index, title: id, prompt: "", durationSec: 4, cameraPresetId: null, stylePresetId: null,
  startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: "continue",
  references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: T0, updatedAt: T0, ...over,
});

const asset = (id: string, kind: Asset["kind"] = "image", createdAt = T0): Asset => ({
  id, ownerId: "u1", kind, source: "upload", storageKey: `assets/u1/${id}/original`, contentType: kind === "image" ? "image/png" : "video/mp4",
  bytes: 10, width: 1, height: 1, durationSec: null, posterKey: null, createdAt,
});

const reference = (id: string, kind: Reference["kind"] = "character", createdAt = T0): Reference => ({
  id, ownerId: "u1", kind, name: id, notes: "", assetIds: [], createdAt, updatedAt: createdAt,
});

const avatar = (id: string, createdAt = T0, ownerId = "u1", views: Avatar["views"] = []): Avatar => ({
  id,
  ownerId,
  name: id,
  look: "a paper boat skipper",
  stylePackId: null,
  traits: {},
  sourceAssetId: null,
  locked: true,
  views,
  createdAt,
  updatedAt: createdAt,
});

const generation = (id: string, createdAt = T0, ownerId = "u1"): Generation => ({
  id,
  ownerId,
  kind: "video",
  prompt: "walk",
  model: "preview",
  params: { mode: "text", quality: "draft" },
  references: [],
  jobId: null,
  outputAssetId: null,
  seed: null,
  sourceAssetId: null,
  recastMode: null,
  motionGuide: null,
  draftSha256: null,
  createdAt,
});

export function repositoryContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Repository>>): void {
  t.describe("Repository contract", () => {
    const r = withSubject(t, () => make(newContext()));

    t.it("returns null for missing ids", async () => {
      assert((await r().getUser("missing")) === null, "user");
      assert((await r().getProject("missing")) === null, "project");
      assert((await r().getShot("missing")) === null, "shot");
      assert((await r().getAsset("missing")) === null, "asset");
      assert((await r().getReference("missing")) === null, "reference");
      assert((await r().getAvatar("missing")) === null, "avatar");
    });

    t.it("upserts and returns the stored record", async () => {
      const p = project("p1");
      assertEqual(await r().saveProject(p), p, "save returns the record");
      assertEqual(await r().saveProject({ ...p, title: "B" }), { ...p, title: "B" }, "upsert replaces");
      assertEqual(await r().getProject("p1"), { ...p, title: "B" }, "get returns the latest");
      assertEqual(await r().saveUser({ id: "u1", name: "You" }), { id: "u1", name: "You" }, "user upsert");
    });

    t.it("keeps whether a person chose the project's format", async () => {
      const p = project("fmt");
      assertEqual((await r().saveProject(p)).aspectSource, undefined, "a project made before the choice stays unmarked");
      assertEqual((await r().getProject("fmt"))?.aspectSource, undefined, "and reads back unmarked");
      await r().saveProject({ ...p, aspectRatio: "9:16", aspectSource: "user" });
      const got = await r().getProject("fmt");
      assertEqual([got?.aspectRatio, got?.aspectSource], ["9:16", "user"], "the choice is stored");
    });

    t.it("scopes projects to the owner, newest first, paging every record once", async () => {
      for (let i = 0; i < 7; i++) await r().saveProject(project(`p${i}`, "u1", T0));
      await r().saveProject(project("late", "u1", T1));
      await r().saveProject(project("other", "u2", T1));
      const all = await allPages((cursor) => r().listProjects("u1", cursor === undefined ? { limit: 3 } : { limit: 3, cursor }));
      assertEqual(all.map((p) => p.id), ["late", "p6", "p5", "p4", "p3", "p2", "p1", "p0"], "updatedAt desc then id desc, no repeats");
    });

    t.it("clamps the page size and rejects a bad cursor", async () => {
      for (let i = 0; i < 205; i++) await r().saveProject(project(`p${String(i).padStart(3, "0")}`));
      const page = await r().listProjects("u1", { limit: 500 });
      assert(page.items.length === 200 && page.nextCursor !== null, "limit clamps to 200");
      await assertRejects(r().listProjects("u1", { cursor: "not a cursor" }), "invalid_input", "bad cursor");
      await assertRejects(r().listProjects("u1", { limit: 0 }), "invalid_input", "limit 0");
    });

    t.it("writes project memory on the exact revision and rejects a stale or over-pinned write", async () => {
      await r().saveProject(project("pm"));
      const item = { id: "c1", name: "Mara", kind: "person" as const, sourceId: null, sheetAssetId: null, viewAssetIds: [], description: "", pin: "always" as const, references: [], identityAssets: [] };
      const first = await r().updateProjectMemory("u1", "pm", 0, { cast: [item] });
      assertEqual([first.revision, first.cast.length], [1, 1], "revision moves on");
      assertEqual((await r().getProject("pm"))?.world.memory?.cast[0]?.name, "Mara", "stored with the project");
      await assertRejects(r().updateProjectMemory("u1", "pm", 0, { cast: [] }), "conflict", "stale revision");
      await assertRejects(r().updateProjectMemory("u2", "pm", 1, { cast: [] }), "not_found", "other owner");
      const nine = Array.from({ length: 9 }, (_, i) => ({ ...item, id: `c${i}`, name: `N${i}` }));
      await assertRejects(r().updateProjectMemory("u1", "pm", 1, { cast: nine }), "invalid_input", "nine always-pinned items");
      assertEqual((await r().getProject("pm"))?.world.memory?.revision, 1, "a rejected write changes nothing");
    });

    t.it("records, lists and resets learning verdicts for one owner", async () => {
      const v = (id: string, ownerId = "u1", takeId = "t1") => ({ id, ownerId, takeId, specHash: "h", model: "m", promptHash: "p", scores: { identity: 90, realism: null }, verdict: "kept" as const, note: "", createdAt: T0 });
      await r().recordVerdict(v("v1"));
      await r().recordVerdict(v("v2", "u1", "t2"));
      await r().recordVerdict(v("v3", "u2"));
      assertEqual((await r().listVerdicts("u1")).map((x) => x.id), ["v2", "v1"], "owner rows, newest id first");
      assertEqual((await r().listVerdicts("u1", { takeId: "t1" })).map((x) => x.id), ["v1"], "filter by take");
      assertEqual((await r().listVerdicts("u1"))[1]?.scores, { identity: 90, realism: null }, "null axes survive");
      assertEqual(await r().resetVerdicts("u1"), 2, "reset counts rows");
      assertEqual(await r().resetVerdicts("u1"), 0, "reset is idempotent");
      assertEqual((await r().listVerdicts("u2")).length, 1, "other owners keep theirs");
    });

    t.it("keeps a shot's end picture and clears it", async () => {
      await r().saveProject(project("pe"));
      await r().insertShot(shot("se", "pe", 0));
      assertEqual((await r().getShot("se"))?.endImageAssetId ?? null, null, "none at first");
      await r().updateShot("se", { endImageAssetId: "ast_end" });
      assertEqual((await r().getShot("se"))?.endImageAssetId, "ast_end", "stored");
      await r().updateShot("se", { endImageAssetId: null });
      assertEqual((await r().getShot("se"))?.endImageAssetId ?? null, null, "cleared");
    });

    t.it("rejects invalid records", async () => {
      await assertRejects(r().saveProject({ ...project("p1"), title: " " }), "invalid_input", "empty title");
      await r().saveProject(project("p1"));
      await assertRejects(r().insertShot(shot("s0", "p1", 0, { durationSec: 0 })), "invalid_input", "zero duration");
      const bad = shot("s1", "p1", 0, { references: [{ source: { type: "reference", id: "r1" }, role: "identity", strength: 1.5 }] });
      await assertRejects(r().insertShot(bad), "invalid_input", "strength above 1");
    });

    t.it("keeps shot indices dense through insert, move and delete", async () => {
      await r().saveProject(project("p1"));
      await r().insertShot(shot("a", "p1", 0));
      await r().insertShot(shot("b", "p1", 1));
      await r().insertShot(shot("c", "p1", 99));
      await r().insertShot(shot("x", "p1", 1));
      const order = async () => (await allPages((cursor) => r().listShots("p1", cursor === undefined ? {} : { cursor }))).map((s) => `${s.index}:${s.id}`);
      assertEqual(await order(), ["0:a", "1:x", "2:b", "3:c"], "insert shifts later shots and clamps past the end");
      await r().moveShot("c", 0);
      assertEqual(await order(), ["0:c", "1:a", "2:x", "3:b"], "move keeps indices dense");
      await r().deleteShot("x");
      await r().deleteShot("x");
      assertEqual(await order(), ["0:c", "1:a", "2:b"], "delete re-densifies and is idempotent");
      await assertRejects(r().moveShot("missing", 0), "not_found", "move unknown shot");
    });

    t.it("patches shots without touching position", async () => {
      await r().saveProject(project("p1"));
      await r().insertShot(shot("a", "p1", 0));
      const s = await r().updateShot("a", { prompt: "rain", cameraPresetId: "push-in", updatedAt: T1 });
      assert(s.prompt === "rain" && s.cameraPresetId === "push-in" && s.index === 0 && s.updatedAt === T1, "patch merges");
      assertEqual(await r().getShot("a"), s, "patch is stored");
      await assertRejects(r().updateShot("missing", { prompt: "x" }), "not_found", "patch unknown shot");
    });

    t.it("changes part of a shot's settings on the shot as it is then, so two changes at once are both kept", async () => {
      await r().saveProject(project("p1"));
      await r().insertShot(shot("a", "p1", 0));
      await r().updateShot("a", { specPart: { model: { provider: "fal", id: "owner/one" }, durationSec: 4 } });
      await Promise.all([r().updateShot("a", { specPart: { model: null } }), r().updateShot("a", { specPart: { durationSec: 6 }, prompt: "rain" }), r().updateShot("a", { specPart: { aspect: "16:9" } })]);
      const s = await r().getShot("a");
      assertEqual([s?.spec?.model ?? null, s?.spec?.durationSec, s?.spec?.aspect, s?.prompt], [null, 6, "16:9", "rain"], "each part lands and none is undone");
      assert(!("specPart" in (s as object)), "the part itself is not stored");
    });

    t.it("trim out before in is invalid", async () => {
      await r().saveProject(project("p1"));
      await r().insertShot(shot("a", "p1", 0));
      const stored = await r().getShot("a");
      assert(stored?.trimInMs === 0 && stored.trimOutMs === null, "existing shot rows default trim_in_ms to 0");
      await assertRejects(r().updateShot("a", { trimInMs: 800, trimOutMs: 400 }), "invalid_input", "The out point is before the in point.");
      await assertRejects(r().insertShot(shot("b", "p1", 1, { trimInMs: 200, trimOutMs: 200 })), "invalid_input", "equal in and out");
    });

    t.it("deletes projects idempotently, with their shots", async () => {
      await r().saveProject(project("p1"));
      await r().insertShot(shot("a", "p1", 0));
      await r().deleteProject("p1");
      await r().deleteProject("p1");
      assert((await r().getProject("p1")) === null && (await r().getShot("a")) === null, "project and shots gone");
    });

    t.it("filters assets and references by kind, newest first", async () => {
      await r().saveAsset(asset("i1", "image", T0));
      await r().saveAsset(asset("v1", "video", T1));
      await r().saveAsset(asset("i2", "image", T1));
      await r().saveAsset({ ...asset("g1", "image", T1), source: "generated" });
      assertEqual((await r().listAssets("u1", { kind: "image" })).items.map((a) => a.id), ["i2", "g1", "i1"], "assets by kind");
      assertEqual((await r().listAssets("u1", { source: "generated" })).items.map((a) => a.id), ["g1"], "assets by source");
      await r().saveReference(reference("c1", "character", T0));
      await r().saveReference(reference("s1", "style", T1));
      assertEqual((await r().listReferences("u1", { kind: "style" })).items.map((x) => x.id), ["s1"], "references by kind");
      assertEqual((await r().listReferences("u2")).items, [], "scoped to owner");
      await r().deleteAsset("i1");
      await r().deleteAsset("i1");
      await r().deleteReference("c1");
      assert((await r().getAsset("i1")) === null && (await r().getReference("c1")) === null, "deleted");
    });

    t.it("keeps where in a film a file belongs, and lists files by film", async () => {
      await r().saveProject(project("p1")); await r().saveProject(project("p2")); await r().saveProject({ ...project("p9"), ownerId: "u2" });
      await r().insertShot(shot("a", "p1", 0));
      const made = (id: string, place: Asset["place"], at = T0): Asset => ({ ...asset(id, "image", at), source: "generated", ...(place ? { place } : {}) });
      const start = made("start", { projectId: "p1", shotId: "a", part: "start" });
      await r().saveAsset(start);
      await r().saveAsset(made("end", { projectId: "p1", shotId: "a", part: "end" }, T1));
      await r().saveAsset(made("face", { projectId: "p2", shotId: null, part: "cast" }));
      await r().saveAsset(made("loose", undefined));
      await r().saveAsset(made("orphan", { projectId: "gone", shotId: "x", part: "clip" }));
      await r().saveAsset(made("notmine", { projectId: "p9", shotId: null, part: "film" }));
      assertEqual(await r().getAsset("start"), start, "read back with its place");
      const ids = async (projectId: string | null) => (await r().listAssets("u1", { projectId, kinds: ["image"], sources: ["generated"] })).items.map((a) => a.id);
      assertEqual(await ids("p1"), ["end", "start"], "one film's files");
      assertEqual(await ids(null), ["orphan", "notmine", "loose"], "files of no film the owner has");
      const want = { kinds: ["image" as const], sources: ["generated" as const] };
      assertEqual(await r().assetProjects("u1", want), [
        { projectId: "p1", title: (await r().getProject("p1"))!.title, shots: 1, items: 2, latestAt: T1, pictures: ["end", "start"] },
        { projectId: "p2", title: (await r().getProject("p2"))!.title, shots: 0, items: 1, latestAt: T0, pictures: ["face"] },
      ], "the owner's films, newest file first");
      assertEqual(await r().assetProjects("u2", want), [], "a film with another owner's file is not listed for its owner");
      assertEqual(await r().assetProjects("u1", { ...want, sources: ["upload"] }), [], "only films with such files");
      await r().trashAsset("start", T1);
      assertEqual((await r().getTrashedAsset("start"))?.place, start.place, "Trash keeps it");
      assertEqual(await r().restoreAsset("start"), start, "and gives it back");
      await assertRejects(r().saveAsset({ ...asset("bad"), place: { projectId: "", shotId: null, part: "clip" } }), "invalid_input", "a place with no film");
    });

    t.it("moves a trashed asset out of every read until it is restored, keeping its bytes", async () => {
      // The name sits right after the id, where stores put it, as the check compares records as JSON.
      const { id: _id, ...rest } = asset("t1", "video", T0);
      const poster = "assets/u1/t1/poster.png";
      const kept: Asset = { id: "t1", name: "Beach", ...rest, durationSec: 4, posterKey: poster };
      await r().saveAsset(kept);
      await r().saveAsset(asset("t2", "image", T1));
      await r().trashAsset("t1", T1);
      await r().trashAsset("t1", T1);
      await r().trashAsset("missing", T1);
      assert((await r().getAsset("t1")) === null, "a trashed asset is not read");
      assertEqual((await r().listAssets("u1")).items.map((a) => a.id), ["t2"], "nor listed");
      assertEqual(await r().getTrashedAsset("t1"), { ...kept, trashedAt: T1 }, "trash keeps the row as it was");
      assert(await r().storageKeyInUse(kept.storageKey), "its file stays in use");
      assert(await r().storageKeyInUse(poster), "and its poster");
      assertEqual(await r().restoreAsset("t1"), kept, "restoring returns the asset unchanged");
      assertEqual(await r().getAsset("t1"), kept, "and it reads again");
      assert((await r().getTrashedAsset("t1")) === null && (await r().restoreAsset("t1")) === null, "no longer in trash");
    });

    t.it("purges a trashed asset for good and lists trash per owner, newest first, and by age for the purge", async () => {
      await r().saveAsset(asset("old", "image", T0));
      await r().saveAsset(asset("new", "image", T0));
      await r().saveAsset({ ...asset("theirs", "image", T0), ownerId: "u2", storageKey: "assets/u2/theirs/original" });
      await r().trashAsset("old", T0);
      await r().trashAsset("new", T1);
      await r().trashAsset("theirs", T0);
      assertEqual((await r().listTrash("u1")).items.map((a) => a.id), ["new", "old"], "newest trashed first");
      assertEqual((await r().listTrash("u2")).items.map((a) => a.id), ["theirs"], "scoped to owner");
      const all = await allPages((cursor) => r().listTrash("u1", cursor === undefined ? { limit: 1 } : { limit: 1, cursor }));
      assertEqual(all.map((a) => a.id), ["new", "old"], "pages walk every row once");
      assertEqual((await r().listTrashedBefore(T1, 10)).map((a) => a.id), ["old", "theirs"], "due rows of every owner, oldest first");
      assertEqual((await r().listTrashedBefore(T1, 1)).length, 1, "at most the limit");
      const purged = await r().purgeTrashedAsset("old");
      assert(purged?.id === "old" && purged.trashedAt === T0, "purge returns the row");
      assert((await r().getTrashedAsset("old")) === null && (await r().purgeTrashedAsset("old")) === null, "purged for good");
      assert(!(await r().storageKeyInUse("assets/u1/old/original")), "its file is free to remove");
    });

    t.it("requires a project, rejects a duplicate shot, and does not cascade other records", async () => {
      await assertRejects(r().insertShot(shot("a", "missing", 0)), "not_found", "shot needs a project");
      await r().saveProject(project("p1"));
      await r().saveAsset(asset("keep"));
      await r().insertShot(shot("a", "p1", 0, {
        startImageAssetId: "keep",
        references: [{ source: { type: "reference", id: "ref" }, role: "identity", strength: 1 }],
      }));
      await assertRejects(r().insertShot(shot("a", "p1", 1)), "conflict", "duplicate shot");
      await r().saveReference(reference("ref"));
      await r().deleteAsset("keep");
      await r().deleteReference("ref");
      const kept = await r().getShot("a");
      assert(kept?.startImageAssetId === "keep" && kept.references[0]?.source.id === "ref", "shot keeps the ids");
      await r().saveAsset(asset("keep"));
      await r().deleteProject("p1");
      assert((await r().getShot("a")) === null && (await r().getAsset("keep")) !== null, "project delete leaves assets");
      await assertRejects(r().saveAsset({ ...asset("bad"), storageKey: "../nope" }), "invalid_input", "unsafe storage key");
    });

    t.it("generation round trip", async () => {
      const row = generation("g1");
      assertEqual(await r().saveGeneration(row), row, "save returns the record");
      assertEqual(await r().getGeneration("g1"), row, "get returns the stored row");
      assertEqual(await r().saveGeneration({ ...row, prompt: "later" }), { ...row, prompt: "later" }, "upsert replaces");
    });

    t.it("generation pages are stable", async () => {
      for (let i = 0; i < 4; i++) await r().saveGeneration(generation(`g${i}`, T0));
      await r().saveGeneration(generation("late", T1));
      await r().saveGeneration(generation("other", T1, "u2"));
      const all = await allPages((cursor) => r().listGenerations("u1", cursor === undefined ? { limit: 2 } : { limit: 2, cursor }));
      assertEqual(all.map((g) => g.id), ["late", "g3", "g2", "g1", "g0"], "createdAt desc then id desc");
    });

    t.it("deleting an asset keeps the generation", async () => {
      await r().saveAsset(asset("keep"));
      const row = generation("g1");
      row.outputAssetId = "keep";
      row.references = [{ source: { type: "asset", id: "keep" }, role: "identity", strength: 1 }];
      await r().saveGeneration(row);
      await r().deleteAsset("keep");
      const kept = await r().getGeneration("g1");
      assert(kept?.outputAssetId === "keep" && kept.references[0]?.source.id === "keep", "generation keeps the ids");
    });

    t.it("deleting a reference does not change references_json", async () => {
      await r().saveReference(reference("ref"));
      const row = generation("g1");
      row.references = [{ source: { type: "reference", id: "ref" }, role: "identity", strength: 0.8 }];
      await r().saveGeneration(row);
      await r().deleteReference("ref");
      const kept = await r().getGeneration("g1");
      assertEqual(kept?.references, row.references, "generation list is unchanged");
    });

    t.it("avatar round trip", async () => {
      const row = avatar("a1", T0, "u1", [{ id: "v1", label: "Front", assetId: "keep", position: 0 }]);
      assertEqual(await r().saveAvatar(row), row, "save returns the record");
      assertEqual(await r().getAvatar("a1"), row, "get returns the stored row");
      assertEqual(await r().saveAvatar({ ...row, name: "Hero" }), { ...row, name: "Hero" }, "upsert replaces");
    });

    t.it("avatar pages are stable", async () => {
      for (let i = 0; i < 4; i++) await r().saveAvatar(avatar(`a${i}`, T0));
      await r().saveAvatar(avatar("late", T1));
      await r().saveAvatar(avatar("other", T1, "u2"));
      const all = await allPages((cursor) => r().listAvatars("u1", cursor === undefined ? { limit: 2 } : { limit: 2, cursor }));
      assertEqual(all.map((a) => a.id), ["late", "a3", "a2", "a1", "a0"], "createdAt desc then id desc");
    });

    t.it("delete avatar keeps the asset", async () => {
      await r().saveAsset(asset("keep"));
      await r().saveAvatar(avatar("a1", T0, "u1", [{ id: "v1", label: "Front", assetId: "keep", position: 0 }]));
      await r().deleteAvatar("a1");
      await r().deleteAvatar("a1");
      assert((await r().getAvatar("a1")) === null, "avatar gone");
      assert((await r().getAsset("keep")) !== null, "asset kept");
    });

    t.it("empty name is invalid", async () => {
      await assertRejects(r().saveAvatar({ ...avatar("a1"), name: " " }), "invalid_input", "empty name");
      await assertRejects(r().saveAvatar({ ...avatar("a1"), look: " " }), "invalid_input", "empty look");
    });

    async function sequenceFixture() {
      await r().saveProject(project("sequence"));
      await r().insertShot(shot("authored", "sequence", 0));
      await r().saveAsset({ ...asset("media", "video"), durationSec: 4 });
      const clip: SequenceClip = { id: "clip-a", shotId: "authored", generationId: null, assetId: "media", title: "First", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null };
      return clip;
    }
    t.it("initializes an owned sequence once, preserving an intentionally empty edit", async () => {
      const clip = await sequenceFixture();
      assert((await r().getSequence("u1", "missing")) === null, "missing sequence");
      assert((await r().getSequence("u2", "sequence")) === null, "unowned sequence");
      await assertRejects(r().initializeSequence("u2", "sequence", [clip]), "not_found", "ownership");
      const empty = await r().initializeSequence("u1", "sequence", []);
      assertEqual(await r().initializeSequence("u1", "sequence", [clip]), empty, "empty remains empty");
      assertEqual(empty.clips, [], "no implicit reseed");
    });
    t.it("splits, duplicates, trims, reorders, removes and undoes instances without changing authored media", async () => {
      const clip = await sequenceFixture();
      let state = await r().initializeSequence("u1", "sequence", [clip]);
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "split", clipId: clip.id, newId: "clip-b", atMs: 2000 });
      assertEqual(state.clips.map(c => [c.id, c.trimInMs, c.trimOutMs]), [["clip-a", 0, 2000], ["clip-b", 2000, null]], "source ranges split");
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "duplicate", clipId: "clip-b", newId: "clip-c" });
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "trim", clipId: "clip-c", trimInMs: 2500, trimOutMs: 3500 });
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "move", clipId: "clip-c", toIndex: 0 });
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "remove", clipId: "clip-b" });
      const final = state.clips;
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "undo" });
      assertEqual(state.clips.map(c => c.id), ["clip-c", "clip-a", "clip-b"], "removal undo");
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "redo" });
      assertEqual(state.clips, final, "redo exact");
      assertEqual((await r().getShot("authored"))?.trimInMs, 0, "authored trim unchanged");
      assertEqual((await r().listShots("sequence")).items.length, 1, "no authored duplicates");
      assert((await r().getAsset("media")) !== null, "source asset kept");
      assertEqual((await r().listGenerations("u1")).items, [], "no generated takes created");
    });
    t.it("puts a shot added to the film where it is in the film, not at the end", async () => {
      const clip = await sequenceFixture();
      await r().insertShot(shot("later", "sequence", 1));
      await r().initializeSequence("u1", "sequence", [clip, { ...clip, id: "clip-later", shotId: "later" }]);
      await r().insertShot(shot("between", "sequence", 1));
      await r().insertShot(shot("opening", "sequence", 0));
      assertEqual((await r().listShots("sequence")).items.map(row => row.id), ["opening", "authored", "between", "later"], "film order");
      assertEqual((await r().getSequence("u1", "sequence"))?.clips.map(c => c.shotId), ["opening", "authored", "between", "later"], "timeline order");
    });
    t.it("moves a shot's clips on the timeline with it, as one change, while the timeline plays in the film's order", async () => {
      const clip = await sequenceFixture();
      for (const id of ["second", "third"]) await r().insertShot(shot(id, "sequence", 9));
      const of = (id: string, shotId: string | null) => ({ ...clip, id, shotId });
      const placed = await r().initializeSequence("u1", "sequence", [of("intro", null), of("a", "authored"), of("a2", "authored"), of("cutaway", null), of("b", "second"), of("c", "third")]);
      const timeline = async () => (await r().getSequence("u1", "sequence"))!;
      assertEqual((await r().moveShot("authored", 1)).map(row => row.id), ["second", "authored", "third"], "film order");
      assertEqual((await timeline()).clips.map(c => c.id), ["intro", "cutaway", "b", "a", "a2", "c"], "both pieces go, what has no shot stays");
      assertEqual([(await timeline()).revision, (await timeline()).canUndo], [placed.revision + 1, true], "one change");
      await r().moveShot("authored", 1);
      assertEqual((await timeline()).revision, placed.revision + 1, "a shot put where it is changes nothing");
      const undone = await r().changeSequence("u1", "sequence", placed.revision + 1, { action: "undo" });
      assertEqual(undone.clips, placed.clips, "undone in one step");
      assertEqual((await r().listShots("sequence")).items.map(row => row.id), ["second", "authored", "third"], "the film keeps its order");
      await r().moveShot("third", 0);
      assertEqual(await timeline(), undone, "a timeline in another order than the film stays as it is");
      await assertRejects(r().moveShot("missing", 0), "not_found", "move unknown shot");
      assertEqual(await timeline(), undone, "a refused move changes nothing");
    });
    t.it("rejects stale and invalid sequence writes atomically and clears redo on a new edit", async () => {
      const clip = await sequenceFixture();
      await r().initializeSequence("u1", "sequence", [clip]);
      const changed = await r().changeSequence("u1", "sequence", 0, { action: "trim", clipId: clip.id, trimInMs: 100, trimOutMs: 3000 });
      await assertRejects(r().changeSequence("u1", "sequence", 0, { action: "remove", clipId: clip.id }), "conflict", "stale change");
      for (const bounds of [[-1, 1000], [1000, 1000], [0, 4001]]) await assertRejects(r().changeSequence("u1", "sequence", 1, { action: "trim", clipId: clip.id, trimInMs: bounds[0]!, trimOutMs: bounds[1]! }), "invalid_input", "bounds");
      await assertRejects(r().changeSequence("u1", "sequence", 1, { action: "duplicate", clipId: clip.id, newId: clip.id }), "invalid_input", "duplicate instance id");
      assertEqual(await r().getSequence("u1", "sequence"), changed, "failure changed nothing");
      const undone = await r().changeSequence("u1", "sequence", 1, { action: "undo" });
      assert(undone.canRedo, "redo available");
      const next = await r().changeSequence("u1", "sequence", 2, { action: "duplicate", clipId: clip.id, newId: "different" });
      assert(!next.canRedo, "new edit clears redo");
      await assertRejects(r().changeSequence("u2", "sequence", next.revision, { action: "undo" }), "not_found", "unowned undo");
    });
    t.it("validates sequence media ownership and retains missing historical media through undo", async () => {
      const clip = await sequenceFixture();
      await r().saveAsset({ ...asset("foreign", "video"), ownerId: "u2", durationSec: 4 });
      await r().saveProject(project("elsewhere"));
      await r().insertShot(shot("foreign-shot", "elsewhere", 0));
      await assertRejects(r().initializeSequence("u1", "sequence", [{ ...clip, assetId: "foreign" }]), "invalid_input", "foreign asset");
      await assertRejects(r().initializeSequence("u1", "sequence", [{ ...clip, shotId: "foreign-shot" }]), "invalid_input", "foreign lineage");
      await r().initializeSequence("u1", "sequence", [clip]);
      await r().deleteAsset("media");
      await r().changeSequence("u1", "sequence", 0, { action: "remove", clipId: clip.id });
      const undo = await r().changeSequence("u1", "sequence", 1, { action: "undo" });
      assertEqual(undo.clips, [clip], "missing media remains an instance");
      await r().deleteProject("sequence");
      assert((await r().getSequence("u1", "sequence")) === null, "sequence/history deleted with project");
      assert((await r().getAsset("foreign")) !== null, "unrelated media retained");
    });

    t.it("appends new authored uses and freezes independent duplicates across take changes and replay", async () => {
      await r().saveProject(project("sequence"));
      await r().initializeSequence("u1", "sequence", []);
      await r().insertShot(shot("authored", "sequence", 0));
      let state = (await r().getSequence("u1", "sequence"))!;
      assertEqual(state.clips.map(c => c.shotId), ["authored"], "new shot handed off once");
      await r().saveAsset({ ...asset("one", "video"), durationSec: 4 });
      await r().saveAsset({ ...asset("two", "video"), durationSec: 4 });
      await r().saveGeneration({ ...generation("take-one"), outputAssetId: "one" });
      await r().saveGeneration({ ...generation("take-two"), outputAssetId: "two" });
      await r().updateShot("authored", { latestGenerationId: "take-one" });
      state = (await r().getSequence("u1", "sequence"))!;
      assertEqual(state.clips[0]?.assetId, "one", "initial media becomes playable");
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "duplicate", clipId: "authored", newId: "fixed" });
      await r().updateShot("authored", { latestGenerationId: "take-two" });
      state = (await r().getSequence("u1", "sequence"))!;
      assertEqual(state.clips.map(c => c.assetId), ["two", "one"], "duplicate keeps its selected media");
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "undo" });
      await r().updateShot("authored", { latestGenerationId: "take-two" });
      assertEqual(await r().getSequence("u1", "sequence"), state, "replay cannot erase undo");
      await r().resetSequence("u1", "sequence");
      assert((await r().getSequence("u1", "sequence")) === null, "explicit reset drops edit history only");
      assert((await r().getAsset("one")) !== null, "reset keeps media");
      assert((await r().getShot("authored")) !== null, "reset keeps authored shots");
    });

    t.it("applies a finished instance take once without replacing another instance or erasing undo", async () => {
      const clip = await sequenceFixture();
      await r().saveGeneration({ ...generation("finished"), outputAssetId: "media" });
      await r().initializeSequence("u1", "sequence", [clip]);
      let state = await r().changeSequence("u1", "sequence", 0, { action: "duplicate", clipId: clip.id, newId: "other-use" });
      state = (await r().completeSequenceTake("u1", "sequence", "job-a", clip.id, null, "finished"))!;
      assertEqual(state.clips.map(c => c.generationId), ["finished", null], "only the requested instance changes");
      state = await r().changeSequence("u1", "sequence", state.revision, { action: "undo" });
      assertEqual(await r().completeSequenceTake("u1", "sequence", "job-a", clip.id, null, "finished"), state, "replay preserves undo");
      assert((await r().completeSequenceTake("u2", "sequence", "job-b", clip.id, null, "finished")) === null, "unowned completion cannot apply");
    });
  });
}
