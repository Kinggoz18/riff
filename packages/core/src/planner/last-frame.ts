/**
 * The look at a clip's last frame before the next shot is made from it. A plan says who a clip ends on, and a video model may not
 * keep to it. One clip threw a man out of sight and ended on trees; another ended high above two men no bigger than ants. The next
 * clip, sent that frame and no pictures of anybody, had nobody to copy and made up its own. One small question settles it before
 * that clip is paid for.
 */

/** How the question opens. A stand-in provider knows it by this. */
export const LAST_FRAME_OPENING = "Look at this one frame of a film and count the characters somebody could recognise in it.";

export const LAST_FRAME_PROMPT = [
  LAST_FRAME_OPENING,
  "It may be a photograph, a drawing or a 3D picture. A character is a person, an animal, a creature or a robot that acts in the film. The same one twice counts once.",
  "Count a character only when the picture is enough to draw them again from it: they are at least about a quarter as tall as the picture, and their face, or their hair and clothes from the side or behind, can be made out. Leave out anybody tiny, far away, seen as a speck from high above, hidden, cut down to a hand or a foot, or lost in blur, light or smoke. Leave out statues and pictures on a wall.",
  'Reply with JSON only: {"characters":0}, with the number you counted. When you are not sure of one, count them.',
].join("\n");

/** How many can be made out in it, or null where the answer cannot be read: the film then goes on as if everybody could. */
export function parseLastFrame(text: string): number | null {
  const said = /"characters"\s*:\s*"?\s*(\d{1,3})\b/i.exec(text);
  return said ? Number(said[1]) : null;
}
