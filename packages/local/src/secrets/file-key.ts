import { readFileSync } from "node:fs";
import { join } from "node:path";
import { invalidInput } from "@riff/core";

export function readFileKey(dataDir: string): Buffer {
  const bytes = readFileSync(join(dataDir, "secret.key"));
  if (bytes.length !== 32) throw invalidInput("The encryption key is the wrong size.", "Run npm run setup.");
  return bytes;
}
