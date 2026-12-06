import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clipChannels, clipFor, LATEST_LIBRARY, partPoint, PERSON_RIG, poseFigure, resolveMoments, sampleFramePose, sampleRoot, sceneLibrary, SCENE_SPEC_VERSION,
  type SceneMoment, type SceneSpec, type SceneSubject,
} from "@riff/core";
import { MOVE_LIBRARY_LIMIT, readSavedMoves, saveSceneMoves } from "./moves-store.js";
import { loadLayoutPacks } from "./packs.js";

const fig = (id: string, x: number, over: Partial<SceneSubject> = {}): SceneSubject => ({ id, label: id, asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#dd3333", keys: [{ t: 0, pos: [x, 0.875, 0], yaw: 0 }], ...over });
const ball: SceneSubject = { id: "ball", label: "Ball", asset: "ball", shape: "sphere", size: [0.22, 0.22, 0.22], color: "#ffcc00", keys: [{ t: 0, pos: [2.5, 0.11, 0.5], yaw: 0 }] };
const scene = (moments: SceneMoment[], subjects: SceneSubject[] = [fig("red", -3), fig("blue", 1), ball]): SceneSpec => ({
  version: SCENE_SPEC_VERSION, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 5, subjects, cuts: [], notes: "", moments,
  camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 7], target: [0, 1, 0] }] },
});

beforeAll(async () => { expect(await loadLayoutPacks()).toBe(true); });

describe("moments with the pack figures", () => {
  it("lands every blow on its target part at the instant", () => {
    for (const [move, part] of [["punch", "head"], ["jab", "chest"], ["kick", "chest"], ["slash", "chest"]] as const) {
      const r = resolveMoments(scene([{ t: 2, kind: "strike", from: "red", to: "blue", move, part, react: "brace" }]), LATEST_LIBRARY);
      const lib = sceneLibrary(r, LATEST_LIBRARY);
      const red = r.subjects[0]!;
      const pose = poseFigure(r, red, PERSON_RIG, 2, sampleRoot(r, red, 2), 0, lib);
      const report = r.reports![0]!;
      const limb = report.limb as "handR";
      expect(limb).toBe(clipFor("person", move, LATEST_LIBRARY)!.hit!.limb);
      const end = pose.skeleton[limb]!.pos;
      const target = red.reach!.find((x) => x.limb === limb)!.keys[1]!.to as [number, number, number];
      // A slash swings the whole arm; with the attacker easing into its mark on planted feet the blade end lands within 4.5 cm.
      // The other moves land within 3 cm.
      expect(Math.hypot(end[0] - target[0], end[1] - target[1], end[2] - target[2]), move).toBeLessThan(move === "slash" ? 0.045 : 0.03);
      // The joint stops short of the body's surface by the fist or foot, in front of the part's centre.
      const centre = partPoint(r.subjects[1]!, part, 2);
      expect(Math.hypot(report.contact![0] - centre[0], report.contact![2] - centre[2]), move).toBeGreaterThan(0.08);
      // Before the correction eases in and after it lets go, the clip moves the limb on its own.
      const early = poseFigure(r, red, PERSON_RIG, 1.7, sampleRoot(r, red, 1.7), 0, lib).skeleton[limb]!.pos;
      expect(Math.hypot(early[0] - target[0], early[2] - target[2]), move).toBeGreaterThan(0.1);
    }
  });

  it("changes clips without a jump: the old pose fades out instead of cutting", () => {
    const s = scene([], [fig("red", 0, { clips: [{ t: 0, clip: "wave" }, { t: 1, clip: "fold-arms" }] })]);
    const scale = 1;
    const at = (t: number) => clipChannels(PERSON_RIG, s.subjects[0]!, 5, t, scale, 0, LATEST_LIBRARY).bones;
    const a = at(0.999);
    const b = at(1.001);
    for (const bone of Object.keys(a)) for (let c = 0; c < 3; c += 1) expect(Math.abs((a[bone]![c] ?? 0) - (b[bone]?.[c] ?? 0)), bone).toBeLessThan(2);
    // Half a second on, the new clip plays as written.
    const later = at(1.6);
    const fold = clipFor("person", "fold-arms", LATEST_LIBRARY)!.pose(0.6).bones;
    expect(later.upperArmL![0]).toBeCloseTo(fold.upperArmL![0], 0);
  });

  it("flies a thrown prop on an arc from the hand to the target", () => {
    const s = scene([{ t: 1.5, kind: "throw", from: "red", to: "blue", prop: "ball", until: 2.1, part: "head", force: 0.3 }]);
    const r = resolveMoments(s, LATEST_LIBRARY);
    const flight = r.subjects[2]!.flights![0]!;
    const y = (t: number) => sampleFramePose(s, t, 16 / 9).drawables[2]!.parts[1]!;
    const x = (t: number) => sampleFramePose(s, t, 16 / 9).drawables[2]!.parts[0]!;
    expect(y(1.8)).toBeGreaterThan(Math.min(y(1.5), flight.to[1]));
    expect(x(1.8)).toBeGreaterThan(x(1.5));
    expect(Math.abs(x(2.1) - flight.to[0])).toBeLessThan(0.01);
    expect(sampleFramePose(s, 1.8, 16 / 9)).toEqual(sampleFramePose(s, 1.8, 16 / 9));
  });
});

describe("the move library", () => {
  let dir = "";
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "moves-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("saves a scene's moves, counts repeats, renames clashes and offers the most used first", async () => {
    const at = new Date("2026-11-07T10:00:00Z");
    expect(await saveSceneMoves(dir, { moves: [{ name: "spin-kick", from: "kick", speed: 1.4 }] }, at)).toEqual(["spin-kick"]);
    expect(await saveSceneMoves(dir, { moves: [{ name: "spin-kick", from: "kick", speed: 1.4, verb: "spins" }, { name: "wave-left", from: "wave", mirror: true }] }, at)).toEqual(["spin-kick", "wave-left"]);
    expect(await saveSceneMoves(dir, { moves: [{ name: "spin-kick", from: "kick", speed: 2 }] }, at)).toEqual(["spin-kick-2"]);
    expect((await readSavedMoves(dir)).map((m) => m.name)).toEqual(["spin-kick", "wave-left", "spin-kick-2"]);
    const file = JSON.parse(await readFile(join(dir, "layout", "moves.json"), "utf8"));
    expect(file.moves[0]).toMatchObject({ uses: 2 });
  });

  it("keeps at most the limit, and a damaged file never blocks a draft", async () => {
    const many = Array.from({ length: MOVE_LIBRARY_LIMIT + 5 }, (_, i) => ({ name: `move-${i}`, from: "wave", speed: 1 + i / 1000 }));
    for (let i = 0; i < many.length; i += 8) await saveSceneMoves(dir, { moves: many.slice(i, i + 8) });
    expect((await readSavedMoves(dir)).length).toBe(MOVE_LIBRARY_LIMIT);
    const broken = await mkdtemp(join(tmpdir(), "moves-bad-"));
    await mkdir(join(broken, "layout"));
    await writeFile(join(broken, "layout", "moves.json"), "{not json");
    expect(await readSavedMoves(broken)).toEqual([]);
    expect(await saveSceneMoves(broken, { moves: [{ name: "nod-twice", period: 1, bones: [{ bone: "head", keys: [{ t: 0, rot: [10, 0, 0] }] }] }] })).toEqual(["nod-twice"]);
    await rm(broken, { recursive: true, force: true });
  });
});
