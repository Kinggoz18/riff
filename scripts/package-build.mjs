import { spawnSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

export function packageEnvironment() {
  const env = { ...process.env, NODE_ENV: "production" };
  for (const key of ["RIFF_E2E", "RIFF_FAKE_PROVIDER", "RIFF_BUILD_FIXTURES", "VITEST"]) delete env[key];
  return env;
}

/** A package must come from this build, never a previous browser-test artifact. */
export async function buildForPackage({ root = process.cwd(), run = spawnSync } = {}) {
  const next = join(root, "apps/web/.next");
  await rm(next, { recursive: true, force: true });
  const result = run("npm", ["run", "build"], { cwd: root, env: packageEnvironment(), stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("The clean package build failed.", { cause: result.error });
  const mode = await readFile(join(next, "riff-build-mode"), "utf8").catch(() => "");
  if (mode.trim() !== "production") throw new Error("Packaging requires a fresh production build; fixture artifacts cannot be reused.");
}
