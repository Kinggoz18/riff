import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createMcpHandler, serveStdio } from "./server.js";

/**
 * Stdio entry for `npm run mcp`. The calling app launches it and talks over stdin and stdout; nothing listens on a port.
 * It never starts the worker: queued work is picked up by the app when it is running.
 */
const dataDir = process.env.RIFF_DATA_DIR || "data";
let s: ReturnType<typeof openLocal>;
try {
  s = openLocal({ dataDir, start: false });
} catch {
  process.stderr.write(`No Riff data folder is ready at ${dataDir}. Run npm start once, then launch this again.\n`);
  process.exit(1);
}
const handle = createMcpHandler({ ownerId: "local", dataDir: s.dataDir, repository: s.repository, queue: s.jobQueue, settings: s.settings, spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: nodeSha256 } });
await serveStdio(handle, process.stdin, (line) => process.stdout.write(`${line}\n`));
s.db.close();
