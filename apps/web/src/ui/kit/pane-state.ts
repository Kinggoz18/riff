"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainKey } from "@/ui/hotkeys";

export type InspectorTab = "settings" | "sent" | "review";
export type PaneState = { project: boolean; inspector: boolean; tab: InspectorTab };

const key = (tool: string) => `riff.panes.${tool}`;

/** Reads a saved pane state. Anything unreadable or missing falls back, so blocked or damaged storage never breaks a tool. */
export function parsePaneState(raw: string | null, fallback: PaneState): PaneState {
  try {
    if (!raw) return fallback;
    const v = JSON.parse(raw) as Partial<PaneState>;
    return {
      project: typeof v.project === "boolean" ? v.project : fallback.project,
      inspector: typeof v.inspector === "boolean" ? v.inspector : fallback.inspector,
      tab: v.tab === "sent" || v.tab === "review" || v.tab === "settings" ? v.tab : fallback.tab,
    };
  } catch { return fallback; }
}

/** What `[` and `]` do. */
export function togglePane(state: PaneState, which: "project" | "inspector"): PaneState {
  return { ...state, [which]: !state[which] };
}

function read(tool: string, fallback: PaneState): PaneState {
  try { return parsePaneState(localStorage.getItem(key(tool)), fallback); } catch { return fallback; }
}

/** Panes start closed; a person's own toggles (button, `[`, `]`) are what is remembered, per tool. */
export const PANE_DEFAULTS: PaneState = { project: false, inspector: false, tab: "settings" };

/** The panes a tool was left with, before the page has drawn: a part a pane shows can start loading with the page when it was left open. */
export function savedPanes(tool: string): PaneState {
  return read(tool, PANE_DEFAULTS);
}

/**
 * Each tool remembers which panes it left open. Storage can be blocked, so a read or write that throws leaves the defaults.
 * Keys are handled by the frame, which also knows when the screen is narrow and the panes are sheets.
 */
export function usePanes(tool: string, defaults: Partial<PaneState> = {}) {
  const fallback: PaneState = { ...PANE_DEFAULTS, ...defaults };
  const [state, setState] = useState<PaneState>(fallback);
  const [readyTool, setReadyTool] = useState<string | null>(null);
  const preference = useRef(fallback);
  useEffect(() => {
    preference.current = read(tool, fallback);
    setState(preference.current);
    setReadyTool(tool);
  }, [tool]);
  const remember = useCallback((patch: Partial<PaneState>) => {
    preference.current = { ...preference.current, ...patch };
    try { localStorage.setItem(key(tool), JSON.stringify(preference.current)); } catch { /* the pane still changes for this visit */ }
  }, [tool]);
  const update = useCallback((patch: Partial<PaneState>, persist = true) => {
    if (persist) remember(patch);
    setState(previous => ({ ...previous, ...patch }));
  }, [remember]);
  return { ...state, update, ready: readyTool === tool };
}

/** `[` or `]`, except while typing or while a dialog other than a pane sheet is open. */
export function paneKey(event: KeyboardEvent): "project" | "inspector" | null {
  const target = event.target as HTMLElement | null;
  if (target?.closest?.("input, textarea, select, [contenteditable=true], [role=combobox]")) return null;
  if (typeof document !== "undefined" && document.querySelector?.("dialog[open]:not(.kit-sheet)")) return null;
  return isPlainKey(event, "[") ? "project" : isPlainKey(event, "]") ? "inspector" : null;
}
