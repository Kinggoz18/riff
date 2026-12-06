"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, Dialog } from "@/ui/dialog";
import { ChevronIcon } from "@/ui/nav-icons";
import { reloadProject, useProject } from "@/ui/use-project";
import { getJson } from "@/settings/api";
import { COPY_SAYS } from "@riff/core";
import { copyProject, createProject, deleteProject, flushProjectSaves, selectedProject, selectProject } from "@/ui/project-context";

type Project = { id: string; title: string; updatedAt: string };

function ago(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "Edited just now";
  if (mins < 60) return `Edited ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Edited ${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `Edited ${days} d ago` : `Edited ${new Date(then).toLocaleDateString()}`;
}

/** Plain text with a caret, not a boxed select. The project is the context every tool shares. */
export function ProjectMenu() {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Project[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void getJson<{ items: Project[] }>("/api/projects").then(got => {
      if (!mounted) return;
      if (got.ok) { setItems(got.data.items); setFailed(false); }
      else setFailed(true);
    }).catch(() => { if (mounted) setFailed(true); });
    setCurrent(selectedProject());
    setConfirmDelete(false); setRenaming(false); setQuery(""); setError(null);
    return () => { mounted = false; };
  }, [open]);

  useEffect(() => {
    const changed = () => setCurrent(selectedProject());
    const show = () => setOpen(true);
    window.addEventListener("riff:project", changed);
    window.addEventListener("riff:open-projects", show);
    return () => {
      window.removeEventListener("riff:project", changed);
      window.removeEventListener("riff:open-projects", show);
    };
  }, []);

  const { project } = useProject(items?.some(item => item.id === current) ? null : current);
  const active = items?.find(p => p.id === current) ?? items?.[0] ?? null;
  const label = project?.title ?? active?.title ?? "Project";

  /** New, switch, Copy and Delete all end here: the list follows the server and the popup closes. Each tool resets itself. */
  async function settle(change: () => Promise<string | null>) {
    if (busy) return;
    setBusy(true);
    try {
      const to = await change();
      if (!to) { setFailed(true); return; }
      setCurrent(to);
      setOpen(false);
      setConfirmDelete(false);
    } finally { setBusy(false); }
  }

  function choose(id: string) {
    if (id === current) { setOpen(false); return; }
    void settle(async () => await selectProject(id) ? id : null);
  }

  async function renameCurrent() {
    if (!active || busy) return;
    const title = draft.replace(/\s+/g, " ").trim();
    if (!title) { setError("Give the project a name."); return; }
    if (title === active.title) { setRenaming(false); return; }
    if (!await flushProjectSaves()) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/planner", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rename-project", projectId: active.id, title }) });
      const body = await response.json().catch(() => ({})) as { title?: string; message?: string };
      if (!response.ok) { setError(body.message ?? "Could not rename. Try again."); return; }
      setItems(list => (list ?? []).map(row => row.id === active.id ? { ...row, title: body.title ?? title, updatedAt: new Date().toISOString() } : row));
      setRenaming(false);
      void reloadProject(active.id);
      router.refresh();
    } finally { setBusy(false); }
  }


  return (
    <>
      <button ref={trigger} type="button" className="project-menu" aria-haspopup="dialog" aria-expanded={open} aria-label={`Project ${label}`} onClick={() => setOpen(true)}>
        <svg className="project-menu-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" /></svg>
        <span className="project-menu-name">{label}</span>
        <ChevronIcon className="project-menu-caret" />
      </button>
      {open ? (
        <Dialog label="Projects" className="project-dialog" anchor={trigger} dismiss={renaming ? "explicit" : "light"} onClose={() => setOpen(false)}>
          <div className="activity-tray panel cut">
            <header className="activity-head">
              <p className="label">Projects</p>
              <button type="button" className="palette-esc label" data-dialog-initial="" onClick={() => setOpen(false)}>Close</button>
            </header>
            {failed ? <p className="activity-note" role="alert">Projects could not be loaded. Close this and open it again.</p> : null}
            {!failed && items === null ? <p className="activity-note" role="status">Loading…</p> : null}
            {items && items.length > 5 ? <div className="project-search"><input type="search" className="field" aria-label="Search projects" placeholder="Search projects" value={query} onChange={event => setQuery(event.target.value)} /></div> : null}
            {items && items.length > 0 ? (
              <ul className="activity-list" role="listbox" aria-label="Projects">
                {items.filter(p => !query.trim() || p.title.toLowerCase().includes(query.trim().toLowerCase())).map(p => {
                  const on = p.id === active?.id;
                  return (
                    <li key={p.id} role="presentation">
                      <button type="button" role="option" aria-selected={on} className={on ? "activity-row activity-row-on project-row" : "activity-row project-row"} onClick={() => choose(p.id)}>
                        <span className="project-row-text"><span className="activity-work">{p.title}</span><span className="project-row-meta">{ago(p.updatedAt)}</span></span>
                        {on ? <span className="project-current">Current</span> : null}
                      </button>
                    </li>
                  );
                })}
                {query.trim() && !items.some(p => p.title.toLowerCase().includes(query.trim().toLowerCase())) ? <li className="activity-note" role="status">No project matches “{query.trim()}”.</li> : null}
              </ul>
            ) : null}
            {active ? (
              <section className="project-actions" aria-label="Current project">
                {renaming ? (
                  <form className="project-rename" onSubmit={event => { event.preventDefault(); void renameCurrent(); }}>
                    <label className="label" htmlFor="project-rename-input">Rename project</label>
                    <input id="project-rename-input" className="field" autoFocus maxLength={60} value={draft} disabled={busy} onChange={event => { setDraft(event.target.value); setError(null); }} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setRenaming(false); } }} />
                    {error ? <p className="activity-note" role="alert">{error}</p> : null}
                    <div className="project-rename-row">
                      <button type="button" className="btn-quiet" disabled={busy} onClick={() => setRenaming(false)}>Cancel</button>
                      <button type="submit" className="btn-primary cut-sm btn-sized" disabled={busy || !draft.trim()}>{busy ? "Saving…" : "Save name"}</button>
                    </div>
                  </form>
                ) : (
                  <div className="project-rename-row">
                    <button type="button" className="btn-quiet" disabled={busy} onClick={() => { setDraft(active.title); setError(null); setRenaming(true); }}>Rename</button>
                    <button type="button" className="btn-quiet" disabled={busy} title={COPY_SAYS} aria-describedby="copy-project-says" onClick={() => void settle(() => copyProject(active.id))}>{busy ? "Copying…" : "Copy project"}</button>
                    <button type="button" className="btn-quiet btn-quiet-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete</button>
                    <p id="copy-project-says" className="text-xs text-muted" data-copy-says="">{COPY_SAYS}</p>
                  </div>
                )}
              </section>
            ) : null}
            <footer className="activity-foot project-menu-foot">
              <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={busy} onClick={() => void settle(createProject)}>{busy ? "Starting…" : "New project"}</button>
            </footer>
          </div>
        </Dialog>
      ) : null}
      {open && confirmDelete && active ? (
        <ConfirmDialog title="Delete project?" action={busy ? "Deleting…" : "Delete project"} tone="danger" busy={busy} onCancel={() => setConfirmDelete(false)} onConfirm={() => void settle(() => deleteProject(active.id))}>
          <p>“{active.title}” and its shots are deleted. Pictures and clips stay in Assets.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
