import { briefBlock } from "./storyboard.js";
import { plannerCameraIds, plannerSystem, parsePlan, type PlanLimits, type PlannedShot, type PlanStyle } from "./parse.js";

export type PlanResult = { shots: PlannedShot[]; story: string } | { error: "unreadable" };

export type PlanCall = {
  short: string;
  complete: (prompt: string) => Promise<string>;
  reserve: () => Promise<void>;
  cameraIds?: readonly string[];
};

/** The whole request for a film from an idea: how a film is planned, what this one already has, then the person's brief, last. */
const planPrompt = (short: string, cameraIds: readonly string[], limits: PlanLimits | null, style: PlanStyle, extras: readonly string[], repair: boolean): string =>
  [plannerSystem(cameraIds, { limits, ...style }), ...(extras.length ? [`WHAT THIS FILM ALREADY HAS\n${extras.join("\n")}`] : []), ...(repair ? ["Previous output was unreadable. Return JSON only."] : []), briefBlock(short)].join("\n\n");

export function repairPlanPrompt(short: string, cameraIds: readonly string[] = plannerCameraIds(), limits: PlanLimits | null = null, style: PlanStyle = {}, extras: readonly string[] = []): string {
  return planPrompt(short, cameraIds, limits, style, extras, true);
}

export function firstPlanPrompt(short: string, cameraIds: readonly string[] = plannerCameraIds(), limits: PlanLimits | null = null, style: PlanStyle = {}, extras: readonly string[] = []): string {
  return planPrompt(short, cameraIds, limits, style, extras, false);
}

/**
 * Parse a planner completion against the shot-list schema.
 * One unreadable result may be repaired with one repair retry that counts against the call caps, then stop.
 */
export async function planWithRepair(call: PlanCall): Promise<PlanResult> {
  const cameras = call.cameraIds ?? plannerCameraIds();
  await call.reserve();
  const first = parsePlan(await call.complete(firstPlanPrompt(call.short, cameras)), cameras);
  if (!("error" in first)) return first;
  await call.reserve();
  return parsePlan(await call.complete(repairPlanPrompt(call.short, cameras)), cameras);
}
