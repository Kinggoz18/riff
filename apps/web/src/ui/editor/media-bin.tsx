"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatTrimTc } from "@riff/core";
import { getJson } from "@/settings/api";
import { Card } from "../kit";
import { VideoThumbnail } from "../video-thumbnail";
import { MediaPreviewButton } from "../media-preview";
import { SearchIcon } from "../nav-icons";
import type { EditorMediaView } from "./types";

const FILTERS = ["All", "Video", "Stills", "Audio"] as const;
type Filter = (typeof FILTERS)[number];
type Still = { assetIds: string[]; name: string };
type Item = { assetId: string; name: string; kind: "video" | "audio" | "image"; hasPoster?: boolean; durationMs?: number };

/**
 * Clips, photos and sounds to use in the edit. Each is added to the timeline by a click or by dragging it there: a clip and a
 * photo to the video track (a photo holds for a few seconds, and its picture tools are in the inspector), a sound to the
 * sound track. `revision` changes when a new picture is ready, so it shows here.
 */
/**
 * The photos in Assets that the edit can use, as the Assets Stills tab lists them (pictures made here and photos uploaded
 * there), loaded again when `revision` changes; `failed` when they could not be.
 */
export function useEditorStills(revision = 0): { stills: Still[]; failed: boolean; loaded: boolean } {
  const [state, setState] = useState<{ stills: Still[]; failed: boolean; loaded: boolean }>({ stills: [], failed: false, loaded: false });
  useEffect(() => {
    let active = true;
    void getJson<{ items: Still[] }>("/api/library/collection?filter=stills").then(result => {
      if (active) setState(result.ok ? { stills: result.data.items, failed: false, loaded: true } : { stills: [], failed: true, loaded: true });
    }).catch(() => { if (active) setState({ stills: [], failed: true, loaded: true }); });
    return () => { active = false; };
  }, [revision]);
  return state;
}

export function EditorMediaBin({ media, sounds, disabled, revision = 0, onAdd, onImport, onStills }: { media: EditorMediaView[]; sounds: EditorMediaView[]; disabled: boolean; revision?: number; onAdd: (assetId: string) => void; onImport: () => void; onStills: (stills: Array<{ assetId: string; name: string }>) => void }) {
  const [filter, setFilter] = useState<Filter>("All");
  const [query, setQuery] = useState("");
  const { stills, failed, loaded } = useEditorStills(revision);
  const told = useRef(onStills);
  told.current = onStills;
  useEffect(() => { told.current(stills.flatMap(row => row.assetIds[0] ? [{ assetId: row.assetIds[0], name: row.name }] : [])); }, [stills]);
  const items: Item[] = [
    ...media.map((row): Item => ({ ...row, name: row.title, kind: "video" })),
    ...stills.flatMap((row): Item[] => row.assetIds[0] ? [{ assetId: row.assetIds[0], name: row.name, kind: "image" }] : []),
    ...sounds.map((row): Item => ({ ...row, name: row.title, kind: "audio" })),
  ];
  const matches = items.filter(item => (filter === "All" || item.kind === (filter === "Video" ? "video" : filter === "Stills" ? "image" : "audio")) && item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div className="editor-bin">
    <div className="editor-bin-search">
      <label className="sr-only" htmlFor="editor-media-search">Search clips</label>
      <input id="editor-media-search" className="field w-full" type="search" placeholder="Search media…" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" className="kit-icon" aria-label="Import clips or photos" title="Import clips or photos" disabled={disabled} onClick={onImport}><span aria-hidden="true">＋</span></button>
    </div>
    <div className="editor-bin-filters" role="group" aria-label="Media type">{FILTERS.map(value => <button key={value} type="button" aria-pressed={filter === value} className="btn-quiet min-h-11" onClick={() => setFilter(value)}>{value}</button>)}</div>
    {failed && (filter === "All" || filter === "Stills") ? <p role="status" className="text-muted">Stills could not be loaded.</p> : null}
    {!matches.length ? <p className="text-muted">{query ? "No matching media." : !loaded && (filter === "All" || filter === "Stills") ? "Loading your media…" : "No media in this view."}</p> : <ul className="editor-bin-grid">{matches.map(item => <li key={item.assetId} draggable={!disabled} onDragStart={event => {
      if (disabled) { event.preventDefault(); return; }
      event.dataTransfer.setData("application/x-riff-editor-asset", item.assetId);
      event.dataTransfer.effectAllowed = "copy";
    }}>
      <Card name={item.name} label={`Add ${item.kind === "audio" ? "sound" : item.kind === "image" ? "photo" : "clip"} · ${item.name}`}
        picture={item.kind === "video" ? <VideoThumbnail assetId={item.assetId} hasPoster={Boolean(item.hasPoster)} className="h-full w-full" /> : item.kind === "image" ? <img src={`/api/media/${item.assetId}?poster=1`} loading="lazy" alt="" /> : <span className="editor-audio-tile" aria-hidden="true">♪</span>}
        onClick={() => { if (!disabled) onAdd(item.assetId); }}
        meta={item.durationMs ? <span className="font-mono">{formatTrimTc(item.durationMs)}</span> : null}
        menu={item.kind !== "audio" ? <MediaPreviewButton assetId={item.assetId} name={item.name} kind={item.kind} className="kit-icon"><SearchIcon size={18} /></MediaPreviewButton> : null} />
    </li>)}</ul>}
    <Link href="/library" className="btn-quiet min-h-11 inline-flex items-center">Open Assets</Link>
  </div>;
}
