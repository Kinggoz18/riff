import { inputProps, type OpenApiSchema } from "./schema.js";
import { playbookFor } from "../harness/profiles/index.js";

/** How a model treats a reference picture: its look only (a style), or what is in it (people, places, things). */
export type ReferencePictureUse = "style" | "content";

/**
 * What a model does with a reference picture when neither its schema nor its family's playbook says: the picture is taken as a
 * style. This is how every model was treated before the setting existed, so a model nobody has read keeps today's behaviour.
 */
export const REFERENCE_PICTURES_FALLBACK: ReferencePictureUse = "style";

const CONTENT_WORDS = /\b(?:elements?|scenes?|subjects?|characters?|people|persons?|objects?|products?)\b/i;
/**
 * A field for the picture a model edits or builds a new one from. What is in that picture comes into the new one, whatever else
 * the field is offered for: told "style only, not its content", a picture model still put the person of a style's sample
 * picture into a shot of four animals.
 */
const BUILT_FROM = /\bimage[- ]to[- ]image\b|\bedit(?:s|ed|ing)?\b|\bto transform\b|\binputs? for (?:the |a )?generation\b/i;
const FRAME_FIELD = /(?:^|_)(?:start|end|first|last|init|mask|frame)(?:_|$)/i;

/**
 * What the model's own schema says about its reference pictures. A field of its own for style pictures means a style picture
 * has a place that is read as style. Otherwise the words of its reference picture fields decide: a field that takes the people,
 * scenes or things in a picture (Kling 3 Omni: "elements, scenes, or styles"), or a picture to edit or build from, takes content.
 * Null when the schema says neither.
 */
export function schemaPictureUse(schema: OpenApiSchema | null | undefined): ReferencePictureUse | null {
  const props = inputProps(schema);
  const pictures = Object.keys(props).filter((name) => /image|picture|reference/i.test(name) && !/video|audio/i.test(name) && !FRAME_FIELD.test(name));
  if (pictures.some((name) => /style/i.test(name))) return "style";
  const words = pictures.map((name) => `${(props[name] as { title?: string }).title ?? ""} ${(props[name] as { description?: string }).description ?? ""}`);
  if (words.some((text) => CONTENT_WORDS.test(text) || BUILT_FROM.test(text))) return "content";
  if (words.some((text) => /\bstyles?\b/i.test(text))) return "style";
  return null;
}

/** How a model uses a reference picture, from its own record: its schema first, then its family's playbook, then the fallback. */
export function referencePictureUse(model: { id?: string | null; schema?: OpenApiSchema | null }): ReferencePictureUse {
  return schemaPictureUse(model.schema) ?? playbookFor(model.id).referencePictures ?? REFERENCE_PICTURES_FALLBACK;
}

/**
 * Whether a style pack's cover picture goes with a take. A take that starts from a picture never gets it: the start picture
 * already carries the look, and the cover's own scene came into the clip beside it. Otherwise it goes only to a model that
 * reads reference pictures as style; a model that reads them as content would put the cover's people and place in the shot.
 */
export function sendsStyleCover(model: { id?: string | null; schema?: OpenApiSchema | null }, take: { startsFromPicture: boolean }): boolean {
  return !take.startsFromPicture && referencePictureUse(model) === "style";
}
