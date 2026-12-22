import { styleProfile } from "../styles/profile.js";

/**
 * A look says how the picture frames and feels, never what films it. A model told "phone camera" or "phone footage"
 * may draw the phone, or a screen with the scene on it. This is the one place the thing that films is taken out of a
 * look the plan wrote; the person's own look is never touched.
 */

/** Things that film. A word here is a camera body or a recording device, not a way of framing. */
const HAND_DEVICE = "(?:smart ?phones?|cell ?phones?|mobile phones?|camera ?phones?|i ?phones?|phones?|mobiles?|selfie ?cams?|selfie cameras?|front[- ]facing cameras?|front cameras?|tablets?)";
const FIXED_DEVICE = "(?:web ?cams?|laptop cameras?|security cameras?|cctv|dash ?cams?|doorbell cameras?)";
const BODY_DEVICE = "(?:go ?pros?|action ?cams?|action cameras?|camcorders?|handycams?|dslrs?|mirrorless(?: cameras?)?|cinema cameras?|film cameras?|video cameras?|drones?)";
const ANY_DEVICE = `(?:${HAND_DEVICE}|${FIXED_DEVICE}|${BODY_DEVICE})`;

/** What a hand-held device looks like in the frame: the words that replace its name. */
const HAND_FEEL = "handheld";
const FIXED_FEEL = "fixed, eye level";

const MADE_BY = "(?:shot|filmed|captured|recorded|taken|made|as if shot|as if filmed|like it was shot|like it was filmed)";
const WITH = "(?:on|with|by|using|through|from)";
const ARTICLE = "(?:an?|the|their|her|his|your|my|someone's)";
const OUTPUT = "(?:footage|video|videos|clip|clips|recording|recordings|feel|look|quality|aesthetic|style|vibe|realism|texture|grain|capture)";

const re = (source: string) => new RegExp(source, "gi");

/** Whether the text names something that films. */
export function namesFilmingDevice(text: string): boolean {
  return re(`\\b${ANY_DEVICE}\\b`).test(text);
}

function feelFor(device: string): string {
  if (re(`^${FIXED_DEVICE}$`).test(device.trim())) return FIXED_FEEL;
  if (re(`^${HAND_DEVICE}$`).test(device.trim())) return HAND_FEEL;
  return "";
}

/**
 * The same look without the thing that films it. "shot on a phone" becomes "handheld"; "phone camera wide" becomes
 * "wide"; "natural phone footage feel" becomes "natural handheld footage feel". Words about framing, light and grade
 * are left as written.
 */
export function withoutFilmingDevice(text: string): string {
  if (!text || !namesFilmingDevice(text)) return text;
  let out = text;
  // "shot on a phone", "filmed with an action camera": the whole phrase is about what films it.
  out = out.replace(re(`\\b${MADE_BY}\\s+${WITH}\\s+(?:${ARTICLE}\\s+)?(${ANY_DEVICE})(?:\\s+camera)?\\b`), (_all, device: string) => feelFor(device));
  // "phone footage", "webcam look": keep the feel, name how it frames.
  out = out.replace(re(`\\b(?:${ARTICLE}\\s+)?(${ANY_DEVICE})(?:[- ]camera)?[- ](${OUTPUT})\\b`), (_all, device: string, noun: string) => `${feelFor(device)} ${noun}`.trim());
  // "phone camera", "phone lens": the camera is already the subject of a look.
  out = out.replace(re(`\\b(?:${ARTICLE}\\s+)?${ANY_DEVICE}[- ](?:camera|lens|cam)\\b`), "");
  // Whatever is left of the name.
  out = out.replace(re(`\\b(?:${WITH}\\s+)?(?:${ARTICLE}\\s+)?(${ANY_DEVICE})\\b`), (_all, device: string) => feelFor(device));
  return tidy(out);
}

function tidy(text: string): string {
  return text
    .replace(/\b(handheld)(?:[\s,]+handheld)+\b/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,;.])/g, "$1")
    .replace(/([,;])(?:\s*[,;])+/g, "$1")
    .replace(/^[\s,;]+|[\s,;]+$/g, "")
    .trim();
}

/** Every text field of a look, without the thing that films it. */
export function lookWithoutDevice<T extends object>(look: T): T {
  return Object.fromEntries(Object.entries(look).map(([key, value]) => [key, typeof value === "string" ? withoutFilmingDevice(value) : value])) as T;
}

/**
 * A look a plan wrote, as this film is sent it: without what films it and, in a style with no lens of its own, only its
 * colours and its light. How a drawn or modelled picture is finished is the style's to say: "35mm, fine grain" beside clay
 * asked one picture for two.
 */
export function plannedLook<T extends { lens: string; texture: string; grade: string }>(look: T, stylePackId: string | null | undefined): T {
  const clean = lookWithoutDevice(look);
  return styleProfile(stylePackId).lensLooks ? clean : { ...clean, lens: "", texture: "", grade: "" };
}

/** The line the planner is given, so a look is written right the first time. */
export const LOOK_DEVICE_RULE = "The look says how the picture frames and feels (handheld, close, soft daylight), never what films it: name no phone, camera body or other device.";
