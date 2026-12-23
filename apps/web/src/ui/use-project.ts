"use client";

import { useEffect, useSyncExternalStore } from "react";
import { parseWorld, type MemoryPatch, type Project, type ProjectMemory } from "@riff/core";
import { getJson } from "@/settings/api";
import { rememberProject, selectedProject } from "./project-context";
import { useGuest } from "./guest";

type Snapshot = { project: Project | null; state: "loading" | "ready" | "error"; note: string | null };
type Entry = { snapshot: Snapshot; listeners: Set<() => void>; request: Promise<void> | null };
const entries = new Map<string, Entry>();
const empty: Snapshot = { project: null, state: "loading", note: null };
let defaultRequest: Promise<void> | null = null;

function entry(id: string): Entry {
  const found = entries.get(id);
  if (found) return found;
  const created: Entry = { snapshot: empty, listeners: new Set(), request: null };
  entries.set(id, created);
  return created;
}

function publish(row: Entry, patch: Partial<Snapshot>) {
  row.snapshot = { ...row.snapshot, ...patch };
  row.listeners.forEach(notify => notify());
}

async function load(id: string): Promise<void> {
  const row = entry(id);
  if (row.request) return row.request;
  row.request = (async () => {
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(id)}/memory`, { cache: "no-store" });
      if (!response.ok) throw new Error("read");
      const body: { project: Project } = await response.json();
      publish(row, { project: { ...body.project, world: parseWorld(body.project.world) }, state: "ready", note: null });
    } catch { publish(row, { state: "error", note: "The project could not be loaded. Reload the page." }); }
    finally { row.request = null; }
  })();
  return row.request;
}

/** Re-reads one project after a change made outside memory saves, such as a rename. */
export function reloadProject(id: string): Promise<void> { return load(id); }

/** Re-reads the open project after an asset was renamed: its cast carries the name. */
export function reloadCast(): void { const id = selectedProject(); if (id) void load(id); }

async function save(id: string, patch: MemoryPatch): Promise<boolean> {
  const row = entry(id);
  const project = row.snapshot.project;
  if (!project) return false;
  const revision = project.world.memory?.revision ?? 0;
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}/memory`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision, ...patch }) });
    if (response.status === 409) {
      await load(id);
      publish(row, { note: "This project changed in another tab. Showing the latest, so make your change again." });
      return false;
    }
    const body: { memory?: ProjectMemory; message?: string; hint?: string } = await response.json();
    if (!response.ok || !body.memory) { publish(row, { note: [body.message ?? "That could not be saved.", body.hint].filter(Boolean).join(" ") }); return false; }
    publish(row, { project: { ...project, world: { ...project.world, memory: body.memory, scene: body.memory.scene } }, note: null });
    return true;
  } catch { publish(row, { note: "That could not be saved. Try again." }); return false; }
}

function subscribeCurrent(notify: () => void) {
  window.addEventListener("riff:project", notify);
  return () => window.removeEventListener("riff:project", notify);
}

/** One cached project request shared by every tool and pane, with revision compare-and-set on writes. */
export function useProject(projectId?: string | null) {
  const chosen = useSyncExternalStore(subscribeCurrent, selectedProject, () => null);
  const id = projectId === undefined ? chosen : projectId;
  const row = id ? entry(id) : null;
  const snapshot = useSyncExternalStore(notify => { row?.listeners.add(notify); return () => { row?.listeners.delete(notify); }; }, () => row?.snapshot ?? empty, () => empty);
  // A guest has no projects: nothing is read, and the tools show their empty states.
  const { visitor } = useGuest();
  useEffect(() => {
    if (visitor) return;
    if (id) { if (!row?.snapshot.project && !row?.request) void load(id); return; }
    if (projectId !== undefined || defaultRequest) return;
    defaultRequest = getJson<{ items: Project[] }>("/api/projects").then(async (got) => {
      if (!got.ok || selectedProject()) return;
      const first = got.data.items?.[0];
      if (first) { rememberProject(first.id); return; }
      // The existing Planner read creates the first project once; every tool shares that same owner.
      const response = await fetch("/api/planner", { cache: "no-store" });
      if (!response.ok) return;
      const plan: { project?: Project } = await response.json();
      if (plan.project && !selectedProject()) rememberProject(plan.project.id);
    }).catch(() => undefined).finally(() => { defaultRequest = null; });
  }, [id, projectId, row, visitor]);
  const memory = snapshot.project?.world.memory ?? null;
  return { ...snapshot, id: id ?? null, memory, cast: memory?.cast ?? [], look: memory?.look ?? null, world: memory, revision: memory?.revision ?? 0, save: (patch: MemoryPatch) => id ? save(id, patch) : Promise.resolve(false), reload: () => id ? load(id) : Promise.resolve() };
}
