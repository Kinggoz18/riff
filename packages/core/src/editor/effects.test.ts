import { describe, expect, it } from "vitest";
import { applySequenceEdit, normalizeSequenceHistory, validateOverlay, validateTrackLinks, type SequenceClip, type SequenceHistory } from "./sequence.js";
import { clipStartsMs, shotSpanMs, timelineDuration } from "./timeline.js";
import { mergeClipEffects, parseClipEffects, type ClipEffects } from "./effects.js";

const mk = (id: string, sourceDurationMs = 4000): SequenceClip => ({ id, shotId: null, generationId: null, assetId: `asset-${id}`, title: id, sourceDurationMs, trimInMs: 0, trimOutMs: null });
const start = (): SequenceHistory => ({ revision: 0, clips: [mk("a"), mk("b")], canvas: null, overlays: [], music: [], past: [], future: [] });
const text = { id: "t1", text: "Hello", startMs: 0, endMs: 1000, x: 0.5, y: 0.8, size: 0.08, color: "#ffffff" };
const track = { assetId: "asset-o", title: "Over", sourceDurationMs: 2000, trimInMs: 0, trimOutMs: null };

describe("clip effects edits", () => {
  it("stores speed, volume and crop, drops defaults, and undoes them", () => {
    const one = applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { speed: 2, volume: 0.5, crop: { zoom: 2, x: 0.5, y: 0.5 } } });
    expect(one.clips[0]).toMatchObject({ speed: 2, volume: 0.5, crop: { zoom: 2, x: 0.5, y: 0.5 } });
    const reset = applySequenceEdit(one, 1, { action: "effects", clipId: "a", effects: { speed: 1, volume: 1, crop: null } });
    expect(reset.clips[0]).not.toHaveProperty("speed");
    expect(reset.clips[0]).not.toHaveProperty("volume");
    expect(reset.clips[0]).not.toHaveProperty("crop");
    expect(applySequenceEdit(reset, 2, { action: "undo" }).clips[0]).toMatchObject({ speed: 2 });
  });
  it("rejects speeds, volumes and crops outside their range", () => {
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { speed: 8 } })).toThrow(/speed/i);
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { volume: 3 } })).toThrow(/volume/i);
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { crop: { zoom: 9, x: 0.5, y: 0.5 } } })).toThrow(/crop/i);
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { nonsense: 1 } })).toThrow();
  });
  it("keeps text inside the clip and pulls it in when the clip gets shorter", () => {
    const withText = applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { texts: [text] } });
    expect(() => applySequenceEdit(withText, 1, { action: "effects", clipId: "a", effects: { texts: [{ ...text, endMs: 9000 }] } })).toThrow(/past the end/);
    const trimmed = applySequenceEdit(withText, 1, { action: "trim", clipId: "a", trimInMs: 0, trimOutMs: 600 });
    expect(trimmed.clips[0]!.texts![0]!.endMs).toBe(600);
    const late = applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { texts: [{ ...text, startMs: 800, endMs: 1000 }] } });
    const gone = applySequenceEdit(late, 1, { action: "trim", clipId: "a", trimInMs: 0, trimOutMs: 500 });
    expect(gone.clips[0]).not.toHaveProperty("texts");
  });
  it("allows a transition only on a later clip and drops it when the neighbour is removed", () => {
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { transitionIn: { kind: "fade", durationMs: 500 } } })).toThrow(/nothing to blend/);
    const faded = applySequenceEdit(start(), 0, { action: "effects", clipId: "b", effects: { transitionIn: { kind: "dissolve", durationMs: 500 } } });
    expect(faded.clips[1]!.transitionIn).toEqual({ kind: "dissolve", durationMs: 500 });
    const moved = applySequenceEdit(faded, 1, { action: "move", clipId: "b", toIndex: 0 });
    expect(moved.clips[0]).not.toHaveProperty("transitionIn");
    expect(() => applySequenceEdit(start(), 0, { action: "effects", clipId: "b", effects: { transitionIn: { kind: "fade", durationMs: 3000 } } })).toThrow(/transition/i);
  });
  it("copies effects when a clip is duplicated and splits them across both halves", () => {
    const styled = applySequenceEdit(start(), 0, { action: "effects", clipId: "a", effects: { speed: 2, volume: 0 } });
    const dup = applySequenceEdit(styled, 1, { action: "duplicate", clipId: "a", newId: "a2" });
    expect(dup.clips[1]).toMatchObject({ id: "a2", speed: 2, volume: 0 });
    const split = applySequenceEdit(styled, 1, { action: "split", clipId: "a", newId: "a3", atMs: 1000 });
    expect(split.clips.slice(0, 2).map(clip => clip.speed)).toEqual([2, 2]);
  });
});

describe("track links", () => {
  const asset = (kind: "video" | "audio") => () => ({ id: "ast", ownerId: "local", kind, durationSec: 2 }) as never;
  const clip = { id: "c", assetId: "ast", title: "t", sourceDurationMs: 2000, trimInMs: 0, trimOutMs: null, startMs: 0, volume: 1 } as never;
  it("takes an uploaded sound on the sound track but not as an overlay", () => {
    expect(() => validateTrackLinks("local", { overlays: [], music: [clip] }, asset("audio"))).not.toThrow();
    expect(() => validateTrackLinks("local", { overlays: [clip], music: [] }, asset("audio"))).toThrow(/does not belong/);
    expect(() => validateTrackLinks("local", { overlays: [clip], music: [clip] }, asset("video"))).not.toThrow();
  });
  it("takes a photo as an overlay only when marked as one, and only a photo then", () => {
    const photo = () => ({ id: "ast", ownerId: "local", kind: "image", durationSec: null }) as never;
    const held = { ...(clip as object), media: "still", sourceDurationMs: 60_000, trimOutMs: 3000, volume: 0 } as never;
    expect(() => validateTrackLinks("local", { overlays: [held], music: [] }, photo)).not.toThrow();
    expect(() => validateTrackLinks("local", { overlays: [clip], music: [] }, photo)).toThrow(/does not belong/);
    expect(() => validateTrackLinks("local", { overlays: [held], music: [] }, asset("video"))).toThrow(/does not belong/);
    expect(() => validateOverlay({ ...(held as object), x: 0.5, y: 0.5, scale: 0.3, opacity: 1 } as never)).not.toThrow();
    expect(() => validateOverlay({ ...(held as object), media: "gif", x: 0.5, y: 0.5, scale: 0.3, opacity: 1 } as never)).toThrow();
  });
});

describe("overlay and sound tracks", () => {
  it("adds, moves and removes an overlay with undo, and rejects it outside the picture", () => {
    const overlay = { ...track, id: "o1", startMs: 500, x: 0.7, y: 0.3, scale: 0.4, opacity: 1, volume: 0 };
    const added = applySequenceEdit(start(), 0, { action: "overlayAdd", overlay });
    expect(added.overlays).toHaveLength(1);
    const moved = applySequenceEdit(added, 1, { action: "overlayUpdate", overlayId: "o1", patch: { startMs: 1500, scale: 0.5 } });
    expect(moved.overlays[0]).toMatchObject({ startMs: 1500, scale: 0.5 });
    expect(() => applySequenceEdit(moved, 2, { action: "overlayUpdate", overlayId: "o1", patch: { scale: 3 } })).toThrow(/overlay/i);
    expect(() => applySequenceEdit(moved, 2, { action: "overlayUpdate", overlayId: "o1", patch: { assetId: "other" } })).toThrow(/cannot change/);
    const removed = applySequenceEdit(moved, 2, { action: "overlayRemove", overlayId: "o1" });
    expect(removed.overlays).toEqual([]);
    expect(applySequenceEdit(removed, 3, { action: "undo" }).overlays).toHaveLength(1);
  });
  it("adds a sound clip and limits the track", () => {
    let state = applySequenceEdit(start(), 0, { action: "musicAdd", music: { ...track, id: "m0", startMs: 0, volume: 1 } });
    expect(state.music[0]!.id).toBe("m0");
    for (let i = 1; i < 6; i++) state = applySequenceEdit(state, state.revision, { action: "musicAdd", music: { ...track, id: `m${i}`, startMs: 0, volume: 1 } });
    expect(() => applySequenceEdit(state, state.revision, { action: "musicAdd", music: { ...track, id: "m9", startMs: 0, volume: 1 } })).toThrow(/too many/);
  });
  it("loads stored history from before tracks and effects existed", () => {
    const old = normalizeSequenceHistory({ revision: 3, clips: [mk("a")], canvas: null, past: [{ clips: [mk("a")], canvas: null }], future: [] });
    expect(old.overlays).toEqual([]);
    expect(old.music).toEqual([]);
    expect(old.past[0]!.overlays).toEqual([]);
  });
});

describe("timeline with speed and transitions", () => {
  it("shortens a sped-up clip and pulls the next clip back over a transition", () => {
    const shots = [{ id: "a", durationMs: 4000, trimInMs: 0, trimOutMs: null, speed: 2 }, { id: "b", durationMs: 3000, trimInMs: 0, trimOutMs: null, transitionMs: 500 }];
    expect(shotSpanMs(shots[0]!)).toBe(2000);
    expect(clipStartsMs(shots)).toEqual([0, 1500]);
    expect(timelineDuration(shots)).toBe(4500);
  });
  it("parses only known effect fields", () => {
    expect(parseClipEffects({ speed: 1, volume: 1 })).toEqual({});
    expect(() => parseClipEffects({ texts: [{ ...text, color: "red" }] })).toThrow(/colour/);
  });
});

describe("clip fit", () => {
  it("parses pad and crop, clears on null, and refuses anything else", () => {
    expect(parseClipEffects({ fit: "pad" })).toEqual({ fit: "pad" });
    expect(parseClipEffects({ fit: null })).toEqual({});
    expect(() => parseClipEffects({ fit: "stretch" })).toThrow();
    expect(mergeClipEffects({ fit: "pad" } as ClipEffects, { fit: null })).toEqual({});
  });
});

describe("clip background", () => {
  it("keeps a colour, drops black, and refuses anything else", () => {
    expect(parseClipEffects({ background: "#00B140" })).toEqual({ background: "#00b140" });
    expect(parseClipEffects({ background: "#000000" })).toEqual({});
    expect(() => parseClipEffects({ background: "green" })).toThrow();
  });
});


describe("clip finish", () => {
  it("stores the Natural finish and clears it when the clip returns to Off", () => {
    expect(parseClipEffects({ finish: "natural" })).toEqual({ finish: "natural" });
    expect(mergeClipEffects({ finish: "natural" } as ClipEffects, { finish: "off" })).toEqual({});
    expect(() => parseClipEffects({ finish: "strong" })).toThrow(/finish/i);
  });
});
