const KEY = "riff.project";
const CHANGE_EVENT = "riff:project-change";
const pendingSaves = new Set<() => Promise<boolean>>();
export function registerProjectSave(flush: () => Promise<boolean>) {
  pendingSaves.add(flush);
  return () => { pendingSaves.delete(flush); };
}
export async function flushProjectSaves(): Promise<boolean> {
  for (const flush of pendingSaves) if (!await flush()) return false;
  return true;
}
/** The destination belongs to this tab; a different tab cannot redirect pending edits. */
export function selectedProject(): string | null {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}
/** Clears this tab's project before anything reads it, for a guest, who has none (one may linger from someone signed out). */
export function clearProjectForGuest() {
  try { sessionStorage.removeItem(KEY); } catch { /* Nothing kept. */ }
}
/** Points this tab at a project it is already showing. Tools that load a project call this; it is not a change the person made. */
export function rememberProject(id: string | null) {
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
    window.dispatchEvent(new Event("riff:project"));
  } catch { /* The displayed context still owns the request. */ }
}

export type ProjectChangeKind = "new" | "switch" | "copy" | "delete";
export type ProjectChange = { kind: ProjectChangeKind; from: string | null; to: string };

/**
 * The one step behind New, switch, Copy and Delete, on every page: pending edits save, `act` makes the change on the server and
 * names the project to show, the tab points at it, and every open tool hears one `riff:project-change` to reset its own draft.
 */
export async function runProjectChange(kind: ProjectChangeKind, act: () => Promise<string | null>): Promise<string | null> {
  if (!await flushProjectSaves()) return null;
  const from = selectedProject();
  const to = await act().catch(() => null);
  if (!to) return null;
  rememberProject(to);
  window.dispatchEvent(new CustomEvent<ProjectChange>(CHANGE_EVENT, { detail: { kind, from, to } }));
  return to;
}

export function onProjectChange(handler: (change: ProjectChange) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<ProjectChange>).detail);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

async function postPlanner<T>(body: Record<string, unknown>): Promise<T | null> {
  const response = await fetch("/api/planner", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) return null;
  return await response.json().catch(() => ({})) as T;
}

/** Switching to the project already shown changes nothing. */
export async function selectProject(id: string): Promise<boolean> {
  if (id === selectedProject()) return true;
  return Boolean(await runProjectChange("switch", async () => (await postPlanner({ action: "select-project", projectId: id })) ? id : null));
}

export function createProject(): Promise<string | null> {
  return runProjectChange("new", async () => (await postPlanner<{ id?: string }>({ action: "create-project", reuseEmpty: true }))?.id ?? null);
}

export function copyProject(id: string): Promise<string | null> {
  return runProjectChange("copy", async () => (await postPlanner<{ id?: string }>({ action: "duplicate-project", projectId: id }))?.id ?? null);
}

/** The server names the next project, or makes a new empty one when this was the last, so there is always a project. */
export function deleteProject(id: string): Promise<string | null> {
  return runProjectChange("delete", async () => (await postPlanner<{ nextId?: string }>({ action: "delete-project", projectId: id }))?.nextId ?? null);
}

/**
 * After a project change, Planner and Editor name the new project in the address, so a reload or a shared link opens the same
 * one. `onlyIfNamed`: correct a link that already names a project, but leave a plain address plain. No navigation.
 */
export function syncProjectQuery(id: string, onlyIfNamed = false) {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("project") === id) return;
    if (onlyIfNamed && !url.searchParams.has("project")) return;
    url.searchParams.set("project", id);
    window.history.replaceState(window.history.state, "", url);
  } catch { /* The page still shows the right project. */ }
}

export function openProjectMenu() { window.dispatchEvent(new Event("riff:open-projects")); }
