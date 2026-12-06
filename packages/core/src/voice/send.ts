import type { Json } from "../json.js";
import { inputProps, normalizeOpenApi, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";

/**
 * How a saved voice goes to a video model that makes the speech. The model's schema decides, never its name:
 * - `sample`: the model takes reference sounds, so each speaker's sample is sent;
 * - `bound`: the model binds a voice to a character (an `elements` item with a voice id), so each speaker's element
 *   carries the id a provider endpoint made from their sample;
 * - `words`: the model takes no voice, so the fixed description rides with each line, word for word.
 */
export type VoiceTake =
  | { kind: "sample"; field: string; maxItems: number | null; maxTotalMs: number | null }
  | { kind: "bound"; field: string; idField: string; maker: string | null }
  | { kind: "words" };

/** One speaker's saved voice, as a take carries it. `key` is their Library person, the same in every project. */
export type SpeakerVoice = { who: string; key: string; assetId: string | null; durationMs: number; words: string };

/** A speaker's voice ready to send: the sample's link, or the id a provider made from it. */
export type ReadyVoice = SpeakerVoice & { url?: string; voiceId?: string };

function resolver(openapi: OpenApiSchema | null | undefined) {
  const schemas = normalizeOpenApi(openapi).components?.schemas ?? {};
  const resolve = (node: JsonSchema | undefined, depth = 0): JsonSchema | undefined => {
    if (!node || depth > 6) return node;
    const ref = typeof node.$ref === "string" ? node.$ref.split("/").pop() : null;
    if (ref && schemas[ref]) return resolve({ ...schemas[ref], ...node, $ref: undefined }, depth + 1);
    // "X or null" is X.
    const alt = [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])].map((part) => resolve(part, depth + 1)).find((part) => part && part.type !== "null");
    return alt && !node.type && !node.properties && !node.items ? { ...alt, description: node.description ?? alt.description } : node;
  };
  return resolve;
}

const isList = (node: JsonSchema | undefined) => node?.type === "array" || Boolean(node?.items);
const takesText = (node: JsonSchema | undefined) => !node?.type || node.type === "string" || (Array.isArray(node.type) && node.type.includes("string"));

/** A length in a field's own words: "up to 15 seconds", "total duration max 15s", "5-30 seconds". */
export function describedSeconds(text: string | undefined): { min: number | null; max: number | null } {
  const said = text ?? "";
  const range = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(?:s\b|sec|seconds)/i.exec(said);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const most = /(?:max(?:imum)?|at most|up to|totall?ing at most|no more than)\D{0,24}?(\d+(?:\.\d+)?)\s*(?:s\b|sec|seconds)/i.exec(said);
  return { min: null, max: most ? Number(most[1]) : null };
}

/** The endpoint a field's description names as the place its value comes from. */
function namedEndpoint(text: string | undefined): string | null {
  const hit = /https?:\/\/[a-z0-9.-]+\/models\/([a-z0-9][a-z0-9._/-]*[a-z0-9])/i.exec(text ?? "");
  return hit ? hit[1]! : null;
}

/** What a video model's schema takes for a voice. */
export function voiceTakeOf(openapi: OpenApiSchema | null | undefined): VoiceTake {
  const props = inputProps(openapi);
  const resolve = resolver(openapi);
  // A voice bound to a character: a list of elements whose items carry a voice id.
  for (const [field, raw] of Object.entries(props)) {
    const node = resolve(raw);
    const item = isList(node) ? resolve(node!.items) : undefined;
    const idField = Object.keys(item?.properties ?? {}).find((key) => /^voice(?:_id)?$/i.test(key));
    if (idField) return { kind: "bound", field, idField, maker: namedEndpoint(resolve(item!.properties![idField])?.description) };
  }
  // Reference sounds: a list of links whose name says audio.
  for (const [field, raw] of Object.entries(props)) {
    const node = resolve(raw);
    if (!/audio/i.test(field) || !isList(node) || !takesText(resolve(node!.items))) continue;
    const said = describedSeconds(node!.description);
    return { kind: "sample", field, maxItems: typeof node!.maxItems === "number" ? node!.maxItems : /up to (\d+)/i.test(node!.description ?? "") ? Number(/up to (\d+)/i.exec(node!.description!)![1]) : null, maxTotalMs: said.max === null ? null : Math.round(said.max * 1000) };
  }
  return { kind: "words" };
}

/** What a voice-making endpoint asks for: the field the sample goes in, and how long the sample must be. */
export function voiceMakerOf(openapi: OpenApiSchema | null | undefined): { field: string; minMs: number | null; maxMs: number | null } | null {
  const props = inputProps(openapi);
  const resolve = resolver(openapi);
  const field = Object.keys(props).find((key) => /(?:voice|audio).*url|^(?:voice|audio)$/i.test(key) && takesText(resolve(props[key])));
  if (!field) return null;
  const said = describedSeconds(resolve(props[field])?.description);
  return { field, minMs: said.min === null ? null : Math.round(said.min * 1000), maxMs: said.max === null ? null : Math.round(said.max * 1000) };
}

/** The voice id in a voice-making endpoint's answer. */
export function madeVoiceId(output: unknown): string | null {
  if (typeof output === "string" && output.trim()) return output.trim();
  if (!output || typeof output !== "object" || Array.isArray(output)) return null;
  const row = output as Record<string, unknown>;
  const id = row.voice_id ?? row.voiceId ?? row.id;
  return typeof id === "string" && id.trim() ? id.trim() : typeof id === "number" ? String(id) : null;
}

/** The words a line carries for its speaker's voice, exactly as the compile writes them. */
export const voiceWordsMark = (who: string, words: string) => `${who} (${words}) says`;

/**
 * Puts each speaker's saved voice on a built request, by what the model takes, and says how each one went. A speaker
 * whose voice goes as a sample or a bound id loses the described words from the prompt: the sound itself is the voice.
 * A speaker with nothing to send keeps the words. `groups` are the request's character elements in order, by the
 * Library person each one shows.
 */
export function applyVoices(input: { [key: string]: Json }, take: VoiceTake, voices: readonly ReadyVoice[], groups: readonly string[] = []): Array<{ who: string; key: string; how: "sample" | "bound" | "words" }> {
  const out: Array<{ who: string; key: string; how: "sample" | "bound" | "words" }> = [];
  const sentAsSound: ReadyVoice[] = [];
  if (take.kind === "sample") {
    const urls: string[] = [];
    let totalMs = 0;
    for (const voice of voices) {
      const fits = Boolean(voice.url) && (take.maxItems === null || urls.length < take.maxItems) && (take.maxTotalMs === null || totalMs + voice.durationMs <= take.maxTotalMs);
      if (fits && !urls.includes(voice.url!)) { urls.push(voice.url!); totalMs += voice.durationMs; }
      if (fits) sentAsSound.push(voice);
      out.push({ who: voice.who, key: voice.key, how: fits ? "sample" : "words" });
    }
    if (urls.length) input[take.field] = urls;
  } else if (take.kind === "bound") {
    const elements = Array.isArray(input[take.field]) ? (input[take.field] as Json[]) : [];
    for (const voice of voices) {
      const at = groups.findIndex((source) => source === voice.key || source.endsWith(`:${voice.key}`));
      const element = at >= 0 ? elements[at] : undefined;
      const bound = Boolean(voice.voiceId) && Boolean(element) && typeof element === "object" && !Array.isArray(element);
      if (bound) { (element as { [key: string]: Json })[take.idField] = voice.voiceId!; sentAsSound.push(voice); }
      out.push({ who: voice.who, key: voice.key, how: bound ? "bound" : "words" });
    }
  } else {
    for (const voice of voices) out.push({ who: voice.who, key: voice.key, how: "words" });
  }
  if (typeof input.prompt === "string") {
    let prompt = input.prompt;
    // Whatever words the line carried for this speaker's voice go: the sound itself is the voice now.
    for (const voice of sentAsSound) prompt = prompt.replace(new RegExp(`${voice.who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\([^()]*\\) says`, "gi"), (hit) => `${hit.slice(0, voice.who.length)} says`);
    input.prompt = prompt;
  }
  return out;
}
