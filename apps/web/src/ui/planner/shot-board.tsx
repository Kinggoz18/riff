"use client";

import type { Shot } from "@riff/core";
import { useState, type DragEvent } from "react";
import { Card, StatusDot, type StatusWord } from "../kit";

const mmss = (sec: number) => { const whole = Math.round(sec); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`; };
export type CardStatus = { word: string; kind: "idle" | "queued" | "working" | "ready" | "needs_you" | "failed" };
const statusWord = (word: string): StatusWord | null => word === "Ready" || word === "Queued" || word === "Working" || word === "Needs you" || word === "Failed" ? word : null;

export function ShotBoard({ shots, selectedId, multi = [], thumbFor, statusFor, disabled, onSelect, onToggle, onMove, onAdd, onMenu, onMake, showCast = false, showJoins = false, castFor, aspect = "16:9" }: {
  shots: Shot[]; selectedId: string | null; multi?: string[]; thumbFor: (shot: Shot) => string | null | undefined; statusFor: (shot: Shot) => CardStatus; disabled: boolean;
  onSelect: (id: string) => void; onToggle?: (id: string) => void; onMove: (shot: Shot, toIndex: number) => void; onAdd?: () => void; onMenu?: (id: string, anchor: HTMLElement) => void; onMake?: (id: string) => void; showCast?: boolean; showJoins?: boolean; castFor?: (shot: Shot) => string; aspect?: string;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  // A picture deleted since (or in Trash) does not load: its shot reads as having none, with Make, instead of a broken image.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  function drop(event: DragEvent, target: Shot) {
    event.preventDefault();
    const moving = shots.find(row => row.id === dragId);
    setDragId(null); setOverId(null);
    if (moving && moving.id !== target.id && !disabled) onMove(moving, target.index);
  }
  return <ol className="plan-picture-grid" aria-label="Shot board">{shots.map((shot, index) => {
    const thumb = thumbFor(shot), picture = thumb && !gone.has(thumb) ? thumb : null;
    const status = statusWord(statusFor(shot).word);
    const selected = multi.length ? multi.includes(shot.id) : selectedId === shot.id;
    return <li key={shot.id} draggable={!disabled} data-dragging={dragId === shot.id || undefined} data-drop-target={overId === shot.id || undefined}
      onDragStart={event => { setDragId(shot.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", shot.id); }} onDragEnd={() => { setDragId(null); setOverId(null); }}
      onDragOver={event => { if (dragId) { event.preventDefault(); setOverId(shot.id); } }} onDragLeave={() => setOverId(null)} onDrop={event => drop(event, shot)}>
      <Card name="" aspect={aspect.replace(":", " / ")} label={`Shot ${index + 1}: ${shot.prompt || "needs an action"}`} selected={selected}
        picture={<>{picture ? <img src={`/api/media/${picture}?poster=1`} alt="" loading="lazy" onError={() => setGone(current => new Set(current).add(picture))} /> : null}</>}
        overlay={<><span className="plan-picture-number font-mono" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{!picture ? <span className="plan-picture-empty"><span>No picture yet ·</span>{onMake ? <button type="button" disabled={disabled} onClick={() => onMake(shot.id)}>Make</button> : null}</span> : null}</>}
        meta={<><span className="font-mono">{mmss(shot.durationSec)}</span>{status ? <StatusDot status={status} /> : null}</>}
        onClick={event => { if (onToggle && (event.shiftKey || event.metaKey || event.ctrlKey)) onToggle(shot.id); else onSelect(shot.id); }}
        onKeyDown={event => { if (onToggle && event.shiftKey && event.key === " ") { event.preventDefault(); onToggle(shot.id); } else if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); const next = shot.index + (event.key === "ArrowLeft" ? -1 : 1); if (next >= 0 && next < shots.length) onMove(shot, next); } }}
        menu={onMenu ? <button type="button" className="kit-icon plan-picture-menu" aria-label={`Shot ${index + 1} actions`} title={`Shot ${index + 1} actions`} aria-haspopup="menu" onClick={event => onMenu(shot.id, event.currentTarget)}>⋯</button> : null} />
      {index > 0 && shot.cut === "continue" ? <span className="plan-picture-join" role="img" aria-label={`Continues from shot ${index}`} title={`Continues from shot ${index}`}>↳</span> : null}
      {showCast ? <p className="plan-picture-cast">{castFor?.(shot) || shot.references.map(use => use.character).filter(Boolean).join(", ") || "No cast"}</p> : null}
      {showJoins ? <p className="plan-picture-cast">{shot.cut === "continue" ? "Continues from the last frame" : "Hard cut"}</p> : null}
    </li>;
  })}{onAdd ? <li className="plan-add-picture"><button type="button" aria-label="Add shot" disabled={disabled} onClick={onAdd}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg><span aria-hidden="true">Add shot</span></button></li> : null}</ol>;
}

export function boardLength(shots: Array<{ durationSec: number }>): string { return mmss(shots.reduce((sum, shot) => sum + shot.durationSec, 0)); }
