import type { ProviderKind } from "../provider/models.js";
import type { RolePick } from "../router/role.js";
import type { Deployment } from "../deployment.js";
import { FAL_ONE_STEP_RECAST, FAL_RECAST_EDIT_DRAFT, FAL_RECAST_EDIT_FINAL } from "./recast-ids.js";
import { RECAST_VIDEO_MODEL, type RecastMode } from "./recast.js";

/**
 * The video models Recast can run on, chosen in Settings. Each one edits a source clip: it keeps the clip's motion and
 * changes who or what is in it, which is what Recast asks for. A model that only takes a clip as a style or camera reference
 * is not one of them. What each model takes, its limits and its price come from its own schema and public page, never from
 * here; this list only names the models and which one makes drafts and which HD.
 *
 * Replicate's Kling Omni is the default and behaves as before: one model, its draft and HD told apart by its own mode field.
 * On fal the same family is two endpoints, the standard tier for drafts and the pro tier for HD
 * (https://fal.ai/models/fal-ai/kling-video/o3/standard/video-to-video/edit and .../o3/pro/video-to-video/edit, fetched
 * 2026-11-17: "Edit videos using Kling O3", $0.126 and $0.168 for each second generated).
 */
export type RecastModelKey = "replicate-omni" | "fal-o3-edit" | "fal-one-step";
export type RecastModel = {
  key: RecastModelKey;
  /** In the Settings picker: what the choice does, not a model's name. */
  label: string;
  /** In Recast's own notes and errors. */
  name: string;
  provider: ProviderKind; draft: string; final: string;
  /** Under the picker, in plain words: what this choice does, what it changes for the person, and what is untested. */
  says: string;
  /**
   * The model does the replacement itself from the clip and one photo per person, so Riff skips the steps that build a
   * motion guide (depth, masks, the scene description). It is offered beside Riff's own Recast, and only this route skips
   * those steps. Everything else still runs: the source's sound handling, who is who, pieces for clips over the model's
   * limit, the check on every shot and its minimum of 50.
   */
  direct?: true;
  /**
   * The Recast modes the model carries out, when not all of them. The one-step model replaces the people it is given photos of
   * and keeps everything else, which is Transfer; it reads no mode, so offering Swap or Restyle on it would change nothing.
   */
  modes?: readonly RecastMode[];
};

export const RECAST_MODELS: readonly RecastModel[] = [
  { key: "replicate-omni", label: "Riff's Recast (Kling Omni on Replicate)", name: "Kling Omni", provider: "replicate", draft: RECAST_VIDEO_MODEL, final: RECAST_VIDEO_MODEL,
    says: "Riff builds a motion guide from your clip, then replaces the people piece by piece and checks every shot. This is the tested way." },
  { key: "fal-o3-edit", label: "Riff's Recast (Kling O3 edit on fal)", name: "Kling O3 edit on fal", provider: "fal", draft: FAL_RECAST_EDIT_DRAFT, final: FAL_RECAST_EDIT_FINAL,
    says: "The same steps as Riff's Recast, on fal's version of the model. Not tested live yet: quality and the minimum score of 50 are unproven on it." },
  // https://fal.ai/models/minimax/h3-max/recast and its API page, fetched 2026-11-18: "Recast the people in a video using
  // reference photos ... while preserving the source motion, camera, cuts, and audio." One endpoint; its size field makes
  // the draft (768P) and the HD (1080P).
  { key: "fal-one-step", label: "One-step recast (new, untested)", name: "the one-step recast", provider: "fal", draft: FAL_ONE_STEP_RECAST, final: FAL_ONE_STEP_RECAST, direct: true, modes: ["transfer"],
    says: "The model takes your clip and one photo for each person and does the whole replacement itself, so Riff skips its motion guide, masks and scene description. Not tested by Riff yet: quality, real faces, who is who across cuts, and whether people you did not pick are left alone are all unproven. What changes for you: each person is matched to a photo by where they stand (left to right) and by what your direction says, so say who becomes whom; only one photo of each person is used; the model sees your clip itself, not a guide. What stays: the sound and the voice-only export, the check on every shot with its minimum of 50, and splitting only clips over the model's own limit." },
];

const ALL_RECAST_MODES: readonly RecastMode[] = ["transfer", "swap", "restyle"];

/** The modes Recast offers on a pick: its model's own list, or every mode for a pick no Recast model has. */
export function recastModesOf(pick: Pick<RolePick, "provider" | "id"> | null | undefined): readonly RecastMode[] {
  return recastModelOf(pick)?.modes ?? ALL_RECAST_MODES;
}

export const DEFAULT_RECAST_MODEL: RecastModelKey = "replicate-omni";

export function isRecastModelKey(value: unknown): value is RecastModelKey {
  return RECAST_MODELS.some((row) => row.key === value);
}

/** The Recast model a saved pick belongs to, or null for a pick no Recast model has (an old or unknown model). */
export function recastModelOf(pick: Pick<RolePick, "provider" | "id"> | null | undefined): RecastModel | null {
  if (!pick) return null;
  return RECAST_MODELS.find((row) => row.provider === pick.provider && (row.draft === pick.id || row.final === pick.id)) ?? null;
}

/**
 * The model a Recast take runs on. A take that already has one keeps its family (a draft started on fal makes its HD on fal,
 * whatever Settings say now); a new take follows the setting. The family's draft or HD model is picked for the quality.
 */
export function recastPick(opts: { setting?: RecastModelKey | null; started?: Pick<RolePick, "provider" | "id"> | null; quality: "draft" | "final" | string }): RolePick {
  const family = recastModelOf(opts.started) ?? RECAST_MODELS.find((row) => row.key === opts.setting) ?? RECAST_MODELS[0]!;
  return { provider: family.provider, id: opts.quality === "final" ? family.final : family.draft, version: null };
}

/** The name Recast's notes and errors use for the model a take runs on. The default reads as before: "Kling Omni". */
export function recastModelLabel(pick: Pick<RolePick, "provider" | "id"> | null | undefined): string {
  return recastModelOf(pick)?.name ?? RECAST_MODELS[0]!.name;
}

type RecastNames = Partial<Pick<Deployment, "recastNaming">>;

/**
 * The sentence that says which model Recast runs on, ending in a space, for lines like "Recast uses Kling Omni. Change
 * the cast stills…". Empty where Recast is named plainly (`recastNaming`), so the line names no model underneath.
 */
export function recastUsesLine(deployment: RecastNames, pick: Pick<RolePick, "provider" | "id"> | null | undefined): string {
  return deployment.recastNaming === "plain" ? "" : `Recast uses ${recastModelLabel(pick)}. `;
}

/** The name of the model a Recast take runs on: the model's own where people choose it, else just "Recast". */
export function recastModelName(deployment: RecastNames, pick: Pick<RolePick, "provider" | "id"> | null | undefined): string {
  return deployment.recastNaming === "plain" ? "Recast" : recastModelLabel(pick);
}
