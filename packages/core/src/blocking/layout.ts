import type { StandIn } from "./pose.js";
import { invalidInput } from "../errors.js";
import type { IncrementalHash } from "../hash.js";
import { LAYOUT_RENDERER_VERSION } from "./sample.js";
import { hashSceneSpec, parseSceneSpec, type SceneSpec } from "./spec.js";

export const LAYOUT_SHORT_SIDE = { min: 128, max: 1080, default: 540 } as const;

/**
 * What a blocked take freezes: the scene it was made from, the renderer that drew it and the clip that came out.
 * The clip is drawn once. Make it HD and every reshoot of the same take reuse `assetId` and never redraw.
 */
export interface LayoutRef {
  sceneSpec: SceneSpec;
  specHash: string;
  rendererVersion: number;
  /** The camera preset the path came from, when there was one. The phrase is not added to the prompt; the clip carries the move. */
  presetId: string | null;
  /** Shorter side of the clip in pixels. */
  shortSide: number;
  /** The drawn layout clip. Null until the first render has saved it. */
  assetId: string | null;
  /** How people are drawn, from the model's playbook. Absent means figures, as every take before it. */
  standIn?: Exclude<StandIn, "figure">;
}

export function makeLayoutRef(scene: SceneSpec, hash: IncrementalHash, opts: { presetId?: string | null; shortSide?: number; standIn?: StandIn } = {}): LayoutRef {
  const parsed = parseSceneSpec(scene);
  if (!parsed.ok) throw invalidInput("The scene is not valid.", parsed.errors.slice(0, 2).join(" "));
  const shortSide = Math.min(LAYOUT_SHORT_SIDE.max, Math.max(LAYOUT_SHORT_SIDE.min, Math.round(opts.shortSide ?? LAYOUT_SHORT_SIDE.default)));
  return { sceneSpec: parsed.spec, specHash: hashSceneSpec(parsed.spec, hash), rendererVersion: LAYOUT_RENDERER_VERSION, presetId: opts.presetId ?? null, shortSide, assetId: null, ...(opts.standIn && opts.standIn !== "figure" ? { standIn: opts.standIn } : {}) };
}

/** Reads a stored layout. A scene that no longer validates is an error, never a silent repair. */
export function parseLayoutRef(raw: unknown): LayoutRef {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The layout is not valid.", "Open the blocking view and try again.");
  const row = raw as Record<string, unknown>;
  const parsed = parseSceneSpec(row.sceneSpec);
  if (!parsed.ok) throw invalidInput("The scene is not valid.", parsed.errors.slice(0, 2).join(" "));
  const side = typeof row.shortSide === "number" && Number.isFinite(row.shortSide) ? Math.round(row.shortSide) : LAYOUT_SHORT_SIDE.default;
  return {
    sceneSpec: parsed.spec,
    specHash: typeof row.specHash === "string" ? row.specHash : "",
    rendererVersion: typeof row.rendererVersion === "number" ? row.rendererVersion : LAYOUT_RENDERER_VERSION,
    presetId: typeof row.presetId === "string" && row.presetId ? row.presetId : null,
    shortSide: Math.min(LAYOUT_SHORT_SIDE.max, Math.max(LAYOUT_SHORT_SIDE.min, side)),
    assetId: typeof row.assetId === "string" && row.assetId ? row.assetId : null,
    // A layout frozen with the removed "hybrid" style is drawn as pins.
    ...(row.standIn === "pin" || row.standIn === "hybrid" ? { standIn: "pin" as const } : {}),
  };
}

/** Billed seconds for a layout clip on a model that charges a per-shot minimum. A cut starts a new shot. */
export function layoutBilledSeconds(scene: { durationSec: number; cuts: readonly number[] }, minShotSec: number): number {
  const edges = [0, ...scene.cuts, scene.durationSec];
  let total = 0;
  for (let i = 0; i < edges.length - 1; i += 1) total += Math.max(minShotSec, Math.ceil(edges[i + 1]! - edges[i]!));
  return total;
}
