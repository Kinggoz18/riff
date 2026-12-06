/** No stored prompt is longer than this; each model's own limit is checked where the model is known. */
export const PROMPT_CEILING = 100_000;
/** Riff's own prompt limits, used only for a model whose schema lists none. */
export const GENERATE_PROMPT_MAX = 1000;
export const IMAGE_PROMPT_MAX = 4000;
/** A Planner shot's clip, when its model lists no limit. */
export const VIDEO_PROMPT_MAX = 4000;
/** Room kept for the reference-picture legend before the model's own legend is known. */
export const COMPILE_LEGEND_RESERVE = 200;
