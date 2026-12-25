"use client";

import type { ScriptRow, Shot } from "@riff/core";
import { useState, type CSSProperties, type DragEvent } from "react";
import { Card, StatusDot, type StatusWord } from "../kit";

const mmss = (sec: number) => { const whole = Math.round(sec); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`; };
export type CardStatus = { word: string; kind: "idle" | "queued" | "working" | "ready" | "needs_you" | "failed" };
const statusWord = (word: string): StatusWord | null => word === "Ready" || word === "Queued" || word === "Working" || word === "Needs you" || word === "Failed" ? word : null;

/** Which picture of each shot the board shows: the one it opens on, the one it ends on, or the two side by side. */
export type BoardFrames = "start" | "end" | "both";
const FRAMES: ReadonlyArray<[BoardFrames, string]> = [["start", "Start"], ["end", "End"], ["both", "Start and end"]];
/** The picture a shot ends on; `due` where the film would make one and it is not made yet. Neither: the shot ends as it likes. */
export type ShotEnd = { assetId?: string | null; due?: boolean };
/** Shots that stand together on the board, under their scene's name where the film has scenes. */
export type BoardScene = { key: string; label: string | null; words: string; shots: number[] };

/** Scenes for the board, only where one took several shots: a heading over every single shot would say nothing new. */
export function boardScenes(rows: readonly ScriptRow[]): BoardScene[] | null {
  if (!rows.some(row => row.piece && row.shots.length > 1)) return null;
  return rows.filter(row => row.shots.length).map(row => ({ key: row.piece ? `scene-${row.piece.index}` : `shots-${row.shots[0]}`, label: row.piece?.label ?? null, shots: row.shots,
    words: (row.piece?.text.split("\n").find(line => line.trim()) ?? "").replace(/^\W*(?:scene|part)\s*\d+\s*[.:·|)\u2013\u2014-]*\s*/i, "").trim() }));
}

export function FramesSwitch({ value, onChange }: { value: BoardFrames; onChange: (value: BoardFrames) => void }) {
  return <div role="group" aria-label="Pictures on the board" className="kit-view-switch plan-frames-switch">{FRAMES.map(([id, label]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>)}</div>;
}

export function ShotBoard({ shots, scenes = null, frames = "start", selectedId, multi = [], thumbFor, endFor, statusFor, disabled, onSelect, onToggle, onMove, onAdd, onMenu, onMake, onMakeEnd, onJoin, showCast = false, castFor, aspect = "16:9" }: {
  shots: Shot[]; scenes?: BoardScene[] | null; frames?: BoardFrames; selectedId: string | null; multi?: string[]; thumbFor: (shot: Shot) => string | null | undefined; endFor?: (shot: Shot) => ShotEnd; statusFor: (shot: Shot) => CardStatus; disabled: boolean;
  onSelect: (id: string) => void; onToggle?: (id: string) => void; onMove: (shot: Shot, toIndex: number) => void; onAdd?: () => void; onMenu?: (id: string, anchor: HTMLElement) => void; onMake?: (id: string) => void; onMakeEnd?: (id: string) => void; onJoin?: (shot: Shot, cut: Shot["cut"]) => void; showCast?: boolean; castFor?: (shot: Shot) => string; aspect?: string;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  // One shot turned over on its own, until the whole board is switched.
  const [turned, setTurned] = useState<{ frames: BoardFrames; ids: ReadonlySet<string> }>({ frames, ids: new Set() });
  const turnedIds = turned.frames === frames ? turned.ids : new Set<string>();
  // A picture deleted since (or in Trash) does not load: its shot reads as having none, with Make, instead of a broken image.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [w, h] = aspect.split(":").map(Number);
  const wide = !(w && h) || w >= h;
  function drop(event: DragEvent, target: Shot) {
    event.preventDefault();
    const moving = shots.find(row => row.id === dragId);
    setDragId(null); setOverId(null);
    if (moving && moving.id !== target.id && !disabled) onMove(moving, target.index);
  }
  const image = (id: string) => <img src={`/api/media/${id}?poster=1`} alt="" loading="lazy" onError={() => setGone(current => new Set(current).add(id))} />;
  function card(shot: Shot, index: number) {
    const has = (id: string | null | undefined) => id && !gone.has(id) ? id : null;
    const picture = has(thumbFor(shot)), end = endFor?.(shot) ?? {}, endPicture = has(end.assetId);
    const turns = Boolean(endPicture);
    const side: BoardFrames = frames === "both" ? "both" : turnedIds.has(shot.id) ? (frames === "start" ? "end" : "start") : frames;
    const status = statusWord(statusFor(shot).word);
    const selected = multi.length ? multi.includes(shot.id) : selectedId === shot.id;
    const next = shots[index + 1], carries = next?.cut === "continue";
    const turn = (to: "start" | "end") => setTurned({ frames, ids: new Set(to === frames ? [...turnedIds].filter(id => id !== shot.id) : [...turnedIds, shot.id]) });
    const noStart = <span className="plan-picture-empty" data-half={side === "both" ? "start" : undefined}><span>No picture yet ·</span>{onMake ? <button type="button" disabled={disabled} onClick={() => onMake(shot.id)}>Make</button> : null}</span>;
    const noEnd = <span className="plan-picture-empty" data-half={side === "both" ? "end" : undefined}>{end.due ? <><span>No end picture yet ·</span>{onMakeEnd ? <button type="button" disabled={disabled} aria-label={`Make shot ${index + 1}'s end picture`} onClick={() => onMakeEnd(shot.id)}>Make</button> : null}</> : <span>Ends freely</span>}</span>;
    return <li key={shot.id} style={{ "--shot-ratio": (w && h ? h / w : 9 / 16) / (side === "both" ? 2 : 1) } as CSSProperties} draggable={!disabled} data-dragging={dragId === shot.id || undefined} data-drop-target={overId === shot.id || undefined}
      onDragStart={event => { setDragId(shot.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", shot.id); }} onDragEnd={() => { setDragId(null); setOverId(null); }}
      onDragOver={event => { if (dragId) { event.preventDefault(); setOverId(shot.id); } }} onDragLeave={() => setOverId(null)} onDrop={event => drop(event, shot)}>
      <Card name="" aspect={side === "both" && w && h ? `${w * 2} / ${h}` : aspect.replace(":", " / ")} label={`Shot ${index + 1}: ${shot.prompt || "needs an action"}`} selected={selected}
        picture={side === "both" ? <span className="plan-picture-pair"><span>{picture ? image(picture) : null}</span><span>{endPicture ? image(endPicture) : null}</span></span> : side === "end" ? endPicture ? image(endPicture) : null : picture ? image(picture) : null}
        overlay={<><span className="plan-picture-number font-mono" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{side !== "end" && !picture ? noStart : null}{side !== "start" && !endPicture ? noEnd : null}
          {side === "both" ? <>{picture ? <span className="plan-picture-side" data-half="start" aria-hidden="true">Start</span> : null}{endPicture ? <span className="plan-picture-side" data-half="end" aria-hidden="true">End</span> : null}</> : null}</>}
        meta={<><span className="font-mono">{mmss(shot.durationSec)}</span>{status ? <StatusDot status={status} /> : null}
          {frames === "both" ? null : turns ? <span role="group" aria-label={`Shot ${index + 1}'s picture`} className="kit-view-switch plan-picture-turn">{(["start", "end"] as const).map(to => <button key={to} type="button" aria-pressed={side === to} onClick={() => turn(to)}>{to === "start" ? "Start" : "End"}</button>)}</span>
            : end.due && side === "start" && onMakeEnd ? <button type="button" className="plan-picture-end" disabled={disabled} aria-label={`Make shot ${index + 1}'s end picture`} onClick={() => onMakeEnd(shot.id)}>Make end picture</button> : null}</>}
        onClick={event => { if (onToggle && (event.shiftKey || event.metaKey || event.ctrlKey)) onToggle(shot.id); else onSelect(shot.id); }}
        onKeyDown={event => { if (onToggle && event.shiftKey && event.key === " ") { event.preventDefault(); onToggle(shot.id); } else if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); const to = shot.index + (event.key === "ArrowLeft" ? -1 : 1); if (to >= 0 && to < shots.length) onMove(shot, to); } }}
        menu={onMenu ? <button type="button" className="kit-icon plan-picture-menu" aria-label={`Shot ${index + 1} actions`} title={`Shot ${index + 1} actions`} aria-haspopup="menu" onClick={event => onMenu(shot.id, event.currentTarget)}>⋯</button> : null} />
      {showCast ? <p className="plan-picture-cast">{castFor?.(shot) || shot.references.map(use => use.character).filter(Boolean).join(", ") || "No cast"}</p> : null}
      {next ? <button type="button" className="plan-picture-join" data-carries={carries || undefined} disabled={disabled || !onJoin} onClick={() => onJoin?.(next, carries ? "hard" : "continue")}
        aria-label={carries ? `Shot ${index + 2} carries on from shot ${index + 1}. Change it to a cut` : `Shot ${index + 2} starts on a cut. Carry on from shot ${index + 1} instead`} title={carries ? "Carries on. Press for a cut." : "A cut. Press to carry on."}><span aria-hidden="true">{carries
          ? <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M2 6h8M7 3l3 3-3 3" /></svg>
          : <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M6 2v8" /></svg>}</span></button> : null}
    </li>;
  }
  const add = onAdd ? <li className="plan-add-picture"><button type="button" aria-label="Add shot" disabled={disabled} onClick={onAdd}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg><span aria-hidden="true">Add shot</span></button></li> : null;
  const look = { "data-frames": frames, "data-wide": wide || undefined };
  if (!scenes) return <ol className="plan-picture-grid" aria-label="Shot board" {...look}>{shots.map(card)}{add}</ol>;
  return <div className="plan-scenes" role="group" aria-label="Shot board">{scenes.map(scene => <section key={scene.key} className="plan-scene" aria-label={scene.label ?? "More shots"}>
    {/* Shots outside any scene keep the heading's room, so their pictures line up with the scenes beside them. */}
    {scene.label ? <h3><b>{scene.label}</b>{scene.words ? <span title={scene.words}>{scene.words}</span> : null}</h3> : <h3 data-blank="" aria-hidden="true"><b>&nbsp;</b></h3>}
    <ol className="plan-picture-grid" {...look}>{scene.shots.map(at => shots[at] ? card(shots[at]!, at) : null)}</ol>
  </section>)}
    {/* On its own, so it never pushes the last scene to a new row. */}
    {add ? <div className="plan-scene plan-scene-add"><h3 data-blank="" aria-hidden="true"><b>&nbsp;</b></h3><ol className="plan-picture-grid" {...look}>{add}</ol></div> : null}</div>;
}

export function boardLength(shots: Array<{ durationSec: number }>): string { return mmss(shots.reduce((sum, shot) => sum + shot.durationSec, 0)); }
