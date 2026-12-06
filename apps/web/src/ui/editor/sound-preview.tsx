"use client";

import { outputMs, type MusicClip } from "@riff/core";
import { useEffect, useRef } from "react";
import { setPreviewVolume } from "./preview-gain";

const DRIFT_S = 0.3;

function SoundClip({ clip, playheadMs, playing }: { clip: MusicClip; playheadMs: number; playing: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const length = outputMs(clip.trimInMs, clip.trimOutMs, clip.sourceDurationMs);
  const inside = playheadMs >= clip.startMs && playheadMs < clip.startMs + length;
  useEffect(() => { if (ref.current) setPreviewVolume(ref.current, clip.volume); }, [clip.volume]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (!playing || !inside) { el.pause(); return; }
    const want = (clip.trimInMs + (playheadMs - clip.startMs)) / 1000;
    if (Math.abs(el.currentTime - want) > DRIFT_S) el.currentTime = want;
    if (el.paused) void el.play().catch(() => {});
  }, [playing, inside, playheadMs, clip.startMs, clip.trimInMs]);
  return <audio ref={ref} src={`/api/media/${clip.assetId}`} preload="auto" data-sound-preview={clip.id} />;
}

/** Plays the sound track under the preview so its volume can be heard. Overlay sound stays in the export. */
export function SoundPreview({ music, playheadMs, playing }: { music: MusicClip[]; playheadMs: number; playing: boolean }) {
  return <>{music.map(clip => <SoundClip key={clip.id} clip={clip} playheadMs={playheadMs} playing={playing} />)}</>;
}
