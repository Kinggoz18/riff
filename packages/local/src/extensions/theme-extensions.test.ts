import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installBundledExtensions } from "./bundled-install.js";
import { resolveTheme } from "./theme-extensions.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-themes-")); dirs.push(dir);
  return dir;
}

describe("resolveTheme", () => {
  it("has Riff Light and Riff Dark where their extensions were never installed, as in a build with extensions off", () => {
    const dir = dataDir();
    expect(resolveTheme(dir, "riff-light")).toMatchObject({ id: "riff-light", scheme: "light", bundled: true });
    expect(resolveTheme(dir, "riff-dark")).toMatchObject({ id: "riff-dark", scheme: "dark" });
    expect(resolveTheme(dir, "gone")).toMatchObject({ id: "riff-dark" });
    expect(resolveTheme(dir, null)).toMatchObject({ id: "riff-dark" });
  });

  it("reads the installed extension first, the same theme the Themes list shows", () => {
    const dir = dataDir();
    installBundledExtensions(dir);
    expect(resolveTheme(dir, "riff-light")).toMatchObject({ id: "riff-light", source: "riff-light", bundled: true });
  });
});
