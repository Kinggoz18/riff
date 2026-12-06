import { spawnSync } from "node:child_process";
import { buildForPackage, packageEnvironment } from "./package-build.mjs";

await buildForPackage();
const packed = spawnSync("npm", ["pack"], { env: packageEnvironment(), stdio: "inherit" });
if (packed.error || packed.status !== 0) process.exit(packed.status || 1);
