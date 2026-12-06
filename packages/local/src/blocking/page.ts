import { buildSceneGraph, poseFrame } from "@riff/core";

/**
 * The page that draws one layout frame. It receives geometry and numbers only: shape names, sizes, colours,
 * positions and camera values that Node already sampled. The scene itself is built by the same two functions the
 * in-app blocking view uses (`buildSceneGraph`, `poseFrame` in core), sent here as source, so the preview and the clip cannot drift.
 * Bump `LAYOUT_RENDERER_VERSION` in core when anything that changes the pixels changes.
 */
export const PAGE_HTML = "<!doctype html><html><body style=\"margin:0;background:#d0d0d0\"><canvas id=\"c\"></canvas></body></html>";

export const PAGE_SCRIPT = `
import * as THREE from '/three.module.js';
const buildSceneGraph = ${buildSceneGraph.toString()};
const poseFrame = ${poseFrame.toString()};
let renderer, graph;
globalThis.__setup = (cfg) => {
  const canvas = document.getElementById('c');
  canvas.width = cfg.width; canvas.height = cfg.height;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(cfg.width, cfg.height, false);
  graph = buildSceneGraph(THREE, cfg);
};
globalThis.__frame = (f) => {
  poseFrame(graph, f);
  renderer.render(graph.scene, graph.camera);
  return renderer.domElement.toDataURL('image/png').slice(22);
};
`;
