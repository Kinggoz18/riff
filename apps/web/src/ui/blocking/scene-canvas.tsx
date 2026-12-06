"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { aspectValue, buildSceneGraph, poseFrame, sampleFramePose, sceneDrawConfig, type SceneSpec } from "@riff/core";
import { useLayoutPacks } from "./use-layout-packs";

/**
 * The 3D view of a scene. It builds the scene with the same `buildSceneGraph` and `poseFrame` the layout clip is drawn with,
 * so what you see here is what the model gets. three.js is loaded only when this component mounts, never on the Create page itself.
 * `camera` shows the shot through its camera; `free` lets you orbit around the stand-ins.
 */
export function SceneCanvas({ scene, t, view, label }: { scene: SceneSpec; t: number; view: "camera" | "free"; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ scene: SceneSpec; t: number; view: "camera" | "free"; draw: () => void } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // Pack meshes and clips come from one static file; the view waits for it so it draws what the clip will draw.
  const packs = useLayoutPacks();
  // The parts are rebuilt only when what is drawn changes (stand-in style, shapes, assets, sizes, colours, crowd sizes), not on every keyframe edit.
  const shapeKey = useMemo(() => JSON.stringify([scene.aspect, scene.library ?? "", scene.standIn ?? "figure", scene.subjects.map((s) => [s.shape, s.asset ?? "", s.size, s.color, s.group?.count ?? 1])]), [scene]);

  useEffect(() => {
    const node = host.current;
    if (!node || packs === "loading") return;
    let disposed = false;
    let cleanup = () => undefined as void;
    setState("loading");
    void (async () => {
      try {
        const [THREE, controlsModule] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")]);
        if (disposed) return;
        const current = live.current?.scene ?? scene;
        const ratio = aspectValue(current.aspect) ?? 16 / 9;
        const width = Math.max(120, node.clientWidth || 480);
        const height = Math.round(width / ratio);
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(width, height);
        renderer.domElement.setAttribute("role", "img");
        renderer.domElement.setAttribute("aria-label", label);
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "auto";
        renderer.domElement.style.display = "block";
        node.replaceChildren(renderer.domElement);
        const graph = buildSceneGraph(THREE, sceneDrawConfig(current, width, height, undefined, current.standIn ?? "figure"));
        const free = new THREE.PerspectiveCamera(50, ratio, 0.05, 1000);
        free.position.set(7, 5, 9);
        const controls = new controlsModule.OrbitControls(free, renderer.domElement);
        controls.target.set(0, 1, 0);
        controls.enableDamping = false;
        const draw = () => {
          const cur = live.current;
          if (!cur) return;
          poseFrame(graph, sampleFramePose(cur.scene, cur.t, ratio, undefined, cur.scene.standIn ?? "figure"));
          renderer.render(graph.scene, cur.view === "camera" ? graph.camera : free);
        };
        controls.addEventListener("change", draw);
        live.current = { scene: current, t: live.current?.t ?? 0, view: live.current?.view ?? "camera", draw };
        draw();
        setState("ready");
        cleanup = () => {
          controls.dispose();
          renderer.dispose();
          graph.scene.traverse((o: { geometry?: { dispose: () => void }; material?: { dispose: () => void } }) => { o.geometry?.dispose(); o.material?.dispose(); });
          node.replaceChildren();
        };
      } catch {
        if (!disposed) setState("error");
      }
    })();
    return () => { disposed = true; live.current = null; cleanup(); };
    // The label names the time, so it changes every frame: it is updated below, never by rebuilding the view.
  }, [shapeKey, packs]);

  useEffect(() => { host.current?.querySelector("canvas")?.setAttribute("aria-label", label); }, [label, state]);

  useEffect(() => {
    if (live.current) { live.current.scene = scene; live.current.t = t; live.current.view = view; live.current.draw(); }
    else live.current = null;
  }, [scene, t, view, state]);

  return <div className="blocking-canvas" data-state={state}><div ref={host} />{state === "error" ? <p className="text-muted" role="status">The 3D view could not start in this browser. You can still edit the numbers below.</p> : state === "loading" ? <p className="text-muted" role="status">Loading the 3D view…</p> : null}</div>;
}
