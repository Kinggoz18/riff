import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { loadExtensions } from "./extensions.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

it("keeps text environment values for the server process and drops the rest", () => {
  const dir = mkdtempSync(join(tmpdir(), "riff-extfile-")); dirs.push(dir);
  writeFileSync(join(dir, "extensions.json"), JSON.stringify({ extensions: [{ id: "notes", tool: "note", produces: "text", server: { command: "node", args: ["a.js"], env: { TOKEN: "abc", N: 3 } } }] }));
  expect(loadExtensions(dir).items[0]!.server).toEqual({ command: "node", args: ["a.js"], env: { TOKEN: "abc" } });
});
