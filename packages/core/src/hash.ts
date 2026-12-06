import type { Json } from "./json.js";

export type IncrementalHash = {
  update(chunk: Uint8Array): void;
  digestHex(): string;
};

export type HashFactory = () => IncrementalHash;

function sortJson(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value).sort()) out[key] = sortJson(value[key]!);
    return out;
  }
  return value;
}

/** Canonical JSON: sorted object keys, no extra whitespace. */
export function canonicalJson(value: Json): string {
  return JSON.stringify(sortJson(value));
}

export function hashJson(value: Json, hash: IncrementalHash): string {
  hash.update(new TextEncoder().encode(canonicalJson(value)));
  return hash.digestHex();
}
