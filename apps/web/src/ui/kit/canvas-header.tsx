"use client";

import type { ReactNode } from "react";
import { useAppFrame } from "./app-frame";
import { InspectorPaneIcon, ProjectPaneIcon } from "./pane-icons";

export function PaneToggle({ pane }: { pane: "project" | "inspector" }) {
  const frame = useAppFrame();
  if (pane === "project" ? !frame.hasProject : !frame.hasInspector) return null;
  const name = pane === "project" ? "Project pane" : "Inspector";
  const shortcut = pane === "project" ? "[" : "]";
  const news = frame.attention[pane] && !frame[pane];
  return <button type="button" className="kit-icon kit-pane-toggle" data-pane-toggle={pane} data-attention={news || undefined} aria-label={name} aria-description={news ? "Something new is waiting here" : undefined} aria-pressed={frame[pane]} aria-keyshortcuts={shortcut} title={`${name} (${shortcut})`} onClick={() => frame.update({ [pane]: !frame[pane] })}>{pane === "project" ? <ProjectPaneIcon /> : <InspectorPaneIcon />}{news ? <i className="kit-attention" aria-hidden="true" /> : null}</button>;
}

export function CanvasHeader({ children, actions, more, primary, saved, title, inspectorBeforeMore, hideInspector }: { children?: ReactNode; actions?: ReactNode; more?: ReactNode; primary?: ReactNode; saved?: boolean; title?: string; inspectorBeforeMore?: boolean; hideInspector?: boolean }) {
  const frame = useAppFrame();
  const inspectorToggle = hideInspector ? null : <PaneToggle pane="inspector" />;
  return <header className="kit-canvas-header">
    {title ? <h1 className="sr-only">{title}</h1> : null}
    <PaneToggle pane="project" />
    <div className="kit-header-views">{children}</div>
    <div className="kit-header-actions">{saved ? <span className="kit-saved"><i aria-hidden="true" />Saved</span> : null}{actions}<div className="kit-header-context" ref={frame.setHeaderTarget} />{inspectorBeforeMore ? inspectorToggle : null}{more}{primary}</div>
    {!inspectorBeforeMore ? inspectorToggle : null}
  </header>;
}
