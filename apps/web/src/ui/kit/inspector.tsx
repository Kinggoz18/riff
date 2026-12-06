"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Dialog } from "../dialog";
import { useAppFrame, useOptionalFrame } from "./app-frame";
import { ClosePaneIcon } from "./pane-icons";
import { ChevronIcon } from "../nav-icons";
import type { InspectorTab } from "./pane-state";

const tabs: Array<{ id: InspectorTab; label: string }> = [{ id: "settings", label: "Settings" }, { id: "sent", label: "Sent" }, { id: "review", label: "Review" }];
export function Inspector({ name, settings, sent, review, onTab, detailsOnly = false, availableTabs }: { name: string; settings?: ReactNode; sent?: ReactNode; review?: ReactNode; onTab?: (tab: InspectorTab) => void; detailsOnly?: boolean; availableTabs?: readonly InspectorTab[] }) {
  const frame = useAppFrame();
  const id = useId();
  if (!frame.inspector || !frame.hasInspector) return null;
  const contents = { settings, sent, review };
  const shownTabs = availableTabs ? tabs.filter(tab => availableTabs.includes(tab.id)) : tabs;
  const active = shownTabs.some(tab => tab.id === frame.tab) ? frame.tab : shownTabs.at(-1)?.id ?? "settings";
  const content = <aside className="kit-inspector" data-pane="inspector" data-inspector-layout={detailsOnly ? "details" : undefined} aria-label="Inspector">
    <header className="kit-region-header"><span>{name}</span><button className="kit-icon kit-pane-close" type="button" aria-label="Close inspector" title="Close inspector" onClick={() => frame.update({ inspector: false })}><ClosePaneIcon /></button></header>
    {detailsOnly ? <div className="kit-inspector-content">{settings}</div> : <><div className="kit-inspector-tabs" role="tablist" aria-label="Inspector">
      {shownTabs.map(tab => <button type="button" key={tab.id} role="tab" id={`${id}-${tab.id}`} aria-selected={active === tab.id} aria-controls={`${id}-content`} onClick={() => { frame.update({ tab: tab.id }); onTab?.(tab.id); }}>{tab.label}</button>)}
    </div>
    <div className="kit-inspector-content" role="tabpanel" id={`${id}-content`} aria-labelledby={`${id}-${active}`}>{contents[active] ?? <p className="text-muted">Select an item to see its {active === "settings" ? "settings" : active === "sent" ? "saved request" : "review"}.</p>}</div></>}
  </aside>;
  return frame.narrow ? <Dialog label={name} className="kit-sheet" onClose={() => frame.update({ inspector: false })}>{content}</Dialog> : content;
}

const sectionKey = (tool: string, label: string) => `riff.sections.${tool}.${label}`;

/**
 * A folding group of settings. Each tool remembers which sections the person left open; `open` (a screen pointing at a section,
 * such as a shot's Prompt after it is added) opens it for this visit without overriding that memory for the others.
 */
export function InspectorSection({ label, summary, children, open = false }: { label: string; summary?: string; children: ReactNode; open?: boolean }) {
  const tool = useOptionalFrame()?.tool ?? null;
  const [isOpen, setOpen] = useState(open);
  useEffect(() => {
    if (open) { setOpen(true); return; }
    if (!tool) return;
    try { const saved = localStorage.getItem(sectionKey(tool, label)); if (saved !== null) setOpen(saved === "1"); } catch { /* keeps the default */ }
  }, [open, tool, label]);
  const toggle = (next: boolean) => {
    if (next === isOpen) return;
    setOpen(next);
    if (tool) try { localStorage.setItem(sectionKey(tool, label), next ? "1" : "0"); } catch { /* this visit only */ }
  };
  return <details className="kit-inspector-section" open={isOpen || undefined} onToggle={(event) => toggle((event.currentTarget as HTMLDetailsElement).open)}><summary><span className="label">{label}</span>{summary ? <span className="kit-section-summary">{summary}</span> : null}<ChevronIcon className="kit-disclosure" /></summary><div className="kit-section-fields">{children}</div></details>;
}

/**
 * A group of sections behind one closed line, for tools most visits do not need. It is a button, not a nested
 * disclosure, so each section inside stays the only disclosure with its name. Open or closed is kept per tool.
 */
export function InspectorGroup({ label, summary, children, open = false }: { label: string; summary?: string; children: ReactNode; open?: boolean }) {
  const tool = useOptionalFrame()?.tool ?? null;
  const [isOpen, setOpen] = useState(open);
  useEffect(() => {
    if (open) { setOpen(true); return; }
    if (!tool) return;
    try { const saved = localStorage.getItem(sectionKey(tool, label)); if (saved !== null) setOpen(saved === "1"); } catch { /* keeps the default */ }
  }, [open, tool, label]);
  const toggle = () => {
    const next = !isOpen;
    setOpen(next);
    if (tool) try { localStorage.setItem(sectionKey(tool, label), next ? "1" : "0"); } catch { /* this visit only */ }
  };
  return <div className="kit-inspector-group" data-inspector-group={label}>
    <button type="button" className="kit-inspector-group-toggle flex min-h-11 w-full items-center justify-between gap-2 text-left" aria-expanded={isOpen} onClick={toggle}>
      <span className="label">{label}</span>{summary ? <span className="kit-section-summary">{summary}</span> : null}<ChevronIcon className="kit-disclosure" />
    </button>
    {isOpen ? <div className="kit-inspector-group-body">{children}</div> : null}
  </div>;
}
