import type { ReferenceUse } from "../types.js";

/** What a scene picture shows: one line, and the distinct places in it (a landmark, a room beyond a door). Often just one. */
export type SceneNote = { summary: string; places: Array<{ name: string; what: string }> };

export const SCENE_DESCRIBE_PROMPT =
  'Look at the picture. Reply with JSON only: {"summary":"one sentence on the place, its light and mood","places":[{"name":"short name","what":"what is there and where in the picture"}]}. ' +
  "If the picture holds several distinct places or areas, such as a landmark, a room beyond a door or a different part of a street, list each in places. " +
  "If it is one place, list exactly one. Only list what is visible. Never invent places. " +
  "Describe only the main picture. Ignore borders, captions, text, logos and small inset or side panels that show other images (a collage or reference sheet).";

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Reads the describe reply. Anything unreadable still gives a usable one-place note. */
export function parseSceneNote(text: string): SceneNote {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const rec = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
      const places = (Array.isArray(rec.places) ? rec.places : []).map((row) => {
        const item = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
        return { name: clip(item.name, 60), what: clip(item.what, 200) };
      }).filter((row) => row.name).slice(0, 6);
      const summary = clip(rec.summary ?? rec.scene, 240);
      if (summary || places.length) return { summary, places };
    } catch { /* fall through */ }
  }
  return { summary: clip(text.replace(/[{}"]/g, " ").replace(/\s+/g, " "), 240), places: [] };
}

export type SceneEntry = { label: string; names: string[]; use: ReferenceUse; note: SceneNote | null };

/** Scene pictures are labelled by Library name, else `Scene 1`, `Scene 2` in attach order. */
export function sceneEntries(attached: readonly { use: ReferenceUse; name: string | null; note: SceneNote | null }[]): SceneEntry[] {
  return attached.map(({ use, name, note }, i) => {
    const position = `Scene ${i + 1}`;
    const names = [...new Set([name?.trim() || "", position].filter(Boolean))];
    return { label: names[0]!, names, use, note };
  });
}

/** The Scenes list the planner sees. It says outright that places are optional and shots may leave or change scene. */
export function sceneLine(scenes: readonly SceneEntry[]): string {
  if (!scenes.length) return "";
  const rows = scenes.map((scene) => {
    const places = scene.note?.places.length ? ` Places: ${scene.note.places.map((p) => `${p.name} (${p.what})`).join("; ")}.` : "";
    return `${scene.label}: ${scene.note?.summary || "a picture of a place (not described)"}.${places}`;
  });
  return [
    `Scenes (pictures of the places this short is set in): ${rows.join(" | ")}`,
    "Per shot, optionally return scene (a label above, or empty when the shot is not set in any of them) and place (a place named in that scene, or empty).",
    "Like a film, a shot may show only part of a scene, leave a landmark out of frame, or cut to another scene. Do not put the same place in every shot. Never invent scenes or places.",
  ].join("\n");
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, name: string) => new RegExp(`(?:^|[^\\w])@?${escape(name)}(?![\\w])`, "i").test(text);

export type ShotScene = { index: number | null; place: string | null };
/** What every place has: "he drops out of the sky" does not set a street in the picture whose sky was listed. */
const ANYWHERE = /^(?:the\s+)?(?:sky|ground|floor|walls?|ceiling|horizon|foreground|background|air|clouds?|light|shadows?|windows?|doors?)$/i;

/** A place's name as it is compared: "The Pond" and "pond" are one. */
const placeKey = (name: string | undefined): string => (name ?? "").trim().toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, " ");
/** Words that tell no place from another. */
const ANY_PLACE = new Set("the and with for from near beside scene image picture photo place room area spot corner side inside outside interior exterior night day morning evening afternoon dawn dusk noon midnight later old new big small little main front back same other another empty dark bright left right first second last".split(" "));
/** The words that say which place it is: "kitchen" and "counter", of "Kitchen counter at night". */
const telling = (text: string): Set<string> => new Set((text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map((word) => word.replace(/(?<=\p{L}{3})s$/u, "")).filter((word) => !ANY_PLACE.has(word)));
/**
 * Which picture each of a plan's places is seen in: the one the planner set it in, or one called by its name. A place that shares a
 * word with one of those is a part of it ("Kitchen table" beside "Kitchen counter", the same kitchen by night), and so is one that is
 * said to be in it ("the window seats of the carriage"). Null for a place that is neither: no picture of it was given. A plan that ties
 * none of its places to a picture says nothing here.
 */
export function picturedPlaces(shots: ReadonlyArray<{ scene?: string; location?: string }>, scenes: readonly SceneEntry[], places: ReadonlyArray<{ name: string; setting?: string }> = []): Map<string, number | null> {
  const out = new Map<string, number | null>(), words = scenes.map((scene) => telling([...scene.names.filter((name) => !/^scene \d+$/i.test(name)), ...(scene.note?.places.map((place) => place.name) ?? [])].join(" ")));
  for (const { scene, location } of shots) {
    const own = placeKey(location), label = scene?.trim().toLowerCase();
    if (!own || out.has(own)) continue;
    const at = scenes.findIndex((row) => row.names.some((name) => (label ? name.toLowerCase() === label : placeKey(name) === own)));
    if (at < 0) continue;
    out.set(own, at); for (const word of telling(own)) words[at]!.add(word);
  }
  if (!out.size) return out;
  for (const { location } of shots) {
    const own = placeKey(location);
    if (!own || out.has(own)) continue;
    const mine = telling(own), setting = places.find((place) => placeKey(place.name) === own)?.setting?.toLowerCase() ?? "";
    const shared = words.map((theirs) => [...mine].filter((word) => theirs.has(word)).length), most = Math.max(...shared);
    const within = words.findIndex((theirs) => [...theirs].some((word) => new RegExp(`\\b(?:of|in|inside|within|aboard|on board) (?:the |an? |this |that )?(?:[\\p{L}-]+ ){0,3}?${word}`, "u").test(setting)));
    if (most > 0) out.set(own, shared.indexOf(most)); else if (within >= 0) out.set(own, within);
    // Where a picture is called nothing that says what it shows, nobody can say that this is another place.
    else if (mine.size && words.every((theirs) => theirs.size)) out.set(own, null);
  }
  return out;
}

/**
 * Which scene picture, and which place in it, one shot is set in.
 * The shot's own words win (a scene or place it names), then the planner's choice, then the picture of the place it is in
 * (`pictured`), then the scene the shot before it was in. An empty planner scene means the shot is set in none, and so does a place
 * that no picture was given for, in a plan that has set others in theirs: the planner leaves out what does not apply, and a
 * tale's dusty road at noon was drawn at the pond by night, whose picture was the only one there was. With a single scene and
 * nothing to go by, the shot uses it.
 */
export function sceneForShot(text: string, planned: { scene?: string; place?: string; location?: string }, scenes: readonly SceneEntry[], previous: number | null, pictured: ReadonlyMap<string, number | null> = new Map()): ShotScene {
  if (!scenes.length) return { index: null, place: null };
  const placeIn = (i: number, wanted: string | undefined) => scenes[i]!.note?.places.find((p) => wanted && p.name.toLowerCase() === wanted.trim().toLowerCase())?.name ?? null;
  // The longest name the words hold is the one they mean: "the courtyard under a red moon" also holds "the courtyard".
  let said: (ShotScene & { length: number }) | null = null;
  for (const [i, scene] of scenes.entries()) {
    const place = scene.note?.places.find((p) => !ANYWHERE.test(p.name.trim()) && mentions(text, p.name))?.name ?? null;
    const length = Math.max(place?.length ?? 0, ...scene.names.filter((name) => mentions(text, name)).map((name) => name.length));
    if (length > (said?.length ?? 0)) said = { index: i, place, length };
  }
  if (said) return { index: said.index, place: said.place };
  if (planned.scene !== undefined) {
    const label = planned.scene.trim().toLowerCase();
    if (!label) return { index: null, place: null };
    const i = scenes.findIndex((scene) => scene.names.some((name) => name.toLowerCase() === label));
    if (i >= 0) return { index: i, place: placeIn(i, planned.place) };
  }
  const own = placeKey(planned.location);
  if (own && pictured.has(own)) return { index: pictured.get(own) ?? null, place: null };
  const i = scenes.length === 1 ? 0 : previous ?? 0;
  return { index: i, place: null };
}

/** A description short enough for a shot prompt: whole sentences while they fit, else cut at a word. */
function brief(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max);
  const stop = head.lastIndexOf(". ");
  return (stop > max * 0.4 ? head.slice(0, stop) : head.slice(0, Math.max(head.lastIndexOf(" "), 1))).replace(/[,.\s]+$/, "");
}

/**
 * One scene's setting sentence: its label (and place), then what it looks like. A shot with avatars is not sent the scene
 * picture, so a bare label ("Scene 1") would tell the video model nothing. The label stays first so the shot's scene can be read back.
 */
export function settingSentence(label: string, place: string | null, note: SceneNote | null): string {
  const where = place ? `${place} (${label})` : label, whole = brief(note?.summary ?? "");
  const what = brief((place ? note?.places.find((row) => row.name === place)?.what : "") ?? "");
  // A part of a place is still in it: told of the part alone, the shots of one room were pictured as several.
  return `Setting: ${where}${what ? `: ${what}${whole && whole !== what ? `. The whole place: ${whole}` : ""}` : whole ? `: ${whole}` : ""}.`;
}

/** The setting line a shot's prompt gets, or nothing when it is set in no scene. */
export function settingLine(scenes: readonly SceneEntry[], at: ShotScene): string {
  if (at.index === null) return "";
  const scene = scenes[at.index]!;
  return settingSentence(scene.label, at.place, scene.note);
}

/**
 * The same for a shot cut between angles, which is seen from every side: the whole place, whichever part the shot was put in. Set in a
 * part each ("Floating Rocks", then "Energy Swirls"), the shots of one fight were in three places, and none was pictured
 * beside another. Where a thing sits in the attached picture is left out: every angle looks from somewhere else.
 */
export function arenaLine(scenes: readonly SceneEntry[], at: ShotScene): string {
  if (at.index === null) return "";
  const { label, note } = scenes[at.index]!;
  const whole = [note?.summary ?? "", ...(note?.places ?? []).map((row) => row.what)].map((text) => brief(text.replace(/,[^,.]*\b(?:picture|image|frame)\b[^,.]*/gi, ""), 240)).filter(Boolean).join(". ");
  // A picture nobody has looked at and nobody has named says nothing of the place: "Setting: Scene 1." is not a place.
  if (!whole && /^scene \d+$/i.test(label.trim())) return "";
  return `Setting: ${label}${whole ? `: ${whole}` : ""}.`;
}

/** Replaces the shot's `Setting:` sentence (always last, as the planner writes it) with a new one, or removes it. */
export function withSetting(prompt: string, line: string): string {
  const base = prompt.replace(/\s*Setting: [^\n]*$/, "").trimEnd();
  return line ? `${base} ${line}`.trim() : base;
}

/** The place a prompt's Setting sentence names, when it is one of these places. */
export function placeInSetting(prompt: string, places: readonly string[]): string {
  const named = /Setting: ([^.\n(]*?)(?: \(|\.)/.exec(prompt)?.[1]?.trim().toLowerCase();
  return places.find((place) => place.toLowerCase() === named) ?? "";
}
