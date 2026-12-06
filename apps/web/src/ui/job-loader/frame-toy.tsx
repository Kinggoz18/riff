"use client";

import { useEffect, useRef } from "react";

/**
 * Soft film frames that drop in, one each time the job moves on, and pile up. Flick them with a pointer or a finger; on a phone
 * that already lets the page read its tilt, they fall the way it leans (this never asks for that permission). Left alone, the
 * frames start to hop gently on their own; a touch hands them back. A tiny Verlet solver, no library: at most 24 frames, at most
 * 60 updates a second, and nothing runs while the tab is hidden, the toy is off screen, or the pile has come to rest.
 */
const MAX = 24;
const R = 13;
const GRAVITY = 0.32;
const FRAME_MS = 1000 / 61;
/** How long nobody touches the toy before its frames start moving on their own. */
export const IDLE_AFTER_MS = 3000;
/** While left alone, one frame hops this often: a small lift, never a throw. */
const IDLE_HOP_MS = 1100;

type Body = { x: number; y: number; px: number; py: number; a: number; colour: string };

function tokens(node: Element): string[] {
  const css = getComputedStyle(node);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return [read("--hot", "#FF3FA4"), read("--amber", "#FFB020"), read("--steel", "#5B7C99"), read("--peach", "#F59A4A")];
}

export default function FrameToy({ drops }: { drops: number }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const world = useRef<{ drop: () => void } | null>(null);
  const dropped = useRef(0);

  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const colours = tokens(node);
    const hole = getComputedStyle(node).getPropertyValue("--surface").trim() || "rgba(0,0,0,0.35)";
    const bodies: Body[] = [];
    let w = 0, h = 0, raf = 0, last = 0, still = 0, visible = true, shown = !document.hidden;
    let gx = 0, gy = GRAVITY;
    let held: { body: Body; x: number; y: number } | null = null;
    let touched = performance.now();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

    const size = () => {
      const box = node.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = box.width; h = box.height;
      node.width = Math.round(w * dpr); node.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const step = () => {
      const before = bodies.map(b => [b.x, b.y] as const);
      for (const b of bodies) {
        if (held?.body === b) { b.px = b.x; b.py = b.y; b.x = held.x; b.y = held.y; continue; }
        const vx = (b.x - b.px) * 0.99, vy = (b.y - b.py) * 0.99;
        b.px = b.x; b.py = b.y;
        b.x += vx + gx; b.y += vy + gy;
        b.a += vx * 0.03;
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < bodies.length; i++) {
          const a = bodies[i]!;
          for (let j = i + 1; j < bodies.length; j++) {
            const b = bodies[j]!;
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01;
            if (d >= R * 2) continue;
            const push = (R * 2 - d) / d / 2;
            a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
          }
          const vx = a.x - a.px, vy = a.y - a.py;
          if (a.x < R) { a.x = R; a.px = a.x + vx * 0.4; }
          if (a.x > w - R) { a.x = w - R; a.px = a.x + vx * 0.4; }
          if (a.y < R) { a.y = R; a.py = a.y + vy * 0.4; }
          if (a.y > h - R) { a.y = h - R; a.py = a.y + vy * 0.4; a.px = a.x - vx * 0.8; }
        }
      }
      // How far anything really moved this step, after the floor and walls: a frame lying on the floor has not moved, so the
      // pile counts as at rest and the loop sleeps.
      return bodies.reduce((most, b, i) => Math.max(most, Math.abs(b.x - before[i]![0]) + Math.abs(b.y - before[i]![1])), 0);
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const b of bodies) {
        ctx.save();
        ctx.translate(b.x, b.y); ctx.rotate(b.a);
        ctx.fillStyle = b.colour;
        ctx.beginPath(); ctx.roundRect(-R, -R * 0.78, R * 2, R * 1.56, 5); ctx.fill();
        ctx.fillStyle = hole;
        for (let k = -1; k <= 1; k++) { ctx.fillRect(k * 7 - 1.5, -R * 0.62, 3, 2.5); ctx.fillRect(k * 7 - 1.5, R * 0.62 - 2.5, 3, 2.5); }
        ctx.restore();
      }
    };

    const tick = (now: number) => {
      raf = 0;
      if (!visible || !shown) return;
      if (now - last >= FRAME_MS) {
        last = now;
        const moving = step();
        draw();
        still = moving < 0.04 && !held ? still + 1 : 0;
        // A pile at rest needs no frames until something moves it again.
        if (still > 30) return;
      }
      raf = requestAnimationFrame(tick);
    };
    const wake = () => { still = 0; if (!raf && visible && shown) raf = requestAnimationFrame(tick); };

    const drop = () => {
      if (bodies.length >= MAX) return;
      const x = R + Math.random() * Math.max(1, (w || 200) - R * 2);
      bodies.push({ x, y: -R, px: x + (Math.random() - 0.5) * 2, py: -R - 1, a: (Math.random() - 0.5) * 0.6, colour: colours[bodies.length % colours.length]! });
      wake();
    };
    world.current = { drop };

    // Left alone for a while, a resting frame hops a little; nothing moves on its own for people who ask for less motion.
    const hop = () => {
      if (!visible || !shown || held || calm.matches || !bodies.length || performance.now() - touched < IDLE_AFTER_MS) return;
      const resting = bodies.filter(b => Math.abs(b.y - b.py) < 0.5);
      const b = (resting.length ? resting : bodies)[Math.floor(Math.random() * (resting.length || bodies.length))]!;
      b.py = b.y + 2.2 + Math.random() * 1.2;
      b.px = b.x + (Math.random() - 0.5) * 1.6;
      wake();
    };
    let idle: ReturnType<typeof setInterval> | undefined = setInterval(hop, IDLE_HOP_MS);

    const at = (event: PointerEvent) => { const box = node.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
    const down = (event: PointerEvent) => {
      touched = performance.now();
      const p = at(event);
      const body = bodies.reduce<Body | null>((best, b) => Math.hypot(b.x - p.x, b.y - p.y) < R * 1.6 && (!best || b.y < best.y) ? b : best, null);
      if (!body) return;
      node.setPointerCapture(event.pointerId);
      held = { body, ...p };
      wake();
    };
    const move = (event: PointerEvent) => { if (held) { touched = performance.now(); Object.assign(held, at(event)); } };
    // Letting go keeps the last movement, so a quick drag throws the frame. The idle wait starts again from here.
    const up = () => { if (held) touched = performance.now(); held = null; wake(); };
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);

    const seen = new IntersectionObserver(entries => { visible = entries.some(entry => entry.isIntersecting); if (visible) wake(); });
    seen.observe(node);
    const onShown = () => {
      shown = !document.hidden;
      clearInterval(idle); idle = undefined;
      if (shown) { idle = setInterval(hop, IDLE_HOP_MS); wake(); }
    };
    document.addEventListener("visibilitychange", onShown);
    const resized = new ResizeObserver(() => { size(); wake(); });
    resized.observe(node);
    size();

    // Tilt only where reading it needs no permission prompt; Riff never asks for it for this.
    const asks = typeof (globalThis as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent?.requestPermission === "function";
    const tilt = (event: DeviceOrientationEvent) => {
      if (event.gamma === null || event.beta === null) return;
      gx = Math.sin((event.gamma * Math.PI) / 180) * GRAVITY;
      gy = Math.max(0.05, Math.sin((Math.min(90, Math.max(0, event.beta)) * Math.PI) / 180)) * GRAVITY;
      wake();
    };
    if (!asks) window.addEventListener("deviceorientation", tilt);

    return () => {
      cancelAnimationFrame(raf); clearInterval(idle);
      seen.disconnect(); resized.disconnect();
      document.removeEventListener("visibilitychange", onShown);
      window.removeEventListener("deviceorientation", tilt);
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
      world.current = null;
      dropped.current = 0;
    };
  }, []);

  // One frame for each step the job has taken.
  useEffect(() => {
    const target = Math.min(MAX, drops);
    while (world.current && dropped.current < target) { world.current.drop(); dropped.current++; }
  }, [drops]);

  return <canvas ref={canvas} className="job-toy-canvas" aria-hidden="true" />;
}
