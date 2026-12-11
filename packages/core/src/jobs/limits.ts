/** No stored prompt is longer than this; each model's own limit is checked where the model is known. */
export const PROMPT_CEILING = 100_000;
/** Riff's own prompt limits, used only for a model whose schema lists none. */
export const GENERATE_PROMPT_MAX = 1000;
export const IMAGE_PROMPT_MAX = 4000;
/** A Planner shot's clip, when its model lists no limit. */
export const VIDEO_PROMPT_MAX = 4000;
/** Room kept for the reference-picture legend before the model's own legend is known. */
export const COMPILE_LEGEND_RESERVE = 200;
/** Words given with a generative edit (Fix an area, Extend, Sound effects and the rest), when its model lists no limit. */
export const EDIT_PROMPT_MAX = 1500;
/** Words a voiceover reads, when its speech model lists no limit. */
export const SPEECH_TEXT_MAX = 4000;
/** Recast's source clip, shortest and longest, for a Recast model that states no length of its own (`recastLengthLimits`). */
export const RECAST_SOURCE_FALLBACK_MIN_SEC = 3;
export const RECAST_SOURCE_FALLBACK_MAX_SEC = 30;
