/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DrawConfig, FramePose } from "./pose.js";

export type { DrawConfig, FramePose } from "./pose.js";

/**
 * The one place that decides what a layout scene looks like in 3D: flat clay parts, a plain ground and sky, blob shadows.
 * The renderer's page and the in-app blocking view both use these two functions, so the preview and the layout clip cannot drift.
 * Every subject is a set of rigid parts (one for a plain block, many for a figure or prop); all posing happens in core (pose.ts).
 *
 * They are written to be sent to a browser page as source (`Function.prototype.toString`), so each one is fully self-contained:
 * it uses only its own arguments, `Math` and the three.js namespace it is given, with no helpers or names from outside.
 * Change anything here and bump `LAYOUT_RENDERER_VERSION`.
 */

export interface SceneGraph { scene: any; camera: any; drawables: Array<{ meshes: any[]; blob: any }> }

export function buildSceneGraph(THREE: any, cfg: DrawConfig): SceneGraph {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#d0d0d0");
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(5, 10, 7);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), new THREE.MeshLambertMaterial({ color: "#8c8c8c" }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(60, 30, "#707070", "#7c7c7c");
  grid.position.y = 0.002;
  scene.add(grid);
  const camera = new THREE.PerspectiveCamera(40, cfg.width / cfg.height, 0.05, 1000);
  // One geometry per shape and size, shared by every copy in a crowd.
  const cache = new Map<string, { geometry: any; scale: [number, number, number] }>();
  const meshGeometry = new Map<string, any>();
  const geometryFor = (shape: string, size: [number, number, number], meshId?: string) => {
    const key = `${shape}:${meshId ?? ""}:${size.join(",")}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const w = size[0];
    const h = size[1];
    const d = size[2];
    let geometry: any;
    let scale: [number, number, number] = [1, 1, 1];
    if (shape === "capsule") {
      const r = Math.min(w, d) / 2;
      geometry = new THREE.CapsuleGeometry(r, Math.max(0.01, h - 2 * r), 6, 16);
      scale = [w / (2 * r), 1, d / (2 * r)];
    } else if (shape === "sphere") {
      geometry = new THREE.SphereGeometry(0.5, 24, 16);
      scale = [w, h, d];
    } else if (shape === "ball") {
      geometry = new THREE.SphereGeometry(0.5, 12, 8);
      scale = [w, h, d];
    } else if (shape === "cylinder") {
      geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
      scale = [w, h, d];
    } else if (shape === "cone") {
      geometry = new THREE.ConeGeometry(0.5, 1, 24);
      scale = [w, h, d];
    } else if (shape === "prism") {
      // A roof: triangle across x and y, apex up, run along z. Flat faces, so it stays crisp in clay.
      const v = [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0, 0.5, 0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0, 0.5, -0.5];
      const idx = [0, 1, 2, 5, 4, 3, 0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 2, 3, 0];
      const pos: number[] = [];
      for (let i = 0; i < idx.length; i += 1) pos.push(v[idx[i]! * 3]!, v[idx[i]! * 3 + 1]!, v[idx[i]! * 3 + 2]!);
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geometry.computeVertexNormals();
      scale = [w, h, d];
    } else if (shape === "mesh" && meshId && cfg.meshes && cfg.meshes[meshId]) {
      // A pack mesh: 16-bit positions inside its box and 16- or 32-bit indices, base64, little-endian. Decoded once per mesh.
      let g = meshGeometry.get(meshId);
      if (!g) {
        const m = cfg.meshes[meshId]!;
        const bytes = (b64: string) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) u[i] = bin.charCodeAt(i); return u; };
        const pb = bytes(m.p);
        const pv = new DataView(pb.buffer);
        const pos = new Float32Array(m.n * 3);
        for (let i = 0; i < m.n * 3; i += 1) pos[i] = m.o[i % 3]! + (pv.getUint16(i * 2, true) / 65535) * m.e[i % 3]!;
        const ib = bytes(m.i);
        const iv = new DataView(ib.buffer);
        const wide = m.n >= 65536;
        const count = ib.length / (wide ? 4 : 2);
        const idx = wide ? new Uint32Array(count) : new Uint16Array(count);
        for (let i = 0; i < count; i += 1) idx[i] = wide ? iv.getUint32(i * 4, true) : iv.getUint16(i * 2, true);
        g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        // Faceted props keep their hard edges; figure segments shade smooth.
        if (m.flat) g = g.toNonIndexed();
        g.computeVertexNormals();
        meshGeometry.set(meshId, g);
      }
      geometry = g;
      scale = [w, h, d];
    } else if (shape === "plane") {
      geometry = new THREE.PlaneGeometry(w, h);
    } else {
      geometry = new THREE.BoxGeometry(w, h, d);
    }
    const made = { geometry, scale };
    cache.set(key, made);
    return made;
  };
  const drawables: Array<{ meshes: any[]; blob: any }> = [];
  for (let i = 0; i < cfg.drawables.length; i += 1) {
    const item = cfg.drawables[i]!;
    const material = new THREE.MeshLambertMaterial({ color: item.color, side: item.parts.length === 1 && item.parts[0]!.shape === "plane" ? THREE.DoubleSide : THREE.FrontSide, ...(item.see !== undefined && item.see < 1 ? { transparent: true, opacity: item.see, depthWrite: false } : {}) });
    const meshes: any[] = [];
    for (let j = 0; j < item.parts.length; j += 1) {
      const part = item.parts[j]!;
      const g = geometryFor(part.shape, part.size, part.mesh);
      const mesh = new THREE.Mesh(g.geometry, material);
      mesh.scale.set(g.scale[0], g.scale[1], g.scale[2]);
      scene.add(mesh);
      meshes.push(mesh);
    }
    const blob = new THREE.Mesh(new THREE.CircleGeometry(Math.max(0.01, item.blob), 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.01;
    scene.add(blob);
    drawables.push({ meshes, blob });
  }
  return { scene, camera, drawables };
}

/** Moves every part and the camera to a sampled pose. Rendering the frame is the caller's job. */
export function poseFrame(graph: SceneGraph, f: FramePose): void {
  const rad = Math.PI / 180;
  for (let i = 0; i < f.drawables.length; i += 1) {
    const d = f.drawables[i]!;
    const o = graph.drawables[i];
    if (!o) continue;
    for (let j = 0; j < o.meshes.length; j += 1) {
      const k = j * 7;
      const mesh = o.meshes[j];
      mesh.position.set(d.parts[k], d.parts[k + 1], d.parts[k + 2]);
      mesh.quaternion.set(d.parts[k + 3], d.parts[k + 4], d.parts[k + 5], d.parts[k + 6]);
    }
    o.blob.position.x = d.blob[0];
    o.blob.position.z = d.blob[1];
  }
  const camera = graph.camera;
  camera.fov = f.fov;
  camera.updateProjectionMatrix();
  camera.position.set(f.pos[0] + f.shakePos[0], f.pos[1] + f.shakePos[1], f.pos[2] + f.shakePos[2]);
  camera.up.set(0, 1, 0);
  camera.lookAt(f.target[0], f.target[1], f.target[2]);
  camera.rotateX(f.shakeRot[0] * rad);
  camera.rotateY(f.shakeRot[1] * rad);
  camera.rotateZ(f.shakeRot[2] * rad);
}
