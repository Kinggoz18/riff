"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ReferenceUse } from "@riff/core";
import { toolShown } from "@riff/core";
import { deployment } from "@/brand";

// Projects and their shots open in the Planner; a deployment without it names the project and keeps the Editor link.
const CAN_PLAN = toolShown(deployment, "planner");
import { getJson } from "@/settings/api";
import { useProject } from "@/ui/use-project";

/** A file's picture. `trashed` reads one waiting in Trash, which is gone everywhere else. */
export function AssetPicture({ id, video = false, hasPoster = true, trashed = false }: { id?: string; video?: boolean; hasPoster?: boolean; trashed?: boolean }) {
  const [noPoster, setNoPoster] = useState(!hasPoster);
  const [failed, setFailed] = useState(false);
  if (!id || failed) return <span className="asset-picture-placeholder" aria-hidden="true">{video ? "Video" : "Still"}</span>;
  const src = `/api/media/${id}`;
  const trash = trashed ? "trash=1" : "";
  return video && noPoster
    ? <video src={`${src}${trash ? `?${trash}` : ""}#t=0.1`} muted playsInline preload="metadata" aria-hidden="true" onError={() => setFailed(true)} />
    : <img src={`${src}?poster=1${trash ? `&${trash}` : ""}`} alt="" loading="lazy" onError={() => video ? setNoPoster(true) : setFailed(true)} />;
}

export function AssetDuration({ seconds }: { seconds?: number | null }) {
  if (seconds === null || seconds === undefined) return null;
  const whole = Math.round(seconds);
  return <span className="asset-duration font-mono">{Math.floor(whole / 60)}:{String(whole % 60).padStart(2, "0")}</span>;
}

type AssetUse = { id: string; title: string; shots: Array<{ id: string; title: string }>; inMemory: boolean; inSequence: boolean };

export function AssetUses({ ids }: { ids: string[] }) {
  const params = new URLSearchParams(ids.map(id => ["id", id]));
  const key = params.toString();
  const [result, setResult] = useState<{ key: string; rows: AssetUse[] | null }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision(current => current + 1);
    window.addEventListener("riff:asset-links", refresh);
    return () => window.removeEventListener("riff:asset-links", refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void getJson<{ items: AssetUse[] }>(`/api/library/uses?${key}`, { signal: controller.signal }).then(got => {
      if (!controller.signal.aborted) setResult({ key, rows: got.ok ? got.data.items : null });
    }).catch(() => { if (!controller.signal.aborted) setResult({ key, rows: null }); });
    return () => controller.abort();
  }, [key, revision]);
  const rows = result?.key === key ? result.rows : undefined;
  return <section className="asset-uses">
    <h3 className="label">Used in</h3>
    {rows === undefined ? <p className="text-muted" role="status">Looking for project links…</p> : rows === null ? <p className="text-muted">Project links could not be loaded.</p> : rows.length === 0 ? <p className="text-muted">No project links yet.</p> : <ul>
      {rows.map(row => <li key={row.id}>
        {CAN_PLAN ? <Link className="btn-quiet" href={`/planner?project=${encodeURIComponent(row.id)}`}>{row.title}</Link> : <span>{row.title}</span>}
        <ul className="asset-use-links">
          {CAN_PLAN && row.shots.map(shot => <li key={shot.id}><Link className="btn-quiet" href={`/planner?project=${encodeURIComponent(row.id)}&view=board&shot=${encodeURIComponent(shot.id)}`}>{shot.title}</Link></li>)}
          {row.inSequence ? <li><Link className="btn-quiet" href={`/editor?project=${encodeURIComponent(row.id)}`}>Editor sequence</Link></li> : null}
        </ul>
      </li>)}
    </ul>}
  </section>;
}

export function ProjectAssetActions({ name, id, source, assetIds, notes = "", product = false, scene = true }: { name: string; id: string; source: ReferenceUse["source"]["type"]; assetIds: string[]; notes?: string; product?: boolean; scene?: boolean }) {
  const project = useProject();
  const [busy, setBusy] = useState<"cast" | "product" | "scene" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const picture = assetIds[0];
  const inCast = project.cast.some(item => item.sourceId === id);
  const inScene = project.memory?.sceneReferences.some(use => use.source.type === "asset" && use.source.id === picture);
  async function apply(place: "cast" | "scene", asProduct = product) {
    if (!project.memory || busy || !picture) return;
    setBusy(place === "scene" ? "scene" : asProduct && !product ? "product" : "cast");
    setMessage(null);
    try {
      const saved = place === "scene"
        ? await project.save({ sceneReferences: [...project.memory.sceneReferences, { source: { type: "asset", id: picture }, role: "scene", strength: 1 }] })
        : await project.save({ cast: [...project.cast, { id: `cast_${id}`, name, kind: asProduct ? "product" : "person", sourceId: id, references: [{ source: { type: source, id }, role: asProduct ? "object" : "identity", strength: 1, character: name }], sheetAssetId: picture, viewAssetIds: assetIds.slice(1), description: notes.slice(0, 200), pin: "named", identityAssets: [] }] });
      setMessage({ text: saved ? place === "scene" ? "Added to your scene." : "Added to your cast." : "The project changed. Review it and try again.", error: !saved });
      if (saved) window.dispatchEvent(new Event("riff:asset-links"));
    } finally { setBusy(null); }
  }
  // The line under the buttons says what was saved, on a row of its own after the other links.
  return <>
    <button type="button" className="btn-quiet" disabled={!project.memory || inCast || Boolean(busy)} aria-busy={busy === "cast" || undefined} onClick={() => void apply("cast")}>{busy === "cast" ? "Adding…" : inCast ? "In cast" : product ? "Add to cast as a product" : "Add to cast"}</button>
    {!product && !inCast && source === "asset" ? <button type="button" className="btn-quiet" disabled={!project.memory || Boolean(busy)} aria-busy={busy === "product" || undefined} onClick={() => void apply("cast", true)}>{busy === "product" ? "Adding…" : "Add to cast as a product"}</button> : null}
    {scene ? <button type="button" className="btn-quiet" disabled={!project.memory || inScene || Boolean(busy)} aria-busy={busy === "scene" || undefined} onClick={() => void apply("scene")}>{busy === "scene" ? "Adding…" : inScene ? "In scene" : "Use as scene"}</button> : null}
    {message ? <p role="status" className={message.error ? "order-last basis-full text-xs text-muted" : "order-last basis-full text-xs"}>{message.text}</p> : null}
  </>;
}
