"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog } from "../dialog";
import { createPortal } from "react-dom";
import { ClosePaneIcon } from "./pane-icons";
import { paneKey, usePanes, type InspectorTab, type PaneState } from "./pane-state";

type Pane = "project" | "inspector";
type FrameState = Omit<ReturnType<typeof usePanes>, "update"> & {
  update: (patch: Partial<PaneState>, persist?: boolean) => void;
  /** Point at something new in a pane without opening it: switches the tab when it is open, else lights a dot on its toggle. */
  show: (tab?: InspectorTab, pane?: Pane) => void;
  attention: Record<Pane, boolean>;
  tool: string; hasProject: boolean; hasInspector: boolean; narrow: boolean;
  headerTarget: HTMLDivElement | null; setHeaderTarget: (node: HTMLDivElement | null) => void;
  assetsTarget: HTMLDivElement | null; setAssetsTarget: (node: HTMLDivElement | null) => void;
};
const FrameContext = createContext<FrameState | null>(null);
/** The frame when there is one (some sections render in dialogs outside a tool). */
export function useOptionalFrame() {
  return useContext(FrameContext);
}

export function useAppFrame() {
  const frame = useContext(FrameContext);
  if (!frame) throw new Error("A workspace needs AppFrame.");
  return frame;
}

/**
 * The viewport owns region sizes; tools only supply their contents. Panes start open and only the person opens or closes them
 * (toggle or `[` / `]`); that choice is remembered per tool. On a narrow screen they are sheets, closed until asked for, and that
 * visit's choice is not saved over the wide-screen one.
 */
export function AppFrame({ tool, topbar, rail, underlay, project, inspector = true, defaults, children }: { tool: string; topbar?: ReactNode; rail?: ReactNode; underlay?: ReactNode; project?: ReactNode; inspector?: boolean; defaults?: Partial<PaneState>; children: ReactNode }) {
  const panes = usePanes(tool, defaults);
  const [narrow, setNarrow] = useState(false);
  const [sheets, setSheets] = useState<Record<Pane, boolean>>({ project: false, inspector: false });
  const [attention, setAttention] = useState<Record<Pane, boolean>>({ project: false, inspector: false });
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null);
  const [assetsTarget, setAssetsTarget] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < 900);
    resize(); window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => { setSheets({ project: false, inspector: false }); setAttention({ project: false, inspector: false }); }, [tool]);
  const open: Record<Pane, boolean> = narrow ? sheets : { project: panes.project, inspector: panes.inspector };
  const openRef = useRef(open);
  openRef.current = open;
  const update = useCallback((patch: Partial<PaneState>, persist = true) => {
    const opened = (["project", "inspector"] as const).filter((pane) => patch[pane] === true);
    if (opened.length) setAttention((cur) => ({ ...cur, ...Object.fromEntries(opened.map((pane) => [pane, false])) }));
    if (narrow) {
      const { project: p, inspector: i, ...rest } = patch;
      if (p !== undefined || i !== undefined) setSheets((cur) => ({ project: p ?? cur.project, inspector: i ?? cur.inspector }));
      if (Object.keys(rest).length) panes.update(rest, persist);
      return;
    }
    panes.update(patch, persist);
  }, [narrow, panes.update]);
  const show = useCallback((tab?: InspectorTab, pane: Pane = "inspector") => {
    if (openRef.current[pane]) { if (tab) panes.update({ tab }); return; }
    if (tab) panes.update({ tab }, false);
    setAttention((cur) => ({ ...cur, [pane]: true }));
  }, [panes.update]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pane = paneKey(event);
      if (!pane) return;
      event.preventDefault();
      update({ [pane]: !openRef.current[pane] });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [update]);
  const content = <aside className="kit-project" data-pane="project" aria-label="Project pane">
    <header className="kit-region-header"><span className="label">Project</span><button className="kit-icon kit-pane-close" type="button" aria-label="Close project pane" title="Close project pane" onClick={() => update({ project: false })}><ClosePaneIcon /></button></header>
    <div className="kit-pane-content">{project}</div>
  </aside>;
  const value: FrameState = { ...panes, ...open, update, show, attention, tool, hasProject: project !== undefined, hasInspector: inspector, narrow, headerTarget, setHeaderTarget, assetsTarget, setAssetsTarget };
  return <FrameContext value={value}>
    <div className="app-frame kit-frame" data-pane-frame={tool} data-project-open={open.project && project !== undefined && !narrow}>
      {topbar ? <div className="kit-topbar">{topbar}</div> : null}
      {underlay}
      {rail ? <div className="kit-rail">{rail}</div> : null}
      {open.project && project !== undefined ? narrow ? <Dialog label="Project pane" className="kit-sheet" onClose={() => update({ project: false })}>{content}</Dialog> : content : null}
      <main className="kit-main">{children}</main>
    </div>
  </FrameContext>;
}

export function HeaderActions({ children }: { children: ReactNode }) {
  const frame = useAppFrame();
  return frame.headerTarget ? createPortal(children, frame.headerTarget) : null;
}

export function ProjectAssets({ children }: { children: ReactNode }) {
  const { assetsTarget } = useAppFrame();
  return assetsTarget ? createPortal(children, assetsTarget) : null;
}

/** Header, canvas and dock stay in one column; the inspector spans all three. */
export function Workspace({ children, className = "" }: { children: ReactNode; className?: string }) {
  const frame = useAppFrame();
  return <div className={`kit-workspace ${className}`} data-inspector-open={frame.inspector && frame.hasInspector && !frame.narrow}>{children}</div>;
}

export function Canvas({ children, className = "", label = "Canvas" }: { children: ReactNode; className?: string; label?: string }) {
  return <section className={`kit-canvas ${className}`} aria-label={label} data-page-section="">{children}</section>;
}
