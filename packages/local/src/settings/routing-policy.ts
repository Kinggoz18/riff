import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultPolicy, mergePolicy, type PolicyLoad } from "@riff/core";

export const ROUTING_FILE = "routing.json";

/** The bundled policy with `<dataDir>/routing.json` laid over it. A missing file is the bundled policy; a bad one is too, with a warning. */
export function loadRoutingPolicy(dataDir: string): PolicyLoad {
  const base = defaultPolicy();
  let text: string;
  try {
    text = readFileSync(join(dataDir, ROUTING_FILE), "utf8");
  } catch {
    return { policy: base, warnings: [] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { policy: base, warnings: ["routing.json is not valid JSON; using the built-in policy."] };
  }
  return mergePolicy(base, raw);
}
