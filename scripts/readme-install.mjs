import { readFileSync, writeFileSync } from "node:fs";
import { installers, installText } from "../docs/install.mjs";

// The README's two install blocks come from docs/install.mjs: the one-command installers, then the steps by hand.
const blocks = {
  install: installers.map((i) => `${i.label} (${i.shell}):\n\n\`\`\`${i.fence}\n${i.command}\n\`\`\``).join("\n\n"),
  "install-by-hand": `\`\`\`sh\n${installText}\n\`\`\``,
};
const file = new URL("../README.md", import.meta.url);
const before = readFileSync(file, "utf8");
let after = before;
for (const [name, text] of Object.entries(blocks)) {
  const block = new RegExp(`<!-- ${name}:start -->[\\s\\S]*?<!-- ${name}:end -->`);
  if (!block.test(after)) throw new Error(`The README's ${name} block is missing.`);
  after = after.replace(block, `<!-- ${name}:start -->\n${text}\n<!-- ${name}:end -->`);
}
if (process.argv.includes("--check")) {
  if (before !== after) throw new Error("Run node scripts/readme-install.mjs to update the install steps.");
} else writeFileSync(file, after);
