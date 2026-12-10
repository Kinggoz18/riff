"use client";

import type { ReactNode } from "react";
import { CameraRow } from "@/ui/cameras/camera-row";
import { lazyModule } from "@/ui/lazy-module";
import { FieldLabel } from "@/ui/fields";
import { InspectorSection, TakeReview } from "@/ui/kit";
import type { EditorJobView, EditorShotView } from "./types";
import { toolShown } from "@riff/core";
import { deployment } from "@/brand";

const CAN_BLOCK = toolShown(deployment, "blocking");
// The 3D layout section is only in a build that shows the tool. There it downloads once the page is idle, after the clip and the
// edit, so it is ready when the Fix section opens; a build without the tool never downloads it.
const shotBlocking = lazyModule(() => import("@/ui/blocking/shot-blocking"));
if (CAN_BLOCK && typeof window !== "undefined") {
  const preload = () => void shotBlocking.load().catch(() => {});
  if ("requestIdleCallback" in window) window.requestIdleCallback(preload, { timeout: 4000 });
  else setTimeout(preload, 2000);
}

export type InspectorMode = "clip" | "effects" | "tracks" | "generation" | "review";
const button = "btn-outline label min-h-11 px-3";

export function EditorInspector({ mode, shot, clip, look, sound, aspect, disabled, onPrompt, onPromptCommit, onCamera, onBlocking, onGenerative }: {
  mode: InspectorMode; shot: EditorShotView; clip: ReactNode; look: ReactNode; sound: ReactNode;
  aspect: string; disabled: boolean;
  onPrompt: (prompt: string) => void; onPromptCommit: () => void;
  onCamera: (id: string | null) => void;
  onBlocking: (patch: { spec: Record<string, unknown>; durationSec?: number }) => void;
  onGenerative: (group: "picture" | "sound") => void;
}) {
  const blocking = shotBlocking.use(CAN_BLOCK);
  return <>
    {shot.media === "still" ? <InspectorSection label="Photo" summary={`${Math.round(((shot.trimOutMs ?? shot.durationMs) - shot.trimInMs) / 100) / 10} s`} open={mode === "clip" || mode === "generation"}>{clip}</InspectorSection>
      : <InspectorSection label="Clip" summary={shot.effects?.speed ? `${shot.effects.speed}x` : "1x"} open={mode === "clip"}>{clip}</InspectorSection>}
    <InspectorSection label="Look" summary={shot.effects?.crop || shot.effects?.transitionIn ? "Adjusted" : "Original"} open={mode === "effects"}>{look}</InspectorSection>
    {shot.media === "still" ? null : <InspectorSection label="Fix" summary="Prompt and picture" open={mode === "generation"}>
      <div><FieldLabel htmlFor="editor-prompt">Prompt</FieldLabel><textarea id="editor-prompt" value={shot.prompt} onChange={event => onPrompt(event.target.value)} onBlur={onPromptCommit} className="field-area min-h-24 w-full font-mono" /></div>
      <CameraRow value={shot.cameraPresetId} onChange={onCamera} />
      {CAN_BLOCK && blocking ? <blocking.ShotBlocking shot={{ ...shot, durationSec: shot.authoredDurationSec ?? shot.durationSec }} aspect={aspect} busy={disabled} groupId="group_editor_blocking" onPatch={onBlocking} /> : null}
      <button type="button" className="btn-quiet min-h-11" disabled={disabled || !shot.assetId || shot.missing} onClick={() => onGenerative("picture")}>Picture edits</button>
    </InspectorSection>}
    <InspectorSection label="Tracks" summary="Overlays and sound" open={mode === "tracks"}>
      {sound}
      {shot.media === "still" ? null : <button type="button" className="btn-quiet min-h-11" disabled={disabled} onClick={() => onGenerative("sound")}>Sound effects, voiceover and lip sync</button>}
    </InspectorSection>
  </>;
}

export function EditorReview({ shot, job, disabled, canGenerate, marking, markupTool, noteText, comparing, onChange, onReshoot, onScore, onHd, onImprove, onToggleMark, onMarkupTool, onNoteText, onSaveMarkup, onCompare, onPickTake }: {
  shot: EditorShotView; job?: EditorJobView; disabled: boolean; canGenerate: boolean;
  /** Make this exact take HD, or improve it, as Create does. Left out when the take cannot be. */
  onHd?: () => void; onImprove?: () => void;
  marking: boolean; markupTool: "arrow" | "note" | null; noteText: string; comparing: boolean;
  onChange: () => Promise<unknown>; onReshoot: () => void; onScore: () => void; onToggleMark: () => void;
  onMarkupTool: (tool: "arrow" | "note") => void; onNoteText: (note: string) => void;
  onSaveMarkup: () => void; onCompare: () => void; onPickTake: (id: string) => void;
}) {
  const reshootDisabled = disabled || !canGenerate || !shot.prompt.trim();
  return <div className="kit-take-review">
    {!job?.qa ? <p className="text-muted">No quality score for this take.</p> : null}
    {job ? <TakeReview jobId={job.id} status={job.status} qa={job.qa} canApprove={false} approved={job.status === "succeeded"} disabled={reshootDisabled} onChange={async () => { await onChange(); }} onReshoot={onReshoot} onScore={onScore} onHd={onHd} onImprove={onImprove} /> : <button type="button" data-editor-reshoot="" data-dialog-initial="" className="btn-quiet min-h-11" disabled={reshootDisabled} onClick={onReshoot}>Reshoot</button>}
    {!shot.prompt.trim() ? <p className="text-muted">Describe the shot in Fix first.</p> : null}
    {shot.takes.length >= 2 ? <>
      <button type="button" className={button} aria-pressed={comparing} onClick={onCompare}>Compare</button>
      <ul className="grid gap-2">{shot.takes.map((take, index) => <li key={take.generationId}><button type="button" className={button} disabled={disabled} aria-pressed={take.generationId === shot.latestGenerationId} onClick={() => onPickTake(take.generationId)}>Use take {index + 1}</button></li>)}</ul>
    </> : null}
    <button type="button" className={button} disabled={disabled || !shot.assetId || shot.missing} aria-pressed={marking} onClick={onToggleMark}>Mark up</button>
    {marking ? <>
      <div className="flex gap-2">{(["arrow", "note"] as const).map(tool => <button type="button" key={tool} className={button} aria-pressed={markupTool === tool} onClick={() => onMarkupTool(tool)}>{tool === "arrow" ? "Arrow" : "Note"}</button>)}</div>
      {markupTool === "note" ? <div><FieldLabel htmlFor="markup-note">Note</FieldLabel><input id="markup-note" value={noteText} onChange={event => onNoteText(event.target.value)} className="field w-full font-mono" /></div> : null}
      <button type="button" className={button} disabled={disabled} onClick={onSaveMarkup}>Save mark-up</button>
      <p className="text-muted">Close the inspector to mark the frame. Reshoot uses your mark-up.</p>
    </> : null}
  </div>;
}
