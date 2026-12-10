"use client";

import { useEffect, useId, useRef, useState } from "react";
import { rosterCutout } from "@riff/core";
import { useModelRoster } from "@/settings/roster";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";
import { Sheet } from "@/ui/dialog";
import { Select } from "@/ui/select";
import { JobToy, elapsedLine } from "@/ui/job-loader/job-loader";
import { UploadStatus } from "@/ui/upload-status";

export type AssetTile = { assetId: string; name: string; kind: "image" | "video"; referenceId?: string };

export function AssetActionsMenu({ name, onExport, onRemoveBackground, onDelete }: { name: string; onExport?: () => void; onRemoveBackground?: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); root.current?.querySelector<HTMLButtonElement>("button")?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  function onMenuKey(event: React.KeyboardEvent) {
    const items = [...(root.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown") { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    if (event.key === "ArrowUp") { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  }
  return (
    <div className="asset-menu asset-menu-inspector" ref={root}>
      <button type="button" className="kit-icon" aria-label={`Actions for ${name}`} title={`Actions for ${name}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>⋯</button>
      {open ? (
        <div id={id} role="menu" aria-label={`Actions for ${name}`} className="asset-menu-list" onKeyDown={onMenuKey}>
          {onRemoveBackground ? <button role="menuitem" type="button" className="asset-menu-item" onClick={() => { setOpen(false); onRemoveBackground(); }}>Remove background</button> : null}
          {onExport ? <button role="menuitem" type="button" className="asset-menu-item" onClick={() => { setOpen(false); onExport(); }}>Export and resize</button> : null}
          <button role="menuitem" type="button" className="asset-menu-item" onClick={() => { setOpen(false); onDelete(); }}>Delete</button>
        </div>
      ) : null}
    </div>
  );
}

/** How long something has been working ("0:42"), kept current once a second. */
function ElapsedSince({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  return <p className="font-mono text-xs text-muted" data-cutout-elapsed="">{elapsedLine(Math.max(0, now - startedAt))}</p>;
}

const STRENGTHS = [{ value: "low", label: "Gentle" }, { value: "medium", label: "Standard" }, { value: "high", label: "Strong" }];

/**
 * Remove a background two ways. Plain backdrop runs on this computer, costs nothing and previews before saving.
 * Any background sends the picture to the connected provider's background-removal model; the price shows first.
 * Either way the original stays as it is and the result is a new transparent PNG in Generated.
 * `inEdit`: opened on a photo or clip in the Editor, where the result takes its place on the timeline, so the lines say so.
 * `onStarted`: told the model job's id as soon as it is queued, so the caller can follow it after this closes.
 */
export function CutoutDialog({ asset, onClose, onSaved, onStarted, inEdit = false }: { asset: AssetTile; onClose: () => void; /** Told the new picture's id once it is saved. */ onSaved: (assetId?: string) => void; onStarted?: (jobId: string) => void; inEdit?: boolean }) {
  const isVideo = asset.kind === "video";
  const noun = isVideo ? "clip" : "photo";
  // Where the service chooses the models and offers none for pictures, only the plain backdrop is offered.
  const modelOffered = rosterCutout(useModelRoster().roster, "image") !== null;
  const [method, setMethod] = useState<"plain" | "model">(isVideo ? "model" : "plain");
  const [duration, setDuration] = useState<number | null>(null);
  const [strength, setStrength] = useState("medium");
  const [feather, setFeather] = useState("0");
  const [choke, setChoke] = useState("0");
  const refine = { feather: Number(feather), choke: Number(choke) };
  const [preview, setPreview] = useState<string | null>(null);
  const [state, setState] = useState<"working" | "saving" | "saved" | "idle">("idle");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [resultAsset, setResultAsset] = useState<string | null>(null);
  const [savedAsset, setSavedAsset] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tooBusy, setTooBusy] = useState(false);
  // Nothing runs until asked: the free preview starts on Remove background, then follows the settings while you adjust them.
  const [runs, setRuns] = useState(0);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const estimate = useEstimate(method !== "model" ? null : isVideo ? (duration === null ? null : { kind: "matte", durationSec: duration }) : { kind: "cutout" });
  useEffect(() => {
    if (!isVideo) return;
    const probe = document.createElement("video");
    probe.preload = "metadata"; probe.muted = true; probe.src = `/api/media/${asset.assetId}`;
    const done = () => setDuration(Number.isFinite(probe.duration) && probe.duration > 0 ? Math.round(probe.duration * 10) / 10 : null);
    probe.addEventListener("loadedmetadata", done);
    return () => { probe.removeEventListener("loadedmetadata", done); probe.removeAttribute("src"); probe.load(); };
  }, [isVideo, asset.assetId]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (method !== "plain" || runs === 0) return;
    const request = new AbortController();
    setState("working"); setStartedAt(Date.now()); setError(null); setTooBusy(false);
    void (async () => {
      try {
        const res = await fetch("/api/library/cutout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId: asset.assetId, strength, refine: { feather: Number(feather), choke: Number(choke) }, preview: true }), signal: request.signal });
        const body = (await res.json().catch(() => ({}))) as { preview?: string; message?: string; hint?: string };
        if (request.signal.aborted) return;
        if (!res.ok || !body.preview) { setPreview(null); setError(`${body.message ?? "The background could not be removed."} ${body.hint ?? ""}`.trim()); setTooBusy(/not plain enough/.test(body.message ?? "")); setState("idle"); return; }
        setPreview(body.preview); setState("idle");
      } catch { if (!request.signal.aborted) { setPreview(null); setError("The background could not be removed. Check your connection and try again."); setState("idle"); } }
    })();
    return () => request.abort();
  }, [asset.assetId, strength, feather, choke, method, runs]);

  async function savePlain() {
    setState("saving"); setError(null);
    try {
      const res = await fetch("/api/library/cutout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId: asset.assetId, strength, refine, name: asset.name }) });
      const body = (await res.json().catch(() => ({}))) as { name?: string; assetId?: string; message?: string; hint?: string };
      if (!res.ok) { setError(`${body.message ?? "The cutout could not be saved."} ${body.hint ?? ""}`.trim()); setState("idle"); return; }
      setSavedName(body.name ?? null); setSavedAsset(body.assetId ?? null); setState("saved"); onSaved(body.assetId);
    } catch { setError("The cutout could not be saved. Try again."); setState("idle"); }
  }

  async function runModel() {
    const request = new AbortController(); abort.current = request;
    setState("working"); setStartedAt(Date.now()); setError(null); setPreview(null); setResultAsset(null);
    try {
      const res = await fetch("/api/library/cutout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId: asset.assetId, name: asset.name, mode: "model", again: true, media: isVideo ? "video" : "image" }), signal: request.signal });
      const queued = (await res.json().catch(() => ({}))) as { jobId?: string; message?: string; hint?: string };
      if (!res.ok || !queued.jobId) { setError(`${queued.message ?? "The cutout could not be started."} ${queued.hint ?? ""}`.trim()); setState("idle"); return; }
      onStarted?.(queued.jobId);
      for (let i = 0; i < 400 && !request.signal.aborted; i++) {
        const got = await fetch(`/api/jobs/${queued.jobId}`, { cache: "no-store", signal: request.signal });
        const job = (await got.json().catch(() => ({}))) as { status?: string; result?: { assetId?: string } | null; error?: { message?: string; hint?: string } | null };
        if (job.status === "succeeded" && job.result?.assetId) { setResultAsset(job.result.assetId); setSavedName(`${asset.name} cutout`); setState("saved"); onSaved(job.result.assetId); return; }
        if (job.status === "failed" || job.status === "cancelled") { setError(`${job.error?.message ?? "The model could not remove the background."} ${job.error?.hint ?? ""}`.trim()); setState("idle"); return; }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    } catch { if (!request.signal.aborted) { setError("The cutout could not be started. Check your connection and try again."); setState("idle"); } }
  }

  const busy = state === "working" || state === "saving";
  const shown = method === "model" ? (resultAsset ? `/api/media/${resultAsset}` : null) : preview;
  // One line that always says where you are and what to do next.
  const next = state === "saved" ? null
    : state === "saving" ? "Saving the cutout…"
    : state === "working" ? (method === "model" ? `Removing the background. You can close this: ${inEdit ? `the cutout takes this ${noun}’s place when it is ready.` : "the cutout still saves to Assets when it is ready."}` : preview ? "Updating the cutout…" : "Removing the background…")
    : method === "plain" ? (preview ? "Looks right? Save the cutout. Change the strength or the edge to adjust it first." : "Press Remove background to see the cutout here. Nothing is saved until you press Save.")
    : "Press Let it rip to remove the background with the model.";
  return (
    <Sheet title="Remove background" size="lg" onClose={onClose} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" onClick={onClose}>{state === "saved" ? "Done" : "Cancel"}</button>
      {method === "plain"
        ? (preview || state === "saving" || state === "saved"
          ? <button type="button" className="btn-primary cut-sm btn-sized" disabled={busy || !preview || state === "saved"} onClick={() => void savePlain()}>{state === "saving" ? "Saving…" : "Save cutout"}</button>
          : <button type="button" className="btn-primary cut-sm btn-sized" disabled={busy} onClick={() => setRuns(value => value + 1)}>{state === "working" ? "Removing…" : "Remove background"}</button>)
        : <button type="button" className="btn-primary cut-sm btn-sized" disabled={busy || state === "saved" || !estimate || Boolean(estimate.reviewError)} onClick={() => void runModel()}>{state === "working" ? "Working…" : "Let it rip"}</button>}
    </>}>
      <div className="grid gap-5">
        <p className="truncate text-sm text-muted" title={asset.name}>{asset.name}</p>
        {next ? <p className="text-sm" data-cutout-next="">{next}</p> : null}
        {isVideo || !modelOffered ? null : <div role="radiogroup" aria-label="Method" className="grid grid-cols-2 gap-2">
          {([["plain", "Plain backdrop", "Free, on this computer"], ["model", "AI background removal", "Any background, uses a model"]] as const).map(([value, label, hint]) => (
            <button key={value} type="button" role="radio" aria-checked={method === value} disabled={busy} className={method === value ? "aspect-tile aspect-tile-on cut-sm" : "aspect-tile cut-sm"} onClick={() => { setMethod(value); setError(null); setSavedName(null); setPreview(null); setRuns(0); setState("idle"); }}>
              <span className="label text-[11px]">{label}</span><span className="text-[11px]">{hint}</span>
            </button>
          ))}
        </div>}
        <div className="cutout-compare">
          <figure>{isVideo ? <video src={`/api/media/${asset.assetId}`} aria-label="Original" controls muted playsInline preload="metadata" /> : <img src={`/api/media/${asset.assetId}`} alt="Original" />}<figcaption className="label text-[11px] text-muted">Original</figcaption></figure>
          <figure className="cutout-checker" data-working={state === "working" || undefined}>
            {shown ? (isVideo ? <video src={shown} aria-label="Background removed" controls playsInline preload="metadata" /> : <img src={shown} alt="Background removed" />) : null}
            {state === "working" ? <div className="cutout-working" data-cutout-working="">
              <JobToy job={{ status: "running", startedAt }} />
              <UploadStatus message={method === "model" ? "Removing the background…" : shown ? "Updating…" : "Removing the background…"} />
              {method === "model" ? <ElapsedSince startedAt={startedAt} /> : null}
            </div> : null}
            {shown ? null : <span className="grid aspect-square place-items-center p-4 text-center text-xs text-muted">{state === "working" ? "" : "The cutout shows here."}</span>}
            <figcaption className="label text-[11px] text-muted">Cutout</figcaption>
          </figure>
        </div>
        {method === "plain" ? <>
          <div className="grid gap-1 text-xs"><span className="label text-muted">Strength</span><Select id="cutout-strength" ariaLabel="Strength" value={strength} options={STRENGTHS} disabled={busy} onChange={setStrength} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1 text-xs"><span className="label text-muted">Soften edge</span><Select id="cutout-feather" ariaLabel="Soften edge" value={feather} options={["0", "1", "2", "3", "4"].map(v => ({ value: v, label: v === "0" ? "None" : `${v} px` }))} disabled={busy} onChange={setFeather} /></div>
            <div className="grid gap-1 text-xs"><span className="label text-muted">Edge position</span><Select id="cutout-choke" ariaLabel="Edge position" value={choke} options={[{ value: "-2", label: "Looser · 2 px" }, { value: "-1", label: "Looser · 1 px" }, { value: "0", label: "As cut" }, { value: "1", label: "Tighter · 1 px" }, { value: "2", label: "Tighter · 2 px" }]} disabled={busy} onChange={setChoke} /></div>
          </div>
          <p className="text-xs text-muted">For pictures on a plain or studio backdrop. Nothing is spent. Save adds a new transparent PNG to Generated.</p>
        </> : <>
          <PriceLine estimate={estimate} />
          <p className="text-xs text-muted">{isVideo ? `Sends this clip to your provider’s video background-removal model and saves a transparent WebM to Generated. It is billed per second of video and can take a few minutes. ${inEdit ? "It takes this clip’s place on the timeline, and Undo brings the original back." : "Use it as an overlay in Editor to place the subject over other footage."}` : "Sends this picture to your provider’s background-removal model, so it works on busy backgrounds too. It is billed like one still and the result is saved to Generated automatically."}</p>
        </>}
        {error ? <p role="alert" className="text-sm text-[color:var(--blood-text)]">{error}</p> : null}
        {tooBusy && method === "plain" ? <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" onClick={() => setMethod("model")}>Use the model instead</button> : null}
        {state === "saved" ? <p role="status" className="text-sm" data-cutout-saved="">Saved as “{savedName}” in Assets.{inEdit ? ` It takes this ${noun}’s place on the timeline.` : ""} {resultAsset || savedAsset ? <a className="underline" href={`/library?id=${encodeURIComponent((resultAsset ?? savedAsset)!)}`}>See it in Assets</a> : null}</p> : null}
      </div>
    </Sheet>
  );
}

const PRESETS = [
  { id: "native", label: "Original", ratio: null as null | [number, number], hint: "As made" },
  { id: "youtube", label: "YouTube", ratio: [16, 9] as [number, number], hint: "16:9" },
  { id: "reel", label: "Reel", ratio: [9, 16] as [number, number], hint: "9:16" },
  { id: "square", label: "Square", ratio: [1, 1] as [number, number], hint: "1:1" },
  { id: "story", label: "Story", ratio: [9, 16] as [number, number], hint: "9:16" },
  { id: "feed", label: "Feed", ratio: [4, 5] as [number, number], hint: "4:5" },
];
const SIZES = [{ value: 1080, label: "1080 (FHD)" }, { value: 720, label: "720 (HD)" }, { value: 2160, label: "2160 (4K)" }];

/**
 * Export with a size preset. Images are cropped or padded and resized here on this computer, then downloaded;
 * nothing is sent anywhere. Videos download as made; resizing a video happens in Editor with Delivery size.
 */
export function ExportDialog({ asset, onClose }: { asset: AssetTile; onClose: () => void }) {
  const [preset, setPreset] = useState("native");
  const [fit, setFit] = useState<"crop" | "pad">("crop");
  const [format, setFormat] = useState<"png" | "jpeg">("png");
  const [size, setSize] = useState(1080);
  const [state, setState] = useState<{ kind: "idle" | "working" | "done" } | { kind: "error"; message: string }>({ kind: "idle" });
  const chosen = PRESETS.find(row => row.id === preset)!;
  const video = asset.kind === "video";

  async function run() {
    // The download starts and the sheet says so, rather than closing with nothing said.
    if (video || !chosen.ratio) { window.location.href = `/api/media/${asset.assetId}?download=1`; setState({ kind: "done" }); return; }
    setState({ kind: "working" });
    try {
      const img = new Image();
      // From this origin (`?stream=1`), so the canvas can read it wherever the file is stored.
      img.src = `/api/media/${asset.assetId}?stream=1`;
      await img.decode();
      const [rw, rh] = chosen.ratio;
      const short = size;
      const width = rw >= rh ? Math.round(short * rw / rh) : short;
      const height = rw >= rh ? short : Math.round(short * rh / rw);
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      if (fit === "pad" || format === "jpeg") { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, width, height); }
      const scale = fit === "crop" ? Math.max(width / img.naturalWidth, height / img.naturalHeight) : Math.min(width / img.naturalWidth, height / img.naturalHeight);
      const dw = img.naturalWidth * scale; const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", 0.92));
      if (!blob) throw new Error("blob");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `${asset.name.replace(/[^\w.-]+/g, "-").slice(0, 60) || "image"}-${chosen.id}.${format === "png" ? "png" : "jpg"}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setState({ kind: "done" });
    } catch {
      setState({ kind: "error", message: "This image could not be resized. Download the original instead." });
    }
  }

  return (
    <Sheet title="Export" size="md" onClose={onClose} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" onClick={onClose}>{state.kind === "done" ? "Done" : "Cancel"}</button>
      <button type="button" className="btn-primary cut-sm btn-sized" disabled={state.kind === "working"} onClick={() => void run()}>{state.kind === "working" ? "Exporting…" : state.kind === "done" ? "Download again" : video || !chosen.ratio ? "Download" : "Export"}</button>
    </>}>
      <div className="grid gap-5">
        <p className="truncate text-sm text-muted" title={asset.name}>{asset.name}</p>
        {video ? (
          <p className="text-sm text-muted">Videos download as made. To crop or pad a video to Reel, Square or Feed, add it to a project and choose Delivery size in Editor.</p>
        ) : null}
        {!video ? <>
          <div>
            <p className="label mb-2 text-xs text-muted" id="export-preset-label">Size preset</p>
            <div className="export-presets" role="radiogroup" aria-labelledby="export-preset-label">
              {PRESETS.map(row => {
                const on = row.id === preset;
                const [w, h] = row.ratio ?? [4, 3];
                return <button key={row.id} type="button" role="radio" aria-checked={on} className={on ? "aspect-tile aspect-tile-on cut-sm" : "aspect-tile cut-sm"} onClick={() => setPreset(row.id)}>
                  <span className="aspect-tile-shape" style={{ width: w >= h ? 22 : 22 * w / h, height: w >= h ? 22 * h / w : 22 }} aria-hidden="true" />
                  <span className="label text-[11px]">{row.label}</span>
                  <span className="font-mono text-[11px]">{row.hint}</span>
                </button>;
              })}
            </div>
          </div>
          {chosen.ratio ? <div className="grid gap-4 min-[600px]:grid-cols-3">
            <div><p className="label mb-1 text-xs text-muted">Short side</p><Select id="export-size" ariaLabel="Short side" value={String(size)} options={SIZES.map(row => ({ value: String(row.value), label: row.label }))} onChange={value => setSize(Number(value))} /></div>
            <div><p className="label mb-1 text-xs text-muted">Fit</p><Select id="export-fit" ariaLabel="Fit" value={fit} options={[{ value: "crop", label: "Crop to fill" }, { value: "pad", label: "Pad to fit" }]} onChange={value => setFit(value as "crop" | "pad")} /></div>
            <div><p className="label mb-1 text-xs text-muted">Format</p><Select id="export-format" ariaLabel="Format" value={format} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPEG" }]} onChange={value => setFormat(value as "png" | "jpeg")} /></div>
          </div> : null}
          <p className="text-xs text-muted">Resizing happens on this computer. Nothing is generated or spent.</p>
        </> : null}
        {state.kind === "error" ? <p role="alert" className="text-sm text-[color:var(--blood-text)]">{state.message}</p> : null}
        {state.kind === "done" ? <p role="status" className="text-sm" data-export-started="">Your download has started. It goes to your downloads folder.</p> : null}
      </div>
    </Sheet>
  );
}
