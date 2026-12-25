"use client";

import { animaticSegments, animaticTotal, detectBeats, segmentAt, snapToBeats, type Shot } from "@riff/core";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { getJson } from "@/settings/api";
import { Select } from "@/ui/select";
import { HeaderActions, SummaryChip } from "../kit";
import { isPlainKey } from "../hotkeys";
import { keptSec } from "./film-time";
import { shotWords } from "./shot-words";
import dynamic from "next/dynamic";

// The 3D view loads only when a blocked shot is on screen.
const SceneCanvas = dynamic(() => import("../blocking/scene-canvas").then(module => module.SceneCanvas), { ssr: false });

/** The shot's words for its card, kept to a few lines. */
function cardWords(shot: Shot): string {
  const first = shotWords(shot);
  return first.length > 220 ? `${first.slice(0, 217).trimEnd()}...` : first;
}

/** A time as the player shows it. A film cut on the beat ends a hair before the second: 41.99 is 0:42. */
const clock = (seconds: number) => { const whole = Math.floor(seconds + 0.05); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`; };
/** What Watch can play: the still pictures in turn, each shot's own clip, or the film joined into one. */
const WATCH = [["pictures", "Pictures"], ["drafts", "Clips"], ["cut", "Full film"]] as const;
type AudioRow = { id: string; name: string };
/** The least width a shot is drawn at, in pixels: enough to press and to read its number. A film with more shots than fit scrolls. */
const SHOT_PX = 24;
/** Points of the waveform kept for each second of a sound. */
const WAVE_PER_SEC = 10;

export function WatchPlayer({ shots, draftFor, cutAsset, jumps, busy, picked, onPick, onOpenShot, onSnap, onMode, trackAssetId = null, cutToTrack = false, voices = {}, film, captions = true }: { /** The film is cut to its own track, so its planned lengths already stop on the beat (`playedLengths`). */ cutToTrack?: boolean; /** False when the film has captions off: the preview shows no caption either. */ captions?: boolean; /** The approval gate: watch the film, then approve it before pictures and drafts. */ film?: { gate: boolean; approved: boolean; onApprove: () => void }; onMode?: (mode: "pictures" | "drafts" | "cut") => void; /** The short's own music: chosen for Watch at once. */ trackAssetId?: string | null; /** Each shot's spoken line, played with its picture or draft. */ voices?: Record<string, string>; shots: Shot[]; draftFor: (shot: Shot) => string | undefined; cutAsset?: string; jumps: ReadonlySet<string>; busy: boolean; /** The selected shot, or the shots picked together: marked in the strip as they are in Script and on the Board. */ picked?: ReadonlySet<string>; /** A shot pressed in the strip is selected as well as played from; `more` adds it to the ones picked. */ onPick?: (shotId: string, more: boolean) => void; onOpenShot: (shotId: string) => void; onSnap: (durations: number[]) => void }) {
  const [mode, setMode] = useState<"pictures" | "drafts" | "cut">("pictures");
  // Drafts play as they will be cut: only the part between the shot's in and out points.
  const timed = useMemo(() => shots.map(shot => cutToTrack || (mode === "drafts" && draftFor(shot)) ? { ...shot, durationSec: keptSec(shot) } : shot), [shots, draftFor, mode, cutToTrack]);
  const segments = useMemo(() => animaticSegments(timed.map(shot => ({ id: shot.id, durationSec: shot.durationSec, hasDraft: mode === "drafts" && Boolean(draftFor(shot)), hasLayout: Boolean(shot.spec?.blocking && shot.spec.scene), hasPicture: Boolean(shot.startImageAssetId ?? shot.previewAssetId) }))), [timed, draftFor, mode]);
  const total = animaticTotal(timed);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { if (cutAsset) { setMode("cut"); onMode?.("cut"); } }, [cutAsset]);
  const [audios, setAudios] = useState<AudioRow[]>([]);
  const [audioId, setAudioId] = useState("");
  // Sound is on: Play is the person's own click, so the browser lets it play. A toggle beside Play mutes it.
  const [muted, setMuted] = useState(false);
  const [beats, setBeats] = useState<number[]>([]);
  const [wave, setWave] = useState<number[]>([]);
  const [soundState, setSoundState] = useState<"idle" | "working" | "error">("idle");
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const soundVersion = useRef(0);
  const segment = segmentAt(segments, time);
  const shot = segment ? shots[segment.index] : undefined;
  const draft = mode === "drafts" && shot ? draftFor(shot) : undefined;
  const picture = shot?.startImageAssetId ?? shot?.previewAssetId;
  const layout = mode !== "cut" && !draft && shot?.spec?.blocking && shot.spec.scene ? shot.spec.scene : null;
  const caption = captions && mode !== "cut" && shot ? (shot.spec?.sound?.dialogue ?? []).map(row => `${row.who}: ${row.line}`).join("  ") : "";
  const hasDrafts = shots.some(item => Boolean(draftFor(item)));
  const voice = shot ? voices[shot.id] : undefined;
  // What cannot be watched yet, and the one thing the next of them waits for.
  const waitsFor = { pictures: "", drafts: hasDrafts ? "" : "Make a clip to watch your clips here.", cut: cutAsset ? "" : "Join the cut to watch the full film here." };
  const waiting = waitsFor.drafts || waitsFor.cut;
  useEffect(() => { if (trackAssetId && !audioId) void chooseSound(trackAssetId); }, [trackAssetId]);

  // One time axis: a shot, a cut, the playhead and the sound are each placed by their share of the film's length.
  const at = (seconds: number) => `${total ? Math.min(1, seconds / total) * 100 : 0}%`;
  const shortest = Math.max(1, Math.min(...timed.map(item => item.durationSec)));
  // A film wider than the screen turns to the part the playhead is in, so the shot being watched is always in view.
  useEffect(() => {
    const box = stripRef.current;
    if (!box || !total || box.scrollWidth <= box.clientWidth) return;
    const x = time / total * box.scrollWidth;
    if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - SHOT_PX) box.scrollLeft = x - SHOT_PX * 2;
  }, [time, total]);

  function togglePlay() { if (!playing && time >= total) setTime(0); setPlaying(value => !value); }
  useEffect(() => {
    if (!playing || mode === "cut") return;
    const timer = setInterval(() => setTime(current => { const next = current + 0.1; if (next >= total) { setPlaying(false); return total; } return next; }), 100);
    return () => clearInterval(timer);
  }, [playing, mode, total]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!isPlainKey(event, " ") || document.querySelector("dialog[open]") || (event.target as HTMLElement | null)?.closest("input,textarea,button,[contenteditable=true],[role=combobox]")) return;
      event.preventDefault(); togglePlay();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    const video = videoRef.current;
    if (video && segment && mode !== "cut") {
      const local = Math.max(0, time - segment.startSec) + (mode === "drafts" && shot ? shot.trimInMs / 1000 : 0);
      if (Math.abs(video.currentTime - local) > 0.6) video.currentTime = local;
      if (playing) void video.play().catch(() => undefined); else video.pause();
    }
    const spoken = voiceRef.current;
    if (spoken && segment && mode !== "cut") {
      const local = Math.max(0, time - segment.startSec);
      if (Math.abs(spoken.currentTime - local) > 0.6 && local < (spoken.duration || Infinity)) spoken.currentTime = local;
      if (playing) void spoken.play().catch(() => undefined); else spoken.pause();
    }
    const audio = audioRef.current;
    if (audio && mode !== "cut") {
      if (Math.abs(audio.currentTime - time) > 0.6) audio.currentTime = time;
      if (playing) void audio.play().catch(() => undefined); else audio.pause();
    }
  }, [time, playing, segment, mode]);
  useEffect(() => {
    const controller = new AbortController();
    void getJson<{ items: AudioRow[] }>("/api/library/audio?limit=50", { signal: controller.signal }).then(result => { if (result.ok) setAudios(result.data.items ?? []); }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  async function chooseSound(id: string) {
    const version = ++soundVersion.current;
    setAudioId(id); setBeats([]); setWave([]);
    if (!id) { setSoundState("idle"); return; }
    setSoundState("working");
    try {
      const response = await fetch(`/api/media/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error("sound");
      const context = new OfflineAudioContext(1, 44100, 44100);
      const decoded = await context.decodeAudioData(await response.arrayBuffer());
      if (version !== soundVersion.current) return;
      const samples = decoded.getChannelData(0);
      setBeats(detectBeats(samples, decoded.sampleRate).filter(beat => beat <= total + 0.5));
      const stride = Math.max(1, Math.floor(decoded.sampleRate / WAVE_PER_SEC));
      setWave(Array.from({ length: Math.ceil(samples.length / stride) }, (_, index) => { let peak = 0; for (let offset = index * stride; offset < Math.min(samples.length, (index + 1) * stride); offset++) peak = Math.max(peak, Math.abs(samples[offset]!)); return peak; }));
      setSoundState("idle");
    } catch { if (version === soundVersion.current) setSoundState("error"); }
  }
  // Only the part of the sound the film plays, on the film's own time: a longer track runs on past the last shot unseen.
  const waveSlots = Math.max(1, Math.ceil(total * WAVE_PER_SEC));
  const wavePath = wave.slice(0, waveSlots).map((peak, index) => `M${index + 0.5},${16 - peak * 15}v${Math.max(1, peak * 30)}`).join(" ");
  return <section className="plan-watch" aria-label="Watch" data-watch="">
    <div className="plan-watch-modes"><p className="text-sm text-muted" id="watch-what">Watch</p><div role="tablist" aria-labelledby="watch-what" className="kit-view-switch">{WATCH.map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={mode === value} disabled={Boolean(waitsFor[value])} title={waitsFor[value] || undefined} onClick={() => { setPlaying(false); setMode(value); onMode?.(value); }}>{label}</button>)}</div>{waiting ? <p className="text-sm text-muted" data-watch-waits="">{waiting}</p> : null}</div>
    <HeaderActions>
      {audios.length ? <SummaryChip label="Watch sound" summary="Sound" align="end"><label className="label" htmlFor="watch-sound">Beats from a sound</label><Select id="watch-sound" value={audioId} options={[{ value: "", label: "None" }, ...audios.map(audio => ({ value: audio.id, label: audio.name }))]} onChange={id => void chooseSound(id)} /><label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={muted} onChange={event => setMuted(event.target.checked)} />Mute preview</label>{soundState === "working" ? <p role="status">Reading sound…</p> : soundState === "error" ? <p role="alert">That sound could not be read. Choose it again.</p> : null}</SummaryChip> : null}
    </HeaderActions>
    <div className="plan-watch-media">{mode === "cut" && cutAsset ? <video key={cutAsset} src={`/api/media/${cutAsset}`} poster={`/api/media/${cutAsset}?poster=1`} controls muted={muted} playsInline preload="metadata" aria-label="Joined cut" /> : draft ? <video key={draft} ref={videoRef} src={`/api/media/${draft}`} poster={`/api/media/${draft}?poster=1`} muted={muted} playsInline preload="auto" aria-label={`Shot ${(segment?.index ?? 0) + 1} draft`} /> : layout ? <div className="plan-watch-layout" data-watch-layout=""><SceneCanvas scene={layout} t={Math.min(layout.durationSec, Math.max(0, time - (segment?.startSec ?? 0)))} view="camera" label={`Shot ${(segment?.index ?? 0) + 1} layout`} /></div> : picture ? <img src={`/api/media/${picture}`} alt={`Shot ${(segment?.index ?? 0) + 1} picture`} /> : shot ? <div className="plan-watch-card" data-watch-card=""><p className="label text-xs text-muted">Shot {String((segment?.index ?? 0) + 1).padStart(2, "0")}</p><p>{cardWords(shot)}</p></div> : <p className="text-muted">Plan or add shots to watch them.</p>}{caption ? <p className="plan-watch-caption" data-watch-caption="">{caption}</p> : null}</div>
    {film?.gate && mode !== "cut" && shots.length ? <div className="flex flex-wrap items-center gap-3" data-film-approval="">{film.approved ? <p className="text-sm" role="status">Film approved. Pictures and drafts can be made.</p> : <><p className="text-sm text-muted">Watch it through. Nothing is spent until you approve the film.</p><button type="button" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={busy} onClick={film.onApprove}>Approve the film</button></>}</div> : null}
    {mode !== "cut" && shots.length ? <>
      <div className="plan-watch-play"><button type="button" className="kit-icon" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} aria-pressed={playing} onClick={togglePlay}><span aria-hidden="true">{playing ? "Ⅱ" : "▷"}</span></button><p className="font-mono" data-watch-time="">Shot {String((segment?.index ?? 0) + 1).padStart(2, "0")} · {clock(time)} / {clock(total)}</p><button type="button" className="kit-icon" aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"} aria-pressed={muted} data-watch-mute="" onClick={() => setMuted(value => !value)}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />{muted ? <path d="M17 9l5 6M22 9l-5 6" /> : <><path d="M16.5 8.5a5 5 0 0 1 0 7" /><path d="M19 6a8.5 8.5 0 0 1 0 12" /></>}</svg></button></div>
      <div ref={stripRef} className="plan-watch-strip"><div className="plan-watch-track" style={{ minWidth: Math.ceil(total / shortest * SHOT_PX) }}><ol className="plan-watch-shots" aria-label="Shot strip">{shots.map((item, index) => { const thumbnail = mode === "drafts" ? draftFor(item) ?? item.startImageAssetId ?? item.previewAssetId : item.startImageAssetId ?? item.previewAssetId; return <li key={item.id} style={{ width: at(timed[index]?.durationSec ?? item.durationSec) }}><button type="button" aria-label={`Play shot ${index + 1}`} aria-pressed={picked ? picked.has(item.id) : shot?.id === item.id} onClick={event => { setTime(segments[index]?.startSec ?? 0); onPick?.(item.id, event.shiftKey || event.metaKey || event.ctrlKey); }}>{thumbnail ? <img src={`/api/media/${thumbnail}?poster=1`} alt="" /> : null}<span className="font-mono">{String(index + 1).padStart(2, "0")}</span></button></li>; })}</ol>
        <div className="plan-watch-playhead" style={{ left: at(time) }} aria-hidden="true" />
        <input type="range" aria-label="Playhead" min={0} max={total} step={0.1} value={time} style={{ "--played": total ? Math.min(1, time / total) : 0 } as CSSProperties} onChange={event => setTime(Number(event.target.value))} />
        <ol className="plan-watch-joins" aria-label="Shot boundaries">{segments.slice(0, -1).map(item => { const next = shots[item.index + 1]!; const jumped = jumps.has(next.id); return <li key={next.id} style={{ left: at(item.endSec) }}><button type="button" className="kit-icon" data-jump={jumped || undefined} aria-label={`${jumped ? "Join jumps" : next.cut === "continue" ? "Continues" : "Cut"} into shot ${next.index + 1} at ${clock(item.endSec)}`} title={`${jumped ? "Join jumps" : next.cut === "continue" ? "Continues" : "Cut"} into shot ${next.index + 1} at ${clock(item.endSec)}`} onClick={() => onOpenShot(next.id)}><span aria-hidden="true">●</span></button></li>; })}</ol>
        {wave.length ? <div className="plan-watch-wave"><svg viewBox={`0 0 ${waveSlots} 32`} preserveAspectRatio="none" role="img" aria-label="Sound waveform"><path d={wavePath} stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>{beats.filter(beat => beat <= total).map(beat => <i key={beat} style={{ left: at(beat) }} />)}</div> : null}
      </div></div>
      {beats.length > 1 ? <div className="flex items-center justify-end gap-4"><span className="font-mono text-muted" data-beat-count="">{beats.length} beats found.</span><button type="button" className="btn-quiet min-h-11" aria-label="Snap shots to beats" disabled={busy || shots.length < 2} onClick={() => onSnap(snapToBeats(shots.map(item => item.durationSec), beats).map(duration => Math.max(1, Math.round(duration))))}>Snap to beats</button></div> : null}
    </> : null}
    {audioId ? <audio ref={audioRef} src={`/api/media/${audioId}`} muted={muted} preload="metadata" /> : null}
    {voice && mode !== "cut" ? <audio key={voice} ref={voiceRef} src={`/api/media/${voice}`} muted={muted} preload="auto" data-watch-voice={shot?.id} /> : null}
  </section>;
}
