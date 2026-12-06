import { RiffError, isRiffError } from "../errors.js";
import { END_FRAME_PICTURES_HINT, learnPictureLimit } from "./learned-limits.js";
import type { Json } from "../json.js";
import type { Prediction, ProviderKind } from "./models.js";
import { inputProps, type JsonSchema, type OpenApiSchema } from "./schema.js";
import type { ProviderClient } from "./types.js";

/**
 * Settings a model requires that Riff left at the provider's default. Riff sends only the fields it means to set; the
 * rest take the provider's default. Some models refuse a default: fal's any-llm defaults `reasoning` to false, and a reasoning
 * model behind it says "requires reasoning to be enabled and cannot be used with reasoning=false. Set reasoning=true". The
 * provider names the field and the value it needs, so Riff reads that, checks it against the model's own input schema, and
 * from then on sends that value for that model. It is never a field Riff set itself, never a field the schema does not list,
 * and never a value the schema does not allow.
 */
export type RequiredSetting = { field: string; value: Json };

const learned = new Map<string, Record<string, Json>>();
const keyOf = (kind: ProviderKind, endpoint: string, input: Record<string, unknown>) => `${kind}|${endpoint}|${typeof input.model === "string" ? input.model : ""}`;

/** Forget everything learned. Tests only. */
export function resetRequiredSettingsForTests(): void { learned.clear(); }

const isBoolean = (prop: JsonSchema | undefined) => Boolean(prop) && [prop!.type, ...(prop!.anyOf ?? []).map((row) => row.type)].flat().includes("boolean");

function typed(prop: JsonSchema | undefined, raw: string): Json | undefined {
  if (!prop) return undefined;
  // A value at the end of a sentence carries its full stop: "Set safe_mode to false."
  const value = raw.trim().replace(/[.,;:]+$/, "").replace(/^['"`]|['"`]$/g, "");
  const kinds = [prop.type, ...(prop.anyOf ?? []).map((row) => row.type)].flat().filter(Boolean);
  const listed = Array.isArray(prop.enum) ? prop.enum : null;
  if (kinds.includes("boolean") && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  if (listed) return listed.includes(value) ? value : undefined;
  if ((kinds.includes("integer") || kinds.includes("number")) && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (kinds.includes("string") && value) return value;
  return undefined;
}

/**
 * The one setting a provider's refusal asks for, when the field is in the model's input schema, Riff did not send it, and the
 * value is one the schema allows. Read forms: "Set X=V" / "set X to V", "X must be V", "requires X to be enabled|disabled|V",
 * and "cannot be used with X=V" for a true-or-false field (the other value). Null for any other refusal.
 */
export function requiredSettingFrom(message: string, schema: OpenApiSchema | null | undefined, sent: Record<string, unknown>): RequiredSetting | null {
  const props = inputProps(schema);
  const fieldRe = "([A-Za-z_][A-Za-z0-9_]*)";
  const tries: Array<[RegExp, (m: RegExpMatchArray) => [string, string] | null]> = [
    [new RegExp(`\\bset\\s+\`?${fieldRe}\`?\\s*(?:=|to)\\s*([\\w.'"\`-]+)`, "i"), (m) => [m[1]!, m[2]!]],
    [new RegExp(`\\b${fieldRe}\`?\\s+must\\s+be\\s+([\\w.'"\`-]+)`, "i"), (m) => [m[1]!, m[2]!]],
    [new RegExp(`\\brequires?\\s+\`?${fieldRe}\`?\\s+to\\s+be\\s+(enabled|disabled|[\\w.'"\`-]+)`, "i"), (m) => [m[1]!, m[2]!.toLowerCase() === "enabled" ? "true" : m[2]!.toLowerCase() === "disabled" ? "false" : m[2]!]],
    [new RegExp(`cannot\\s+be\\s+used\\s+with\\s+\`?${fieldRe}\`?\\s*=\\s*(true|false)`, "i"), (m) => [m[1]!, m[2]!.toLowerCase() === "true" ? "false" : "true"]],
    // "Reasoning is mandatory for this endpoint and cannot be disabled": a true-or-false field that must be on (or, if it
    // "cannot be enabled", off). The field's name must still be one the schema lists.
    [new RegExp(`\\b${fieldRe}\\s+is\\s+(?:mandatory|required)\\b`, "i"), (m) => [m[1]!, "true"]],
    [new RegExp(`\\b${fieldRe}\\b[^.]*\\bcannot\\s+be\\s+(disabled|enabled)`, "i"), (m) => [m[1]!, m[2]!.toLowerCase() === "disabled" ? "true" : "false"]],
  ];
  for (const [at, [re, read]] of tries.entries()) {
    const m = message.match(re);
    const got = m ? read(m) : null;
    if (!got) continue;
    const [field, raw] = got;
    const name = Object.keys(props).find((key) => key.toLowerCase() === field.toLowerCase());
    if (!name || name in sent) continue;
    // The last two wordings name no value, so they are read only for a true-or-false field.
    if (at >= 4 && !isBoolean(props[name])) continue;
    const value = typed(props[name], raw);
    if (value !== undefined) return { field: name, value };
  }
  return null;
}

/** A refusal Riff answered by learning a required setting: the call can be made once more, and it will be sent this time. */
export function settingLearned(error: unknown): boolean {
  return isRiffError(error) && (error as RiffError & { settingLearned?: boolean }).settingLearned === true;
}

/**
 * A provider client that sends every setting learned for a model, and learns one from a refusal. Wraps every client Riff makes
 * (`createProviderClient`), so every role and every provider gets it: the planner, Improve, Tailor and scene drafts, the vision
 * checks and descriptions, and any other paid call.
 */
export function withRequiredSettings(client: ProviderClient): ProviderClient {
  const sentBy = new Map<string, { endpoint: string; input: Record<string, unknown> }>();
  const schemaOf = async (endpoint: string, signal?: AbortSignal) => (await client.getModel(endpoint, signal).catch(() => null))?.schema ?? null;
  const learn = async (message: string | null | undefined, endpoint: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<RequiredSetting | null> => {
    if (!message) return null;
    const found = requiredSettingFrom(message, await schemaOf(endpoint, signal), input);
    if (!found) return null;
    const key = keyOf(client.kind, endpoint, input);
    learned.set(key, { ...(learned.get(key) ?? {}), [found.field]: found.value });
    return found;
  };
  const marked = (error: RiffError, found: RequiredSetting) => Object.assign(new RiffError(error.code, error.message, "Riff now sends the setting this model needs and tries once more.", { retryable: false }), { settingLearned: true, setting: found });
  return {
    ...client,
    submit: async (body, signal) => {
      const endpoint = body.model || body.version;
      const send = (input: Record<string, unknown>) => client.submit({ ...body, input }, signal);
      const withLearned = { ...(learned.get(keyOf(client.kind, endpoint, body.input)) ?? {}), ...body.input };
      // Only a field Riff did not set is filled in; anything Riff set is sent as it is.
      try {
        const pred = await send(withLearned);
        sentBy.set(pred.id, { endpoint, input: withLearned });
        return pred;
      } catch (error) {
        if (!isRiffError(error, "provider_rejected")) throw error;
        if (learnPictureLimit(endpoint, error.message)) throw new RiffError("provider_rejected", error.message, END_FRAME_PICTURES_HINT);
        const found = await learn(error.message, endpoint, withLearned, signal);
        if (!found) throw error;
        throw marked(error, found);
      }
    },
    getPrediction: async (predictionId, signal, urls) => {
      const sent = sentBy.get(predictionId);
      let pred: Prediction;
      try {
        pred = await client.getPrediction(predictionId, signal, urls);
      } catch (error) {
        if (!sent || !isRiffError(error, "provider_rejected")) throw error;
        if (learnPictureLimit(sent.endpoint, error.message)) throw new RiffError("provider_rejected", error.message, END_FRAME_PICTURES_HINT);
        const found = await learn(error.message, sent.endpoint, sent.input, signal);
        if (!found) throw error;
        throw marked(error, found);
      }
      if (sent && pred.status === "failed") {
        if (learnPictureLimit(sent.endpoint, pred.error)) throw new RiffError("provider_rejected", pred.error ?? "The model did not accept that request.", END_FRAME_PICTURES_HINT);
        const found = await learn(pred.error, sent.endpoint, sent.input, signal);
        if (found) throw marked(new RiffError("provider_rejected", pred.error ?? "The model did not accept that request.", ""), found);
      }
      return pred;
    },
  };
}
