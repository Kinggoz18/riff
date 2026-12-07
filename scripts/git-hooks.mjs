// `npm ci` runs this as the `prepare` script. In a Git checkout it points Git at the repo's own hooks in .githooks, which
// run the hygiene gate before each commit. A release download has no .git folder, so there it does nothing: it never
// changes a repository that merely contains this folder, and it needs no Git.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
if (existsSync(join(root, ".git"))) spawnSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: root, stdio: "ignore" });
