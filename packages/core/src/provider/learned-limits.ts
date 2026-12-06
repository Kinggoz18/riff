/**
 * What a model's own refusal teaches about pictures it will not take together, kept while the app runs.
 *
 * Some limits are in no schema. A draft model listed a last frame and up to seven reference pictures, and refused the two
 * together: "Cannot use reference images together with end_image when start_image is set (max 2 images with end frame)".
 * The refusal is the model saying its limit, so it is read like one: the next clip for that model is sent its first
 * and last frames without the pictures of people.
 */
const endFrameRoom = new Map<string, number>();

const bare = (modelId: string) => modelId.trim().replace(/:[0-9a-f]{12,}$/i, "").toLowerCase();

/** A refusal that says reference pictures cannot go with an end frame. */
const NOT_WITH_END = /reference images?\b[^.]{0,80}\bwith\b[^.]{0,40}\bend[_ -]?(?:image|frame)|\bmax(?:imum)?\s+2\s+images?\s+with\s+(?:an?\s+)?end[_ -]?frame/i;

/** Reads a refusal; true when it taught a limit. */
export function learnPictureLimit(modelId: string | null | undefined, message: string | null | undefined): boolean {
  if (!modelId || !message || !NOT_WITH_END.test(message)) return false;
  endFrameRoom.set(bare(modelId), 0);
  return true;
}

/** How many reference pictures a model has said it takes beside a first and a last frame; null when it has said nothing. */
export function learnedEndFrameRoom(modelId: string | null | undefined): number | null {
  return modelId ? endFrameRoom.get(bare(modelId)) ?? null : null;
}

/** Said in place of the provider's own hint when a clip is refused for this. */
export const END_FRAME_PICTURES_HINT = "This model takes a first and a last picture, or pictures of people, not both. Make the clip again: it is now sent its first and last pictures only.";

/** For tests. */
export function forgetLearnedLimits(): void {
  endFrameRoom.clear();
}
