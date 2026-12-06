import { sanitizeTraits } from "@riff/core";
import { assetsHref } from "./filters";

export const AVATAR_STEPS = ["photo", "style", "body", "features", "review"] as const;

export type AvatarStep = (typeof AVATAR_STEPS)[number];

export const AVATAR_STEP_COPY: Record<AvatarStep, { label: string; explainer: string }> = {
  photo: { label: "Photo", explainer: "Name the character and add a face photo." },
  style: { label: "Style", explainer: "Optional. Pick a locked art style, or leave the look open." },
  body: { label: "Body", explainer: "Set gender, age, and build. Impossible pairs stay hidden." },
  features: { label: "Features", explainer: "Set hair, eyes, and skin. From photo keeps the face reference." },
  review: { label: "Review", explainer: "Create one still: close-up on the left, full body on the right." },
};

export function parseAvatarStep(raw: string | null | undefined): AvatarStep {
  if (raw === "style" || raw === "body" || raw === "features" || raw === "review") return raw;
  return "photo";
}

export function writeAvatarQuery(input: { new?: boolean; id?: string | null; step?: AvatarStep; q?: string }): string {
  return assetsHref("cast", { new: input.new ? "1" : undefined, id: input.id ?? undefined, step: input.new && input.step !== "photo" ? input.step : undefined, q: input.q });
}

export function avatarStepIndex(step: AvatarStep): number {
  return AVATAR_STEPS.indexOf(step);
}

export function nextAvatarStep(step: AvatarStep): AvatarStep | null {
  return AVATAR_STEPS[avatarStepIndex(step) + 1] ?? null;
}

export function previousAvatarStep(step: AvatarStep): AvatarStep | null {
  return AVATAR_STEPS[avatarStepIndex(step) - 1] ?? null;
}

export function avatarStepIssue(
  step: AvatarStep,
  form: { name: string; photoAssetId: string | null; stylePackId: string | null; traits: Record<string, string> },
): string | null {
  if (step === "photo") {
    const name = form.name.trim();
    if (!name || name.length > 80) return "Add a name of 80 characters or fewer.";
    if (!form.photoAssetId) return "Add a photo of the face.";
    return null;
  }
  if (step === "body") return sanitizeTraits(form.traits).gender ? null : "Pick a gender.";
  return null;
}
