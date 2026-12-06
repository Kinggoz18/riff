import type { ImageUseAs, ReferenceUse } from "@riff/core";

export const GENERATE_STEPS = ["shot", "look", "motion", "review"] as const;

export type GenerateStep = (typeof GENERATE_STEPS)[number];

export type GenerateMode = "text" | "image" | "style";

export function visibleGenerateStep(step: GenerateStep, output: "video" | "still"): GenerateStep {
  return output === "still" && step === "motion" ? "look" : step;
}

export const IMAGE_TASK_LABEL: Record<ImageUseAs, string> = {
  keyframe: "Single image", sheet: "Character sheet", first: "First frame for video", last: "Last frame for video", edit: "Edit with references",
};
export const IMAGE_TASK_HELP: Record<ImageUseAs, string> = {
  keyframe: "Create one standalone still image.",
  sheet: "Create multiple stills of the subject when the model supports them.",
  first: "Create a still to use as a video's first frame. This does not generate video.",
  last: "Create a still to use as a video's last frame. This does not generate video.",
  edit: "Change the attached pictures using your prompt. Requires at least one reference.",
};

export function imageUses(hasReferences: boolean, current: ImageUseAs): ImageUseAs[] {
  const uses: ImageUseAs[] = ["keyframe", "sheet"];
  if (current === "first" || current === "last") uses.push(current);
  if (hasReferences || current === "edit") uses.push("edit");
  return uses;
}

export function canChooseView(output: "video" | "still", useAs: ImageUseAs, references: readonly Pick<ReferenceUse, "role">[]): boolean {
  return output === "still" && useAs === "edit" && references.some(reference => ["identity", "object", "outfit"].includes(reference.role));
}

/** `?section=` (or the old `?step=`) names a Settings section, Review, or the Sent tab. Sent keeps Shot as its Settings section. */
export function parseGenerateSection(section: string | null | undefined, legacyStep?: string | null): { step: GenerateStep; sent: boolean } {
  const raw = section ?? legacyStep ?? null;
  if (raw === "sent") return { step: "shot", sent: true };
  return { step: parseGenerateStep(raw), sent: false };
}

export function parseGenerateStep(raw: string | null | undefined): GenerateStep {
  if (raw === "look" || raw === "motion" || raw === "review") return raw;
  return "shot";
}

export function parseGenerateMode(raw: string | null | undefined): GenerateMode {
  if (raw === "image" || raw === "style") return raw;
  return "text";
}

export function parseImageUse(raw: string | null | undefined): ImageUseAs {
  if (raw === "sheet" || raw === "first" || raw === "last" || raw === "edit") return raw;
  return "keyframe";
}

export function writeGenerateQuery(input: {
  current: string;
  step?: GenerateStep;
  output?: "video" | "still";
  mode?: GenerateMode;
  use?: ImageUseAs;
  view?: string | null;
  sent?: boolean;
}): string {
  const params = new URLSearchParams(input.current.startsWith("?") ? input.current.slice(1) : input.current);
  // The old `step` parameter is read once and rewritten as `section`.
  if (params.has("step")) {
    const old = params.get("step");
    params.delete("step");
    if (!params.has("section") && (old === "look" || old === "motion" || old === "review")) params.set("section", old);
  }
  if (input.step === undefined) {
    /* keep */
  } else if (input.step === "shot") {
    params.delete("section");
  } else {
    params.set("section", input.step);
  }
  if (input.sent !== undefined) {
    if (input.sent) params.set("section", "sent");
    else if (params.get("section") === "sent") params.delete("section");
  }
  if (input.output === undefined) {
    /* keep */
  } else if (input.output === "still") {
    params.set("output", "still");
  } else {
    params.delete("output");
    params.delete("use");
    params.delete("view");
  }
  if (input.mode === undefined) {
    /* keep */
  } else if (input.mode === "text") {
    params.delete("mode");
  } else {
    params.set("mode", input.mode);
  }
  if (input.use === undefined) {
    /* keep */
  } else if (input.use === "keyframe") {
    params.delete("use");
  } else {
    params.set("output", "still");
    params.set("use", input.use);
  }
  if (input.view === undefined) {
    /* keep */
  } else if (!input.view) {
    params.delete("view");
  } else {
    params.set("view", input.view);
  }
  const qs = params.toString();
  return qs ? `/generate?${qs}` : "/generate";
}
