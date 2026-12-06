import { invalidInput } from "./errors.js";

/** A JSON value: no undefined, no NaN, no class instances. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Largest JSON text accepted for a job payload, checkpoint or result. */
export const MAX_JSON_CHARS = 1_000_000;

/**
 * Rejects values that `JSON.stringify` would change or drop.
 * Implementations store these fields as JSON text, so every implementation must accept the same set.
 */
export function assertJson(value: unknown, label: string): asserts value is Json {
  walk(value, new Set(), label);
  if (JSON.stringify(value).length > MAX_JSON_CHARS) throw invalidInput(`${label} is too large.`, "Shorten it and try again.");
}

function bad(label: string): never {
  throw invalidInput(`${label} must be plain JSON.`, "Remove empty or special values and try again.");
}

function walk(value: unknown, seen: Set<object>, label: string): void {
  if (value === null || typeof value === "boolean" || typeof value === "string") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) bad(label);
    return;
  }
  if (typeof value !== "object") bad(label);
  if (seen.has(value)) bad(label);
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item === undefined) bad(label);
      walk(item, seen, label);
    }
    return;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) bad(label);
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key];
    if (item === undefined) bad(label);
    walk(item, seen, label);
  }
}
