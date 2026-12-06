import { runBench } from "./cli.js";

const out = runBench(process.argv.slice(2), process.cwd());
process.stdout.write(out.lines.map((line) => `${line}\n`).join(""));
process.exit(out.code);
