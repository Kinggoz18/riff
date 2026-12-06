/**
 * Works made in Riff that Explore shows. Each catalog entry lists the works that show it off (`examples`, hero first).
 *
 * A work's poster is a 640 px WebP kept in the repository, so Explore always has a picture, offline too. Its clip, when it
 * has one, is a short muted loop on the media host; the free app and the online service load the same address, and when it
 * cannot be reached the poster stays. The prompt, model, settings and cost are the ones the work was made with.
 */

import type { ProviderKind } from "../provider/models.js";

export const WORK_MEDIA_BASE = "https://media.riffstudioai.com/explore/";

/** What a work may weigh. Clips are 720p H.264 loops; the test fails on any work outside these. */
export const WORK_BUDGET = { posterBytes: 120_000, posterWidth: 640, clipBytes: 2_000_000, clipSeconds: { min: 3, max: 6 } } as const;

/**
 * How "Try this" opens the tool: its page, and for Create the prompt with the output and the shape, size and length the work
 * used. Create checks them against the person's model, as it does any form, and nothing runs until they press Let it rip.
 */
export type WorkTry = {
  href: string;
  create?: { output: "video" | "still"; aspectRatio?: string; resolution?: string; durationSec?: number };
};

export type Work = {
  id: string;
  /** A few words under the picture. */
  title: string;
  /** The catalog entry the work was made with; it is shown only where that entry is. */
  entry: string;
  aspect: `${number}:${number}`;
  /** A path under the web app's public folder. */
  poster: string;
  /** The loop on the media host, with its size and length. A work without one is a still. */
  clip?: { file: string; bytes: number; seconds: number };
  prompt: string;
  /**
   * The model that made it, as the provider and the model id it ran. Screens name it with `modelLabel`, so a deployment that
   * hides provider names shows the model alone. A stand-in has none.
   */
  model?: { provider: ProviderKind; id: string };
  /** Shape, length, size and any look, in the order Create shows them. */
  settings: readonly string[];
  /** What the provider charged, in US dollars. */
  costUsd?: number;
  /** The day it was made, as YYYY-MM-DD. */
  made?: string;
  try: WorkTry;
  /** A stand-in until the real work is made. It has no model, cost or date, and its Model line reads "Test data". */
  test?: true;
};

const TEST = { settings: [], test: true } as const;
const art = (slot: string) => `/art/tools/${slot}.webp`;
const still = { output: "still" } as const;
const video = { output: "video" } as const;

/**
 * The stand-ins use the pictures Explore had before it showed works, with the prompts that made them. Replace each with a
 * real work: a poster under `apps/web/public/explore/`, a clip on the media host, and the job it came from in the private
 * manifest.
 */
export const WORKS: readonly Work[] = [
  { id: "test-video", title: "Paper boat in the rain", entry: "video", aspect: "16:9", poster: art("video"), prompt: "A small paper boat drifting past neon shop signs in a rainy city gutter at dusk.", try: { href: "/generate", create: video }, ...TEST },
  { id: "test-image", title: "Boat on a light table", entry: "image", aspect: "16:9", poster: art("image"), prompt: "A single keyframe photograph of that boat on a dark light table.", try: { href: "/generate?output=still", create: still }, ...TEST },
  { id: "test-avatars", title: "Red coat", entry: "avatars", aspect: "16:9", poster: art("avatars"), prompt: "Young person in a red coat, front view, locked identity, dark studio.", try: { href: "/library/avatars" }, ...TEST },
  { id: "test-editor", title: "Edit bay", entry: "editor", aspect: "16:9", poster: art("editor"), prompt: "A dark edit bay, one clip on a monitor with trim handles and a volt-green playhead.", try: { href: "/editor" }, ...TEST },
  { id: "test-recast", title: "Same pose, new person", entry: "recast", aspect: "16:9", poster: art("recast"), prompt: "A person in a red coat stands in the same pose as a swapped figure, rainy street, paper boat at their feet.", try: { href: "/recast" }, ...TEST },
  { id: "test-style", title: "Comic boat", entry: "style", aspect: "16:9", poster: art("style"), prompt: "The boat scene as bold cel-shaded comic art with thick ink outlines.", try: { href: "/generate?output=still", create: still }, ...TEST },
  { id: "test-view", title: "Three-quarter view", entry: "view", aspect: "16:9", poster: art("view"), prompt: "The same person in a red coat, three-quarter view, eye level.", try: { href: "/generate?output=still&use=edit", create: still }, ...TEST },
  { id: "test-cameras", title: "Push in on the boat", entry: "cameras", aspect: "16:9", poster: art("cameras"), prompt: "A camera on a dolly track pushing toward the paper boat.", try: { href: "/generate", create: video }, ...TEST },
  { id: "test-references", title: "Reference board", entry: "references", aspect: "16:9", poster: art("references"), prompt: "A cork board of stills: a face, a rainy street, a small product can.", try: { href: "/generate?output=still", create: still }, ...TEST },
  { id: "test-compare", title: "Two takes side by side", entry: "compare", aspect: "16:9", poster: art("compare"), prompt: "Two side-by-side dark monitors in an edit bay, each a slightly different take of the rainy-city paper boat.", try: { href: "/editor" }, ...TEST },
  { id: "test-trim", title: "Clamped film strip", entry: "trim", aspect: "16:9", poster: art("trim"), prompt: "A dark metal edit desk, a rainy-city paper-boat filmstrip pinched by two metal clamps.", try: { href: "/editor" }, ...TEST },
  { id: "test-mark-up", title: "Marked frame", entry: "mark-up", aspect: "16:9", poster: art("mark-up"), prompt: "A dark monitor with a rainy-city paper-boat frame and a hot-pink arrow over it.", try: { href: "/editor" }, ...TEST },
  { id: "test-qa", title: "A scored draft", entry: "qa", aspect: "16:9", poster: art("qa"), prompt: "A draft clip on a dark monitor with two small score badges.", try: { href: "/generate", create: video }, ...TEST },
  { id: "test-reshoot", title: "Marked for a reshoot", entry: "reshoot", aspect: "16:9", poster: art("reshoot"), prompt: "A dark timeline with one clip marked by a hot-pink in and out.", try: { href: "/generate", create: video }, ...TEST },
  { id: "test-projects", title: "Drawers of stills", entry: "projects", aspect: "16:9", poster: art("projects"), prompt: "Dark metal drawers of stills and short clips on a desk.", try: { href: "/library" }, ...TEST },
  { id: "test-auto-tags", title: "Filed stills", entry: "auto-tags", aspect: "16:9", poster: art("auto-tags"), prompt: "An open dark metal filing drawer of paper-boat stills and filmstrip pieces.", try: { href: "/library" }, ...TEST },
  { id: "test-planner", title: "Storyboard wall", entry: "planner", aspect: "16:9", poster: art("planner"), prompt: "A numbered storyboard wall of the boat journey, six stills in a grid.", try: { href: "/planner" }, ...TEST },
  { id: "test-chaining", title: "Last frame, first frame", entry: "chaining", aspect: "16:9", poster: art("chaining"), prompt: "Two adjacent frames, the last of one shot becoming the first of the next.", try: { href: "/planner" }, ...TEST },
  { id: "test-stitch", title: "Three clips, one cut", entry: "stitch", aspect: "16:9", poster: art("stitch"), prompt: "A film strip of three joined rainy-city clips on a dark table.", try: { href: "/planner" }, ...TEST },
];

export function workById(id: string): Work | null {
  return WORKS.find((work) => work.id === id) ?? null;
}

/** The clip's address on the media host, or null for a still. */
export function workClipUrl(work: Work): string | null {
  return work.clip ? `${WORK_MEDIA_BASE}${work.clip.file}` : null;
}

/** The work's shape as a number (width over height), for laying works out in level rows. */
export function workRatio(work: Work): number {
  const [w, h] = work.aspect.split(":").map(Number);
  return w && h ? w / h : 16 / 9;
}

/** "16:9" for CSS `aspect-ratio`. */
export function workCssAspect(work: Work): string {
  return work.aspect.replace(":", " / ");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-04" as "4 Dec 2026", the same on the server and in the browser. */
export function madeLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}
