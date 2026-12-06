import { spawnSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { checkBundle } from "./check-bundle.mjs";
import { withPublicDir } from "./standalone-server.mjs";
const build = spawnSync("npm", ["run", "build", "-w", "@riff/web"], { stdio: "inherit", env: process.env });
if (build.status !== 0) process.exit(build.status ?? 1);
const fixture = process.env.RIFF_E2E === "1";
if (!fixture) { await checkBundle("apps/web/.next/server"); await checkBundle("apps/web/.next/static"); }
await cp("apps/web/.next/static", "apps/web/.next/standalone/apps/web/.next/static", { recursive: true });
await cp("apps/web/public", "apps/web/.next/standalone/apps/web/public", { recursive: true });
if (!fixture) await checkBundle("apps/web/.next/standalone");
await writeFile("apps/web/.next/riff-build-mode", fixture ? "fixtures" : "production");

const serverFile = "apps/web/.next/standalone/apps/web/server.js";
await writeFile(serverFile, withPublicDir(await readFile(serverFile, "utf8")));
