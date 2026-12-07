"use client";

import { workClipUrl, type Work } from "@riff/core";
import { deployment } from "@/brand";
import { useEffect, useRef, useState, type MouseEvent } from "react";

/** One clip plays at a time across the page: starting one stops the last. */
let playing: HTMLVideoElement | null = null;

const stillPlease = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function play(video: HTMLVideoElement | null) {
  if (!video || video === playing || stillPlease()) return;
  playing?.pause();
  playing = video;
  void video.play().catch(() => undefined);
}

function stop(video: HTMLVideoElement | null, rewind: boolean) {
  if (!video) return;
  video.pause();
  if (rewind) video.currentTime = 0;
  if (playing === video) playing = null;
}

/** Hover anywhere on a card plays its clip with a mouse; leaving stops it and goes back to the poster. */
export const hoverPlay = {
  onMouseEnter: (event: MouseEvent<HTMLElement>) => play(event.currentTarget.querySelector("video")),
  onMouseLeave: (event: MouseEvent<HTMLElement>) => stop(event.currentTarget.querySelector("video"), true),
};

/**
 * A work's picture: its poster, and its clip as a muted loop when it has one. The clip loads only when it plays. It plays on
 * hover with a mouse, or while mostly on screen on a touch screen (`inView` makes that the rule on any screen). With reduced
 * motion it never plays, and when the media host cannot be reached the poster stays.
 */
export function WorkMedia({ work, inView = false }: { work: Work; inView?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const clip = failed ? null : workClipUrl(work, deployment.workMedia);
  useEffect(() => {
    const video = ref.current;
    if (!video || !(inView || window.matchMedia("(hover: none)").matches)) return;
    const seen = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) play(video); else stop(video, false); }, { threshold: 0.6 });
    seen.observe(video);
    return () => { seen.disconnect(); stop(video, false); };
  }, [inView, clip]);
  if (!clip) return <img className="explore-media" src={work.poster} alt="" loading="lazy" decoding="async" />;
  return <video ref={ref} className="explore-media" src={clip} poster={work.poster} muted loop playsInline preload="none" aria-hidden="true" onError={() => setFailed(true)} />;
}
