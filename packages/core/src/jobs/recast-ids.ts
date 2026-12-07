/**
 * The models only Recast runs, by id. A module with no imports, so the code that names models can tell them apart
 * without loading Recast itself (which would load in a circle).
 */
export const FAL_RECAST_EDIT_DRAFT = "fal-ai/kling-video/o3/standard/video-to-video/edit";
export const FAL_RECAST_EDIT_FINAL = "fal-ai/kling-video/o3/pro/video-to-video/edit";
export const FAL_ONE_STEP_RECAST = "minimax/h3-max/recast";

export const RECAST_ONLY_MODELS: readonly string[] = [FAL_RECAST_EDIT_DRAFT, FAL_RECAST_EDIT_FINAL, FAL_ONE_STEP_RECAST];
