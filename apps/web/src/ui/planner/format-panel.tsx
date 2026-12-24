"use client";
import { useEffect, useState } from "react";
import { planTemplate, templatesForMedia, type CastItem, type PlanTemplate, type ReferenceUse, type TalkingChoice, type TalkingMode } from "@riff/core";
import { getJson } from "@/settings/api";
import Link from "next/link";
import { Picker } from "@/ui/references/picker";
import { Select } from "@/ui/select";

export type PlannerSound = {
  talking: TalkingMode;
  music: { assetId: string; volume: number } | null;
  narratorVoiceId: string;
  captions?: boolean | null;
  endCard?: string;
  effects?: boolean;
  roomTone?: boolean;
  makeMusic?: boolean;
  /** The music bed is on and has not been made yet. */
  musicDue?: boolean;
  musicSeconds?: number;
  canMusic?: boolean;
  splitEdits?: boolean;
  /** What the person chose, before following the model is settled. */
  talkingChoice?: TalkingChoice;
  /** The draft model's playbook says it speaks itself. */
  modelSpeaks?: boolean;
  /** End pictures for shots that land on a pose (a project switch), and the shots that need one now. */
  endPictures?: boolean;
  endPicturesDue?: string[];
  /** Clips with no sound of their own that have a sound line or a place sound but no effects yet. */
  effectsMissing?: number;
  effectsSeconds?: number[];
  canEffects?: boolean;
  inputs: { product: boolean; track: boolean };
  voiceLines: number;
  voicesMissing: number;
  /** The missing lines' words in characters, for a voice billed by the character. */
  voiceCharacters: number;
  voiceWords: number;
  /** Lines whose speaker has no voice: the speech model would read them in its own default. */
  voiceDefaults?: number;
  voices: string[];
  canSpeak: boolean;
  canLipSync: boolean;
  /** Talking shots whose current clip (draft, or HD once made) has a voice and no lip sync yet. */
  lipSyncMissing?: number;
  /** Talking shots whose current clip is lip synced. */
  lipSyncSynced?: number;
};

type Sound = Omit<Pick<PlannerSound, "talking" | "music" | "narratorVoiceId" | "captions" | "endCard" | "effects" | "makeMusic">, "talking"> & { talking: TalkingChoice };
type AudioRow = { id: string; name: string; durationSec: number | null };

/** The product the short sells: a cast item with its own photo, always sent. */
export function productItem(cast: readonly CastItem[]): CastItem | null {
  return cast.find(item => item.kind === "product" && item.references.length > 0 && !item.missing) ?? null;
}

/**
 * Choosing a format shows only what that format asks for. Nothing here starts a request. `kinds`: the formats to offer, those
 * that suit what was brought with the brief, best first; with nothing brought, the six that start from words.
 */
export function FormatPanel({ format, onFormat, sound, cast, disabled, onSound, onProduct, onApproveFilm, approveFilm, kinds = templatesForMedia("none") }: {
  format: string | null;
  kinds?: readonly PlanTemplate[];
  onFormat: (id: string | null) => void;
  sound: PlannerSound | null;
  cast: readonly CastItem[];
  nativeAudio: boolean;
  disabled: boolean;
  onSound: (next: Sound) => void;
  onProduct: (use: ReferenceUse | null) => void;
  onApproveFilm?: (on: boolean) => void;
  approveFilm?: boolean;
}) {
  const profile = planTemplate(format);
  const [tracks, setTracks] = useState<AudioRow[] | null>(null);
  const [picking, setPicking] = useState(false);
  const product = productItem(cast);
  const wantsMusic = profile ? profile.sound !== "none" : false;
  useEffect(() => {
    if (!wantsMusic || tracks) return;
    let live = true;
    void getJson<{ items: AudioRow[] }>("/api/library/audio?limit=100").then(got => { if (live) setTracks(got.ok ? got.data.items : []); });
    return () => { live = false; };
  }, [wantsMusic, tracks]);
  const current: Sound = { talking: sound?.talkingChoice ?? "model", music: sound?.music ?? null, narratorVoiceId: sound?.narratorVoiceId ?? "", captions: sound?.captions ?? null, endCard: sound?.endCard ?? "", effects: sound?.effects === true, ...(sound?.makeMusic ? { makeMusic: true } : {}) };
  const [endCard, setEndCard] = useState<string | null>(null);
  const captionsOn = current.captions ?? profile?.captions ?? false;
  const needsTrack = profile?.sound === "track";
  const row = (id: string, label: string, needed: boolean, control: React.ReactNode, labelFor?: string) => <div className="plan-format-row" data-format-input={id}>
    {labelFor ? <label className="label text-xs text-muted" htmlFor={labelFor}>{label}</label> : <span className="label text-xs text-muted" id={`format-${id}-label`}>{label}</span>}
    <div className="plan-format-control">{control}{needed ? <span className="plan-format-needed label text-xs">Needed</span> : null}</div>
  </div>;
  return <div className="plan-format-panel" data-format-panel="">
    <div className="min-w-0">
      <p className="label mb-2 text-xs text-muted" id="format-row-label">Format</p>
      <div className="camera-scroller min-w-0" role="group" aria-labelledby="format-row-label">
        {kinds.map(item => {
          const on = format === item.id;
          return <button key={item.id} type="button" className={on ? "camera-chip camera-chip-on cut-sm label text-xs" : "camera-chip cut-sm label text-xs"} aria-pressed={on} onClick={() => onFormat(on ? null : item.id)}>{item.label}</button>;
        })}
      </div>
    </div>
    {profile ? <div className="plan-format-rows" role="group" aria-labelledby="format-needs-label"><p className="label text-xs text-muted" id="format-needs-label">This format needs</p>
      {profile.needs.includes("product") ? row("product", "Product", !product, <>
        {product ? <span className="plan-format-value">{product.name}</span> : null}
        <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled} aria-labelledby="format-product-label format-product-action" id="format-product-action" onClick={() => setPicking(true)}>{product ? "Change" : "Add picture"}</button>
        <Picker open={picking} modelCap={1} startRole="object" initial={product?.references ?? []} onUse={next => { setPicking(false); onProduct(next[0] ?? null); }} onClose={() => setPicking(false)} />
      </>) : null}
      {wantsMusic ? row("music", needsTrack ? "Track" : "Music", needsTrack && !current.music, tracks && tracks.length === 0
        ? <Link className="btn-quiet inline-flex min-h-11 items-center" href="/library/audio">Add a sound in Assets</Link>
        : <Select id="format-music" value={current.music?.assetId ?? ""} disabled={disabled || tracks === null} emptyLabel="None"
            options={[{ value: "", label: tracks === null ? "Loading…" : "None" }, ...(tracks ?? []).map(item => ({ value: item.id, label: item.name }))]}
            onChange={id => onSound({ ...current, music: id ? { assetId: id, volume: current.music?.volume ?? 0.8 } : null })} />, tracks && tracks.length === 0 ? undefined : "format-music") : null}
      {wantsMusic && !needsTrack ? row("make-music", "Make music", false, <><input id="format-make-music" type="checkbox" className="plan-format-check" checked={current.makeMusic === true && !current.music} disabled={disabled || Boolean(current.music)} onChange={event => onSound({ ...current, makeMusic: event.target.checked })} /><p className="text-sm text-muted">{current.music ? "Your chosen track is used." : "A music bed made for this short when you choose no track. Instrumental, low under the voices. Priced before it is made."}</p></>, "format-make-music") : null}
      {profile.talking !== "none" ? row("captions", "Captions", false, <input id="format-captions" type="checkbox" className="plan-format-check" checked={captionsOn} disabled={disabled} onChange={event => onSound({ ...current, captions: event.target.checked })} />, "format-captions") : null}
      {profile.endCard ? row("end-card", "End card", false, <input id="format-end-card" className="field w-full" maxLength={80} disabled={disabled} placeholder="Optional" value={endCard ?? current.endCard ?? ""}
        onChange={event => setEndCard(event.target.value)}
        onBlur={() => { if (endCard !== null && endCard.trim() !== (current.endCard ?? "")) onSound({ ...current, endCard: endCard.trim() }); setEndCard(null); }} />, "format-end-card") : null}
    </div> : null}
    <div className="plan-format-rows">
      {onApproveFilm ? row("approve-film", "Approve the film first", false, <><input id="format-approve-film" type="checkbox" className="plan-format-check" checked={approveFilm === true} disabled={disabled} onChange={event => onApproveFilm(event.target.checked)} /><p className="text-sm text-muted">Watch the whole short in Watch, free, and approve it before any picture or draft is made.</p></>, "format-approve-film") : null}
    </div>
  </div>;
}
