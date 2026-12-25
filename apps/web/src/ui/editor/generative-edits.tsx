"use client";

import { PromptCount } from "@/ui/prompt-count";
import { EDIT_LABELS, EDIT_OPS, EDIT_ROLE, overrideRoleValue, type ModelOverride, type QualityTier, EDIT_RESULT, EXTEND_SECONDS_FALLBACK, PART_OPS, VOICE_CONSENT_LINE, type EditOp, type EditRegion, type EditTextLimit } from "@riff/core";
import { defaultPart, partProblem, PartFields, type EditPart, type PartLimit } from "./edit-part";
import { useEffect, useState, type CSSProperties } from "react";
import { Sheet } from "@/ui/dialog";
import { FieldLabel } from "@/ui/fields";
import { PriceLine } from "@/ui/price-line";
import { Select } from "@/ui/select";
import { QualityModels } from "@/ui/generate/quality-models";
import type { OverrideRole } from "@/ui/generate/model-controls";
import { useEstimate } from "@/ui/use-estimate";
import { getJson } from "@/settings/api";
import { AreaBox, AreaControls, useMarkedArea } from "@/ui/improve/marked-area";
import { WORK_LIMIT } from "./clip-work";
import type { EditorMediaView, EditorShotView } from "./types";

/** What the sheet reads from the models set for its edits (`/api/editor/edit-choices`). */
type EditSheetChoices = { seconds: number[] | null; aspects: string[] | null; limits: Partial<Record<EditOp, EditTextLimit>>; clips?: Partial<Record<EditOp, PartLimit>>; standing?: Partial<Record<EditOp, string>>; /** Set for an edit whose model comes from another role's. */ roles?: Partial<Record<EditOp, OverrideRole>> };

type Phase = { name: "pick" } | { name: "form"; op: EditOp } | { name: "failed"; message: string };

const HELP: Record<EditOp, string> = {
  fix: "Change one part of the picture and leave the rest. Mark the area, then say what should be there.",
  extend: "Add a few more seconds that carry on from the last frame.",
  bridge: "Make a short clip that moves from the end of this one into the start of another.",
  reframe: "Change the shape of the picture and let the model fill the new edges.",
  sfx: "Make a sound that fits the picture, from a few words.",
  speech: "Turn words into a spoken voiceover.",
  lipsync: "Make this face speak a sound you choose.",
  upscale: "Make this clip sharper at a larger size.",
  music: "Make a music bed from a few words.",
};

/**
 * The menu of generative edits for the selected clip. Each one is a paid call that asks first with its price, then adds
 * its result to the timeline as a new clip or sound. Nothing already on the timeline changes. Once an edit starts, the
 * Editor follows it on its clip, so the next one can be started while it runs, up to what the worker runs at once.
 */
export function GenerativeEdits({ open, scope = "all", onClose, clip, shots, sounds, aspectRatios, pictureAspect, frameMs, running, onStart, onStarted }: {
  open: boolean;
  scope?: "all" | "picture" | "sound";
  onClose: () => void;
  clip: EditorShotView | null;
  shots: EditorShotView[];
  sounds: EditorMediaView[];
  aspectRatios: string[];
  /** The clip's picture shape, width over height, so a drawn area lands where it was drawn. */
  pictureAspect: number;
  /** Where the playhead is in the clip's own media, so Fix shows the frame being looked at. */
  frameMs: number;
  /** How many edits started here are still running. */
  running: number;
  onStart: (edit: Record<string, unknown>) => Promise<{ id: string } | { error: string }>;
  onStarted: (work: { id: string; op: EditOp; region: EditRegion | null }) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ name: "pick" });
  const [prompt, setPrompt] = useState("");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("");
  const op = phase.name === "form" ? phase.op : null;
  // The model picked for each kind of edit, kept until the Editor is left; with none it runs on the one set in Settings.
  const [picks, setPicks] = useState<Partial<Record<EditOp, { model: ModelOverride | null; tier: QualityTier | null }>>>({});
  const picked = op ? picks[op]?.model ?? null : null;
  const pickedValue = picked ? overrideRoleValue(picked) : "";
  // The speech model's own voices, as Planner lists them for the cast. None listed means the model's default voice.
  const [voices, setVoices] = useState<string[]>([]);
  const speechModel = op === "speech" ? pickedValue : "";
  useEffect(() => {
    if (!open) return;
    let live = true;
    void getJson<{ items: string[] }>(`/api/planner/voices${speechModel ? `?model=${encodeURIComponent(speechModel)}` : ""}`).then(got => {
      if (!live || !got.ok) return;
      setVoices(got.data.items);
      // A voice of the model before is not one of this one's.
      setVoice(current => got.data.items.includes(current) ? current : "");
    });
    return () => { live = false; };
  }, [open, speechModel]);
  // Extend lengths and Reframe shapes the edit model lists, the app's own choices when it lists none, and the words each
  // edit's model takes: those of the picked model once one is picked.
  const [choices, setChoices] = useState<EditSheetChoices>({ seconds: null, aspects: null, limits: {}, clips: {} });
  const asked = op && pickedValue ? `?op=${op}&model=${encodeURIComponent(pickedValue)}` : "";
  useEffect(() => {
    if (!open) return;
    let live = true;
    void getJson<EditSheetChoices>(`/api/editor/edit-choices${asked}`).then(got => { if (live && got.ok) setChoices(got.data); });
    return () => { live = false; };
  }, [open, asked]);
  const roleOf = (kind: EditOp) => choices.roles?.[kind] ?? (EDIT_ROLE[kind] as OverrideRole);
  const [consent, setConsent] = useState(false);
  const [seconds, setSeconds] = useState("4");
  const [aspect, setAspect] = useState("9:16");
  const [second, setSecond] = useState("");
  const [soundId, setSoundId] = useState("");
  const [sending, setSending] = useState(false);
  const { box, setBox, stage, handlers, nudge } = useMarkedArea(op === "fix");
  // The clip's own shape once it loads, so the box lands where it was drawn even when the clip differs from the edit.
  const [shape, setShape] = useState<{ assetId: string; aspect: number } | null>(null);
  const extendSeconds = choices.seconds?.length ? choices.seconds : EXTEND_SECONDS_FALLBACK;
  const shapes = choices.aspects?.length ? choices.aspects : aspectRatios;
  // A choice the model does not list moves to the nearest one it does.
  const extendValue = extendSeconds.includes(Number(seconds)) ? Number(seconds) : extendSeconds.reduce((best, n) => Math.abs(n - Number(seconds)) < Math.abs(best - Number(seconds)) ? n : best, extendSeconds[0]!);
  const shapeValue = shapes.includes(aspect) ? aspect : shapes[0] ?? aspect;
  const others = shots.filter(s => s.id !== clip?.id && s.assetId && !s.missing);
  // The part of the clip an edit that sends the clip works on: the part kept on the timeline, cut to what its model takes.
  const partOp = op !== null && PART_OPS.includes(op) && Boolean(clip?.assetId);
  const partLimit = op ? choices.clips?.[op] ?? null : null;
  const clipMs = clip?.durationMs ?? 0;
  const [part, setPart] = useState<EditPart | null>(null);
  const partKey = `${op ?? ""}|${clip?.id ?? ""}|${clip?.trimInMs ?? 0}|${clip?.trimOutMs ?? ""}|${partLimit?.maxSec ?? ""}`;
  useEffect(() => { setPart(partOp && clip ? defaultPart(clip, partLimit) : null); }, [partKey]);
  const partMin = op === "fix" ? 0.5 : undefined;
  const partStuck = partOp && part ? partProblem(part, clipMs, partLimit, partMin) : null;
  const wholePart = !part || (part.startMs <= 0 && part.endMs >= clipMs - 1);
  // Extend makes only the seconds it adds; every other edit makes a clip as long as the part it works on.
  const workedMs = partOp && part ? part.endMs - part.startMs : clip?.durationMs ?? 4000;
  // A voice billed by the character is priced on the words' length once the person leaves the box, never per keystroke.
  const [quotedChars, setQuotedChars] = useState(0);
  const estimate = useEstimate(op ? { kind: "edit", op, ...(picked ? { modelOverride: picked } : {}), durationSec: op === "extend" ? extendValue : Math.max(1, Math.round(workedMs / 1000)), ...(op === "speech" && quotedChars ? { characters: quotedChars } : {}) } : null);

  // A closed sheet starts over at the list next time, with empty words: a draft lasts only while the sheet is open.
  useEffect(() => { if (!open) { setPhase({ name: "pick" }); setPrompt(""); setText(""); setQuotedChars(0); } }, [open]);

  if (!open) return null;

  function build(): Record<string, unknown> | null {
    if (!op) return null;
    return {
      op, assetId: op === "speech" ? null : clip?.assetId ?? null, name: op === "speech" ? "" : clip?.title ?? "", prompt, text, voiceId: voice, consent, ...(picked ? { modelOverride: picked } : {}),
      ...(op === "fix" && box ? { region: box } : {}),
      ...(op === "extend" ? { seconds: extendValue } : {}),
      ...(op === "bridge" ? { secondAssetId: second } : {}),
      ...(op === "lipsync" ? { secondAssetId: soundId } : {}),
      ...(op === "reframe" ? { aspectRatio: shapeValue } : {}),
      ...(partOp && part && !wholePart ? { startMs: Math.round(part.startMs), endMs: Math.round(part.endMs) } : {}),
    };
  }

  async function start() {
    const edit = build();
    if (!edit || !op || sending) return;
    setSending(true);
    try {
      const got = await onStart(edit);
      if ("error" in got) { setPhase({ name: "failed", message: got.error }); return; }
      // The Editor follows the edit on its clip from here, so the sheet closes and another can be started at once.
      onStarted({ id: got.id, op, region: op === "fix" ? box : null });
      setPrompt(""); setText(""); setBox(null); setPhase({ name: "pick" });
      onClose();
    } finally { setSending(false); }
  }

  const needsClip = op !== null && op !== "speech" && !clip?.assetId;
  // The words this edit's model takes, shown as they are typed; over it, Let it rip waits until they are shortened.
  const limit = op ? choices.limits[op] ?? null : null;
  const over = limit !== null && (limit.field === "text" ? text : prompt).trim().length > limit.max;
  const full = running >= WORK_LIMIT;
  // A picked model that cannot do this edit says so in place of its price.
  const cannot = op ? estimate?.reviewError ?? null : null;
  return (
    <Sheet title={op ? EDIT_LABELS[op] : "Generative edits"} label="Generative edits" size="md" dismiss="light" onClose={onClose} footer={
      op ? <>
        <button type="button" className="btn-quiet" onClick={() => setPhase({ name: "pick" })}>Back</button>
        <button type="button" className="btn-primary cut-sm btn-sized harness-go" disabled={sending || full || needsClip || over || Boolean(cannot) || Boolean(partStuck) || ((op === "speech" || op === "lipsync") && !consent) || (op === "speech" && !text.trim()) || (op === "fix" && (!prompt.trim() || !box)) || (op === "bridge" && !others.some(row => row.assetId === second)) || (op === "lipsync" && !sounds.some(row => row.assetId === soundId))} onClick={() => void start()}>{sending ? "Starting…" : "Let it rip"}</button>
      </> : phase.name === "failed" ? <button type="button" className="btn-quiet" data-dialog-initial="" onClick={() => setPhase({ name: "pick" })}>Back</button> : null
    }>
      <div className="grid gap-3" data-generative-edits="">
        {phase.name === "pick" ? (
          <ul className="activity-list">
            {EDIT_OPS.filter(op => op !== "music").filter(op => scope === "all" || (scope === "sound") === (["sfx", "speech", "lipsync"] as EditOp[]).includes(op)).map(o => (
              <li key={o}><button type="button" className="activity-row" onClick={() => setPhase({ name: "form", op: o })}><span>{EDIT_LABELS[o]}</span><span className="activity-work">{EDIT_RESULT[o] === "audio" ? "Adds a sound" : "Adds a clip"}</span></button></li>
            ))}
          </ul>
        ) : null}
        {op ? (
          <div className="home-options">
            <p className="text-sm text-muted">{HELP[op]}</p>
            {needsClip ? <p className="text-sm" role="status">Select a clip on the timeline first.</p> : null}
            {full ? <p className="text-sm" role="status">Two edits are running. Start this one when one of them is done.</p> : null}
            {op === "fix" && clip?.assetId ? <>
              <p className="text-sm text-muted">Drag over the part to change.</p>
              <div ref={stage} className="improve-stage improve-stage-marking" style={{ "--improve-aspect": String(shape?.assetId === clip.assetId ? shape.aspect : pictureAspect) } as CSSProperties} data-fix-stage="" {...handlers}>
                <video src={`/api/media/${clip.assetId}`} playsInline muted preload="auto" aria-label={clip.title || "Clip"} onLoadedMetadata={e => {
                  const video = e.currentTarget;
                  if (video.videoWidth > 0 && video.videoHeight > 0) setShape({ assetId: clip.assetId!, aspect: video.videoWidth / video.videoHeight });
                  video.currentTime = Math.max(0, frameMs) / 1000;
                }} />
                {box ? <AreaBox box={box} /> : null}
              </div>
              <AreaControls box={box} onClear={() => setBox(null)} onNudge={nudge} />
            </> : null}
            {partOp && part ? <div><FieldLabel htmlFor="edit-part-from">Part to edit</FieldLabel><PartFields id="edit-part" clipMs={clipMs} part={part} limit={partLimit} onChange={setPart} minSec={partMin} /></div> : null}
            {op === "extend" ? <div><FieldLabel htmlFor="edit-seconds">Seconds to add</FieldLabel><Select id="edit-seconds" ariaLabel="Seconds to add" value={String(extendValue)} options={extendSeconds.map(n => ({ value: String(n), label: `${n} ${n === 1 ? "second" : "seconds"}` }))} onChange={setSeconds} /></div> : null}
            {op === "bridge" ? <div><FieldLabel htmlFor="edit-second">End on</FieldLabel><Select id="edit-second" ariaLabel="End on" value={second} emptyLabel="Choose the clip to end on…" options={others.map(s => ({ value: s.assetId!, label: s.title || `Clip ${s.index + 1}` }))} onChange={setSecond} /></div> : null}
            {op === "reframe" ? <div><FieldLabel htmlFor="edit-aspect">New shape</FieldLabel><Select id="edit-aspect" ariaLabel="New shape" value={shapeValue} options={shapes.map(a => ({ value: a, label: a }))} onChange={setAspect} /></div> : null}
            {op === "lipsync" ? <div><FieldLabel htmlFor="edit-sound">Sound to speak</FieldLabel>{sounds.length ? <Select id="edit-sound" ariaLabel="Sound to speak" value={soundId} emptyLabel="Choose a sound…" options={sounds.map(s => ({ value: s.assetId, label: s.title }))} onChange={setSoundId} /> : <p className="text-sm text-muted">Upload a sound in Assets first.</p>}</div> : null}
            {["fix", "bridge", "reframe", "sfx", "extend"].includes(op) ? <div><FieldLabel htmlFor="edit-prompt">{op === "fix" ? "What should be there" : op === "sfx" ? "What it sounds like" : "Words (optional)"}</FieldLabel><textarea id="edit-prompt" className="field-area min-h-20 w-full text-sm" value={prompt} aria-describedby="edit-prompt-count" onChange={e => setPrompt(e.target.value)} />{limit ? <PromptCount id="edit-prompt-count" length={prompt.trim().length} cap={limit.max} from={limit.from} /> : null}</div> : null}
            {op === "speech" ? <>
              <div><FieldLabel htmlFor="edit-text">Words to say</FieldLabel><textarea id="edit-text" className="field-area min-h-24 w-full text-sm" value={text} aria-describedby="edit-text-count" onChange={e => setText(e.target.value)} onBlur={() => setQuotedChars(text.trim().length)} />{limit ? <PromptCount id="edit-text-count" length={text.trim().length} cap={limit.max} from={limit.from} /> : null}</div>
              {voices.length ? <div><FieldLabel htmlFor="edit-voice">Voice</FieldLabel><Select id="edit-voice" value={voice} emptyLabel="Default voice" options={[{ value: "", label: "Default voice" }, ...voices.map(id => ({ value: id, label: id.replace(/_/g, " ") }))]} onChange={setVoice} /></div> : null}
            </> : null}
            {op === "speech" || op === "lipsync" ? <label className="harness-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> {VOICE_CONSENT_LINE}</label> : null}
            {choices.standing?.[op] ? <QualityModels key={op} id="edit" rows={[{ role: roleOf(op), label: "Model", standing: choices.standing[op]!, value: picked }]} tier={picks[op]?.tier ?? null} disabled={sending}
              onChange={(next, tier) => setPicks(current => ({ ...current, [op]: { model: next[roleOf(op)] ?? null, tier } }))} /> : null}
            {cannot ? <p className="text-sm" role="alert">{cannot}</p> : <PriceLine estimate={estimate} />}
          </div>
        ) : null}
        {phase.name === "failed" ? <p className="text-sm" role="alert">{phase.message}</p> : null}
      </div>
    </Sheet>
  );
}
