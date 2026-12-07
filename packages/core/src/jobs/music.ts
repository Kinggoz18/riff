import type { Json } from "../json.js";
import { inputProps, withoutNull, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";

/**
 * What a music model lets a bed be asked for, read from its live schema: the field its words go in, the field its length
 * goes in (seconds or milliseconds, with the model's own limits) and a switch that keeps it instrumental. Nothing here
 * names a model. A model that lists no length makes its own default, and the cut trims it.
 */
export type MusicControls = {
  words: string | null;
  length: { field: string; unit: "s" | "ms"; min: number | null; max: number | null; integer: boolean } | null;
  /** A boolean that, when true, guarantees no vocals. */
  instrumental: string | null;
};

const isNumber = (prop: JsonSchema | undefined) => prop?.type === "number" || prop?.type === "integer";
const isText = (prop: JsonSchema | undefined) => Boolean(prop) && (prop!.type === "string" || prop!.type === undefined) && !("enum" in prop!) && (prop as { format?: string }).format !== "uri";

export function musicControls(schema: OpenApiSchema | null | undefined): MusicControls {
  // A length a model lists as optional (an integer or null) is still its length.
  const props = Object.fromEntries(Object.entries(inputProps(schema)).map(([name, prop]) => [name, withoutNull(prop)!]));
  const names = Object.keys(props);
  const words = ["prompt", "text", "description"].find((name) => isText(props[name])) ?? names.find((name) => /prompt|description/i.test(name) && !/negative/i.test(name) && isText(props[name])) ?? null;
  // A length for the whole piece: never a per-section length inside a plan, a step count or a seed.
  const lengthField = names.find((name) => isNumber(props[name]) && /^(?:seconds_total|duration|duration_seconds|seconds|length|audio_length|music_length|music_length_ms|duration_ms|length_ms|total_seconds)$/i.test(name))
    ?? names.find((name) => isNumber(props[name]) && /(?:length|duration|seconds)/i.test(name) && !/step|section/i.test(name));
  const prop = lengthField ? (props[lengthField] as { minimum?: unknown; maximum?: unknown; type?: string }) : null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const instrumental = names.find((name) => props[name]!.type === "boolean" && /instrumental/i.test(name)) ?? null;
  return {
    words,
    length: lengthField && prop ? { field: lengthField, unit: /ms$|millis/i.test(lengthField) ? "ms" : "s", min: n(prop.minimum), max: n(prop.maximum), integer: prop.type === "integer" } : null,
    instrumental,
  };
}

/** The longest piece a music model makes, in seconds, when its schema says. Null when it lists no limit. */
export function musicMaxSeconds(schema: OpenApiSchema | null | undefined): number | null {
  const length = musicControls(schema).length;
  return !length || length.max === null ? null : length.unit === "ms" ? length.max / 1000 : length.max;
}

/** One request for a bed: the words, the cut's length inside the model's own limits, and no vocals where it has the switch. */
export function musicInput(schema: OpenApiSchema | null | undefined, ask: { prompt: string; seconds: number }): { [key: string]: Json } {
  const controls = musicControls(schema);
  const input: { [key: string]: Json } = {};
  if (controls.words && ask.prompt.trim()) input[controls.words] = ask.prompt.trim();
  if (controls.length && ask.seconds > 0) {
    const raw = controls.length.unit === "ms" ? ask.seconds * 1000 : ask.seconds;
    const within = Math.min(controls.length.max ?? Infinity, Math.max(controls.length.min ?? 0, raw));
    input[controls.length.field] = controls.length.integer || controls.length.unit === "ms" ? Math.ceil(within) : Math.round(within * 10) / 10;
  }
  // A bed sits under speech: a sung vocal would fight the voice.
  if (controls.instrumental) input[controls.instrumental] = true;
  return input;
}

/**
 * What is known of a music model family beyond its schema: what it makes, whether it sings, and where its price was read.
 * The schema decides every field and limit; this is for choosing between models and for telling the person what to expect.
 */
export type MusicPlaybook = {
  /** Matches the model id, on any provider. */
  match: RegExp;
  label: string;
  makes: string;
  /** `never`: instrumental only. `switch`: sings unless its instrumental switch is sent. `always`: built around vocals. */
  vocals: "never" | "switch" | "always";
  /** The longest piece its page states, in seconds. The schema's own maximum wins when it lists one. */
  maxSec: number | null;
  /** How it is billed, in words, with where and when that was read. */
  billed: string;
  /** What to know before choosing it. */
  notes: readonly string[];
};

export const MUSIC_PLAYBOOKS: readonly MusicPlaybook[] = [
  {
    match: /stable-audio/i,
    label: "Stable Audio 2.5",
    makes: "Instrumental music and sound design from words.",
    vocals: "never",
    maxSec: 190,
    billed: "A flat price for each piece on one provider ($0.20, its public page, read 12 November 2026); the other shows no price.",
    notes: [
      "Takes a prompt and a total length in seconds (default 190). No vocals, so it is safe under speech.",
      "The price does not grow with length, so one piece covers a whole cut.",
      "Its page states no commercial-use terms on one provider; the other tags it for commercial use.",
    ],
  },
  {
    match: /elevenlabs\/music/i,
    label: "ElevenLabs Music",
    makes: "Songs or instrumentals from words, or from a written plan of sections.",
    vocals: "switch",
    maxSec: 600,
    billed: "By the minute of output, rounded up to a whole minute ($0.60 a minute, its public page, read 12 November 2026); the other provider says pay per second and shows no figure.",
    notes: [
      "Takes a prompt, a length in milliseconds (3 s to 10 minutes) and a switch that guarantees no vocals; Riff sends the switch.",
      "A piece under a minute is billed as a whole minute.",
      "Its page says the music may be used commercially under the provider's music terms.",
    ],
  },
];

export function musicPlaybook(modelId: string | null | undefined): MusicPlaybook | null {
  return modelId ? MUSIC_PLAYBOOKS.find((row) => row.match.test(modelId)) ?? null : null;
}

/**
 * Whether a music model suits a bed of this length, and why not when it does not: read from its schema first (its own
 * longest piece, its instrumental switch), then its playbook. Used to choose between models and to say what to expect.
 */
export function musicFit(modelId: string, schema: OpenApiSchema | null | undefined, seconds: number): { ok: boolean; reason: string | null; loops: boolean } {
  const book = musicPlaybook(modelId);
  const controls = musicControls(schema);
  if (book?.vocals === "always" || (book?.vocals === "switch" && schema && !controls.instrumental)) return { ok: false, reason: "it sings, and has no switch to stop it", loops: false };
  const longest = musicMaxSeconds(schema) ?? book?.maxSec ?? null;
  return { ok: true, reason: null, loops: longest !== null && seconds > longest };
}

/** The words a bed is asked for: the format's kind of music, the genre and mood, never a named artist or song. */
export function musicBrief(opts: { format?: string | null; genre?: string | null; mood?: string | null; own?: string | null }): string {
  const own = (opts.own ?? "").trim();
  if (own) return own.slice(0, 400);
  const parts = [opts.mood, opts.genre].map((row) => (row ?? "").trim().replace(/-/g, " ")).filter(Boolean);
  const kind = opts.format ? `for a ${opts.format.toLowerCase()}` : "for a short film";
  return `Instrumental background music ${kind}${parts.length ? `, ${parts.join(", ")}` : ""}. A steady bed that sits under a speaking voice: no vocals, no sudden hits, an even level from start to end.`;
}
