import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { fakeStillBytes } from "@riff/core/testing";
import { resolveFfmpeg } from "./bin.js";
import { cutPanels, panelGrid } from "./panels.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("cutPanels", () => {
  it("grid is one row up to three then 2x3 3x3 3x4", () => {
    expect(panelGrid(1)).toEqual({ cols: 1, rows: 1 });
    expect(panelGrid(3)).toEqual({ cols: 3, rows: 1 });
    expect(panelGrid(4)).toEqual({ cols: 3, rows: 2 });
    expect(panelGrid(9)).toEqual({ cols: 3, rows: 3 });
    expect(panelGrid(12)).toEqual({ cols: 4, rows: 3 });
  });

  it("writes one png per shot", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-panels-"));
    dirs.push(dir);
    const sheet = path.join(dir, "sheet.png");
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=384x256:rate=1", "-frames:v", "1", sheet],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(made.status, made.stderr).toBe(0);
    const out = path.join(dir, "panels");
    const files = await cutPanels(sheet, 4, out);
    expect(files).toHaveLength(4);
    expect(files.every((f) => f.endsWith(".png"))).toBe(true);
  }, 30_000);

  it("scales a tiny sheet up before crop", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-panels-tiny-"));
    dirs.push(dir);
    const sheet = path.join(dir, "sheet.png");
    writeFileSync(sheet, fakeStillBytes());
    const files = await cutPanels(sheet, 2, path.join(dir, "panels"));
    expect(files).toHaveLength(2);
  }, 30_000);
});
