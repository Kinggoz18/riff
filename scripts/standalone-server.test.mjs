import { spawnSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { withPublicDir } from "./standalone-server.mjs";

// The opening lines Next writes for each kind of package, followed by the line every server has next.
const MODULE = [
  "performance.mark('next-start');",
  "import path from 'node:path'",
  "import { fileURLToPath } from 'node:url'",
  "import module from 'node:module'",
  "const require = module.createRequire(import.meta.url)",
  "const __dirname = fileURLToPath(new URL('.', import.meta.url))",
  "",
  "const dir = path.join(__dirname)",
  "console.log(process.env.RIFF_PUBLIC_DIR)",
].join("\n");
const COMMONJS = ["const path = require('path')", "", "const dir = path.join(__dirname)", "console.log(process.env.RIFF_PUBLIC_DIR)"].join("\n");

async function run(source, file, env = {}) {
  // The real path, as Node reports it (macOS reaches the temporary folder through a link).
  const dir = await realpath(await mkdtemp(join(tmpdir(), "riff-server-")));
  try {
    await writeFile(join(dir, file), withPublicDir(source));
    const { RIFF_PUBLIC_DIR: _unset, ...rest } = process.env;
    const result = spawnSync(process.execPath, [join(dir, file)], { encoding: "utf8", env: { ...rest, ...env } });
    return { dir, status: result.status, out: result.stdout.trim(), err: result.stderr };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

it("an ES module server starts and finds public/ beside itself", async () => {
  const got = await run(MODULE, "server.mjs");
  expect(got.err).toBe("");
  expect(got.status).toBe(0);
  expect(got.out).toBe(join(got.dir, "public"));
});

it("a CommonJS server starts and finds public/ beside itself", async () => {
  const got = await run(COMMONJS, "server.cjs");
  expect(got.status).toBe(0);
  expect(got.out).toBe(join(got.dir, "public"));
});

it("a folder named in the environment wins", async () => {
  const got = await run(MODULE, "server.mjs", { RIFF_PUBLIC_DIR: "/srv/riff/public" });
  expect(got.out).toBe("/srv/riff/public");
});

it("adds the line once, and refuses a server it does not recognise", () => {
  expect(withPublicDir(withPublicDir(MODULE))).toBe(withPublicDir(MODULE));
  expect(() => withPublicDir("console.log('hello')")).toThrow("standalone-server.mjs");
});
