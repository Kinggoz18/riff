import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { checkBundle } from "./check-bundle.mjs";
import { spawnSync } from "node:child_process";
it("fails packaging when fixture code appears in any emitted chunk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "riff-bundle-"));
  try {
    await writeFile(join(dir, "chunk.js"), 'const x="https://files.example/fake/clip.mp4"');
    await expect(checkBundle(dir)).rejects.toThrow("chunk.js");
    await writeFile(join(dir, "chunk.js"), "export const live = true;");
    await expect(checkBundle(dir)).resolves.toBeUndefined();
  } finally { await rm(dir, { force: true, recursive: true }); }
});
it("npm start refuses fixture mode before launching a server", () => {
  const result = spawnSync(process.execPath, ["scripts/start.mjs"], { encoding: "utf8", env: { ...process.env, RIFF_FAKE_PROVIDER: "1" } });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Test providers are unavailable");
  expect(result.stdout).not.toContain("Open http");
});
