import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Drop ledger rows so empty-state and copy scans start clean. */
export function wipeUsageEntries() {
  const root = process.env.RIFF_DATA_DIR || join(process.cwd(), "data-e2e");
  const db = join(root, "riff.db");
  if (!existsSync(db)) return;
  execFileSync("python3", [
    "-c",
    `import sqlite3, time
p=${JSON.stringify(db)}
for _ in range(8):
    c=sqlite3.connect(p, timeout=10)
    try:
        c.execute("PRAGMA busy_timeout=5000")
        c.execute("DELETE FROM usage_entries")
        c.execute("UPDATE jobs SET status='cancelled', cancel_requested=1, finished_at=datetime('now'), updated_at=datetime('now') WHERE status IN ('queued','running')")
        c.commit()
        c.execute("PRAGMA wal_checkpoint(PASSIVE)")
        n=c.execute("SELECT COUNT(*) FROM usage_entries").fetchone()[0]
    finally:
        c.close()
    if n==0:
        break
    time.sleep(0.15)
`,
  ]);
}
