"use client";

import { MAX_TEXTS, newId, outputMs, TEXT_FONTS, TEXT_MAX_CHARS, type ClipText, type TextFont, type TextStyle } from "@riff/core";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/ui/select";
import { useBroughtIntoView } from "./brought-into-view";
import { TRANSITIONS } from "./transitions";
import type { EditorShotView } from "./types";

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const TRANSITION_TIMES = [300, 500, 800, 1000, 1500];
const SIZES = [{ value: "0.05", label: "Small" }, { value: "0.08", label: "Medium" }, { value: "0.13", label: "Large" }];
const POSITIONS = [{ value: "0.15", label: "Top" }, { value: "0.5", label: "Middle" }, { value: "0.85", label: "Bottom" }];
const FONTS = (Object.keys(TEXT_FONTS) as TextFont[]).map(value => ({ value, label: TEXT_FONTS[value].label }));
const STYLES: Array<{ value: TextStyle; label: string }> = [{ value: "outline", label: "Outline" }, { value: "shadow", label: "Shadow" }, { value: "box", label: "Box" }, { value: "plain", label: "Plain" }];
const button = "btn-quiet justify-self-start";
const sec = (ms: number) => (ms / 1000).toFixed(1);

/** A slider that shows its value live and saves once, when the pointer or key is released. */
function Slider({ id, label, min, max, step, value, format, disabled, onCommit }: { id: string; label: string; min: number; max: number; step: number; value: number; format: (value: number) => string; disabled: boolean; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return <label className="grid gap-1 text-xs" htmlFor={id}>
    <span className="flex justify-between"><span>{label}</span><span className="font-mono text-muted">{format(draft)}</span></span>
    <input id={id} type="range" className="h-11" min={min} max={max} step={step} value={draft} disabled={disabled} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
  </label>;
}

/** Speed, sound, crop, transition and text for the selected clip. Everything here is saved on the clip, shown in the preview and made in the export. */
export function EffectsPanel({ section, shot, index, disabled, finishAvailable, playheadInClipMs = 0, pickText, pickJoin, onPlayJoin, onEffects }: { section: "clip" | "look"; shot: EditorShotView; index: number; disabled: boolean; finishAvailable?: boolean; playheadInClipMs?: number;
  /** A text tapped on the picture: it becomes the one being edited here. `at` changes on every tap. */
  pickText?: { id: string; at: number } | null;
  /** Its transition was selected on the timeline: those settings come into view. Changes on every tap. */
  pickJoin?: number | null; onPlayJoin?: () => void; onEffects: (patch: Record<string, unknown>) => void }) {
  const fx = shot.effects ?? {};
  const speed = fx.speed ?? 1;
  const length = outputMs(shot.trimInMs, shot.trimOutMs, shot.durationMs, speed);
  const texts = fx.texts ?? [];
  const [pickedText, setPickedText] = useState<string | null>(null);
  const textGroup = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pickText) setPickedText(pickText.id); }, [pickText?.id, pickText?.at]);
  useBroughtIntoView(() => textGroup.current, pickText?.at);
  const joinGroup = useRef<HTMLDivElement>(null);
  useBroughtIntoView(() => joinGroup.current, pickJoin);
  const picked = texts.find(row => row.id === pickedText) ?? texts[0] ?? null;
  const [words, setWords] = useState(picked?.text ?? "");
  useEffect(() => setWords(picked?.text ?? ""), [picked?.id, picked?.text]);
  const patchText = (id: string, change: Partial<ClipText>) => onEffects({ texts: texts.map(row => (row.id === id ? { ...row, ...change } : row)) });
  const addText = () => {
    const startMs = Math.max(0, Math.min(playheadInClipMs, Math.max(0, length - 500)));
    const row: ClipText = { id: newId("clip"), text: "Your text", startMs, endMs: Math.min(startMs + 2000, length), x: 0.5, y: 0.85, size: 0.08, color: "#ffffff" };
    setPickedText(row.id);
    onEffects({ texts: [...texts, row] });
  };
  const speedOptions = [...(SPEEDS.includes(speed) ? [] : [speed]), ...SPEEDS].sort((a, b) => a - b).map(value => ({ value: String(value), label: `${value}x` }));
  const volume = fx.volume ?? 1;
  const crop = fx.crop ?? { zoom: 1, x: 0.5, y: 0.5 };
  const transition = fx.transitionIn ?? null;
  const transitionOk = index > 0;
  const prefix = `fx-${shot.id}`;
  if (section === "clip") return <>
    <div className="editor-inspector-group" data-page-section="">
      <div className="grid gap-1 text-xs"><span>Speed</span><Select id={`${prefix}-speed`} ariaLabel="Speed" value={String(speed)} options={speedOptions} disabled={disabled} onChange={value => onEffects({ speed: Number(value) })} /></div>
      <Slider id={`${prefix}-volume`} label="Volume" min={0} max={200} step={5} value={Math.round(volume * 100)} format={value => (value === 0 ? "Muted" : `${value}%`)} disabled={disabled} onCommit={value => onEffects({ volume: value / 100 })} />
      <button type="button" className={button} disabled={disabled} aria-pressed={volume === 0} onClick={() => onEffects({ volume: volume === 0 ? 1 : 0 })}>{volume === 0 ? "Unmute clip" : "Mute clip"}</button>
      <p className="text-xs text-muted">Output length {sec(length)} s{speed !== 1 ? ` at ${speed}x` : ""}.</p>
      <div className="grid gap-1 text-xs"><span>When the shape differs</span><Select id={`${prefix}-fit`} ariaLabel="Fit in the frame" value={fx.fit ?? ""} options={[{ value: "", label: "Follow delivery size" }, { value: "pad", label: "Pad with bars" }, { value: "crop", label: "Crop to fill" }]} disabled={disabled} onChange={value => onEffects({ fit: value || null })} /></div>
    </div>
  </>;
  return <>
    {finishAvailable ? <div className="editor-inspector-group" data-page-section="">
      <div className="grid gap-1"><label htmlFor={prefix + "-finish"} className="label">Clip finish</label><Select id={prefix + "-finish"} value={fx.finish ?? "off"} options={[{ value: "off", label: "Off" }, { value: "natural", label: "Natural" }]} disabled={disabled} onChange={finish => onEffects({ finish })} /></div>
      <p className="text-muted">A gentle grade applied at export.</p>
    </div> : null}
    <div className="editor-inspector-group" data-page-section="">
      <p className="label text-xs">Crop and zoom</p>
      <Slider id={`${prefix}-zoom`} label="Zoom" min={100} max={400} step={10} value={Math.round(crop.zoom * 100)} format={value => `${(value / 100).toFixed(1)}x`} disabled={disabled} onCommit={value => onEffects({ crop: { ...crop, zoom: value / 100 } })} />
      <Slider id={`${prefix}-panx`} label="Across" min={0} max={100} step={5} value={Math.round(crop.x * 100)} format={value => `${value}%`} disabled={disabled || crop.zoom <= 1} onCommit={value => onEffects({ crop: { ...crop, x: value / 100 } })} />
      <Slider id={`${prefix}-pany`} label="Down" min={0} max={100} step={5} value={Math.round(crop.y * 100)} format={value => `${value}%`} disabled={disabled || crop.zoom <= 1} onCommit={value => onEffects({ crop: { ...crop, y: value / 100 } })} />
      <button type="button" className={button} disabled={disabled || !fx.crop} onClick={() => onEffects({ crop: null })}>Reset crop</button>
      <div className="grid gap-1 text-xs"><span>Behind a transparent clip</span><Select id={`${prefix}-bg`} ariaLabel="Behind a transparent clip" value={fx.background ?? "#000000"} options={[{ value: "#000000", label: "Black" }, { value: "#ffffff", label: "White" }, { value: "#808080", label: "Grey" }, { value: "#00b140", label: "Green" }]} disabled={disabled} onChange={value => onEffects({ background: value === "#000000" ? null : value })} /></div>
    </div>
    <div ref={joinGroup} className="editor-inspector-group" data-page-section="" data-transition-settings="">
      <p className="label text-xs">Transition in</p>
      <div className="grid gap-1 text-xs"><span>Style</span><Select id={`${prefix}-trans`} ariaLabel="Transition style" value={transition?.kind ?? ""} options={[{ value: "", label: "None (cut)" }, ...TRANSITIONS]} disabled={disabled || !transitionOk} onChange={value => onEffects({ transitionIn: value ? { kind: value, durationMs: transition?.durationMs ?? 500 } : null })} /></div>
      <div className="grid gap-1 text-xs"><span>Length</span><Select id={`${prefix}-transms`} ariaLabel="Transition length" value={String(transition?.durationMs ?? 500)} options={TRANSITION_TIMES.map(value => ({ value: String(value), label: `${value / 1000} s` }))} disabled={disabled || !transition} onChange={value => onEffects({ transitionIn: { kind: transition!.kind, durationMs: Number(value) } })} /></div>
      <p className="text-xs text-muted">{transitionOk ? "Blends from the clip before. The two overlap, so the edit gets shorter." : "The first clip has nothing before it to blend from."}</p>
      {transition && onPlayJoin ? <button type="button" className={button} onClick={onPlayJoin}>Play transition</button> : null}
    </div>
    <div ref={textGroup} className="editor-inspector-group" data-page-section="">
      <div className="flex items-center justify-between gap-2"><p className="label text-xs">Text</p><button type="button" className={button} disabled={disabled || texts.length >= MAX_TEXTS} onClick={addText}>Add text</button></div>
      {texts.length ? <ul className="flex flex-wrap gap-2" aria-label="Text on this clip">{texts.map((row, i) => <li key={row.id}><button type="button" className={button} aria-pressed={row.id === picked?.id} onClick={() => setPickedText(row.id)}>{i + 1}. {row.text.slice(0, 12)}</button></li>)}</ul> : <p className="text-sm text-muted">No text on this clip.</p>}
    </div>
    {picked ? <>
      <div className="editor-inspector-group" data-page-section="">
        <label className="grid gap-1 text-xs" htmlFor={`${prefix}-words`}>Words<input id={`${prefix}-words`} className="field min-h-11 w-full text-sm" maxLength={TEXT_MAX_CHARS} value={words} disabled={disabled} onChange={event => setWords(event.target.value)} onBlur={() => words.trim() && words.trim() !== picked.text && patchText(picked.id, { text: words })} /></label>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1 text-xs"><span>Font</span><Select id={`${prefix}-tfont`} ariaLabel="Text font" value={picked.font ?? "sans"} options={FONTS} disabled={disabled} onChange={value => patchText(picked.id, { font: value as TextFont })} /></div>
          <div className="grid gap-1 text-xs"><span>Style</span><Select id={`${prefix}-tstyle`} ariaLabel="Text style" value={picked.style ?? "outline"} options={STYLES} disabled={disabled} onChange={value => patchText(picked.id, { style: value as TextStyle })} /></div>
        </div>
        <div className="grid gap-1 text-xs"><span>Size</span><Select id={`${prefix}-tsize`} ariaLabel="Text size" value={SIZES.reduce((best, row) => (Math.abs(Number(row.value) - picked.size) < Math.abs(Number(best) - picked.size) ? row.value : best), SIZES[1]!.value)} options={SIZES} disabled={disabled} onChange={value => patchText(picked.id, { size: Number(value) })} /></div>
        <label className="flex items-center gap-2 text-xs" htmlFor={`${prefix}-tcolor`}>Colour<input id={`${prefix}-tcolor`} type="color" className="h-11 w-14" value={picked.color} disabled={disabled} onChange={event => patchText(picked.id, { color: event.target.value })} /></label>
      </div>
      <div className="editor-inspector-group" data-page-section="">
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs" htmlFor={`${prefix}-tstart`}>Starts (s)<input id={`${prefix}-tstart`} className="field min-h-11 w-full font-mono text-sm" type="number" min={0} step={0.1} value={sec(picked.startMs)} disabled={disabled} onChange={event => { const ms = Math.round(Number(event.target.value) * 1000); if (Number.isFinite(ms) && ms >= 0 && ms < picked.endMs) patchText(picked.id, { startMs: ms }); }} /></label>
          <label className="grid gap-1 text-xs" htmlFor={`${prefix}-tend`}>Ends (s)<input id={`${prefix}-tend`} className="field min-h-11 w-full font-mono text-sm" type="number" min={0.1} max={length / 1000} step={0.1} value={sec(picked.endMs)} disabled={disabled} onChange={event => { const ms = Math.round(Number(event.target.value) * 1000); if (Number.isFinite(ms) && ms > picked.startMs && ms <= length) patchText(picked.id, { endMs: ms }); }} /></label>
        </div>
        <p className="text-xs text-muted">Drag the text on the picture to place it, or pick a position here.</p>
        <div className="grid gap-1 text-xs"><span>Position</span><Select id={`${prefix}-tpos`} ariaLabel="Text position" value={POSITIONS.reduce((best, row) => (Math.abs(Number(row.value) - picked.y) < Math.abs(Number(best) - picked.y) ? row.value : best), POSITIONS[2]!.value)} options={POSITIONS} disabled={disabled} onChange={value => patchText(picked.id, { y: Number(value) })} /></div>
        <button type="button" className={button} disabled={disabled} onClick={() => { setPickedText(null); onEffects({ texts: texts.filter(row => row.id !== picked.id) }); }}>Remove text</button>
      </div>
    </> : null}
  </>;
}
