"use client";

type Node = { context: AudioContext; gain: GainNode };
const nodes = new WeakMap<HTMLMediaElement, Node>();

/** Sets how loud a preview element plays. Up to 100% uses the element; above that a gain node lifts it like the export does. */
export function setPreviewVolume(el: HTMLMediaElement, volume: number) {
  const level = Math.max(0, volume);
  el.volume = Math.min(1, level);
  let node = nodes.get(el);
  if (!node && level > 1 && typeof AudioContext !== "undefined") {
    try {
      const context = new AudioContext();
      const gain = context.createGain();
      context.createMediaElementSource(el).connect(gain);
      gain.connect(context.destination);
      node = { context, gain };
      nodes.set(el, node);
    } catch { /* No Web Audio: the preview stays at 100%. */ }
  }
  if (node) {
    node.gain.gain.value = level;
    if (node.context.state === "suspended") void node.context.resume().catch(() => {});
  }
}
