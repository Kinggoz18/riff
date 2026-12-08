"use client";

import { workClipUrl, type Work } from "@riff/core";
import { deployment } from "@/brand";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalLifecycle } from "@/ui/dialog";
import { InspectorSection } from "@/ui/kit";
import { ContentReport } from "./content-report";
import { useTryThis } from "./try-this";

/**
 * A work, full screen: the clip loops on its own with nothing over it. Beside it are the prompt, the rest behind a closed
 * Details line, and one action, with a quiet Report line under it where the deployment receives reports.
 */
export function WorkViewer({ work, facts, onClose }: { work: Work; facts: ReadonlyArray<[string, string]>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useModalLifecycle(dialog);
  const tryThis = useTryThis();
  const [failed, setFailed] = useState(false);
  const clip = failed ? null : workClipUrl(work, deployment.workMedia);
  useEffect(() => {
    const behind = [...document.querySelectorAll("video")].filter((video) => !video.paused && !dialog.current?.contains(video));
    behind.forEach((video) => video.pause());
  }, []);
  return createPortal(<dialog ref={dialog} aria-label={work.title} onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }} className="media-preview explore-viewer">
    <header className="flex shrink-0 items-center justify-between gap-4 border-b border-hairline px-4 py-3">
      <p className="min-w-0 truncate text-sm">{work.title}</p>
      <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" onClick={onClose}>Close</button>
    </header>
    <div className="explore-viewer-body">
      <div className="explore-viewer-stage">
        {clip ? <video src={clip} poster={work.poster} autoPlay muted loop playsInline aria-label={work.title} onError={() => setFailed(true)} /> : <img src={work.poster} alt={work.title} />}
      </div>
      <aside className="explore-viewer-details" aria-label="How it was made">
        <section>
          <p className="field-label">Prompt</p>
          <p className="explore-viewer-prompt">{work.prompt}</p>
        </section>
        <InspectorSection label="Details">
          <dl className="explore-viewer-facts">
            {facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd className={term === "Cost" ? "font-mono" : undefined}>{value}</dd></div>)}
          </dl>
        </InspectorSection>
        <div className="explore-viewer-go">
          <button type="button" className="btn-primary cut label min-h-11 w-full px-6" onClick={() => tryThis(work)}>Try this</button>
          <ContentReport workId={work.id} />
        </div>
      </aside>
    </div>
  </dialog>, document.body);
}
