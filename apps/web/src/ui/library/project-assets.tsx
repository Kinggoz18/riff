"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { AssetPart, AssetPlace, AssetProject } from "@riff/core";
import { Card } from "@/ui/kit";
import { AssetDuration, AssetPicture } from "./asset-details";
import { assetsHref } from "./filters";
import type { GeneratedRow } from "./library-studio";

/** What a film's Assets page can narrow to: everything, grouped by shot, or one kind of file as a plain grid. */
export const FILM_SHOWS = [["all", "All"], ["clips", "Clips"], ["starts", "Start pictures"], ["ends", "End pictures"]] as const;
export type FilmShow = typeof FILM_SHOWS[number][0];
const SHOW_PARTS: Record<Exclude<FilmShow, "all">, readonly AssetPart[]> = { clips: ["clip", "hd"], starts: ["start"], ends: ["end"] };
export const filmShow = (raw: unknown): FilmShow => FILM_SHOWS.find(([id]) => id === raw)?.[0] ?? "all";

export type FilmRow = GeneratedRow & { named?: boolean; place?: AssetPlace };
export type Film = { project: { id: string; title: string }; shots: Array<{ id: string; index: number }>; inUse: string[]; items: FilmRow[] };

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const partOf = (row: FilmRow) => row.place?.part ?? "clip";
const PART_NAME: Record<AssetPart, string> = { clip: "Draft", hd: "HD clip", start: "Version", end: "Version", cast: "Cast picture", film: "Draft", "film-hd": "HD" };
const SECTIONS: ReadonlyArray<{ title: string; parts: readonly AssetPart[] }> = [{ title: "Clips", parts: ["hd", "clip"] }, { title: "Start pictures", parts: ["start"] }, { title: "End pictures", parts: ["end"] }];

/** Rows of one kind, narrowed by the search box, for the plain grid. */
export function filmRows(film: Film, show: FilmShow, search: string): FilmRow[] {
  const words = search.toLowerCase();
  return film.items.filter(row => (show === "all" || SHOW_PARTS[show].includes(partOf(row))) && (!words || row.name.toLowerCase().includes(words) || filmRowName(film, row).toLowerCase().includes(words) || row.tags.some(tag => tag.includes(words))));
}

/** A file's own name, or what it is: "Shot 3, end picture". */
export function filmRowName(film: Film, row: FilmRow): string {
  if (row.named) return row.name;
  const part = partOf(row), shot = film.shots.find(item => item.id === row.place?.shotId);
  if (part === "cast") return "Cast picture";
  if (part === "film" || part === "film-hd") return part === "film" ? "Whole film, draft" : "Whole film, HD";
  const what = part === "hd" ? "HD clip" : part === "clip" ? "draft clip" : part === "start" ? "start picture" : "end picture";
  return shot ? `Shot ${shot.index + 1}, ${what}` : what[0]!.toUpperCase() + what.slice(1);
}

const picture = (row: FilmRow) => <AssetPicture key={row.id} id={row.id} video={row.kind === "clip"} hasPoster={row.hasPoster} />;
const small = (text: ReactNode) => <span className="text-muted">{text}</span>;

/** One card for each film that holds files. */
export function ProjectCards({ projects }: { projects: AssetProject[] }) {
  return <section className="asset-section" aria-labelledby="asset-projects"><h2 id="asset-projects">Projects <span>{projects.length}</span></h2>
    <ul className="asset-grid">{projects.map(film => <li key={film.projectId} className="min-w-0">
      <Card className="asset-stack" href={assetsHref("all", { project: film.projectId })} name={film.title} meta={small([film.shots ? count(film.shots, "shot") : null, count(film.items, "item")].filter(Boolean).join(", "))}
        picture={<div className="asset-collage" data-count={film.pictures.length}>{film.pictures.map(id => <AssetPicture key={id} id={id} />)}</div>} />
    </li>)}</ul>
  </section>;
}

type Group = { key: string; title: string; meta: string; cover: FilmRow; rows: FilmRow[] };

/** A film's files: the joined film and its cast, then one card a shot that opens in place under its row. */
export function FilmGroups({ film, open, onOpen, selectedId, onSelect }: { film: Film; open: string | null; onOpen: (key: string | null) => void; selectedId: string | null; onSelect: (row: FilmRow) => void }) {
  const used = new Set(film.inUse);
  const pick = (test: (row: FilmRow) => boolean) => film.items.filter(test);
  const top: Group[] = ([["film-hd", "Whole film, HD"], ["film", "Whole film, draft"], ["cast", "Cast pictures"]] as const).flatMap(([part, title]) => {
    const rows = pick(row => partOf(row) === part);
    return rows.length ? [{ key: part, title, meta: count(rows.length, part === "cast" ? "picture" : "version"), cover: rows[0]!, rows }] : [];
  });
  const cover = (rows: FilmRow[]) => rows.find(row => used.has(row.id) && row.kind === "clip") ?? rows.find(row => row.kind === "clip") ?? rows.find(row => used.has(row.id)) ?? rows[0]!;
  const group = (key: string, title: string, rows: FilmRow[]): Group => { const face = cover(rows); return { key, title, meta: { hd: "HD clip", clip: "Draft clip", start: "Picture", end: "Picture", cast: "", film: "", "film-hd": "" }[partOf(face)], cover: face, rows }; };
  const known = new Set(film.shots.map(shot => shot.id));
  const shots = film.shots.flatMap(shot => { const rows = pick(row => row.place?.shotId === shot.id); return rows.length ? [group(shot.id, `Shot ${shot.index + 1}`, rows)] : []; });
  // Files of a shot that has since been removed are kept, and found here.
  const removed = pick(row => Boolean(row.place?.shotId) && !known.has(row.place!.shotId!));
  if (removed.length) shots.push(group("removed", "Removed shots", removed));

  const file = (row: FilmRow, name: string, note?: string) => <li key={row.id} className="min-w-0">
    <Card className="asset-stack-meta" name={row.named ? row.name : name} label={filmRowName(film, row)} selected={row.id === selectedId} picture={picture(row)} overlay={row.kind === "clip" ? <AssetDuration seconds={row.durationSec} /> : null} onClick={() => onSelect(row)} meta={note ? <span className="asset-in-use">{note}</span> : null} />
  </li>;
  // Newest first on the page; the oldest is version 1.
  const files = (rows: FilmRow[]) => rows.map(row => {
    const part = partOf(row), same = rows.filter(other => partOf(other) === part), n = same.length - same.indexOf(row);
    return file(row, part === "clip" || part === "start" || part === "end" ? `${PART_NAME[part]} ${n}` : same.length > 1 ? `${PART_NAME[part]} ${n}` : PART_NAME[part], used.has(row.id) ? row.kind === "clip" ? "In the film" : "In use" : undefined);
  });
  const panel = (item: Group) => <li key={`${item.key}-open`} className="asset-open" id={`asset-open-${item.key}`}>
    <header><h3>{item.title} <span>{count(item.rows.length, "item")}</span></h3><button type="button" className="btn-quiet" onClick={() => onOpen(null)}>Close</button></header>
    <div className="asset-open-groups">{item.key === "film" || item.key === "film-hd" || item.key === "cast" ? <ul>{files(item.rows)}</ul> : SECTIONS.map(section => {
      const rows = item.rows.filter(row => section.parts.includes(partOf(row)));
      return rows.length ? <div key={section.title}><h4>{section.title}</h4><ul>{files(rows)}</ul></div> : null;
    })}</div>
  </li>;
  const cards = (list: Group[]) => <ul className="asset-grid asset-groups">{list.flatMap(item => {
    // One joined film is the film itself: it is selected, not opened.
    const alone = item.rows.length === 1 && top.includes(item);
    return [<li key={item.key} className="min-w-0"><Card className={item.rows.length === 1 ? "asset-stack-meta" : "asset-stack"} name={item.title} meta={small(alone ? item.key === "cast" ? "1 picture" : null : item.meta)} selected={alone ? item.cover.id === selectedId : open === item.key} expanded={alone ? undefined : open === item.key} label={alone ? item.title : `${item.title}, ${count(item.rows.length, "item")}`}
      picture={picture(item.cover)} overlay={alone ? item.cover.kind === "clip" ? <AssetDuration seconds={item.cover.durationSec} /> : null : <span className="asset-duration font-mono" aria-hidden="true">{item.rows.length}</span>} onClick={() => alone ? onSelect(item.cover) : onOpen(open === item.key ? null : item.key)} /></li>,
    ...(!alone && open === item.key ? [panel(item)] : [])];
  })}</ul>;
  return <>
    {top.length ? <section className="asset-section" aria-labelledby="asset-film"><h2 id="asset-film">Film and cast</h2>{cards(top)}</section> : null}
    {shots.length ? <section className="asset-section" aria-labelledby="asset-shots"><h2 id="asset-shots">Shots <span>{shots.length - (removed.length ? 1 : 0)}</span></h2>{cards(shots)}</section> : null}
  </>;
}

/** The group a file sits in, to open it when a link leads to the file. */
export function groupOf(film: Film, id: string | null): string | null {
  const row = film.items.find(item => item.id === id), place = row?.place;
  return !place ? null : !place.shotId ? place.part : film.shots.some(shot => shot.id === place.shotId) ? place.shotId : "removed";
}

/** The header of a film's Assets: the way back, its name and what to show. */
export function FilmHeader({ title, show, onShow, narrow = false }: { title: string; show: FilmShow; onShow: (show: FilmShow) => void; narrow?: boolean }) {
  const shows = <div className={`kit-view-switch asset-filters ${narrow ? "asset-film-narrow" : "asset-filter-wide"}`} role="tablist" aria-label="Show">{FILM_SHOWS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={show === id} onClick={() => onShow(id)}>{label}</button>)}</div>;
  return narrow ? shows : <><Link className="btn-quiet asset-film-back" href={assetsHref("all")} aria-label="Back to Assets"><span aria-hidden="true">‹</span> Assets</Link><span className="asset-film-title" title={title}>{title}</span>{shows}</>;
}
