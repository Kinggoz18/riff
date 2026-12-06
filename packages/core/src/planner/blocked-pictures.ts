/**
 * Pictures for a blocked shot. A layout sets the camera, positions and poses; a composed picture of the shot (people posed
 * in a view of their own) competes with it, and models follow the picture instead (a live take on H3 turned both people to
 * the picture's camera half way through). So a blocked shot sends who and where, never a composed frame: cast pictures of
 * its people (identity) and a picture of the empty place (its set picture), which carries no pose and no people.
 */
type ShotLike = { startImageAssetId?: string | null; spec?: unknown; prompt?: string };

const specOf = (shot: ShotLike) => (shot.spec && typeof shot.spec === "object" ? (shot.spec as Record<string, unknown>) : {});

/** A shot drawn from a layout: blocking on and a scene saved. */
export function isBlockedShot(shot: ShotLike): boolean {
  const s = specOf(shot);
  return Boolean(s.blocking && s.blocking !== "off" && s.scene && typeof s.scene === "object");
}

/** The shot's picture is its set picture: the empty place, made for the layout. A later picture swap is not. */
export function hasSetPicture(shot: ShotLike): boolean {
  return Boolean(shot.startImageAssetId && specOf(shot).setPicture === shot.startImageAssetId);
}

/** The picture a shot may send with its clip: a blocked shot sends only its set picture. */
export function sentStartPicture(shot: ShotLike): string | null {
  if (!shot.startImageAssetId) return null;
  return isBlockedShot(shot) && !hasSetPicture(shot) ? null : shot.startImageAssetId;
}

/** A blocked shot needs its set picture until it has one (a composed picture does not count). */
export function blockedNeedsPicture(shot: ShotLike): boolean {
  return isBlockedShot(shot) && !hasSetPicture(shot);
}

/** The people a blocked shot's layout puts on screen, by their labels. */
export function layoutPeople(shot: ShotLike): string[] {
  const scene = specOf(shot).scene as { subjects?: Array<{ label?: unknown; asset?: unknown; group?: unknown }> } | undefined;
  const out: string[] = [];
  for (const s of scene?.subjects ?? []) {
    if (s.asset !== "person" || s.group || typeof s.label !== "string" || !s.label.trim()) continue;
    if (!out.some((name) => name.toLowerCase() === s.label!.toString().trim().toLowerCase())) out.push(s.label.trim());
  }
  return out;
}

/** The people a blocked shot's layout puts on screen, with the look the layout draft gave each (empty when none). */
export function layoutCastLooks(shot: ShotLike): Array<{ name: string; look: string }> {
  const scene = specOf(shot).scene as { subjects?: Array<{ label?: unknown; look?: unknown }> } | undefined;
  return layoutPeople(shot).map((name) => {
    const subject = scene?.subjects?.find((s) => typeof s.label === "string" && s.label.trim().toLowerCase() === name.toLowerCase());
    return { name, look: typeof subject?.look === "string" ? subject.look.trim() : "" };
  });
}

/** What a set picture asks for: the place alone, with nothing that poses or frames people. */
export const SET_PICTURE_LINE = "The place only, empty: no people, no figures, no crowd, nobody in the frame. Show the setting, its light, colours and time of day as a plain wide view, ready for the action.";

/** How a set picture is made from the shot's composed picture: everyone taken out, the place, light and camera kept. */
export const SET_EDIT_LINE = "Remove every person from the attached picture. Keep the place, the light, the colours and the camera exactly as they are, and fill where the people stood with what is behind them. Nobody in the frame, no figures, no shadows of people, no text. Packaging, labels and signs stay plain: no lettering, brands or logos on anything.";

