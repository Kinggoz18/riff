import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { buildForPackage } from "./package-build.mjs";

const dirs = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixtureBuild() {
  const root = await mkdtemp(join(tmpdir(), "riff-package-build-"));
  dirs.push(root);
  const next = join(root, "apps/web/.next");
  await mkdir(next, { recursive: true });
  await writeFile(join(next, "riff-build-mode"), "fixtures");
  await writeFile(join(next, "old-fixture.js"), "old fixture bytes");
  return { root, next };
}

it("removes a prior fixture build and clears fixture flags for npm run build", async () => {
  const { root, next } = await fixtureBuild();
  for (const key of ["RIFF_E2E", "RIFF_FAKE_PROVIDER", "RIFF_BUILD_FIXTURES"]) vi.stubEnv(key, "1");
  let builds = 0;
  await expect(buildForPackage({ root, run: (command, args, options) => {
    builds++;
    expect(command).toBe("npm");
    expect(args).toEqual(["run", "build"]);
    expect(options.cwd).toBe(root);
    expect(options.env.NODE_ENV).toBe("production");
    for (const key of ["RIFF_E2E", "RIFF_FAKE_PROVIDER", "RIFF_BUILD_FIXTURES", "VITEST"]) expect(options.env[key]).toBeUndefined();
    expect(existsSync(next)).toBe(false);
    mkdirSync(next, { recursive: true });
    writeFileSync(join(next, "riff-build-mode"), "production");
    return { status: 0 };
  } })).resolves.toBeUndefined();
  expect(builds).toBe(1);
  expect(existsSync(join(next, "old-fixture.js"))).toBe(false);
});

it("rejects a no-op build instead of reusing its previous fixture marker", async () => {
  const { root } = await fixtureBuild();
  await expect(buildForPackage({ root, run: () => ({ status: 0 }) })).rejects.toThrow("fresh production build");
});

it.each(["check-package.mjs", "release.mjs"])("%s refuses a rebuilt fixture artifact before copying or archiving", async script => {
  const { root, next } = await fixtureBuild();
  // A release is made from a Git commit, so its fixture is a repository with one commit and nothing changed, and the release can run git.
  // Its package.json says which version the release is.
  await writeFile(join(root, "package.json"), '{ "version": "1.0.0" }\n');
  expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
  expect(spawnSync("git", ["-c", "user.name=Riff", "-c", "user.email=riff@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "fixture"], { cwd: root }).status).toBe(0);
  const bin = join(root, "bin");
  await mkdir(bin);
  const record = join(root, "build.json");
  await writeFile(join(bin, "npm"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const next = path.join(process.cwd(), "apps/web/.next");
fs.writeFileSync("build.json", JSON.stringify({args: process.argv.slice(2), oldExists: fs.existsSync(next), e2e: process.env.RIFF_E2E ?? null, fake: process.env.RIFF_FAKE_PROVIDER ?? null}));
fs.mkdirSync(next, {recursive:true});
fs.writeFileSync(path.join(next, "riff-build-mode"), "fixtures");
`, { mode: 0o755 });
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  if (!git.error) await symlink(join(git.stdout.trim(), "git"), join(bin, "git"));
  const result = spawnSync(process.execPath, [resolve("scripts", script)], { cwd: root, env: { ...process.env, PATH: bin, RIFF_E2E: "1", RIFF_FAKE_PROVIDER: "1" }, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("fixture artifacts cannot be reused");
  expect(JSON.parse(await readFile(record, "utf8"))).toEqual({ args: ["run", "build"], oldExists: false, e2e: null, fake: null });
  expect(existsSync(join(next, "old-fixture.js"))).toBe(false);
  expect(existsSync(join(root, "release"))).toBe(false);
}, 30_000);
