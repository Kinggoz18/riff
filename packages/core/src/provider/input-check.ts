import { inputProps, requiredInputFields, type JsonSchema, type OpenApiSchema } from "./schema.js";

export type InputProblem = { field: string; problem: string };

/** Every type a property can be: its own, or any of its alternatives (a nullable field lists "null" beside its real type). */
function typesOf(prop: JsonSchema): Set<string> {
  const out = new Set<string>();
  const add = (node: JsonSchema | undefined) => {
    if (!node) return;
    for (const t of Array.isArray(node.type) ? node.type : node.type ? [node.type] : []) out.add(t);
    for (const alt of [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])]) add(alt);
  };
  add(prop);
  return out;
}

function enumsOf(prop: JsonSchema): unknown[] | null {
  if (Array.isArray(prop.enum)) return prop.enum;
  for (const alt of [...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])]) { const found = enumsOf(alt); if (found) return found; }
  return null;
}

function itemsOf(prop: JsonSchema): JsonSchema | undefined {
  if (prop.items) return prop.items;
  for (const alt of [...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])]) { const found = itemsOf(alt); if (found) return found; }
  return undefined;
}

function check(field: string, value: unknown, prop: JsonSchema, out: InputProblem[]): void {
  if (value === null || value === undefined) return;
  const types = typesOf(prop);
  const kind = Array.isArray(value) ? "array" : typeof value;
  if (types.size) {
    const fits = types.has(kind) || (kind === "number" && (types.has("integer") ? Number.isInteger(value) : types.has("number")));
    if (!fits) { out.push({ field, problem: `is ${kind === "number" && types.has("integer") ? "not a whole number" : `a ${kind}`}; the model lists ${[...types].filter((t) => t !== "null").join(" or ")}` }); return; }
  }
  const listed = enumsOf(prop);
  if (listed && !listed.some((item) => item === value)) { out.push({ field, problem: `${JSON.stringify(value)} is not one of ${listed.map((item) => JSON.stringify(item)).join(", ")}` }); return; }
  if (typeof value === "number") {
    if (typeof prop.minimum === "number" && value < prop.minimum) out.push({ field, problem: `${value} is below the least it takes, ${prop.minimum}` });
    if (typeof prop.maximum === "number" && value > prop.maximum) out.push({ field, problem: `${value} is above the most it takes, ${prop.maximum}` });
  }
  if (typeof value === "string" && typeof prop.maxLength === "number" && value.length > prop.maxLength) out.push({ field, problem: `is ${value.length} characters; it takes ${prop.maxLength}` });
  if (Array.isArray(value)) {
    if (typeof prop.maxItems === "number" && value.length > prop.maxItems) out.push({ field, problem: `has ${value.length} items; it takes ${prop.maxItems}` });
    if (typeof prop.minItems === "number" && value.length < prop.minItems) out.push({ field, problem: `has ${value.length} items; it needs ${prop.minItems}` });
    const items = itemsOf(prop);
    if (items) value.forEach((item, i) => check(`${field}[${i}]`, item, items, out));
  }
}

/**
 * What a request holds that the model's own schema would refuse: a missing required field, a wrong type (a string where a list
 * is listed), a value outside its listed choices or range, a list or text too long. Fields the schema does not list are not
 * judged. Empty when the request fits or the schema says nothing.
 */
export function inputProblems(input: Record<string, unknown>, schema: OpenApiSchema | null | undefined): InputProblem[] {
  const props = inputProps(schema);
  if (!Object.keys(props).length) return [];
  const out: InputProblem[] = [];
  for (const name of requiredInputFields(schema)) {
    const v = input[name];
    if (v === undefined || v === null || v === "") out.push({ field: name, problem: "is required and was not sent" });
  }
  for (const [name, value] of Object.entries(input)) if (props[name]) check(name, value, props[name]!, out);
  return out;
}
