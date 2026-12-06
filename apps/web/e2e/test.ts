import { test as base } from "@playwright/test";
import Database from "better-sqlite3";
import { join } from "node:path";
export { expect, type Page } from "@playwright/test";

/**
 * The deployment the app under test was built as (`RIFF_DEPLOYMENT`, read as `deploymentFor` reads it). Core's deployment module is not
 * imported: its imports load a JSON file that Playwright's loader refuses.
 */
export const DEPLOYMENT_NAME = process.env.RIFF_DEPLOYMENT?.trim() || "local";
/** The online service's call caps are fixed, so Settings refuses a change to them there. */
export const BUDGET_FIXED = DEPLOYMENT_NAME === "online";

function jobsIn(status: "queued" | "running"): string[] {
  const db = new Database(join(process.env.RIFF_DATA_DIR!, "riff.db"), { readonly: true });
  try { return (db.prepare("SELECT id FROM jobs WHERE status = ?").all(status) as Array<{ id: string }>).map(row => row.id); }
  finally { db.close(); }
}
const activeJobs = () => [...jobsIn("queued"), ...jobsIn("running")];
/** How long a scenario's running jobs are given to finish. A running job is left to finish by design (it is being paid for). */
const RUNNING_FINISH_MS = 120_000;

/** Each scenario owns its overrides and cannot leave work for the next scenario. */
/** What the queue looked like when a scenario failed, so a stuck or failed job is named in the report. */
function jobSnapshot(): string {
  const db = new Database(join(process.env.RIFF_DATA_DIR!, "riff.db"), { readonly: true });
  try {
    const rows = db.prepare("SELECT kind, status, attempts, substr(COALESCE(error_json, ''), 1, 140) AS error, substr(idempotency_key, 1, 28) AS key FROM jobs ORDER BY created_at DESC LIMIT 12").all();
    const settings = db.prepare("SELECT key, substr(value_json, 1, 80) AS value FROM settings WHERE key IN ('routingMode', 'qa', 'enabledProviderExtensions', 'theme', 'modelRoles')").all();
    return JSON.stringify({ jobs: rows, settings });
  } catch (e) { return `no snapshot: ${(e as Error).message}`; }
  finally { db.close(); }
}

export const test = base.extend<{ settingsBaseline: void }>({
  settingsBaseline: [async ({ request, page }, use, testInfo) => {
    page.on("pageerror", error => console.error("Browser error:", error.message));
    page.on("requestfailed", request => {
      const reason = request.failure()?.errorText;
      if (reason !== "net::ERR_ABORTED") console.error("Browser request failed:", request.url(), reason);
    });
    const saved = await request.put("/api/settings", { data: {
      // An deployment with fixed caps refuses a change to them, so the baseline sets them only where Settings can.
      ...(!BUDGET_FIXED ? { budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 } } : {}),
      qa: { autoReshoot: false, floor: 70, maxReshoots: 2 },
      recast: { autoRetry: false, motionGuide: "fast" },
      autoTagNewItems: true,
    } });
    if (!saved.ok()) throw new Error(`The test settings could not be reset (${saved.status()}).`);
    // Create's takes belong to the project, so each scenario starts in a new empty project, as a person does with New project.
    const fresh = await request.post("/api/planner", { data: { action: "create-project" } });
    if (!fresh.ok()) throw new Error(`The test project could not be made (${fresh.status()}).`);
    try { await use(); }
    finally {
      if (testInfo.status !== testInfo.expectedStatus) console.error(`QUEUE AT FAILURE [${testInfo.title}]:`, jobSnapshot());
      // Stop cancels only work that has not started; a running job is left to finish, because it cannot be shown to stop
      // without being charged. So queued jobs are cancelled and running ones are waited for.
      const deadline = Date.now() + RUNNING_FINISH_MS;
      let active = activeJobs();
      while (active.length && Date.now() < deadline) {
        for (const id of jobsIn("queued")) {
          const cancelled = await request.post(`/api/jobs/${encodeURIComponent(id)}`, { data: { action: "cancel" } });
          if (!cancelled.ok()) throw new Error(`Test cleanup could not cancel ${id}.`);
        }
        await new Promise(resolve => setTimeout(resolve, 200));
        active = activeJobs();
      }
      if (active.length) throw new Error(`Test cleanup left active jobs: ${active.join(", ")}`);
    }
    // The wait for running jobs has its own time, so a test that leaves one running does not fail on its 30 s limit.
  }, { auto: true, timeout: RUNNING_FINISH_MS + 30_000 }],
});
