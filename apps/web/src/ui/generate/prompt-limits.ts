import { GENERATE_PROMPT_MAX } from "@riff/core";

/** Riff's limit for a model whose schema lists none; the picked model's own `promptMax` wins when it is known. */
export const PROMPT_LIMIT = GENERATE_PROMPT_MAX > 0 ? GENERATE_PROMPT_MAX : 1000;
