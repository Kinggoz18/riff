import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { clearLayoutPackData, measureClip, packClipDefs, PACK_DATA_FORMAT, setLayoutPackData, type ClipKind, type LayoutPackData, type PackAssetMeta, type PackCatalogue, type PackClipMeta, type PackedMesh, type Vec3 } from "@riff/core";
import { bounds, parseGlb, readAnimations, sceneTriangles, type TriMesh, type V3 } from "./glb.js";
import { bakeClip, figureSegments, packRig, type RigMap } from "./retarget.js";

/**
 * Layout library intake. Run by us with `node scripts/layout-intake.mjs`, never at render time.
 *
 * Reads a private config that names, for each pack folder, which models become props, which animations become clips (with
 * a plain name and verb), and which skinned body becomes the jointed figure. Every pack needs a CC0 or public-domain licence
 * file beside its models, or nothing from it is taken. Output:
 * - the data file in the app's public `layout` folder (meshes and clip keys only: no texture, material, UV or bone name),
 * - the generated catalogue in core,
 * - a private report with each source file's hash and licence, for review before anything is committed.
 */

export const INTAKE_LIMITS = { maxPropTriangles: 6000, maxFigureTriangles: 6000, figureCell: 0.014, propCell: 0.01, clipFps: 20, maxBytes: 16 * 1024 * 1024, maxClipSec: 12 };
const ACCEPTED = /\b(cc0|creative commons zero|public domain)\b/i;

export interface PropEntry { file: string; id: string; name: string; kind: PackAssetMeta["kind"]; synonyms?: string[]; height?: number; length?: number; /** Real width, height and length; the mesh stretches to it (toy-proportioned vehicles). */ size?: Vec3; yaw?: 0 | 90 | 180 | 270; grip?: Vec3; fallback?: PackAssetMeta["fallback"]; hides?: string[] }
export interface ClipEntry { anim: string; name: string; verb: string; loop: boolean; locomotion?: "walk" | "run"; upper?: boolean; kind?: ClipKind; file?: string }
export interface PackEntry { props?: PropEntry[]; rig?: string; file?: string; clips?: ClipEntry[] }
export interface IntakeConfig {
  version: string;
  rigs: Record<string, RigMap>;
  packs: Record<string, PackEntry>;
  figure?: { pack: string; file: string; rig: string };
  auto?: { idle: string; walk: string; run: string };
}

export async function packLicence(dir: string): Promise<{ ok: true; file: string } | { ok: false; reason: string }> {
  const files = (await readdir(dir)).filter((f) => /licen[cs]e|copying/i.test(f));
  if (!files.length) return { ok: false, reason: "no licence file in the pack folder" };
  for (const f of files) if (ACCEPTED.test(await readFile(join(dir, f), "utf8").catch(() => ""))) return { ok: true, file: f };
  return { ok: false, reason: `licence in ${files.join(", ")} is not CC0 or public domain` };
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
const int16b64 = (a: Int16Array) => { const buf = Buffer.alloc(a.length * 2); a.forEach((v, i) => buf.writeInt16LE(v, i * 2)); return b64(buf); };

function rotateYaw(m: TriMesh, yaw: number): TriMesh {
  if (!yaw) return m;
  const r = (yaw * Math.PI) / 180;
  const c = Math.round(Math.cos(r));
  const s = Math.round(Math.sin(r));
  const p = m.positions.slice();
  for (let i = 0; i < p.length; i += 3) { const x = p[i]!; const z = p[i + 2]!; p[i] = c * x + s * z; p[i + 2] = -s * x + c * z; }
  return { positions: p, indices: m.indices };
}

/**
 * Quantises to 16 bits inside the box, welds equal corners and drops triangles that collapse. With `normalize` the box is the
 * unit cube around the centre, so the mesh scales straight to a subject's size; otherwise it keeps its metres.
 */
export function packMesh(m: TriMesh, opts: { normalize: boolean; flat: boolean }): { mesh: PackedMesh; size: V3; triangles: number } {
  const { min, max } = bounds(m.positions);
  const size = [0, 1, 2].map((c) => Math.max(1e-3, max[c]! - min[c]!)) as V3;
  const centre = [0, 1, 2].map((c) => (min[c]! + max[c]!) / 2);
  const o: Vec3 = opts.normalize ? [-0.5, -0.5, -0.5] : [min[0]!, min[1]!, min[2]!];
  const e: Vec3 = opts.normalize ? [1, 1, 1] : size;
  const q = (v: number, c: number) => {
    const u = opts.normalize ? (v - centre[c]!) / size[c]! + 0.5 : (v - min[c]!) / size[c]!;
    return Math.max(0, Math.min(65535, Math.round(u * 65535)));
  };
  const seen = new Map<string, number>();
  const verts: number[] = [];
  const remap = new Array<number>(m.positions.length / 3);
  for (let i = 0; i < m.positions.length / 3; i += 1) {
    const key = [q(m.positions[i * 3]!, 0), q(m.positions[i * 3 + 1]!, 1), q(m.positions[i * 3 + 2]!, 2)];
    const k = key.join(",");
    let at = seen.get(k);
    if (at === undefined) { at = verts.length / 3; seen.set(k, at); verts.push(...key); }
    remap[i] = at;
  }
  const idx: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = remap[m.indices[t]!]!, b = remap[m.indices[t + 1]!]!, c = remap[m.indices[t + 2]!]!;
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  const n = verts.length / 3;
  const pBuf = Buffer.alloc(verts.length * 2);
  verts.forEach((v, i) => pBuf.writeUInt16LE(v, i * 2));
  const wide = n >= 65536;
  const iBuf = Buffer.alloc(idx.length * (wide ? 4 : 2));
  idx.forEach((v, i) => (wide ? iBuf.writeUInt32LE(v, i * 4) : iBuf.writeUInt16LE(v, i * 2)));
  const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
  return { mesh: { o: o.map(r4) as Vec3, e: e.map(r4) as Vec3, n, p: b64(pBuf), i: b64(iBuf), ...(opts.flat ? { flat: true } : {}) }, size, triangles: idx.length / 3 };
}

/**
 * Simplifies a mesh by snapping corners to a grid of `cell` and merging what lands together. Detail smaller than a cell (finger
 * joints, seams) goes; the silhouette stays. Deterministic, and cheap enough to keep crowds of figures fast to draw.
 */
export function clusterMesh(m: TriMesh, cell: number): TriMesh {
  const sums = new Map<string, { at: number; x: number; y: number; z: number; n: number }>();
  const remap: number[] = [];
  for (let i = 0; i < m.positions.length / 3; i += 1) {
    const x = m.positions[i * 3]!, y = m.positions[i * 3 + 1]!, z = m.positions[i * 3 + 2]!;
    const k = `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
    let c = sums.get(k);
    if (!c) { c = { at: sums.size, x: 0, y: 0, z: 0, n: 0 }; sums.set(k, c); }
    c.x += x; c.y += y; c.z += z; c.n += 1;
    remap[i] = c.at;
  }
  const positions = new Array<number>(sums.size * 3);
  for (const c of sums.values()) { positions[c.at * 3] = c.x / c.n; positions[c.at * 3 + 1] = c.y / c.n; positions[c.at * 3 + 2] = c.z / c.n; }
  const seen = new Set<string>();
  const indices: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = remap[m.indices[t]!]!, b = remap[m.indices[t + 1]!]!, c = remap[m.indices[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((u, v) => u - v).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    indices.push(a, b, c);
  }
  return { positions, indices };
}

export interface IntakeResult { catalogue: PackCatalogue; data: LayoutPackData; report: string; refused: string[] }

export async function runIntake(intakeDir: string, config: IntakeConfig): Promise<IntakeResult> {
  const meshes: Record<string, PackedMesh> = {};
  const clipData: LayoutPackData["clips"] = {};
  const assets: PackAssetMeta[] = [];
  const clips: PackClipMeta[] = [];
  const hides = new Set<string>();
  const refused: string[] = [];
  const lines: string[] = ["# Layout library intake report", "", `Library ${config.version}. Only CC0 or public-domain packs are taken in. Private: not for the repo.`, ""];
  const files = new Map<string, { gltf: ReturnType<typeof parseGlb>; sha: string }>();
  const open = async (pack: string, file: string) => {
    const path = join(intakeDir, pack, file.endsWith(".glb") ? file : `${file}.glb`);
    const hit = files.get(path);
    if (hit) return hit;
    const buf = await readFile(path);
    if (buf.length > INTAKE_LIMITS.maxBytes) throw new Error(`${file} is over 16 MB`);
    const made = { gltf: parseGlb(buf), sha: createHash("sha256").update(buf).digest("hex") };
    files.set(path, made);
    return made;
  };

  for (const [pack, entry] of Object.entries(config.packs)) {
    lines.push(`## ${pack}`, "");
    const lic = await packLicence(join(intakeDir, pack)).catch(() => ({ ok: false as const, reason: "pack folder is missing" }));
    if (!lic.ok) { refused.push(`${pack}: ${lic.reason}`); lines.push(`- REFUSED: ${lic.reason}`, ""); continue; }
    lines.push(`Licence: ${lic.file} (CC0 or public domain).`, "");
    for (const p of entry.props ?? []) {
      try {
        const { gltf, sha } = await open(pack, p.file);
        const raw = rotateYaw(sceneTriangles(gltf.json, gltf.bin), p.yaw ?? 0);
        // Fine detail (window frames, bolts) means nothing in clay blocking: snap to a grid of 1/100 of the prop's own size.
        const box = bounds(raw.positions);
        const tri = clusterMesh(raw, Math.max(...[0, 1, 2].map((c) => box.max[c]! - box.min[c]!)) * INTAKE_LIMITS.propCell);
        const packed = packMesh(tri, { normalize: true, flat: true });
        if (packed.triangles > INTAKE_LIMITS.maxPropTriangles) throw new Error(`${packed.triangles} triangles; the cap is ${INTAKE_LIMITS.maxPropTriangles}`);
        const s = packed.size;
        const k = p.length ? p.length / s[2] : (p.height ?? 1) / s[1];
        const realSize = (p.size ?? s.map((v) => v * k)).map((v) => Math.round(v * 100) / 100) as Vec3;
        meshes[p.id] = packed.mesh;
        assets.push({ id: p.id, name: p.name, kind: p.kind, synonyms: p.synonyms ?? [], realSize, fallback: p.fallback ?? "box", mesh: p.id, ...(p.grip ? { grip: p.grip } : {}) });
        for (const h of p.hides ?? []) hides.add(h);
        lines.push(`- ${p.id} ← ${p.file}.glb: ${packed.triangles} triangles, ${realSize.join(" × ")} m, sha256 ${sha.slice(0, 16)}`);
      } catch (err) {
        refused.push(`${pack}/${p.file}: ${(err as Error).message}`);
        lines.push(`- REFUSED ${p.file}: ${(err as Error).message}`);
      }
    }
    if (entry.clips?.length) {
      const rigMap = config.rigs[entry.rig ?? ""];
      if (!rigMap) throw new Error(`pack ${pack} names no known rig`);
      for (const c of entry.clips) {
        try {
          const { gltf, sha } = await open(pack, c.file ?? entry.file!);
          const anim = readAnimations(gltf.json, gltf.bin).find((a) => a.name === c.anim);
          if (!anim) throw new Error(`no animation "${c.anim}"`);
          if (anim.duration > INTAKE_LIMITS.maxClipSec) throw new Error(`${anim.duration.toFixed(1)} s; the cap is ${INTAKE_LIMITS.maxClipSec} s`);
          const r = packRig(gltf.json, gltf.bin, rigMap);
          const baked = bakeClip(r, gltf.json, anim, { loop: c.loop, locomotion: !!c.locomotion, upper: !!c.upper, fps: INTAKE_LIMITS.clipFps });
          if (clips.some((x) => x.name === c.name)) throw new Error(`clip name "${c.name}" is used twice`);
          clipData[`person:${c.name}`] = { fps: baked.fps, frames: baked.frames, bones: Object.fromEntries(Object.entries(baked.bones).map(([b, a]) => [b, int16b64(a)])), ...(baked.move ? { move: int16b64(baked.move) } : {}) };
          clips.push({ name: c.name, rig: "person", verb: c.verb, loop: c.loop, period: baked.period, ...(c.locomotion ? { locomotion: c.locomotion } : {}), ...(baked.speed ? { speed: baked.speed } : {}), ...(c.kind ? { kind: c.kind } : c.locomotion ? { kind: "locomotion" as const } : {}) });
          lines.push(`- clip ${c.name}${c.kind ? ` [${c.kind}]` : ""} ← ${c.anim}: ${baked.period} s, ${Object.keys(baked.bones).length} bones${baked.speed ? `, ${baked.speed} m/s` : ""}, sha256 ${sha.slice(0, 16)}`);
        } catch (err) {
          refused.push(`${pack}/${c.anim}: ${(err as Error).message}`);
          lines.push(`- REFUSED clip ${c.anim}: ${(err as Error).message}`);
        }
      }
    }
    lines.push("");
  }

  let figures: LayoutPackData["figures"];
  if (config.figure) {
    const lic = await packLicence(join(intakeDir, config.figure.pack));
    if (!lic.ok) refused.push(`figure: ${lic.reason}`);
    else {
      const { gltf, sha } = await open(config.figure.pack, config.figure.file);
      const r = packRig(gltf.json, gltf.bin, config.rigs[config.figure.rig]!);
      const segs = figureSegments(r, gltf.json, gltf.bin).map((s) => ({ bone: s.bone, packed: packMesh(clusterMesh(s.mesh, INTAKE_LIMITS.figureCell), { normalize: false, flat: false }) }));
      const total = segs.reduce((n, s) => n + s.packed.triangles, 0);
      if (total > INTAKE_LIMITS.maxFigureTriangles) refused.push(`figure: ${total} triangles; the cap is ${INTAKE_LIMITS.maxFigureTriangles}`);
      else {
        for (const s of segs) meshes[`figure-${s.bone}`] = s.packed.mesh;
        figures = { person: segs.map((s) => ({ bone: s.bone, mesh: `figure-${s.bone}` })) };
        lines.push("## Figure", "", `${config.figure.pack}/${config.figure.file}: ${segs.length} pieces, ${total} triangles, sha256 ${sha.slice(0, 16)}`, "");
      }
    }
  }

  const data: LayoutPackData = { format: PACK_DATA_FORMAT, version: config.version, meshes, clips: clipData, ...(figures ? { figures } : {}) };
  // Attacks carry when and where they land, measured on the rig, so checking a scene never needs the keys loaded.
  setLayoutPackData(data, config.version);
  try {
    const defs = packClipDefs({ version: config.version, data: "", assets: [], clips, hides: [] });
    clips.forEach((c, i) => { if (c.kind === "attack") { const hit = measureClip(defs[i]!); if (hit) c.hit = hit; else refused.push(`clip ${c.name}: marked as an attack but no limb reaches out`); } });
  } finally {
    clearLayoutPackData();
  }
  const body = JSON.stringify(data);
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
  const known = new Set(clips.map((c) => c.name));
  const catalogue: PackCatalogue = {
    version: config.version,
    data: `${config.version}-${hash}.json.gz`,
    assets,
    clips,
    hides: [...hides].sort(),
    ...(config.auto && [config.auto.idle, config.auto.walk, config.auto.run].every((n) => known.has(n)) ? { auto: { person: config.auto } } : {}),
    ...(figures ? { figures: ["person" as const] } : {}),
  };
  lines.push("## Totals", "", `${assets.length} props, ${clips.length} clips, ${figures ? "a jointed figure" : "no figure"}; data ${(body.length / 1024).toFixed(0)} KB (${catalogue.data}).`, "");
  if (refused.length) lines.push("## Refused", "", ...refused.map((r) => `- ${r}`), "");
  return { catalogue, data, report: lines.join("\n"), refused };
}

export function catalogueSource(c: PackCatalogue): string {
  const list = (items: readonly unknown[]) => `[\n${items.map((x) => `    ${JSON.stringify(x)},`).join("\n")}\n  ]`;
  const { assets, clips, ...rest } = c;
  const head = Object.entries(rest).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join("\n");
  return `// Written by scripts/layout-intake.mjs. Do not edit by hand.\nimport type { PackCatalogue } from "./packs.js";\n\nexport const PACK_CATALOGUE: PackCatalogue = {\n${head}\n  assets: ${list(assets)},\n  clips: ${list(clips)},\n};\n`;
}

/** Writes the data file (removing older ones), the catalogue and the private report. */
export async function writeIntake(result: IntakeResult, out: { publicLayoutDir: string; cataloguePath: string; reportDir: string }): Promise<void> {
  await mkdir(out.publicLayoutDir, { recursive: true });
  for (const f of await readdir(out.publicLayoutDir)) if (/\.json(\.gz)?$/.test(f) && f !== result.catalogue.data) await rm(join(out.publicLayoutDir, f));
  // Gzipped: the meshes and clip keys are mostly base64, which zips to under half; the app unzips it once when it loads.
  await writeFile(join(out.publicLayoutDir, result.catalogue.data), gzipSync(JSON.stringify(result.data), { level: 9 }));
  await writeFile(out.cataloguePath, catalogueSource(result.catalogue));
  await mkdir(out.reportDir, { recursive: true });
  await writeFile(join(out.reportDir, "report.md"), result.report);
}
