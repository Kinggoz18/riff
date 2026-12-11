"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { rememberProject, selectedProject } from "@/ui/project-context";
import { sendJson } from "@/settings/api";

/**
 * Opens a Recast clip in the Editor, selected and ready to trim. A clip that came from the Editor (Recast this clip) opens
 * where it already is; any other clip is put in the edit first, the same way Add to edit does. Back in the Editor, Recast
 * this clip brings the trimmed part here as a new clip in Assets.
 */
export function TrimInEditor({ assetId, fromClip, short = false }: { assetId: string; fromClip?: { assetId: string; clipId: string } | null; short?: boolean }) {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    if (lock.current) return;
    if (fromClip && fromClip.assetId === assetId) {
      const project = selectedProject();
      router.push(`/editor?${new URLSearchParams({ ...(project ? { project } : {}), clip: fromClip.clipId })}`);
      return;
    }
    lock.current = true; setBusy(true); setError(null);
    try {
      const result = await sendJson<{ projectId: string; shotId: string }>("/api/editor", "POST", { action: "add-clip", assetId, ...(selectedProject() ? { projectId: selectedProject() } : {}) });
      if (!result.ok) { setError(`${result.message} ${result.hint}`.trim()); return; }
      rememberProject(result.data.projectId);
      router.push(`/editor?${new URLSearchParams({ project: result.data.projectId, shot: result.data.shotId })}`);
    } catch { setError("The clip could not be opened in the Editor. Try again."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <>
    <button type="button" className="text-link inline-flex min-h-11 items-center align-middle" data-trim-in-editor="" disabled={busy} aria-busy={busy || undefined} onClick={() => void open()}>{busy ? "Opening the Editor…" : short ? "Open it in the Editor" : "Trim it in the Editor"}</button>
    {error ? <span role="alert" className="text-[color:var(--blood-text)]"> {error}</span> : null}
  </>;
}
