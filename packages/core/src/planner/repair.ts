import { plannerCameraIds, plannerSystem, parsePlan, type PlanLimits, type PlannedShot, type PlanStyle } from "./parse.js";

export type PlanResult = { shots: PlannedShot[]; story: string; truncated: boolean } | { error: "unreadable" };

export type PlanCall = {
  short: string;
  complete: (prompt: string) => Promise<string>;
  reserve: () => Promise<void>;
  cameraIds?: readonly string[];
};

export function repairPlanPrompt(short: string, cameraIds: readonly string[] = plannerCameraIds(), limits: PlanLimits | null = null, style: PlanStyle = {}): string {
  return `${plannerSystem(cameraIds, { limits, ...style })}\nPrevious output was unreadable. Return JSON only.\n\n${short}`;
}

export function firstPlanPrompt(short: string, cameraIds: readonly string[] = plannerCameraIds(), limits: PlanLimits | null = null, style: PlanStyle = {}): string {
  return `${plannerSystem(cameraIds, { limits, ...style })}\n\n${short}`;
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
