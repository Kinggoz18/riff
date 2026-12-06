import { readFileSync, writeFileSync } from "node:fs";
import { installText } from "../docs/install.mjs";
const file = new URL("../README.md", import.meta.url);
const before = readFileSync(file, "utf8");
if (!before.includes("<!-- install:start -->") || !before.includes("<!-- install:end -->")) throw new Error("The README install block is missing.");
const after = before.replace(/<!-- install:start -->[\s\S]*?<!-- install:end -->/, `<!-- install:start -->\n\`\`\`sh\n${installText}\n\`\`\`\n<!-- install:end -->`);
if (process.argv.includes("--check")) {
  if (before !== after) throw new Error("Run node scripts/readme-install.mjs to update the install steps.");
} else writeFileSync(file, after);
