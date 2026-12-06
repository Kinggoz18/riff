import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { benchOffline, GOLDEN_BRIEFS, liveBenchGate, parseLiveApproval, SCOREBOARD_VERSION, type Scoreboard } from "@riff/core";
import { benchModels } from "./models.js";

/**
 * The bench. Offline (the default) it plans, blocks and compiles the golden set for each video model and writes what would be
 * sent and an empty scoreboard to `.artifacts/bench/<run>/`. It makes no request. `--live` only checks the gate: the flag, a
 * call cap the run fits in, and an approval.json the owner wrote for this run and cap. It never writes that approval itself.
 */
export function runBench(argv: readonly string[], root: string, now = new Date()): { code: number; lines: string[] } {
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const list = (name: string) => arg(name)?.split(",").map((s) => s.trim()).filter(Boolean);
  const runId = arg("--run") ?? `bench-${now.toISOString().slice(0, 10)}`;
  const briefIds = list("--briefs");
  const briefs = briefIds?.length ? GOLDEN_BRIEFS.filter((b) => briefIds.includes(b.id)) : GOLDEN_BRIEFS;
  const models = benchModels(list("--models"));
  if (!briefs.length || !models.length) return { code: 1, lines: ["No briefs or no models match. Leave --briefs and --models out to run them all."] };
  const dir = join(root, ".artifacts", "bench", runId);

  if (argv.includes("--live")) {
    const cap = arg("--cap");
    const approvalPath = join(dir, "approval.json");
    const approval = existsSync(approvalPath) ? parseLiveApproval(JSON.parse(readFileSync(approvalPath, "utf8"))) : null;
    // One planner request per brief per model, and one clip per shot per model.
    const calls = models.length * briefs.reduce((n, b) => n + 1 + b.plan.shots.length, 0);
    const gate = liveBenchGate({ live: true, runId, calls, capCalls: cap !== undefined && /^\d+$/.test(cap) ? Number(cap) : null, approval });
    if (!gate.ok) return { code: 2, lines: [`Live bench refused: ${gate.reason}`] };
    return { code: 3, lines: [`The gate passed for ${calls} requests. The bench sends nothing itself: each live request goes through Riff with its price shown and the owner's yes.`] };
  }

  const { asks, sends, rows, errors } = benchOffline(briefs, models);
  mkdirSync(join(dir, "sent"), { recursive: true });
  const slug = (id: string) => id.replace(/[^a-z0-9.-]+/gi, "_");
  for (const model of models) {
    for (const brief of briefs) {
      const file = join(dir, "sent", `${slug(model.id)}__${brief.id}.json`);
      writeFileSync(file, `${JSON.stringify({ planner: asks.find((a) => a.model === model.id && a.briefId === brief.id), shots: sends.filter((s) => s.model === model.id && s.briefId === brief.id) }, null, 2)}\n`);
    }
  }
  const board: Scoreboard = { version: SCOREBOARD_VERSION, runId, mode: "offline", createdAt: now.toISOString(), models: models.map((m) => m.id), briefs: briefs.map((b) => b.id), rows };
  writeFileSync(join(dir, "scoreboard.json"), `${JSON.stringify(board, null, 2)}\n`);
  return { code: errors.length ? 1 : 0, lines: [...errors, `Offline bench: ${briefs.length} brief${briefs.length === 1 ? "" : "s"} × ${models.length} model${models.length === 1 ? "" : "s"}, ${rows.length} shots. Nothing was sent.`, `Wrote ${join(".artifacts", "bench", runId)}.`] };
}
