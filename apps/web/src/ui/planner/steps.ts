export const PLANNER_STEPS = ["idea", "shots", "storyboard", "render"] as const;

export type PlannerStep = (typeof PLANNER_STEPS)[number];

export const SHOT_PANELS = ["list", "shot", "sets", "story"] as const;

export type ShotEdit = "prompt" | "look" | "movement" | "cast" | "picture" | "blocking" | "length";

export function parseShotEdit(raw: string | null | undefined): ShotEdit {
  return raw === "look" || raw === "movement" || raw === "cast" || raw === "picture" || raw === "blocking" ? raw : "prompt";
}

export type ShotPanel = (typeof SHOT_PANELS)[number];

/** What the person sees: Script, Board and Watch. Pictures is the Board's picture view; the internal steps keep their names. */
export const PLANNER_VIEWS = ["script", "board", "watch"] as const;
export type PlannerView = (typeof PLANNER_VIEWS)[number];

export function viewOfStep(step: PlannerStep): PlannerView {
  return step === "idea" ? "script" : step === "render" ? "watch" : "board";
}

/** An old `?step=` value, still read so old links work. */
export function parsePlannerStep(raw: string | null | undefined): PlannerStep {
  if (raw === "shots" || raw === "storyboard" || raw === "render") return raw;
  return "idea";
}

/** `?view=script|board|watch`, with `pictures=1` for the Board's picture view. */
export function parsePlannerView(view: string | null | undefined, pictures: string | null | undefined): PlannerStep {
  if (view === "board") return pictures === "1" ? "storyboard" : "shots";
  if (view === "watch") return "render";
  return "idea";
}

export function parseShotPanel(raw: string | null | undefined): ShotPanel {
  if (raw === "shot" || raw === "sets" || raw === "story") return raw;
  return "list";
}

export function writePlannerQuery(step: PlannerStep, panel: ShotPanel = "list", edit: ShotEdit = "prompt"): string {
  if (step === "idea") return "/planner";
  if (step === "render") return "/planner?view=watch";
  if (step === "storyboard") return "/planner?view=board&pictures=1";
  return panel === "list" ? "/planner?view=board" : `/planner?view=board&panel=${panel}${panel === "shot" && edit !== "prompt" ? `&edit=${edit}` : ""}`;
}
