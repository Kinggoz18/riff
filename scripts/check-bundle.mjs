import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const forbidden = /files\.example\/fake|fake-jobs-|fakeTextOutput|fakeClipBytes|fakeStillBytes|FAKE_QA_JSON|provider[\\/]fake[\\/]|Demo mode|file:\/\/\/(?:Users|home|[A-Za-z]:)\//;
export async function checkBundle(root) {
  const violations = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules" && entry.name !== "cache") await walk(path); }
      else if (/\.(js|json|html)$/.test(entry.name) && forbidden.test(await readFile(path, "utf8"))) violations.push(path);
    }
  }
  await walk(root);
  if (violations.length) throw new Error(`Test code or checkout paths are present in the production bundle: ${violations.map((p) => p.slice(root.length + 1)).join(", ")}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await checkBundle(process.argv[2] ?? "apps/web/.next/server");
  console.log("Production bundle: no test provider.");
}
