import { spawnSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

/** The environment for a production build: `base` without the fixture flags, so no recorded provider gets in. */
export function packageEnvironment(base = process.env) {
  const env = { ...base, NODE_ENV: "production" };
  for (const key of ["RIFF_E2E", "RIFF_FAKE_PROVIDER", "RIFF_BUILD_FIXTURES", "VITEST"]) delete env[key];
  return env;
}

/** A package must come from this build, never a previous browser-test artifact. */
export async function buildForPackage({ root = process.cwd(), run = spawnSync } = {}) {
  const next = join(root, "apps/web/.next");
  await rm(next, { recursive: true, force: true });
  const result = run("npm", ["run", "build"], { cwd: root, env: packageEnvironment(), stdio: "inherit", shell: process.platform === "win32" });
  if (result.error || result.status !== 0) throw new Error("The clean package build failed.", { cause: result.error });
  const mode = await readFile(join(next, "riff-build-mode"), "utf8").catch(() => "");
  if (mode.trim() !== "production") throw new Error("Packaging requires a fresh production build; fixture artifacts cannot be reused.");
}
