import { invalidInput } from "../errors.js";
import { inputProps, type JsonSchema, type OpenApiSchema } from "./schema.js";

/** A field the model says takes a public HTTPS link: its own wording names HTTPS and a URL or link, and does not offer inline data. */
function wantsHttpsLink(prop: JsonSchema): boolean {
  const text = `${prop.description ?? ""} ${prop.items?.description ?? ""}`;
  return /\bhttps\b/i.test(text) && /\b(urls?|links?)\b/i.test(text) && !/data[\s-]?(uri|url)|base64/i.test(text);
}

/** A plain HTTPS link: no inline data, no http, no user:password, no #fragment. */
export function isPlainHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash && url.hostname.length > 0;
  } catch {
    return false;
  }
}

/** The fields of `input` whose schema asks for a plain HTTPS link but whose value is not one. Empty when the schema says nothing. */
export function nonHttpsMediaFields(input: Record<string, unknown>, schema: OpenApiSchema | null | undefined): string[] {
  const bad: string[] = [];
  for (const [key, prop] of Object.entries(inputProps(schema))) {
    const value = input[key];
    if (value === undefined || value === null || !wantsHttpsLink(prop)) continue;
    const values = Array.isArray(value) ? value : [value];
    if (values.some((item) => typeof item === "string" && item !== "" && !isPlainHttpsUrl(item))) bad.push(key);
  }
  return bad;
}

/** Stops a request before it is sent when a field that needs a plain HTTPS link holds anything else. Nothing is spent. */
export function assertHttpsMediaInputs(input: Record<string, unknown>, schema: OpenApiSchema | null | undefined): void {
  const bad = nonHttpsMediaFields(input, schema);
  if (bad.length) {
    throw invalidInput(
      `This model needs a plain HTTPS link for ${bad.join(", ")}.`,
      "Use a bucket with an https address for live work, or pick a model that takes uploads.",
    );
  }
}
