import { RiffError } from "../errors.js";

/** Fixed Planner shot mood picks. Stored value is the lowercase word used in prompts. */
export const MOOD_OPTIONS: readonly { id: string; label: string }[] = [
  { id: "quiet", label: "Quiet" },
  { id: "hopeful", label: "Hopeful" },
  { id: "tense", label: "Tense" },
  { id: "playful", label: "Playful" },
  { id: "somber", label: "Somber" },
  { id: "energetic", label: "Energetic" },
  { id: "intimate", label: "Intimate" },
  { id: "ominous", label: "Ominous" },
  { id: "joyful", label: "Joyful" },
  { id: "melancholic", label: "Melancholic" },
];

/** Fixed Planner shot lighting picks. Stored value is the lowercase word used in prompts. */
export const LIGHTING_OPTIONS: readonly { id: string; label: string }[] = [
  { id: "soft", label: "Soft" },
  { id: "hard", label: "Hard" },
  { id: "overcast", label: "Overcast" },
  { id: "warm", label: "Warm" },
  { id: "cool", label: "Cool" },
  { id: "golden-hour", label: "Golden hour" },
  { id: "neon", label: "Neon" },
  { id: "backlight", label: "Backlight" },
  { id: "moonlight", label: "Moonlight" },
  { id: "practical", label: "Practical" },
];

function assertOptions(kind: string, rows: readonly { id: string; label: string }[]): void {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.id.trim() || !row.label.trim() || ids.has(row.id)) {
      throw new RiffError("internal", `A ${kind} option is not valid.`, "Fix the preset file and restart.");
    }
    ids.add(row.id);
  }
}

assertOptions("mood", MOOD_OPTIONS);
assertOptions("lighting", LIGHTING_OPTIONS);

const MOOD_IDS = new Set(MOOD_OPTIONS.map((row) => row.id));
const LIGHTING_IDS = new Set(LIGHTING_OPTIONS.map((row) => row.id));

export function isMoodOption(value: string): boolean {
  return value === "" || MOOD_IDS.has(value);
}

export function isLightingOption(value: string): boolean {
  return value === "" || LIGHTING_IDS.has(value);
}

/** Fixed Planner shot framings ("shot type"). The phrase opens the shot's prompt when one is chosen. */
export const FRAMING_OPTIONS: readonly { id: string; label: string; phrase: string }[] = [
  { id: "establishing", label: "Establishing", phrase: "Establishing wide shot that sets the location." },
  { id: "wide", label: "Wide", phrase: "Wide shot showing the full subject and surroundings." },
  { id: "medium", label: "Medium", phrase: "Medium shot from the waist up." },
  { id: "close-up", label: "Close-up", phrase: "Close-up on the face or key detail." },
  { id: "extreme-close-up", label: "Extreme close-up", phrase: "Extreme close-up on a single detail." },
  { id: "over-shoulder", label: "Over the shoulder", phrase: "Over-the-shoulder shot." },
  { id: "pov", label: "Point of view", phrase: "Point-of-view shot through the subject's eyes." },
  { id: "tracking", label: "Tracking", phrase: "Tracking shot that follows the subject." },
  { id: "product", label: "Product", phrase: "Clean product shot with the item as the hero." },
  { id: "insert", label: "Insert", phrase: "Insert shot of an object or action detail." },
];

assertOptions("framing", FRAMING_OPTIONS);

const FRAMINGS = new Map(FRAMING_OPTIONS.map((row) => [row.id, row]));

export function isFramingOption(value: string): boolean {
  return value === "" || FRAMINGS.has(value);
}

/** The prompt sentence for a framing, or "" when none is chosen. */
export function framingPhrase(id: string | null | undefined): string {
  return (id && FRAMINGS.get(id)?.phrase) || "";
}
