import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { compose, invert, mul, parseGlb, readAnimations, sceneTriangles, type Mat4, type Q4, type V3 } from "./glb.js";
import { packLicence, packMesh, runIntake, type IntakeConfig } from "./intake.js";
import { bakeClip, bakeFrame, packRig, stanceSpeed, type RigMap } from "./retarget.js";

/* ---------- a tiny GLB writer for tests ---------- */

interface Node { name: string; t?: V3; r?: Q4; children?: number[]; mesh?: number }
function glb(json: Record<string, unknown>, floats: number[], shorts: number[] = []): Buffer {
  const f = Buffer.alloc(floats.length * 4);
  floats.forEach((v, i) => f.writeFloatLE(v, i * 4));
  const s = Buffer.alloc(Math.ceil((shorts.length * 2) / 4) * 4);
  shorts.forEach((v, i) => s.writeUInt16LE(v, i * 2));
  const bin = Buffer.concat([f, s]);
  let text = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ byteLength: bin.length }], ...json }));
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
  const chunk = (type: number, body: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32LE(body.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, body]); };
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  return Buffer.concat([head, chunk(0x4e4f534a, text), chunk(0x004e4942, bin)]);
}

/** One textured triangle, moved by its node, with a material and a clip that intake must drop. */
function propGlb(): Buffer {
  return glb({
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [5, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ uri: "skin.png" }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }, { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" }],
  }, [0, 0, 0, 1, 0, 0, 0, 2, 0], [0, 1, 2]);
}

const q = (axis: V3, deg: number): Q4 => { const h = (deg * Math.PI) / 360; return [axis[0] * Math.sin(h), axis[1] * Math.sin(h), axis[2] * Math.sin(h), Math.cos(h)]; };

/**
 * A T-pose skeleton facing +z (or turned by `turn` degrees about y on a root), in centimetres under a 0.01 scale, like many exports. Its one clip
 * lowers the left arm from straight out to hanging down over one second.
 */
function figureGlb(turn = 0): Buffer {
  const nodes: Node[] = [
    { name: "Armature", r: q([0, 1, 0], turn), children: [1] },
    { name: "pelvis", t: [0, 95, 0], children: [2, 8, 11, 14, 16] },
    { name: "spine", t: [0, 10, 0], children: [3] },
    { name: "chest", t: [0, 20, 0], children: [4, 6] },
    { name: "neck", t: [0, 20, 0], children: [5] },
    { name: "head", t: [0, 9, 0] },
    { name: "arm_l", t: [19, 17, 0], children: [7] },
    { name: "fore_l", t: [29, 0, 0] },
    { name: "arm_r", t: [-19, 17, 0], children: [9] },
    { name: "fore_r", t: [-29, 0, 0], children: [10] },
    { name: "hand_r", t: [-25, 0, 0] },
    { name: "thigh_l", t: [10, -4, 0], children: [12] },
    { name: "calf_l", t: [0, -43, 0], children: [13] },
    { name: "foot_l", t: [0, -43, 0] },
    { name: "thigh_r", t: [-10, -4, 0], children: [15] },
    { name: "calf_r", t: [0, -43, 0] },
    { name: "foot_r", t: [0, -43, 0] },
  ];
  // The right leg's foot hangs off the calf; fix the tree so the calf has it as a child.
  nodes[15]!.children = [16];
  nodes[1]!.children = [2, 11, 14];
  nodes[3]!.children = [4, 6, 8];
  const joints = nodes.map((_, i) => i).slice(1);
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => { parent[c] = i; }));
  const scale: V3 = [0.01, 0.01, 0.01];
  const world: Mat4[] = [];
  nodes.forEach((n, i) => { const local = compose(n.t ?? [0, 0, 0], n.r ?? [0, 0, 0, 1], i === 0 ? scale : [1, 1, 1]); world[i] = parent[i] >= 0 ? mul(world[parent[i]]!, local) : local; });
  const ibm = joints.flatMap((j) => invert(world[j]!));
  const times = [0, 1];
  const rot = [...q([0, 0, 1], 0), ...q([0, 0, 1], -90)];
  return glb({
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: nodes.map((n, i) => ({ name: n.name, ...(n.t ? { translation: n.t } : {}), ...(n.r ? { rotation: n.r } : {}), ...(i === 0 ? { scale } : {}), ...(n.children ? { children: n.children } : {}) })),
    skins: [{ joints, inverseBindMatrices: 0 }],
    animations: [{ name: "Lower", channels: [{ sampler: 0, target: { node: 6, path: "rotation" } }], samplers: [{ input: 1, output: 2, interpolation: "LINEAR" }] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ibm.length * 4 }, { buffer: 0, byteOffset: ibm.length * 4, byteLength: 8 }, { buffer: 0, byteOffset: ibm.length * 4 + 8, byteLength: 32 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: joints.length, type: "MAT4" }, { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR" }, { bufferView: 2, componentType: 5126, count: 2, type: "VEC4" }],
  }, [...ibm, ...times, ...rot]);
}

const MAP: RigMap = {
  bones: { hips: "pelvis", spine: "spine", chest: "chest", neck: "neck", head: "head", upperArmL: "arm_l", lowerArmL: "fore_l", handL: null, upperArmR: "arm_r", lowerArmR: "fore_r", handR: "hand_r", upperLegL: "thigh_l", lowerLegL: "calf_l", footL: "foot_l", upperLegR: "thigh_r", lowerLegR: "calf_r", footR: "foot_r" },
};

const dirs: string[] = [];
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });
const packDir = async (licence: string | null, files: Record<string, Buffer>) => {
  const root = await mkdtemp(join(tmpdir(), "intake-"));
  dirs.push(root);
  await mkdir(join(root, "pack"));
  if (licence) await writeFile(join(root, "pack", "License.txt"), licence);
  for (const [name, buf] of Object.entries(files)) await writeFile(join(root, "pack", name), buf);
  return root;
};

describe("layout intake", () => {
  it("keeps only triangle positions, bakes node transforms, welds and quantises", () => {
    const { json, bin } = parseGlb(propGlb());
    const tri = sceneTriangles(json, bin);
    expect(tri.positions).toEqual([5, 0, 0, 6, 0, 0, 5, 2, 0]);
    const packed = packMesh({ positions: [...tri.positions, ...tri.positions], indices: [0, 1, 2, 3, 4, 5, 0, 0, 1] }, { normalize: true, flat: true });
    expect(packed.mesh.n).toBe(3);
    expect(packed.triangles).toBe(2);
    expect(packed.size).toEqual([1, 2, 0.001]);
    expect(JSON.stringify(packed.mesh)).not.toMatch(/png|material|texture/);
    expect(() => parseGlb(Buffer.from("not a glb at all, really"))).toThrow(/not a GLB/);
  });

  it("takes props only from CC0 packs and writes no texture, image or material", async () => {
    const config: IntakeConfig = { version: "packs-test", rigs: {}, packs: { pack: { props: [{ file: "Tree_01", id: "tree-a", name: "Tree", kind: "plant", height: 4 }] } } };
    const ok = await runIntake(await packDir("Licence: Creative Commons Zero, CC0 1.0", { "Tree_01.glb": propGlb() }), config);
    expect(ok.catalogue.assets).toEqual([expect.objectContaining({ id: "tree-a", mesh: "tree-a", realSize: [2, 4, 0] })]);
    expect(JSON.stringify(ok.data)).not.toMatch(/skin\.png|baseColorTexture|material|Tree_01/i);
    expect(ok.catalogue.data).toMatch(/^packs-test-[0-9a-f]{12}\.json\.gz$/);
    expect((await runIntake(await packDir(null, { "Tree_01.glb": propGlb() }), config)).refused[0]).toMatch(/no licence/);
    expect((await runIntake(await packDir("CC BY 4.0, credit required", { "Tree_01.glb": propGlb() }), config)).refused[0]).toMatch(/not CC0/);
    expect(await packLicence(await packDir("Public Domain Dedication", {}).then((d) => join(d, "pack")))).toMatchObject({ ok: true });
  });

  it("puts a pack's motion on the built-in rig in its own words, whichever way the pack faced and whatever its units", () => {
    for (const turn of [0, 180, 90]) {
      const { json, bin } = parseGlb(figureGlb(turn));
      const rig = packRig(json, bin, MAP);
      expect(rig.k).toBeCloseTo(1, 4);
      const anim = readAnimations(json, bin)[0]!;
      // Bind is a T-pose: the left arm points out to the figure's own left, which the rig calls side 90.
      const start = bakeFrame(rig, json, anim, 0);
      expect(start.bones.upperArmL![2]).toBeCloseTo(90, 3);
      expect(start.bones.upperArmR![2]).toBeCloseTo(90, 3);
      expect(start.bones.upperLegL!.map((v) => Math.abs(v))).toEqual([0, 0, 0].map(() => expect.closeTo(0, 3)));
      // After the clip the left arm hangs at rest.
      const end = bakeFrame(rig, json, anim, 1);
      end.bones.upperArmL!.forEach((v) => expect(v).toBeCloseTo(0, 3));
      expect(end.move.map((v) => Math.abs(v))).toEqual([0, 0, 0].map(() => expect.closeTo(0, 4)));
    }
  });

  it("bakes clips at a fixed rate, keeps only the bones that move, and leaves legs alone in upper-body clips", () => {
    const { json, bin } = parseGlb(figureGlb());
    const rig = packRig(json, bin, MAP);
    const anim = readAnimations(json, bin)[0]!;
    const one = bakeClip(rig, json, anim, { loop: false });
    expect(one.frames).toBe(21);
    expect(one.period).toBe(1);
    expect(Object.keys(one.bones)).toEqual(["upperArmL", "upperArmR"]);
    expect(one.bones.upperArmL![2]).toBe(900);
    expect(one.bones.upperArmL![20 * 3 + 2]).toBe(0);
    expect(one.move).toBeUndefined();
    const loop = bakeClip(rig, json, anim, { loop: true });
    expect(loop.frames).toBe(20);
    expect(bakeClip(rig, json, anim, { loop: false, upper: true }).bones.upperLegL).toBeUndefined();
  });

  it("measures walking speed from the planted foot", () => {
    const fps = 20;
    const frames = Array.from({ length: 20 }, (_, i) => {
      const z = 0.4 - (i % 10) * 0.08; // the planted foot slides back 1.6 m/s
      const planted: V3 = [0.1, 0.05, z];
      const swing: V3 = [-0.1, 0.2, -z];
      return { bones: {}, move: [0, 0, 0] as V3, feet: (i < 10 ? [planted, swing] : [swing, planted]) as [V3, V3] };
    });
    expect(stanceSpeed(frames, fps)).toBeCloseTo(1.6, 1);
  });
});
