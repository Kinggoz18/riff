"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/**
 * Sound for a screen's video players, shared by every player on it. A screen that provides it starts every player muted and
 * keeps it so: only the person's own press of Mute or move of Volume changes it, never a new clip loading, a switch of take or
 * a replay. `storageKey` remembers the person's choice for that screen.
 */
export type MediaSound = { muted: boolean; volume: number; setMuted: (muted: boolean) => void; setVolume: (volume: number) => void };

export const MediaSoundContext = createContext<MediaSound | null>(null);

export function useMediaSound(): MediaSound | null {
  return useContext(MediaSoundContext);
}

type Stored = { muted: boolean; volume: number };

function readStored(key: string): Stored | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? "null") as Partial<Stored> | null;
    if (!raw || typeof raw.muted !== "boolean") return null;
    return { muted: raw.muted, volume: typeof raw.volume === "number" && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 1 };
  } catch { return null; }
}

/** The sound state for one screen: muted at first, then whatever the person last chose there. */
export function useScreenSound(storageKey: string): MediaSound {
  const [state, setState] = useState<Stored>({ muted: true, volume: 1 });
  useEffect(() => { const stored = readStored(storageKey); if (stored) setState(stored); }, [storageKey]);
  const save = useCallback((next: Stored) => {
    setState(next);
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Not remembered; still applied. */ }
  }, [storageKey]);
  return {
    muted: state.muted,
    volume: state.volume,
    setMuted: muted => save({ muted, volume: !muted && state.volume === 0 ? 1 : state.volume }),
    // Moving Volume is a choice to hear it: above zero it unmutes, at zero it mutes.
    setVolume: volume => save({ muted: volume === 0, volume }),
  };
}

/**
 * Holds a video element to the screen's sound. `audible` false keeps it silent whatever the sound is (the second of two
 * players shown side by side, so one soundtrack plays). Applied again whenever the element's clip changes.
 */
export function useHeldSound(video: RefObject<HTMLVideoElement | null>, sound: MediaSound | null, audible = true, src?: string | null) {
  useEffect(() => {
    const el = video.current;
    if (!el || !sound) return;
    el.muted = !audible || sound.muted;
    el.volume = sound.volume;
  }, [video, sound, sound?.muted, sound?.volume, audible, src]);
}

/** Where a video is, read from its own events: playing, the time and the length. */
export function useVideoState(video: RefObject<HTMLVideoElement | null>, src?: string | null) {
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const time = () => { setNow(el.currentTime); if (Number.isFinite(el.duration)) setDuration(el.duration); };
    const play = () => setPlaying(true);
    const pause = () => setPlaying(false);
    time();
    setPlaying(!el.paused);
    el.addEventListener("timeupdate", time); el.addEventListener("loadedmetadata", time); el.addEventListener("durationchange", time); el.addEventListener("seeked", time);
    el.addEventListener("play", play); el.addEventListener("pause", pause); el.addEventListener("ended", pause);
    return () => {
      el.removeEventListener("timeupdate", time); el.removeEventListener("loadedmetadata", time); el.removeEventListener("durationchange", time); el.removeEventListener("seeked", time);
      el.removeEventListener("play", play); el.removeEventListener("pause", pause); el.removeEventListener("ended", pause);
    };
  }, [video, src]);
  return { playing, now, duration };
}

type WebkitVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitSupportsFullscreen?: boolean };

/** Whether this browser can show `target` (or, on a phone that only does it for a video, `video`) full screen. */
function canFullscreen(target: HTMLElement | null, video: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (target && document.fullscreenEnabled && typeof target.requestFullscreen === "function") return true;
  return Boolean(video && typeof (video as WebkitVideo).webkitEnterFullscreen === "function");
}

function enterFullscreen(target: HTMLElement | null, video: HTMLVideoElement | null) {
  if (document.fullscreenElement) { void document.exitFullscreen().catch(() => undefined); return; }
  if (target && document.fullscreenEnabled && typeof target.requestFullscreen === "function") { void target.requestFullscreen().catch(() => undefined); return; }
  (video as WebkitVideo | null)?.webkitEnterFullscreen?.();
}

export const playerTime = (sec: number) => {
  const whole = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
};

function SpeakerIcon({ muted }: { muted: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor" stroke="none" />
    {muted ? <path d="M13 7.5l5 5M18 7.5l-5 5" /> : <><path d="M13 7.5a3.5 3.5 0 0 1 0 5" /><path d="M15.5 5a7 7 0 0 1 0 10" /></>}
  </svg>;
}

function FullscreenIcon() {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5" />
  </svg>;
}

/**
 * The playback row under a picture: play and pause, the time, a scrub bar, mute, volume and full screen where the
 * browser allows it. It sits below the picture, never over it, and every control is at least 44 pixels tall on a phone.
 */
export function PlayerControls({ label, playing, onPlaying, now, duration, onSeek, sound, fullscreen, disabled, extra, qualified = false }: {
  /** Names what these controls play, for screen readers: "Source and draft", "Reference video". */
  label: string;
  playing: boolean;
  onPlaying: (on: boolean) => void;
  now: number;
  duration: number;
  onSeek: (sec: number) => void;
  sound: MediaSound | null;
  /** The element shown full screen, and the video a phone shows full screen when it can only do that. */
  fullscreen?: { target: () => HTMLElement | null; video: () => HTMLVideoElement | null };
  disabled?: boolean;
  extra?: ReactNode;
  /** The buttons name what they play ("Play reference video"), for a player shown beside the screen's main one. */
  qualified?: boolean;
}) {
  const named = (action: string) => (qualified ? `${action} ${label.toLowerCase()}` : action);
  const [full, setFull] = useState(false);
  const probe = useRef(fullscreen);
  probe.current = fullscreen;
  useEffect(() => { setFull(canFullscreen(probe.current?.target() ?? null, probe.current?.video() ?? null)); }, [duration]);
  const length = Number.isFinite(duration) && duration > 0 ? duration : 0;
  return <div className="player-controls" role="group" aria-label={`${label} controls`} data-player-controls="">
    <button type="button" className="kit-icon" aria-label={named(playing ? "Pause" : "Play")} title={playing ? "Pause" : "Play"} aria-keyshortcuts={qualified ? undefined : "Space"} disabled={disabled} onClick={() => onPlaying(!playing)}>
      <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
    </button>
    <p className="player-time font-mono text-xs text-muted" data-player-time="">{playerTime(Math.min(now, length || now))} / {playerTime(length)}</p>
    <input className="player-scrub" type="range" aria-label={`Seek ${label.toLowerCase()}`} min={0} max={length || 0} step={0.05} value={Math.min(now, length)} disabled={disabled || !length} onChange={event => onSeek(Number(event.target.value))} />
    {sound ? <>
      <button type="button" className="kit-icon" aria-label={named(sound.muted ? "Unmute" : "Mute")} title={sound.muted ? "Unmute" : "Mute"} data-player-mute={sound.muted ? "muted" : "on"} onClick={() => sound.setMuted(!sound.muted)}>
        <SpeakerIcon muted={sound.muted} />
      </button>
      <input className="player-volume" type="range" aria-label={named("Volume")} min={0} max={1} step={0.05} value={sound.muted ? 0 : sound.volume} onChange={event => sound.setVolume(Number(event.target.value))} />
    </> : null}
    {extra}
    {fullscreen && full ? <button type="button" className="kit-icon" aria-label={named("Full screen")} title="Full screen" onClick={() => enterFullscreen(fullscreen.target(), fullscreen.video())}>
      <FullscreenIcon />
    </button> : null}
  </div>;
}

/**
 * One video with the playback row under it, held to the screen's sound. Used where a screen provides `MediaSoundContext`.
 */
export function ControlledVideo({ src, label, className, poster, preload = "metadata", autoPlay = false, videoRef, onLoadedMetadata }: { src: string; label: string; className?: string; poster?: string; preload?: "none" | "metadata" | "auto"; autoPlay?: boolean; videoRef?: RefObject<HTMLVideoElement | null>; onLoadedMetadata?: () => void }) {
  const own = useRef<HTMLVideoElement>(null);
  const video = videoRef ?? own;
  const box = useRef<HTMLDivElement>(null);
  const sound = useMediaSound();
  useHeldSound(video, sound, true, src);
  const state = useVideoState(video, src);
  return <div ref={box} className="player-box" data-player="">
    <video ref={video} aria-label={label} src={src} poster={poster} className={className} playsInline muted preload={preload} autoPlay={autoPlay} onLoadedMetadata={onLoadedMetadata} />
    <PlayerControls qualified label={label} playing={state.playing} now={state.now} duration={state.duration} sound={sound}
      onPlaying={on => { const el = video.current; if (!el) return; if (on) void el.play().catch(() => undefined); else el.pause(); }}
      onSeek={sec => { if (video.current) video.current.currentTime = sec; }}
      fullscreen={{ target: () => box.current, video: () => video.current }} />
  </div>;
}
