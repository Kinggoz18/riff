"use client";

import type { SceneSpec } from "@riff/core";
import { LayoutEditorProvider, LayoutSections, LayoutStage } from "./layout-editor";

/** The layout inside an inspector: a compact 3D view on top of its settings. */
export default function LayoutBody({ scene, onChange, onReset, disabled }: { scene: SceneSpec; onChange: (scene: SceneSpec) => void; onReset: () => SceneSpec; disabled: boolean }) {
  return <LayoutEditorProvider scene={scene} onChange={onChange} onReset={onReset} disabled={disabled}>
    <div className="layout-in-panel"><LayoutStage /></div>
    <LayoutSections />
  </LayoutEditorProvider>;
}
