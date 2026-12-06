import { clipFor } from "./clips.js";
import { assetShapeWord, findAsset, libraryFor } from "./library.js";
import { resolveMoments } from "./moments.js";
import type { SceneSpec, SceneSubject } from "./spec.js";


/** The plain colour word for a #rrggbb colour, so the words can say "the red capsule". */
export function colourName(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return "grey";
  const rgb = [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
  // Greys first: by distance alone a dark grey lands on brown and a dark blue on black, and two stand-ins share a word.
  const hi = Math.max(...rgb), lo = Math.min(...rgb);
  if (hi - lo < 28) return hi < 45 ? "black" : hi > 215 ? "white" : "grey";
  if (hi < 35) return "black";
  // A colour is named by its hue; a dark orange is brown.
  const [r, g, b] = rgb as [number, number, number];
  const d = hi - lo;
  let hue = hi === r ? ((g - b) / d) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return hi < 130 ? "brown" : "red";
  if (hue < 40) return hi < 170 ? "brown" : "orange";
  if (hue < 70) return hi < 130 ? "brown" : "yellow";
  if (hue < 160) return "green";
  if (hue < 200) return "teal";
  if (hue < 255) return "blue";
  if (hue < 290) return "purple";
  return "pink";
}

/**
 * Which shape stands for whom, in words the video model can follow ("the red capsule is Alex").
 * Colour-coded stand-ins are what make a layout clip readable, so this line always goes with the clip.
 * The scene's own notes follow, when there are any.
 */
const secs = (n: number) => `${Math.round(n * 10) / 10}`;

/**
 * A timeline that spans the whole clip and reaches its last frame, in plain words: the shots between cuts, and which way each stand-in travels.
 * Models follow a stated timeline better than one that trails off, and it costs nothing.
 */
export function describeTimeline(input: Pick<SceneSpec, "durationSec" | "cuts" | "subjects" | "library" | "moments" | "moves">, opts: { beats?: boolean } = {}): string {
  const library = libraryFor(input.library);
  // Written from the scene as it will play: the solver retimes a fall to follow its blow, so the planner's own marks said
  // "falls at 1.8 s" while the contact line (and the clip) had him down at 1.4.
  const scene = "camera" in input && input.moments?.length ? resolveMoments(input as SceneSpec, library) : input;
  const edges = [0, ...scene.cuts, scene.durationSec];
  const shots = edges.slice(0, -1).map((start, i) => `${secs(start)}–${secs(edges[i + 1]!)} s${scene.cuts.length ? `, shot ${i + 1}` : ", one continuous take"}`);
  const moves: string[] = [];
  for (const s of scene.subjects) {
    const first = s.keys[0]!.pos;
    const last = s.keys[s.keys.length - 1]!.pos;
    const dx = last[0] - first[0];
    const dz = last[2] - first[2];
    const way = Math.abs(dx) >= 0.5 && Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? "from left to right" : "from right to left") : Math.abs(dz) >= 0.5 ? (dz > 0 ? "toward the camera" : "away from the camera") : null;
    const rig = s.asset ? findAsset(s.asset)?.rig : undefined;
    const dist = s.keys.slice(1).reduce((n, k, i) => n + Math.hypot(k.pos[0] - s.keys[i]!.pos[0], k.pos[2] - s.keys[i]!.pos[2]), 0);
    const span = s.keys[s.keys.length - 1]!.t - s.keys[0]!.t;
    // Its top pace, not the average over the clip: runners who then stand and hug averaged out to "walks".
    const top = s.keys.slice(1).reduce((m, k, i) => { const dt = k.t - s.keys[i]!.t; return dt > 0.05 ? Math.max(m, Math.hypot(k.pos[0] - s.keys[i]!.pos[0], k.pos[2] - s.keys[i]!.pos[2]) / dt) : m; }, 0);
    const verb = rig && span > 0 ? (Math.max(top, dist / span) > 2.2 ? "runs" : "walks") : "moves";
    const actions = rig ? actionWords(s, rig, library) : [];
    if (way) moves.push(`${s.label} ${verb} ${way}${actions.length ? `, then ${actions.join(", then ")}` : ""}`);
    else if (actions.length) moves.push(`${s.label} ${actions.join(", then ")}`);
  }
  const beats = opts.beats === false ? [] : momentWords(scene, library);
  return `Timeline: ${shots.join("; ")}.${moves.length ? ` ${moves.join(". ")}.` : ""}${beats.length ? ` ${beats.join(". ")}.` : ""}`;
}

const REACT_WORDS: Record<string, string> = { flinch: "flinches", stagger: "staggers back", knockback: "is knocked back", fall: "goes down", block: "blocks it", dodge: "dodges it", brace: "braces", none: "" };

/**
 * Only the contacts, at their exact times: how many blows, when they land, who goes down. Short, and kept when the prompt is
 * tight, because without it a model asked for a fight adds blows the layout does not have.
 */
export function describeBeats(scene: Pick<SceneSpec, "subjects" | "moments" | "moves" | "library">): string {
  const beats = momentWords(scene, libraryFor(scene.library));
  if (!beats.length) return "";
  const n = beats.length;
  return `Contact: ${beats.join(". ")}. ${n === 1 ? "That is the only contact; add no others." : `Those ${n} are the only contacts; add no others.`}`;
}

/** The contacts, in plain words at their exact times ("At 1.9 s Red punches Blue, who is knocked back"), at most six. */
function momentWords(scene: Pick<SceneSpec, "subjects" | "moments" | "moves">, library: ReturnType<typeof libraryFor>): string[] {
  const name = (id: string) => scene.subjects.find((s) => s.id === id)?.label ?? id;
  return (scene.moments ?? []).slice(0, 6).map((m) => {
    const own = scene.moves?.find((x) => x.name === m.move);
    const verb = own?.verb ?? (m.move ? clipFor("person", m.move, library)?.verb : undefined);
    const prop = m.prop ? name(m.prop) : "it";
    const did = m.kind === "strike" ? `${verb ?? (m.limb?.startsWith("foot") ? "kicks" : "hits")} ${name(m.to)}`
      : m.kind === "push" ? `shoves ${name(m.to)}` : m.kind === "grab" ? `grabs ${name(m.to)}` : m.kind === "collide" ? `crashes into ${name(m.to)}`
      : m.kind === "pass" ? `passes the ${prop} to ${name(m.to)}` : m.kind === "embrace" ? `and ${name(m.to)} meet and hug` : m.kind === "clash" ? `and ${name(m.to)} clash the backs of their hands` : `throws the ${prop} at ${name(m.to)}`;
    const at = m.kind === "throw" && m.until !== undefined ? m.until : m.t;
    const react = m.react ?? (m.kind === "grab" || m.kind === "pass" || m.kind === "embrace" || m.kind === "clash" ? "none" : (m.force ?? 0.6) < 0.35 ? "flinch" : (m.force ?? 0.6) < 0.75 ? "stagger" : "knockback");
    // A stagger the scene follows with a fall within two seconds is one movement (moments.ts), so the words say both.
    const target = scene.subjects.find((s) => s.id === m.to);
    const down = react !== "fall" && (target?.clips ?? []).some((c) => (c.clip === "fall" || c.clip === "collapse") && c.t > m.t - 0.05 && c.t <= m.t + 2);
    const words = `${REACT_WORDS[react] ?? ""}${down && REACT_WORDS[react] ? " and goes down" : ""}`;
    return `At ${secs(m.t)} s ${name(m.from)} ${did}${words ? `, who ${words}${at !== m.t ? ` at ${secs(at)} s` : ""}` : ""}`;
  });
}

/** Clip verbs with their start times ("waves at 2 s"), at most four, so the words stay short. */
function actionWords(s: SceneSubject, rig: NonNullable<ReturnType<typeof findAsset>>["rig"] & string, library: ReturnType<typeof libraryFor>): string[] {
  return (s.clips ?? []).map((c) => clipFor(rig, c.clip, library)).map((def, i) => def && !def.locomotion && def.name !== "idle" ? `${def.verb} at ${secs(s.clips![i]!.t)} s` : "").filter(Boolean).slice(0, 4);
}

/** A figure that starts inside another subject's box (a driver in a car). */
function within(figure: SceneSubject, box: SceneSubject): boolean {
  const p = figure.keys[0]!.pos;
  const c = box.keys[0]!.pos;
  const yaw = (box.keys[0]!.yaw * Math.PI) / 180;
  const dx = p[0] - c[0], dz = p[2] - c[2];
  const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  return Math.abs(lx) < box.size[0] / 2 && Math.abs(lz) < box.size[2] / 2;
}

function who(s: SceneSubject, all: readonly SceneSubject[]): string {
  const word = assetShapeWord(s.asset ? findAsset(s.asset) : undefined, s.shape);
  const colour = colourName(s.color);
  const held = s.hold ? `, held by ${all.find((x) => x.id === s.hold!.subject)?.label ?? "someone"}` : "";
  if (s.group) return `the ${colour} ${word === "figure" ? "figures" : `${word}s`} are ${s.group.count} × ${s.label}`;
  const inside = all.some((x) => x !== s && x.asset && findAsset(x.asset)?.rig && within(x, s));
  const see = s.asset && findAsset(s.asset)?.kind === "vehicle" && inside ? " (drawn see-through only so the person inside shows; it is a normal solid vehicle)" : "";
  return `the ${colour} ${word} is ${s.label}${held}${see}`;
}

export function describeStandIns(scene: Pick<SceneSpec, "subjects" | "notes">): string {
  const who_ = scene.subjects.map((s) => who(s, scene.subjects));
  const head = who_.length ? `Stand-ins: ${who_.join("; ")}.` : "";
  const notes = scene.notes.trim();
  return [head, notes && !/[.!?]$/.test(notes) ? `${notes}.` : notes].filter(Boolean).join(" ");
}

/** Who is in a layout, for the words that say how they move: nobody, people, or people who touch. */
export function layoutCast(scene: Pick<SceneSpec, "subjects" | "moments">): "none" | "people" | "contact" {
  // Only a figure with a body is "people": a plain block (a snake, a drone) gets no line about hips and feet.
  const people = scene.subjects.some((s) => s.asset && findAsset(s.asset)?.rig);
  if (!people) return "none";
  // A hug or a catch touches without a hit; only blows, shoves, collisions and clashes get the recoil words.
  return (scene.moments ?? []).some((m) => m.kind === "strike" || m.kind === "push" || m.kind === "collide" || m.kind === "clash" || m.kind === "throw") ? "contact" : "people";
}
