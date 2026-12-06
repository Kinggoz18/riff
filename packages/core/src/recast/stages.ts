export type RecastStageName =
  | "intake"
  | "audio"
  | "prepare"
  | "depth"
  | "segment"
  | "composite"
  | "mask-check"
  | "describe"
  | "prompt"
  | "draft"
  | "hd"
  | "export";

export const RECAST_PREPARE_STAGES: readonly RecastStageName[] = ["intake", "audio", "prepare"];

export const RECAST_MASK_STAGES: readonly RecastStageName[] = ["depth", "segment", "composite", "mask-check"];

export const RECAST_PROMPT_STAGES: readonly RecastStageName[] = ["describe", "prompt"];

export const RECAST_RENDER_STAGES: readonly RecastStageName[] = ["draft", "hd", "export"];
