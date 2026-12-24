import { describe, expect, it } from "vitest";
import type { IncrementalHash } from "../hash.js";
import { assertStitchPayload, emptyStitchPayload, markContinueJoins, stitchIdempotencyKey } from "./stitch.js";

function hash(): IncrementalHash {
  let n = 0;
  return {
    update(chunk: Uint8Array) {
      for (const b of chunk) n = (n + b) % 1_000_003;
    },
    digestHex() {
      return n.toString(16).padStart(64, "0");
    },
  };
}

describe("stitch hash", () => {
  it("changes when a trim changes", () => {
    const payload = { ...emptyStitchPayload(), projectId: "prj_1", shotIds: ["sht_a"] };
    const assets = ["ast_a"];
    const plain = stitchIdempotencyKey(payload, assets, hash());
    const trimmed = stitchIdempotencyKey(payload, assets, hash(), [{ inMs: 0, outMs: 400 }]);
    expect(plain).not.toBe(trimmed);
  });

  it("changes when the finish or the mix changes, so exporting with Finish on makes a new cut", () => {
    const payload = { ...emptyStitchPayload(), projectId: "prj_1", shotIds: ["sht_a", "sht_b"] };
    const assets = ["ast_a", "ast_b"];
    const off = stitchIdempotencyKey(payload, assets, hash());
    const natural = stitchIdempotencyKey(assertStitchPayload({ ...payload, finish: { mode: "natural" } }), assets, hash());
    expect(natural).not.toBe(off);
    expect(stitchIdempotencyKey(assertStitchPayload({ ...payload, finish: { mode: "natural" } }), assets, hash())).toBe(natural);
  });

  it("changes with the words on a clip, so captions or an end card changed since make a new cut", () => {
    const clip = { shotId: "sht_a", assetId: "ast_a", inMs: 0, outMs: 400 }, card = (text: string) => ({ id: "end-card", text, startMs: 0, endMs: 400, x: 0.5, y: 0.5, size: 0.06, color: "#ffffff" });
    const key = (texts?: unknown[]) => stitchIdempotencyKey(assertStitchPayload({ projectId: "prj_1", shotIds: ["sht_a"], clips: [{ ...clip, ...(texts ? { texts } : {}) }] }), ["ast_a"], hash());
    expect(key([card("Open at six")])).not.toBe(key()); expect(key([card("Open at six")])).not.toBe(key([card("Open at ten")]));
    expect(key([card("Open at six")])).toBe(key([card("Open at six")]));
    // A cut with no words on it is known as it was before.
    expect(key([])).toBe(key()); expect(key()).toBe(stitchIdempotencyKey({ ...emptyStitchPayload(), projectId: "prj_1", shotIds: ["sht_a"] }, ["ast_a"], hash()));
  });

  it("keeps frozen clips on the payload", () => {
    const payload = assertStitchPayload({
      projectId: "prj_1",
      shotIds: ["sht_a"],
      quality: "draft",
      clips: [{ shotId: "sht_a", assetId: "ast_a", inMs: 0, outMs: 400 }],
    });
    expect(payload.clips).toEqual([{ shotId: "sht_a", assetId: "ast_a", inMs: 0, outMs: 400 }]);
  });
});


it("keeps distinct instance ranges and the acknowledged revision in an export snapshot", () => {
  const clips = [0, 1].map(n => ({ clipId: `clip-${n}`, shotId: "one-shot", assetId: "one-asset", generationId: "take-a", storageKey: "assets/u1/a.mp4", sourceDurationMs: 1000, inMs: n * 400, outMs: n * 400 + 400 }));
  const parsed = assertStitchPayload({ projectId: "project", shotIds: ["one-shot", "one-shot"], clips, sequenceRevision: 7 });
  expect(parsed.clips).toEqual(clips); expect(parsed.sequenceRevision).toBe(7);
  expect(() => assertStitchPayload({ ...parsed, clips: [clips[0], clips[0]] })).toThrow();
  expect(() => assertStitchPayload({ ...parsed, clips: [clips[0]] })).toThrow();
  expect(() => assertStitchPayload({ ...parsed, clips: [{ ...clips[0], inMs: -1 }, clips[1]] })).toThrow();
});

it("validates canvas and includes its dimensions and fit in immutable export identity", () => {
  const old = assertStitchPayload({ projectId: "project", shotIds: ["shot"] });
  expect(old.canvas).toBeUndefined();
  const canvas = { width: 1080, height: 1350, fit: "crop" as const };
  const cropped = assertStitchPayload({ ...old, canvas });
  canvas.width = 720;
  expect(cropped.canvas?.width).toBe(1080);
  const padded = assertStitchPayload({ ...cropped, canvas: { ...cropped.canvas, fit: "pad" } });
  const smaller = assertStitchPayload({ ...cropped, canvas: { ...cropped.canvas, width: 720 } });
  const key = (payload: typeof old) => stitchIdempotencyKey(payload, ["asset"], hash());
  expect(key(cropped)).not.toBe(key(old));
  expect(key(padded)).not.toBe(key(cropped));
  expect(key(smaller)).not.toBe(key(cropped));
  expect(key(assertStitchPayload({ ...old, canvas: null }))).toBe(key(old));
  expect(() => assertStitchPayload({ ...old, canvas: { width: 1081, height: 1350, fit: "pad" } })).toThrow();
  expect(() => assertStitchPayload({ ...old, canvas: { width: 1080, height: 1350, fit: "stretch" } })).toThrow();
});

describe("continue joins", () => {
  const shots = [{ id: "s1", index: 0, cut: "hard" as const, startFrom: "blank" }, { id: "s2", index: 1, cut: "continue" as const, startFrom: "previous" }, { id: "s3", index: 2, cut: "hard" as const, startFrom: "image" }, { id: "s4", index: 3, cut: "continue" as const, startFrom: "previous" }];
  const clip = (shotId: string, over: Record<string, unknown> = {}) => ({ shotId, assetId: `a_${shotId}`, inMs: 0, outMs: null, ...over });

  it("marks only untrimmed continue cuts that follow their own previous shot", () => {
    expect(markContinueJoins([clip("s1"), clip("s2"), clip("s3"), clip("s4")], shots).map((row) => row.joinIn)).toEqual([undefined, "continue", undefined, "continue"]);
    expect(markContinueJoins([clip("s1", { outMs: 3000 }), clip("s2")], shots)[1]?.joinIn).toBeUndefined();
    expect(markContinueJoins([clip("s1"), clip("s2", { inMs: 200 })], shots)[1]?.joinIn).toBeUndefined();
    expect(markContinueJoins([clip("s2"), clip("s1")], shots).map((row) => row.joinIn)).toEqual([undefined, undefined]);
    expect(markContinueJoins([clip("s3"), clip("s2")], shots)[1]?.joinIn).toBeUndefined();
  });

  it("a continue shot that did not start from the last frame, such as an imported clip, joins as before", () => {
    const imported = shots.map((shot) => ({ ...shot, startFrom: "blank" }));
    expect(markContinueJoins([clip("s1"), clip("s2")], imported).map((row) => row.joinIn)).toEqual([undefined, undefined]);
  });

  it("the mark survives the payload check", () => {
    const payload = assertStitchPayload({ ...emptyStitchPayload(), projectId: "p", shotIds: ["s1", "s2"], clips: markContinueJoins([clip("s1"), clip("s2")], shots) });
    expect(payload.clips?.map((row) => row.joinIn)).toEqual([undefined, "continue"]);
  });
});
