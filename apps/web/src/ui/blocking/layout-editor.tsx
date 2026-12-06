"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LATEST_LIBRARY, CAMERA_PRESETS, RECIPES, MOMENT_KINDS, REACTIONS, clipFor, libraryFor, SCENE_LIMITS, SCENE_SHAPES, clipNames, findAsset, lintScene, motionLint, SCENE_STAND_INS, type LintIssue, type SceneSpec, type SceneStandIn, type Vec3 } from "@riff/core";
import { Select } from "@/ui/select";
import { FieldLabel } from "@/ui/fields";
import { InspectorSection } from "@/ui/kit";
import { SceneCanvas } from "./scene-canvas";
import { addCameraKey, addClip, addMoment, removeClip, removeMoment, removeMove, setMoment, setAsset, setClip, addSubject, addSubjectKey, removeCameraKey, removeSubject, removeSubjectKey, sceneSummary, swapNames, setCamera, setCameraKey, setDuration, setNotes, setSubjectKey, toggleCut, updateSubject, withPreset, withRecipe, setStandIn, type EditResult } from "./scene-edit";

/**
 * The layout of a blocked shot, edited where the work happens: the 3D view plays in the screen's canvas (`LayoutStage`) and the
 * numbers sit in the inspector (`LayoutSections`), both reading one state (`LayoutEditorProvider`). Every edit applies at once
 * and Undo steps back; there is no separate window and no Done. Every control is a number or a button, so it works with a keyboard
 * and on a phone; orbiting the 3D view never changes the scene.
 */

const FPS = 24;
const UNDO_LIMIT = 40;
const MOMENT_LABELS: Record<(typeof MOMENT_KINDS)[number], string> = { strike: "Strike", push: "Push", grab: "Grab", collide: "Collide", pass: "Pass", throw: "Throw", embrace: "Hug", clash: "Hands clash" };
const num = (value: string): number | null => { const n = Number(value); return value.trim() !== "" && Number.isFinite(n) ? n : null; };
const sec = (n: number) => `${Math.round(n * 100) / 100} s`;

function Num({ id, label, value, step = 0.1, disabled, onValue }: { id: string; label: string; value: number; step?: number; disabled?: boolean; onValue: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <input id={id} aria-label={label} className="field blocking-num" type="number" step={step} value={text} disabled={disabled}
    onChange={(event) => { setText(event.target.value); const n = num(event.target.value); if (n !== null) onValue(n); }} onBlur={() => setText(String(value))} />;
}

type LayoutState = {
  scene: SceneSpec;
  t: number; seek: (t: number) => void;
  playing: boolean; togglePlay: () => void;
  view: "camera" | "free"; setView: (v: "camera" | "free") => void;
  selected: string; select: (id: string) => void;
  error: string | null;
  issues: LintIssue[];
  apply: (result: EditResult) => void;
  undo: () => void; canUndo: boolean;
  reset: () => void;
  disabled: boolean;
};
const LayoutContext = createContext<LayoutState | null>(null);
export function useLayoutEditor(): LayoutState | null {
  return useContext(LayoutContext);
}

export function LayoutEditorProvider({ scene, onChange, onReset, disabled = false, children }: { scene: SceneSpec; onChange: (scene: SceneSpec) => void; onReset: () => SceneSpec; disabled?: boolean; children: ReactNode }) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<"camera" | "free">("camera");
  const [selected, setSelected] = useState(scene.subjects[0]!.id);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<SceneSpec[]>([]);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const t0 = useRef(0);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const next = t0.current + (now - last) / 1000;
      last = now; t0.current = next;
      if (next >= sceneRef.current.durationSec) { t0.current = sceneRef.current.durationSec; setT(sceneRef.current.durationSec); setPlaying(false); return; }
      setT(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (!playing) t0.current = t;
  useEffect(() => { if (t > scene.durationSec) setT(scene.durationSec); if (!scene.subjects.some((s) => s.id === selected)) setSelected(scene.subjects[0]!.id); }, [scene]);
  const checks = useMemo(() => lintScene(scene), [scene]);
  // How naturally people move takes every frame to measure, so it runs a moment after edits stop, not on each keystroke.
  const [motion, setMotion] = useState<LintIssue[]>([]);
  useEffect(() => {
    const id = setTimeout(() => { try { setMotion(motionLint(scene)); } catch { setMotion([]); } }, 400);
    return () => clearTimeout(id);
  }, [scene]);
  // Things to fix first, then motion (the video copies it), then the other notes.
  const issues = useMemo(() => [...checks.filter((i) => i.level === "fix"), ...motion, ...checks.filter((i) => i.level !== "fix")], [checks, motion]);
  const apply = useCallback((result: EditResult) => {
    if (!result.ok) { setError(result.error); return; }
    setError(null);
    setHistory((h) => [...h.slice(-(UNDO_LIMIT - 1)), sceneRef.current]);
    onChange(result.scene);
  }, [onChange]);
  const value: LayoutState = {
    scene, t, seek: (next) => { setPlaying(false); setT(Math.max(0, Math.min(scene.durationSec, next))); },
    playing, togglePlay: () => { if (!playing && t >= scene.durationSec) { t0.current = 0; setT(0); } setPlaying((p) => !p); },
    view, setView, selected, select: setSelected, error, issues, apply,
    undo: () => setHistory((h) => { const prev = h[h.length - 1]; if (prev) { setError(null); onChange(prev); } return h.slice(0, -1); }),
    canUndo: history.length > 0,
    reset: () => { setHistory((h) => [...h.slice(-(UNDO_LIMIT - 1)), sceneRef.current]); onChange(onReset()); setT(0); setError(null); },
    disabled,
  };
  return <LayoutContext value={value}>{children}</LayoutContext>;
}

type Beat = { t: number; label: string };
/** The named beats of the action, in time order: each moment (a blow, a shove, a fall) and each action a figure starts. */
function beatsOf(scene: SceneSpec): Beat[] {
  const name = (id: string) => scene.subjects.find((s) => s.id === id)?.label ?? id;
  const pretty = (n: string) => n[0]!.toUpperCase() + n.slice(1).replace(/-/g, " ");
  const rows: Beat[] = (scene.moments ?? []).map((m) => ({ t: m.t, label: `${MOMENT_LABELS[m.kind]} · ${name(m.from)} → ${name(m.to)}` }));
  for (const s of scene.subjects) for (const c of s.clips ?? []) if (c.clip !== "auto") rows.push({ t: c.t, label: `${pretty(c.clip)} · ${s.label}` });
  if (scene.cuts.length) for (const c of scene.cuts) rows.push({ t: c, label: "Cut" });
  return rows.sort((a, b) => a.t - b.t).slice(0, 12);
}

/**
 * The canvas half: the 3D view, transport with a mark at each moment, stand-in chips, view and cut controls, and the checks.
 * The view and the transport always fit on screen together; only the notes below them scroll.
 * `stale`: the words changed since this layout was drafted. `hint`: what to do next. `onRedraft`: redraft with an optional note.
 */
export function LayoutStage({ status, stale, onKeepStale, hint, onRedraft }: { status?: ReactNode; stale?: boolean; onKeepStale?: () => void; hint?: ReactNode; onRedraft?: (note: string) => void }) {
  const ed = useLayoutEditor();
  if (!ed) return null;
  const { scene, t, view, apply } = ed;
  const cutHere = scene.cuts.some((c) => Math.abs(c - t) < 0.05);
  const beats = beatsOf(scene);
  const people = scene.subjects.filter((s) => !s.group && s.asset && findAsset(s.asset)?.rig === "person");
  const pair = people.length === 2 ? people : null;
  return <section className="layout-stage" aria-label="Layout" data-layout-stage>
    {hint ? <p className="layout-hint" role="status" data-layout-hint>{hint}</p> : null}
    {stale && onRedraft ? <p className="layout-stale" role="status" data-layout-stale>Your words changed since this layout was drafted. <button type="button" className="text-link" onClick={() => onRedraft("")}>Redraft layout</button> <button type="button" className="text-link" onClick={onKeepStale}>Keep this layout</button></p> : null}
    <div className="layout-view">
      <SceneCanvas scene={scene} t={t} view={view} label={`The shot ${view === "camera" ? "through its camera" : "from a free view"} at ${sec(t)}`} />
      <ul className="layout-legend" aria-label="Who is who" data-layout-legend>{scene.subjects.slice(0, 6).map((s) => <li key={s.id}><span className="blocking-swatch" style={{ background: s.color }} aria-hidden="true" />{s.label}</li>)}</ul>
    </div>
    <div className="layout-bar">
      <button type="button" className="btn-outline min-h-11 px-4" onClick={ed.togglePlay} data-layout-play>{ed.playing ? "Pause" : "Play"}</button>
      <div className="layout-scrub">
        <input type="range" aria-label="Time" className="blocking-scrub" min={0} max={scene.durationSec} step={1 / FPS} value={t} onChange={(event) => ed.seek(Number(event.target.value))} />
        <div className="layout-marks" aria-hidden="true">{(scene.moments ?? []).map((m, i) => <i key={i} style={{ left: `${(m.t / scene.durationSec) * 100}%` }} />)}{scene.cuts.map((c, i) => <b key={`c${i}`} style={{ left: `${(c / scene.durationSec) * 100}%` }} />)}</div>
      </div>
      <span className="font-mono text-muted" data-blocking-time>{sec(t)} / {sec(scene.durationSec)}</span>
    </div>
    {beats.length ? <div className="camera-scroller layout-beats" role="group" aria-label="Beats" data-layout-beats>{beats.map((b, i) => <button key={i} type="button" className="camera-chip" aria-pressed={Math.abs(b.t - t) < 0.05} onClick={() => ed.seek(b.t)}>{sec(b.t)} · {b.label}</button>)}</div> : null}
    <div className="layout-tools">
      <div className="camera-scroller" role="group" aria-label="Stand-ins">{scene.subjects.map((s) => <button key={s.id} type="button" aria-pressed={s.id === ed.selected} className={s.id === ed.selected ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => ed.select(s.id)}><span className="blocking-swatch" style={{ background: s.color }} aria-hidden="true" />{s.label}</button>)}</div>
      <div className="layout-tool-actions" role="group" aria-label="View">
        <button type="button" aria-pressed={view === "camera"} className={view === "camera" ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => ed.setView("camera")}>Camera</button>
        <button type="button" aria-pressed={view === "free"} className={view === "free" ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => ed.setView("free")}>Free view</button>
        {pair ? <button type="button" className="camera-chip" disabled={ed.disabled} title={`Swap who is ${pair[0]!.label} and who is ${pair[1]!.label}`} onClick={() => apply(swapNames(scene, pair[0]!.id, pair[1]!.id))} data-layout-swap>Swap names</button> : null}
        <button type="button" className="camera-chip" aria-pressed={cutHere} disabled={ed.disabled} onClick={() => apply(toggleCut(scene, Math.round(t * 100) / 100))}>{cutHere ? "Remove cut" : "Cut here"}</button>
        <button type="button" className="camera-chip" disabled={!ed.canUndo || ed.disabled} onClick={ed.undo}>Undo</button>
      </div>
    </div>
    <div className="layout-notes">
      <p className="font-mono text-muted layout-summary" data-blocking-summary>{sceneSummary(scene)}</p>
      {status}
      {ed.error ? <p className="blocking-error" role="alert">{ed.error}</p> : null}
      {ed.issues.length ? <ul className="blocking-notes" aria-label="Checks on this scene" data-blocking-checks>{ed.issues.slice(0, 3).map((issue, i) => <li key={i} className={issue.level === "fix" ? "blocking-note-fix" : "text-muted"}>{issue.message}</li>)}</ul> : null}
    </div>
  </section>;
}

/** The inspector half: the same scene, in folding sections. */
/** How each stand-in style reads in the picker. */
// Live tests: video models copied a figure's stiffness (knees, falls, hugs); pins read most natural on every motion tried.
const STAND_IN_LABEL: Record<SceneStandIn, string> = { figure: "Figure (unstable): may come out stiff", pin: "Pin: a plain shape" };

export function LayoutSections() {
  const ed = useLayoutEditor();
  if (!ed) return null;
  const { scene, t, apply } = ed;
  const subject = scene.subjects.find((s) => s.id === ed.selected) ?? scene.subjects[0]!;
  const asset = subject.asset ? findAsset(subject.asset) : undefined;
  return <div className="layout-sections" data-layout-sections>
    <InspectorSection label="Scene" summary={sceneSummary(scene)}>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-length">Length (s)</FieldLabel><Num id="blocking-length" label="Length in seconds" value={scene.durationSec} step={0.5} onValue={(n) => apply(setDuration(scene, n))} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-recipe">Staged shot</FieldLabel><Select id="blocking-recipe" value="" emptyLabel="Choose one" options={[{ value: "", label: "Choose one" }, ...RECIPES.map((r) => ({ value: r.id, label: `${r.label}: ${r.useFor.replace(/\.$/, "")}` }))]} onChange={(id) => { if (id) apply(withRecipe(scene, id)); }} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-stand-ins">Stand-ins</FieldLabel><Select id="blocking-stand-ins" value={scene.standIn ?? ""} options={[{ value: "", label: "Auto: the model's choice" }, ...SCENE_STAND_INS.map((v) => ({ value: v, label: STAND_IN_LABEL[v] }))]} onChange={(v) => apply({ ok: true, scene: setStandIn(scene, (v || null) as SceneStandIn | null) })} />{scene.standIn === "figure" ? <p className="text-sm text-muted" data-stand-in-note="">Figures are unstable: the video can copy their stiffness.</p> : null}</div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-move">Camera move</FieldLabel><Select id="blocking-move" value="" emptyLabel="Keep my path" options={[{ value: "", label: "Keep my path" }, ...CAMERA_PRESETS.map((p) => ({ value: p.id, label: p.label }))]} onChange={(id) => { if (id) apply({ ok: true, scene: withPreset(scene, id) }); }} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-lens">Lens (mm)</FieldLabel><Num id="blocking-lens" label="Lens in millimetres" value={scene.camera.lens} step={1} onValue={(n) => apply(setCamera(scene, { lens: n }))} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-ease">Movement</FieldLabel><Select id="blocking-ease" value={scene.camera.ease} options={[{ value: "smooth", label: "Smooth" }, { value: "linear", label: "Even" }]} onChange={(v) => apply(setCamera(scene, { ease: v as "smooth" | "linear" }))} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-shake">Hand-held</FieldLabel><input id="blocking-shake" type="range" min={0} max={1} step={0.1} value={scene.camera.shake?.amount ?? 0} onChange={(event) => { const amount = Number(event.target.value); apply(setCamera(scene, { shake: amount > 0 ? { amount, seed: scene.camera.shake?.seed ?? 7 } : null })); }} /></div>
            <div><FieldLabel htmlFor="blocking-notes">What the shapes stand for</FieldLabel><textarea id="blocking-notes" className="field-area w-full" rows={2} maxLength={SCENE_LIMITS.maxNotes} value={scene.notes} onChange={(event) => apply(setNotes(scene, event.target.value))} placeholder="Alex crosses in front of the car." /></div>
      <button type="button" className="btn-quiet min-h-11" onClick={ed.reset}>Start again from the shot settings</button>
    </InspectorSection>
    <InspectorSection label="Stand-ins" summary={subject.label}>
      <div className="camera-scroller" role="group" aria-label="Stand-ins to edit">{scene.subjects.map((s) => <button key={s.id} type="button" aria-pressed={s.id === subject.id} className={s.id === subject.id ? "camera-chip camera-chip-on" : "camera-chip"} onClick={() => ed.select(s.id)}><span className="blocking-swatch" style={{ background: s.color }} aria-hidden="true" />{s.label}</button>)}</div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-label">Name</FieldLabel><input id="blocking-label" className="field w-full" value={subject.label} maxLength={SCENE_LIMITS.maxLabel} onChange={(event) => apply(updateSubject(scene, subject.id, { label: event.target.value }))} /></div>
            <div className="blocking-row"><FieldLabel htmlFor="blocking-asset">What it is</FieldLabel><Select id="blocking-asset" value={subject.asset ?? ""} emptyLabel="Plain block" options={[{ value: "", label: "Plain block" }, ...LATEST_LIBRARY.assets.filter((a) => !a.hidden || a.id === subject.asset).map((a) => ({ value: a.id, label: a.name }))]} onChange={(v) => apply(setAsset(scene, subject.id, v || null))} /></div>
            {asset ? null : <div className="blocking-row"><FieldLabel htmlFor="blocking-shape">Shape</FieldLabel><Select id="blocking-shape" value={subject.shape} options={SCENE_SHAPES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) }))} onChange={(v) => apply(updateSubject(scene, subject.id, { shape: v as never }))} /></div>}
            <div className="blocking-row"><FieldLabel htmlFor="blocking-colour">Colour</FieldLabel><input id="blocking-colour" type="color" className="blocking-colour" value={subject.color} onChange={(event) => apply(updateSubject(scene, subject.id, { color: event.target.value }))} /></div>
            <div className="blocking-row"><span className="label">Size (m)</span><div className="blocking-nums">{(["Width", "Height", "Depth"] as const).map((name, i) => <Num key={name} id={`blocking-size-${i}`} label={`${name} in metres`} value={subject.size[i]!} onValue={(n) => { const size = [...subject.size] as Vec3; size[i] = n; apply(updateSubject(scene, subject.id, { size })); }} />)}</div></div>
            <div className="blocking-actions"><button type="button" className="btn-quiet min-h-11" disabled={scene.subjects.length >= SCENE_LIMITS.maxSubjects} onClick={() => apply(addSubject(scene))}>Add a stand-in</button><button type="button" className="btn-quiet min-h-11" disabled={scene.subjects.length <= 1} onClick={() => apply(removeSubject(scene, subject.id))}>Remove {subject.label}</button></div>
      <p className="label">Where {subject.label} is</p>
            <div className="blocking-table-wrap"><table className="blocking-table"><thead><tr><th>Time</th><th>Left–right</th><th>Up</th><th>Forward</th><th>Turn</th><th><span className="sr-only">Remove</span></th></tr></thead><tbody>
              {subject.keys.map((k, i) => <tr key={i}>
                <td><Num id={`sk-${i}-t`} label={`Keyframe ${i + 1} time`} value={k.t} onValue={(n) => apply(setSubjectKey(scene, subject.id, i, { t: n }))} /></td>
                {[0, 1, 2].map((axis) => <td key={axis}><Num id={`sk-${i}-p${axis}`} label={`Keyframe ${i + 1} ${["left-right", "up", "forward"][axis]}`} value={k.pos[axis]!} onValue={(n) => { const pos = [...k.pos] as Vec3; pos[axis] = n; apply(setSubjectKey(scene, subject.id, i, { pos })); }} /></td>)}
                <td><Num id={`sk-${i}-yaw`} label={`Keyframe ${i + 1} turn in degrees`} value={k.yaw} step={5} onValue={(n) => apply(setSubjectKey(scene, subject.id, i, { yaw: n }))} /></td>
                <td><button type="button" className="btn-quiet" aria-label={`Remove keyframe ${i + 1}`} disabled={subject.keys.length <= 1} onClick={() => apply(removeSubjectKey(scene, subject.id, i))}>Remove</button></td>
              </tr>)}
            </tbody></table></div>
            <button type="button" className="btn-quiet min-h-11" onClick={() => apply(addSubjectKey(scene, subject.id, Math.round(t * 100) / 100))}>Add a keyframe at {sec(t)}</button>
      {asset?.rig ? <><p className="label">What {subject.label} does</p>
            <p className="text-muted">Walks or runs when it moves, stands when it stops. Add an action to play from a time.</p>
            {subject.clips?.length ? <div className="blocking-table-wrap"><table className="blocking-table"><thead><tr><th>From</th><th>Action</th><th><span className="sr-only">Remove</span></th></tr></thead><tbody>
              {subject.clips.map((c, i) => <tr key={i}>
                <td><Num id={`clip-${i}-t`} label={`Action ${i + 1} start time`} value={c.t} onValue={(n) => apply(setClip(scene, subject.id, i, { t: n }))} /></td>
                <td><Select id={`clip-${i}-name`} ariaLabel={`Action ${i + 1}`} value={c.clip} options={clipNames(asset.rig!, libraryFor(scene.library)).map((n) => ({ value: n, label: n[0]!.toUpperCase() + n.slice(1).replace(/-/g, " ") }))} onChange={(v) => apply(setClip(scene, subject.id, i, { clip: v }))} /></td>
                <td><button type="button" className="btn-quiet" aria-label={`Remove action ${i + 1}`} onClick={() => apply(removeClip(scene, subject.id, i))}>Remove</button></td>
              </tr>)}
            </tbody></table></div> : null}
            <button type="button" className="btn-quiet min-h-11" disabled={(subject.clips?.length ?? 0) >= SCENE_LIMITS.maxClips} onClick={() => apply(addClip(scene, subject.id, Math.round(t * 100) / 100))}>Add an action at {sec(t)}</button>
      </> : null}
    </InspectorSection>
    {scene.version === 2 ? <InspectorSection label="Moments" summary={scene.moments?.length ? `${scene.moments.length}` : "None"}>
      <div data-blocking-moments>
      <p className="text-muted">The instant two stand-ins meet: a blow lands, a shove, a grab, a collision, a pass or a throw. Riff starts the move in time, brings them to the right distance, lands the contact and plays the reaction.</p>
            {scene.moments?.length ? <div className="blocking-table-wrap"><table className="blocking-table"><thead><tr><th>At</th><th>What</th><th>Who</th><th>To</th><th>Move</th><th>Reaction</th><th>Force</th><th><span className="sr-only">Remove</span></th></tr></thead><tbody>
              {scene.moments.map((m, i) => <tr key={i}>
                <td><Num id={`mo-${i}-t`} label={`Moment ${i + 1} time`} value={m.t} onValue={(n) => apply(setMoment(scene, i, { t: n }))} /></td>
                <td><Select id={`mo-${i}-kind`} ariaLabel={`Moment ${i + 1} kind`} value={m.kind} options={MOMENT_KINDS.map((k) => ({ value: k, label: MOMENT_LABELS[k] }))} onChange={(v) => apply(setMoment(scene, i, { kind: v as never }))} /></td>
                <td><Select id={`mo-${i}-from`} ariaLabel={`Moment ${i + 1} who`} value={m.from} options={scene.subjects.filter((s) => !s.group).map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => apply(setMoment(scene, i, { from: v }))} /></td>
                <td><Select id={`mo-${i}-to`} ariaLabel={`Moment ${i + 1} to whom`} value={m.to} options={scene.subjects.filter((s) => !s.group && s.id !== m.from).map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => apply(setMoment(scene, i, { to: v }))} /></td>
                <td><Select id={`mo-${i}-move`} ariaLabel={`Moment ${i + 1} move`} value={m.move ?? ""} emptyLabel="Automatic" options={[{ value: "", label: "Automatic" }, ...[...(scene.moves ?? []).map((x) => x.name), ...clipNames("person", libraryFor(scene.library)).filter((n) => { const k = clipFor("person", n, libraryFor(scene.library))?.kind; return k === "attack" || k === "ranged" || k === "work"; })].map((n) => ({ value: n, label: n[0]!.toUpperCase() + n.slice(1).replace(/-/g, " ") }))]} onChange={(v) => apply(setMoment(scene, i, { move: v || null }))} /></td>
                <td><Select id={`mo-${i}-react`} ariaLabel={`Moment ${i + 1} reaction`} value={m.react ?? ""} emptyLabel="From the force" options={[{ value: "", label: "From the force" }, ...REACTIONS.map((r) => ({ value: r, label: r[0]!.toUpperCase() + r.slice(1) }))]} onChange={(v) => apply(setMoment(scene, i, { react: (v || null) as never }))} /></td>
                <td><Num id={`mo-${i}-force`} label={`Moment ${i + 1} force from 0 to 1`} value={m.force ?? 0.6} step={0.1} onValue={(n) => apply(setMoment(scene, i, { force: Math.min(1, Math.max(0, n)) }))} /></td>
                <td><button type="button" className="btn-quiet" aria-label={`Remove moment ${i + 1}`} onClick={() => apply(removeMoment(scene, i))}>Remove</button></td>
              </tr>)}
            </tbody></table></div> : null}
            <button type="button" className="btn-quiet min-h-11" disabled={!asset || asset.rig !== "person" || (scene.moments?.length ?? 0) >= SCENE_LIMITS.maxMoments} onClick={() => apply(addMoment(scene, subject.id, Math.round(t * 100) / 100))}>Add a moment for {subject.label} at {sec(t)}</button>
            {scene.moves?.length ? <div className="blocking-row"><span className="label">Own moves</span><ul className="blocking-moves">{scene.moves.map((mv) => <li key={mv.name}><span>{mv.name.replace(/-/g, " ")}{mv.from ? ` (from ${mv.from.replace(/-/g, " ")}${mv.mirror ? ", other side" : ""})` : ""}</span> <button type="button" className="btn-quiet" aria-label={`Remove move ${mv.name}`} onClick={() => apply(removeMove(scene, mv.name))}>Remove</button></li>)}</ul></div> : null}
      </div>
    </InspectorSection> : null}
    <InspectorSection label="Camera path" summary={`${scene.camera.keys.length} key${scene.camera.keys.length === 1 ? "" : "s"}`}>
            <div className="blocking-table-wrap"><table className="blocking-table"><thead><tr><th>Time</th><th>Left–right</th><th>Up</th><th>Forward</th><th>Looks at</th><th><span className="sr-only">Remove</span></th></tr></thead><tbody>
              {scene.camera.keys.map((k, i) => <tr key={i}>
                <td><Num id={`ck-${i}-t`} label={`Camera keyframe ${i + 1} time`} value={k.t} onValue={(n) => apply(setCameraKey(scene, i, { t: n }))} /></td>
                {[0, 1, 2].map((axis) => <td key={axis}><Num id={`ck-${i}-p${axis}`} label={`Camera keyframe ${i + 1} ${["left-right", "up", "forward"][axis]}`} value={k.pos[axis]!} onValue={(n) => { const pos = [...k.pos] as Vec3; pos[axis] = n; apply(setCameraKey(scene, i, { pos })); }} /></td>)}
                <td><Select id={`ck-${i}-aim`} ariaLabel={`Camera keyframe ${i + 1} looks at`} value={Array.isArray(k.target) ? "" : k.target.subject} emptyLabel="A point" options={[{ value: "", label: "A point" }, ...scene.subjects.map((s) => ({ value: s.id, label: s.label }))]} onChange={(v) => apply(setCameraKey(scene, i, { target: v ? { subject: v } : [0, 1, 0] }))} /></td>
                <td><button type="button" className="btn-quiet" aria-label={`Remove camera keyframe ${i + 1}`} disabled={scene.camera.keys.length <= 1} onClick={() => apply(removeCameraKey(scene, i))}>Remove</button></td>
              </tr>)}
            </tbody></table></div>
            <button type="button" className="btn-quiet min-h-11" onClick={() => apply(addCameraKey(scene, Math.round(t * 100) / 100))}>Add a camera keyframe at {sec(t)}</button>
    </InspectorSection>
  </div>;
}
