"use client";
import { selectedProject, rememberProject } from "./project-context";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { sendJson } from "@/settings/api";

/** All media handoffs use the existing owned add-clip action and report its actual destination. */
/** `afterClipId`: the clip in the edit this was made from (Recast this clip); the result goes right after it. */
export function AddToEdit({ jobId, assetId, disabled, openAfter = false, afterClipId }: { jobId?: string; assetId?: string; disabled?: boolean; openAfter?: boolean; afterClipId?: string }) {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ projectId: string; projectTitle: string; shotId: string } | null>(null);
  async function add() {
    if (lock.current || disabled) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const result = await sendJson<NonNullable<typeof added>>("/api/editor", "POST", { action: "add-clip", jobId, assetId, ...(afterClipId ? { afterClipId } : {}), ...(selectedProject() ? { projectId: selectedProject() } : {}) });
      if (!result.ok) { setError(`${result.message} ${result.hint}`); return; }
      rememberProject(result.data.projectId);
      setAdded(result.data);
      if (openAfter) router.push(`/editor?project=${encodeURIComponent(result.data.projectId)}&shot=${encodeURIComponent(result.data.shotId)}`);
    } catch { setError("The clip could not be added. Try again."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-2" data-media-actions="">
    <button type="button" className="btn-outline cut label min-h-11 px-3 text-xs" disabled={disabled || busy} onClick={() => void add()}>{busy ? "Adding…" : "Add to edit"}</button>
    {added ? <><span role="status" className="min-w-0 w-full break-words text-xs text-muted">Added to {added.projectTitle}.</span><Link className="btn-outline cut inline-flex min-h-11 items-center px-3 text-xs" href={`/editor?project=${encodeURIComponent(added.projectId)}&shot=${encodeURIComponent(added.shotId)}`}>Open Editor</Link></> : null}
    {error ? <span role="alert" className="text-xs text-[color:var(--blood-text)]">{error}</span> : null}
  </div>;
}
