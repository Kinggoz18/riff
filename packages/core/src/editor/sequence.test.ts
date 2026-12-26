import { describe, expect, it } from "vitest";
import { MemoryRepository } from "../testing/memory-repository.js";
import { appendAuthoredClip, applySequenceEdit, moveAuthoredClips, normalizeSequenceHistory, sequenceView, shotName, STILL_DEFAULT_MS, STILL_SOURCE_MS, validateSequenceLinks, type SequenceClip, type SequenceHistory } from "./sequence.js";

const clip = { id: "clip", shotId: null, generationId: null, assetId: "asset", title: "Clip", sourceDurationMs: 2000, trimInMs: 0, trimOutMs: null };
const initial = (): SequenceHistory => ({ revision: 0, clips: [clip], canvas: null, overlays: [], music: [], past: [], future: [] });

describe("replacing a clip's take", () => {
  it("keeps a trim the new take still reaches", () => {
    const trimmed = applySequenceEdit(initial(), 0, { action: "trim", clipId: "clip", trimInMs: 200, trimOutMs: 1500 });
    const replaced = applySequenceEdit(trimmed, 1, { action: "replace", clipId: "clip", assetId: "hd", generationId: "gen", sourceDurationMs: 2000 });
    expect(replaced.clips[0]).toMatchObject({ assetId: "hd", trimInMs: 200, trimOutMs: 1500, sourceDurationMs: 2000 });
  });
  it("opens a trim that runs past a shorter take, so the take still fits", () => {
    const trimmed = applySequenceEdit(initial(), 0, { action: "trim", clipId: "clip", trimInMs: 200, trimOutMs: 1500 });
    expect(applySequenceEdit(trimmed, 1, { action: "replace", clipId: "clip", assetId: "cut", generationId: null, sourceDurationMs: 1000 }).clips[0])
      .toMatchObject({ trimInMs: 200, trimOutMs: null, sourceDurationMs: 1000 });
    const late = applySequenceEdit(initial(), 0, { action: "trim", clipId: "clip", trimInMs: 1200, trimOutMs: null });
    expect(applySequenceEdit(late, 1, { action: "replace", clipId: "clip", assetId: "cut", generationId: null, sourceDurationMs: 1000 }).clips[0])
      .toMatchObject({ trimInMs: 0, trimOutMs: null });
  });
});

describe("a shot added to the film", () => {
  const of = (shotId: string) => ({ ...clip, id: `clip-${shotId}`, shotId, title: shotId });
  const film = (...ids: string[]): SequenceHistory => ({ ...initial(), clips: ids.map(of) });
  const shots = (history: SequenceHistory) => history.clips.map((row) => row.shotId);

  it("goes on the timeline where it is in the film", () => {
    expect(shots(appendAuthoredClip(film("a", "b", "c"), of("new"), ["a", "b", "new", "c"]))).toEqual(["a", "b", "new", "c"]);
    expect(shots(appendAuthoredClip(film("a", "b"), of("new"), ["new", "a", "b"]))).toEqual(["new", "a", "b"]);
    expect(shots(appendAuthoredClip(film("a", "b"), of("new"), ["a", "b", "new"]))).toEqual(["a", "b", "new"]);
    const first = appendAuthoredClip(film("a", "b"), of("x"), ["a", "x", "b"]);
    expect(shots(appendAuthoredClip(first, of("y"), ["a", "x", "y", "b"]))).toEqual(["a", "x", "y", "b"]);
  });
  it("follows the nearest shot before it that is still there, else goes before the nearest after it, else last", () => {
    expect(shots(appendAuthoredClip(film("a", "c"), of("new"), ["a", "b", "new", "c"]))).toEqual(["a", "new", "c"]);
    expect(shots(appendAuthoredClip(film("c", "d"), of("new"), ["a", "b", "new", "c", "d"]))).toEqual(["new", "c", "d"]);
    expect(shots(appendAuthoredClip(film(), of("new"), ["a", "new"]))).toEqual(["new"]);
    // The last shot of the film ends the timeline, wherever the person has put the one before it.
    expect(shots(appendAuthoredClip(film("b", "a"), of("new"), ["a", "b", "new"]))).toEqual(["b", "a", "new"]);
    const library: SequenceHistory = { ...initial(), clips: [clip] };
    expect(shots(appendAuthoredClip(library, of("new"), ["a", "new"]))).toEqual([null, "new"]);
  });
  it("comes after the last piece of a split shot, and leaves every clip that was there where the person put it", () => {
    const split = applySequenceEdit(film("a", "b"), 0, { action: "split", clipId: "clip-a", newId: "piece", atMs: 1000 });
    const added = appendAuthoredClip(split, of("new"), ["a", "new", "b"]);
    expect(added.clips.map((row) => row.id)).toEqual(["clip-a", "piece", "clip-new", "clip-b"]);
    expect(applySequenceEdit(added, added.revision, { action: "undo" }).clips).toEqual(split.clips);
    expect(added.past.length).toBe(split.past.length + 1);
    expect(shots(appendAuthoredClip(film("c", "a", "b"), of("new"), ["a", "new", "b", "c"]))).toEqual(["c", "a", "new", "b"]);
  });
  it("stays off the timeline once the person has taken it off", () => {
    const removed = applySequenceEdit(film("a", "b"), 0, { action: "remove", clipId: "clip-b" });
    expect(appendAuthoredClip(removed, of("b"), ["a", "b"])).toBe(removed);
  });
});

describe("a shot moved in the film", () => {
  const of = (id: string, shotId: string | null): SequenceClip => ({ ...clip, id, shotId, title: id });
  /** A timeline written as its clips: "a" is shot a's, "a2" another piece of it, "+up" one with no shot. */
  const line = (...ids: string[]): SequenceHistory => ({ ...initial(), clips: ids.map((id) => of(id, id.startsWith("+") ? null : id[0]!)) });
  const ids = (history: SequenceHistory) => history.clips.map((row) => row.id);
  const move = (history: SequenceHistory, shot: string, from: string, to: string) => moveAuthoredClips(history, shot, [...from], [...to]);

  it("takes its clips on the timeline with it, as one change to undo", () => {
    const film = line("a", "b", "c", "c2", "d"), moved = move(film, "c", "abcd", "cabd");
    expect(ids(moved)).toEqual(["c", "c2", "a", "b", "d"]);
    expect([moved.revision, moved.past.length, moved.future]).toEqual([1, 1, []]);
    expect(applySequenceEdit(moved, 1, { action: "undo" }).clips).toEqual(film.clips);
    expect(ids(move(film, "a", "abcd", "bcad"))).toEqual(["b", "c", "c2", "a", "d"]);
    expect(ids(move(film, "a", "abcd", "bcda"))).toEqual(["b", "c", "c2", "d", "a"]);
    // One off the timeline is passed over, as it is when a shot is added.
    expect(ids(move(line("a", "c", "d"), "d", "abcd", "abdc"))).toEqual(["a", "d", "c"]);
  });
  it("leaves clips with no shot in the film beside their neighbours, and takes along one put inside the shot", () => {
    expect(ids(move(line("+intro", "a", "+cut", "b", "c", "+end"), "c", "abc", "cab"))).toEqual(["+intro", "c", "a", "+cut", "b", "+end"]);
    expect(ids(move(line("+intro", "a", "+cut", "b", "c", "+end"), "c", "abc", "acb"))).toEqual(["+intro", "a", "c", "+cut", "b", "+end"]);
    expect(ids(move(line("+intro", "a", "b", "c", "+end"), "a", "abc", "bca"))).toEqual(["+intro", "b", "c", "a", "+end"]);
    expect(ids(move(line("a", "+cut", "a2", "b"), "a", "ab", "ba"))).toEqual(["b", "a", "+cut", "a2"]);
    // A clip whose shot was taken out of the film has no place in it either.
    expect(ids(move(line("a", "x", "b"), "b", "ab", "ba"))).toEqual(["b", "a", "x"]);
  });
  it("moves nothing on a timeline somebody put in an order of their own, or one that plays in the new order already", () => {
    for (const [film, shot, from, to] of [
      [line("b", "a", "c"), "c", "abc", "cab"], [line("a", "b", "a2", "c"), "c", "abc", "cab"],
      [line("a", "+cut", "c"), "a", "abc", "bac"], [line("a", "b"), "c", "abc", "cab"], [line("a", "b"), "a", "ab", "ab"], [line("+up"), "a", "ab", "ba"], [line("a"), "a", "ab", "ba"],
    ] as const) expect(move(film, shot, from, to), ids(film).join(" ")).toBe(film);
  });
  it("lets go of a transition the first clip has nothing to blend from", () => {
    const film = applySequenceEdit(line("a", "b"), 0, { action: "effects", clipId: "b", effects: { transitionIn: { kind: "fade", durationMs: 400 } } });
    const moved = move(film, "b", "ab", "ba");
    expect(ids(moved)).toEqual(["b", "a"]); expect(moved.clips[0]!.transitionIn).toBeUndefined();
    expect(film.clips[1]!.transitionIn).toEqual({ kind: "fade", durationMs: 400 });
  });
});

describe("the name of a shot and of its clips", () => {
  it("is the number the shot has now where Riff named it, a copy of one included", () => {
    for (const name of ["Shot 3", "Shot 12", "Shot 3 copy", "Shot 3 copy copy"]) expect(shotName(name, { index: 4 })).toBe("Shot 5");
  });
  it("stays as it is where somebody typed it, and where its shot is gone", () => {
    for (const name of ["The chase", "Shot 3 voice", "Shot of the pier", "The chase copy", "shot 3", "Clip"]) expect(shotName(name, { index: 4 })).toBe(name);
    expect([shotName("Shot 3", null), shotName("Shot 3", undefined)]).toEqual(["Shot 3", "Shot 3"]);
  });
});

describe("sequence delivery canvas", () => {
  it("undoes clips and canvas together without aliasing the selected canvas", () => {
    const canvas = { width: 1080, height: 1350, fit: "crop" as const };
    const sized = applySequenceEdit(initial(), 0, { action: "canvas", canvas });
    canvas.width = 720;
    expect(sized.canvas?.width).toBe(1080);
    const trimmed = applySequenceEdit(sized, 1, { action: "trim", clipId: "clip", trimInMs: 200, trimOutMs: 1500 });
    const undo = applySequenceEdit(trimmed, 2, { action: "undo" });
    expect(undo.canvas).toEqual(sized.canvas);
    expect(undo.clips).toEqual(sized.clips);
    const native = applySequenceEdit(undo, 3, { action: "undo" });
    expect(native.canvas).toBeNull();
    expect(applySequenceEdit(native, 4, { action: "redo" }).canvas).toEqual(sized.canvas);
    expect(sequenceView("project", sized).canvas).toEqual(sized.canvas);
    expect(applySequenceEdit(sized, 1, { action: "canvas", canvas: sized.canvas })).toBe(sized);
    expect(() => applySequenceEdit(sized, 0, { action: "canvas", canvas: null })).toThrow(/another window/);
  });

  it.each([
    { width: 63, height: 64, fit: "pad" }, { width: 1081, height: 1350, fit: "crop" },
    { width: 4098, height: 64, fit: "pad" }, { width: 4096, height: 4096, fit: "crop" },
    { width: 1080, height: Number.NaN, fit: "pad" }, { width: 1080, height: 1350, fit: "stretch" },
  ])("rejects unsafe dimensions/fit: %j", canvas => {
    expect(() => applySequenceEdit(initial(), 0, { action: "canvas", canvas: canvas as never })).toThrow();
  });

  it("normalizes old clip-array undo/redo stacks at the stored-history boundary", () => {
    const legacy = { revision: 3, clips: [clip], past: [[], [clip]], future: [[{ ...clip, id: "later" }]], applications: ["job"] };
    const history = normalizeSequenceHistory(legacy);
    expect(history.canvas).toBeNull();
    expect(history.past).toEqual([{ clips: [], canvas: null, overlays: [], music: [] }, { clips: [clip], canvas: null, overlays: [], music: [] }]);
    expect(history.future).toEqual([{ clips: [{ ...clip, id: "later" }], canvas: null, overlays: [], music: [] }]);
    expect(applySequenceEdit(history, 3, { action: "redo" }).clips[0]?.id).toBe("later");
    expect(normalizeSequenceHistory(history)).toEqual(history);
  });
});


it("memory repository preserves isolated canvas snapshots and clears redo after a new edit", async () => {
  const repository = new MemoryRepository();
  await repository.saveProject({ id: "p", ownerId: "u", title: "A", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
  await repository.initializeSequence("u", "p", []);
  const sized = await repository.changeSequence("u", "p", 0, { action: "canvas", canvas: { width: 1080, height: 1350, fit: "crop" } });
  sized.canvas!.width = 64;
  expect((await repository.getSequence("u", "p"))?.canvas?.width).toBe(1080);
  await expect(repository.changeSequence("u", "p", 0, { action: "canvas", canvas: null })).rejects.toMatchObject({ code: "conflict" });
  await repository.changeSequence("u", "p", 1, { action: "undo" });
  const native = await repository.changeSequence("u", "p", 2, { action: "redo" });
  expect(native.canvas).toEqual({ width: 1080, height: 1350, fit: "crop" });
  await repository.changeSequence("u", "p", 3, { action: "canvas", canvas: null });
  const result = await repository.getSequence("u", "p");
  expect(result?.canvas).toBeNull();
  expect(result?.canRedo).toBe(false);
});

describe("a photo on the timeline", () => {
  const asset = (id: string, kind: "image" | "video", ownerId = "u1") => ({ id, ownerId, kind, durationSec: kind === "video" ? 2 : null }) as never;
  const records = (rows: Record<string, ReturnType<typeof asset>>) => ({ asset: (id: string) => rows[id] ?? null, generation: () => null, shot: () => null });
  const still = { id: "p1", shotId: null, generationId: null, assetId: "pic", title: "Photo", media: "still" as const, sourceDurationMs: STILL_SOURCE_MS, trimInMs: 0, trimOutMs: STILL_DEFAULT_MS };

  it("holds an owned picture for its trimmed length, beside a clip", () => {
    expect(() => validateSequenceLinks("u1", "p", [clip, still], records({ asset: asset("asset", "video"), pic: asset("pic", "image") }))).not.toThrow();
    const longer = applySequenceEdit({ ...initial(), clips: [clip, still] }, 0, { action: "trim", clipId: "p1", trimInMs: 0, trimOutMs: 5000 });
    expect(longer.clips[1]).toMatchObject({ media: "still", trimOutMs: 5000 });
  });

  it("refuses a picture that is not a photo clip, a clip marked as a photo, and a photo of the wrong source length", () => {
    expect(() => validateSequenceLinks("u1", "p", [{ ...clip, assetId: "pic" }], records({ pic: asset("pic", "image") }))).toThrow(/does not belong/);
    expect(() => validateSequenceLinks("u1", "p", [{ ...still, assetId: "asset" }], records({ asset: asset("asset", "video") }))).toThrow(/does not belong/);
    expect(() => validateSequenceLinks("u1", "p", [{ ...still, sourceDurationMs: 4000, trimOutMs: 3000 }], records({ pic: asset("pic", "image") }))).toThrow(/length/);
    expect(() => validateSequenceLinks("u1", "p", [still], records({ pic: asset("pic", "image", "u2") }))).toThrow(/does not belong/);
    expect(() => normalizeSequenceHistory({ ...initial(), clips: [{ ...still, media: "gif" }] })).toThrow(/not valid/);
  });

  it("keeps its length and mark when a new picture takes its place", () => {
    const placed = applySequenceEdit({ ...initial(), clips: [still] }, 0, { action: "replace", clipId: "p1", assetId: "cutout", generationId: null, sourceDurationMs: STILL_SOURCE_MS });
    expect(placed.clips[0]).toMatchObject({ assetId: "cutout", media: "still", trimOutMs: STILL_DEFAULT_MS });
  });
});
