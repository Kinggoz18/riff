import { extractJson, sceneSystem } from "./draft.js";
import { libraryFor, type LayoutLibrary } from "./library.js";
import { lintScene, type LintIssue } from "./lint.js";
import { resolveMoments } from "./moments.js";
import { parseSceneSpec, type SceneSpec } from "./spec.js";

/**
 * The optional look-and-revise pass (section 11.10). The drafted scene is drawn as a few small frames; a vision model looks at
 * them beside the shot request and the scene JSON, and either says it is fine or returns a corrected scene. At most two rounds,
 * each one priced and counted against the call caps. Off by default. Nothing is applied until the person reviews the result.
 */
export const REVISE_ROUNDS = 2;
/** Fractions of the clip the preview frames are taken at. */
export const REVISE_FRAME_AT = [0.1, 0.37, 0.63, 0.9] as const;

/** At most this many frames per round when the scene has moments. */
export const REVISE_MAX_FRAMES = 8;

/**
 * Frames to look at. With moments: just before, at and just after each contact (arrival for passes and throws), so the
 * reviewer sees whether blows land and reactions read; spread evenly when there are more than fit. Otherwise four even frames.
 */
export function reviseFrames(spec: Pick<SceneSpec, "durationSec" | "moments">, fps = 24): number[] {
  const last = Math.max(0, Math.round(spec.durationSec * fps) - 1);
  const frame = (sec: number) => Math.min(last, Math.max(0, Math.round(sec * fps)));
  if (!spec.moments?.length) return [...new Set(REVISE_FRAME_AT.map((u) => Math.min(last, Math.round(u * last))))];
  const all = [...new Set(spec.moments.flatMap((m) => { const at = (m.kind === "throw" || m.kind === "pass") && m.until !== undefined ? m.until : m.t; return [frame(at - 0.15), frame(at), frame(at + 0.25)]; }))].sort((a, b) => a - b);
  if (all.length <= REVISE_MAX_FRAMES) return all;
  return [...new Set(Array.from({ length: REVISE_MAX_FRAMES }, (_, i) => all[Math.round((i * (all.length - 1)) / (REVISE_MAX_FRAMES - 1))]!))];
}

/** The solver's measurements for each moment, in plain words, so the reviewer can check what it sees against them. */
export function momentReport(spec: SceneSpec, library: LayoutLibrary): string[] {
  const r = resolveMoments(spec, library);
  const name = (id: string) => r.subjects.find((s) => s.id === id)?.label ?? id;
  return (r.reports ?? []).map((x) => `Moment at ${x.t} s: ${name(x.from)} ${x.kind}${x.move ? ` with ${x.move} from ${x.start} s` : ""} on ${name(x.to)}${x.react ? `, reaction ${x.react}` : ""}; arrives at ${Math.round(x.approach * 10) / 10} m/s; contact pulled ${Math.round(x.correction * 100) / 100} m.`);
}

export function revisePrompt(spec: SceneSpec, request: string, issues: readonly LintIssue[], library: LayoutLibrary = libraryFor(spec.library)): string {
  const times = reviseFrames(spec).map((f) => `${Math.round((f / 24) * 100) / 100} s`);
  const measured = momentReport(spec, library);
  return [
    sceneSystem(library),
    "",
    `You are checking a staged scene. The pictures are frames of it through its camera at ${times.join(", ")}, drawn in grey clay.`,
    "Look for: subjects floating, sunk or passing through each other; a figure facing the wrong way; hands that miss what they reach for; a camera that loses the action or frames it badly; motion that does not match the shot.",
    measured.length ? `Look closely at each contact: does the hand, foot or prop meet the target at the moment, does the reaction follow the blow's direction, does anyone pass through anyone, is the action readable from this camera? Measured: ${measured.join(" ")}` : "",
    issues.length ? `Free checks already found: ${issues.map((i) => i.message).join(" ")}` : "",
    'If the scene already matches the shot, answer {"ok":true} and nothing else. Otherwise answer with the whole corrected scene JSON only, keeping ids, labels and colours.',
    "",
    request,
    "",
    `Scene: ${JSON.stringify(spec)}`,
  ].filter((line) => line !== undefined).join("\n");
}

export type ReviseLook = (prompt: string, frames: number[], spec: SceneSpec, round: number) => Promise<string>;
export type ReviseResult = { spec: SceneSpec; issues: LintIssue[]; rounds: number; changed: boolean };

const fixes = (issues: readonly LintIssue[]) => issues.filter((i) => i.level === "fix").length;

/**
 * Runs up to `REVISE_ROUNDS` look-and-fix rounds. A correction is kept only when it parses and has no more lint problems than the
 * scene it replaces. An answer of `{"ok":true}`, or one that cannot be read, ends the loop with the scene as it is.
 */
export async function reviseScene(opts: { spec: SceneSpec; request: string; look: ReviseLook; library?: LayoutLibrary; rounds?: number }): Promise<ReviseResult> {
  const library = opts.library ?? libraryFor(opts.spec.library);
  let spec = opts.spec;
  let issues = lintScene(spec, library);
  let changed = false;
  let rounds = 0;
  for (let round = 1; round <= Math.min(REVISE_ROUNDS, opts.rounds ?? REVISE_ROUNDS); round += 1) {
    rounds = round;
    const answer = extractJson(await opts.look(revisePrompt(spec, opts.request, issues, library), reviseFrames(spec), spec, round));
    if (!answer || (typeof answer === "object" && (answer as { ok?: unknown }).ok === true && !("subjects" in (answer as object)))) break;
    const parsed = parseSceneSpec(answer, library);
    if (!parsed.ok) break;
    const nextIssues = lintScene(parsed.spec, library);
    if (fixes(nextIssues) > fixes(issues)) break;
    if (JSON.stringify(parsed.spec) === JSON.stringify(spec)) break;
    spec = parsed.spec;
    issues = nextIssues;
    changed = true;
  }
  return { spec, issues, rounds, changed };
}
