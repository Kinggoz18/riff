import { isAbsolute, join, normalize, relative, sep } from "node:path";
import { invalidInput } from "@riff/core";

const META_SUFFIX = ".riff-meta";
const TMP_SUFFIX = ".tmp";

export function objectPath(root: string, key: string): string {
  const dest = join(root, ...key.split("/"));
  const rel = relative(root, dest);
  if (isAbsolute(rel) || rel.startsWith("..") || rel.split(sep).includes("..")) {
    throw invalidInput("That file name is not allowed.", "Use lowercase letters, digits, / _ . and - only.");
  }
  return normalize(dest);
}

export function metaPath(root: string, key: string): string {
  return objectPath(root, key) + META_SUFFIX;
}

export function isObjectFile(name: string): boolean {
  return !name.endsWith(META_SUFFIX) && !name.endsWith(TMP_SUFFIX);
}

export { META_SUFFIX, TMP_SUFFIX };
