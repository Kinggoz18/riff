/** A camera angle for another picture of the same place: where it looks from, how high, and how close. */
export const ANGLE_AZIMUTHS = [
  { id: "front", label: "Front", phrase: "seen from the front" },
  { id: "three-quarter-left", label: "Three-quarter left", phrase: "seen three-quarters from the left" },
  { id: "three-quarter-right", label: "Three-quarter right", phrase: "seen three-quarters from the right" },
  { id: "side-left", label: "Side, left", phrase: "seen from the left side" },
  { id: "side-right", label: "Side, right", phrase: "seen from the right side" },
  { id: "back", label: "From behind", phrase: "seen from behind" },
] as const;

export const ANGLE_ELEVATIONS = [
  { id: "low", label: "Low", phrase: "from a low angle" },
  { id: "eye", label: "Eye level", phrase: "at eye level" },
  { id: "high", label: "High", phrase: "from a high angle" },
  { id: "top-down", label: "Top down", phrase: "from directly above" },
] as const;

export const ANGLE_ZOOMS = [
  { id: "wider", label: "Wider", phrase: "framed wider" },
  { id: "same", label: "Same distance", phrase: "" },
  { id: "closer", label: "Closer", phrase: "framed closer" },
] as const;

export type CameraAngle = { azimuth: (typeof ANGLE_AZIMUTHS)[number]["id"]; elevation: (typeof ANGLE_ELEVATIONS)[number]["id"]; zoom: (typeof ANGLE_ZOOMS)[number]["id"] };

export function parseCameraAngle(raw: unknown): CameraAngle | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const azimuth = ANGLE_AZIMUTHS.find((a) => a.id === r.azimuth)?.id;
  const elevation = ANGLE_ELEVATIONS.find((a) => a.id === r.elevation)?.id;
  const zoom = ANGLE_ZOOMS.find((a) => a.id === r.zoom)?.id;
  return azimuth && elevation && zoom ? { azimuth, elevation, zoom } : null;
}

/** One plain sentence that says the angle, used both to ask the picture model and to describe the shot. */
export function anglePhrase(angle: CameraAngle): string {
  const parts = [ANGLE_AZIMUTHS.find((a) => a.id === angle.azimuth)!.phrase, ANGLE_ELEVATIONS.find((a) => a.id === angle.elevation)!.phrase, ANGLE_ZOOMS.find((a) => a.id === angle.zoom)!.phrase].filter(Boolean);
  const text = parts.join(", ");
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
}
