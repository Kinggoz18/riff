import type { CurrentPlan, PlanInterval, PlanOffer } from "@riff/core";

/**
 * A link to the plans, as the landing page and emails send it: `/settings/plan?view=plans&plan=<id>&billing=<month|year>`.
 * `open`: whether the link asks for the plans view. `plan`: the plan it chose, only when it is offered, costs something and
 * is not already the person's on that cadence; anything else (unknown, Free, their own plan) opens the plans with none
 * chosen. `cadence`: the link's billing, yearly unless it says monthly. Nothing is charged until the person confirms.
 */
export type PlanLink = { open: boolean; plan: string | null; cadence: PlanInterval };

type Params = Pick<URLSearchParams, "get"> | null | undefined;

/** Whether a page address asks for the plans view: `view=plans`, or a chosen plan. */
export function opensPlans(params: Params): boolean {
  return params?.get("view") === "plans" || Boolean(params?.get("plan"));
}

export function planLink(params: Params, plans: readonly PlanOffer[], current: CurrentPlan): PlanLink {
  const cadence: PlanInterval = params?.get("billing") === "month" ? "month" : "year";
  const wanted = params?.get("plan") ?? null;
  const offer = wanted ? plans.find((p) => p.id === wanted) ?? null : null;
  const theirs = offer !== null && offer.id === current.id && !current.paidAhead && current.interval === cadence;
  return { open: opensPlans(params), plan: offer && offer.prices && !theirs ? offer.id : null, cadence };
}
