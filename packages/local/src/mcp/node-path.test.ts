import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stableNodePath } from "./node-path.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function layout() {
  const root = mkdtempSync(join(tmpdir(), "riff-node-")); dirs.push(root);
  const versioned = join(root, "Cellar/node/22.23.2/bin");
  const linked = join(root, "bin");
  const other = join(root, "other");
  const multishell = join(root, "fnm_multishells/123_456/bin");
  for (const d of [versioned, linked, other, multishell]) mkdirSync(d, { recursive: true });
  writeFileSync(join(versioned, "node"), "");
  writeFileSync(join(other, "node"), "");
  symlinkSync(join(versioned, "node"), join(linked, "node"));
  symlinkSync(join(versioned, "node"), join(multishell, "node"));
  return { exec: join(versioned, "node"), linked, other, multishell };
}

describe("stableNodePath", () => {
  it("prefers a link on PATH that leads to this same node", () => {
    const l = layout();
    expect(stableNodePath({ execPath: l.exec, path: [l.other, l.linked].join(":"), platform: "darwin" })).toBe(join(l.linked, "node"));
  });

  it("skips per-terminal paths and other nodes, and falls back to this node's own path", () => {
    const l = layout();
    expect(stableNodePath({ execPath: l.exec, path: [l.multishell, l.other].join(":"), platform: "darwin" })).toBe(l.exec);
    expect(stableNodePath({ execPath: l.exec, path: "", platform: "darwin" })).toBe(l.exec);
  });
});
